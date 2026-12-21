// Routes om een boek per hoofdstuk in te lezen (2026-12-21, zie bookImport.js).
//   POST /api/admin/course-files/:courseId/books?filename=…   het boek (application/pdf)
//        → { token, pages, title, source, chapters: [{ title, start, end, on }] }
//   POST /api/admin/course-files/:courseId/books/:token        { chapters: [{ on, title }] }
//        → { documents: [{ id, title, pages }] }
// Alleen docenten van de cursus en admins. Elk hoofdstuk wordt leerstof die
// overgetypt wordt ingelezen.

import crypto from 'node:crypto';
import express from 'express';
import {
  BOOK_MAX_BYTES,
  chosenChapters,
  createPendingBooks,
  extractPages,
  proposeChapters,
} from './bookImport.js';
import { safeFileName, storageMime } from './documentStorage.js';
import { loadPdfjs } from '../ingestion/pdfPageText.js';

const safeName = (n) => safeFileName(n, 'boek', 120);
const MAX_UPLOADS_AT_ONCE = 2;

export function registerBookRoutes(app, deps) {
  const { supabaseAdmin, pgPool, requireStaff, ensureCourseRagFolder, courseName, reader, markDocsChanged, transcriptionReady } = deps;
  const pending = createPendingBooks();

  const unavailable = (res) => res.status(503).json({ error: 'Boeken inlezen is nog niet beschikbaar', code: 'booksUnavailable' });

  // Eerst wie er uploadt, en pas daarna het boek inlezen: anders kan iedereen de
  // server laten wachten op 200 MB. Ook het aantal uploads tegelijk is begrensd.
  const uploading = new Set(); // gebruikers met een upload die nu binnenkomt
  const gate = async (req, res, next) => {
    const auth = await requireStaff(req, res);
    if (!auth) return;
    if (!transcriptionReady()) return unavailable(res);
    if (Number(req.headers['content-length'] || 0) > BOOK_MAX_BYTES) return res.status(413).json({ error: 'Dit bestand is te groot', code: 'bookTooBig' });
    if (uploading.has(auth.user.id) || uploading.size >= MAX_UPLOADS_AT_ONCE || pending.isFull()) {
      return res.status(503).json({ error: 'Er wordt al een boek verwerkt; probeer het zo opnieuw', code: 'booksBusy' });
    }
    uploading.add(auth.user.id);
    res.on('close', () => uploading.delete(auth.user.id));
    req.auth = auth;
    next();
  };

  app.post(
    '/api/admin/course-files/:courseId/books',
    gate,
    express.raw({ type: 'application/pdf', limit: BOOK_MAX_BYTES }),
    async (req, res) => {
      const { auth } = req;
      const buffer = Buffer.isBuffer(req.body) ? req.body : null;
      if (!buffer || buffer.length < 5 || buffer.subarray(0, 1024).indexOf('%PDF-') < 0) {
        return res.status(400).json({ error: 'Kies een pdf-bestand', code: 'bookNotPdf' });
      }
      try {
        const proposal = await proposeChapters(buffer, { loadPdfjs });
        const token = crypto.randomUUID();
        const filename = safeName(req.query.filename || 'boek.pdf');
        if (!pending.put({ userId: auth.user.id, courseId: req.params.courseId, buffer, filename, proposal }, token)) {
          return res.status(503).json({ error: 'Er wordt al een boek verwerkt; probeer het zo opnieuw', code: 'booksBusy' });
        }
        return res.json({ token, filename, ...proposal });
      } catch (err) {
        if (err?.status) return res.status(err.status).json({ error: err.message, code: err.code });
        console.error('[books] indeling niet gemaakt:', err?.message || err);
        return res.status(422).json({ error: 'Dit pdf-bestand kan LEAP niet openen', code: 'bookUnreadable' });
      }
    },
  );

  app.post('/api/admin/course-files/:courseId/books/:token', async (req, res) => {
    const auth = await requireStaff(req, res);
    if (!auth) return;
    if (!transcriptionReady()) return unavailable(res);
    const { courseId, token } = req.params;
    const ids = { userId: auth.user.id, courseId };
    const waiting = pending.peek(token, ids);
    if (!waiting) return res.status(404).json({ error: 'Dit boek is verlopen; upload het opnieuw', code: 'bookExpired' });
    let chapters;
    try {
      chapters = chosenChapters(waiting.proposal.chapters, req.body?.chapters);
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.message, code: err.code });
    }
    // Meteen innemen (zonder await ertussen), zodat een dubbele klik het boek niet twee keer inleest.
    const book = pending.take(token, ids);
    if (!book) return res.status(404).json({ error: 'Dit boek is verlopen; upload het opnieuw', code: 'bookExpired' });
    const created = [];
    try {
      const { PDFDocument } = await import('pdf-lib');
      const source = await PDFDocument.load(book.buffer, { ignoreEncryption: true });
      const { folderId } = await ensureCourseRagFolder(courseId, await courseName(courseId), auth.user.id);
      const bookTitle = book.proposal.title || book.filename.replace(/\.pdf$/i, '');
      const failed = [];
      for (const ch of chapters) {
        // Lukt één hoofdstuk niet, dan gaan de andere toch door.
        try {
          const parts = await extractPages(source, ch.start, ch.end, { PDFDocument });
          for (const [i, part] of parts.entries()) {
            const title = `${bookTitle} – ${ch.title}${parts.length > 1 ? ` (${i + 1}/${parts.length})` : ''}`.slice(0, 250);
            const filename = `${safeName(title)}.pdf`;
            const filePath = `${folderId}/${Date.now()}_${crypto.randomUUID().slice(0, 8)}_${filename}`;
            const { error: upErr } = await supabaseAdmin.storage.from('rag_sources').upload(filePath, part.bytes, { contentType: storageMime('pdf'), upsert: false });
            if (upErr) throw new Error(`opslag: ${upErr.message}`);
            const inserted = await pgPool.query(
              `INSERT INTO documents (title, filename, file_path, file_type, file_size, folder_id, bucket, mime_type,
                  uploaded_by, processing_status, total_chunks, purpose, purpose_confirmed_at, read_mode)
               VALUES ($1,$2,$3,'pdf',$4,$5,'rag_sources',$6,$7,'processing',0,'course_material',now(),'transcribe') RETURNING id`,
              [title, filename, filePath, part.bytes.length, folderId, storageMime('pdf'), auth.user.id],
            );
            const id = inserted.rows[0]?.id;
            if (id) created.push({ id, title, pages: part.end - part.start + 1 });
          }
        } catch (err) {
          console.error(`[books] hoofdstuk "${ch.title}" niet aangemaakt:`, err?.message || err);
          failed.push(ch.title);
        }
      }
      if (!created.length) throw new Error('geen enkel hoofdstuk aangemaakt');
      for (const d of created) reader.enqueue(d.id);
      await markDocsChanged(courseId);
      return res.json({ documents: created, failed });
    } catch (err) {
      console.error('[books] hoofdstukken niet aangemaakt:', err?.message || err);
      // Wat al is aangemaakt, wordt gewoon ingelezen. Is er nog niets, dan kan de
      // docent het opnieuw proberen zonder het boek opnieuw te uploaden.
      for (const d of created) reader.enqueue(d.id);
      if (created.length) await markDocsChanged(courseId).catch(() => {});
      else pending.put(book, token);
      return res.status(500).json({ error: 'Het boek kon niet worden ingelezen', code: 'bookFailed', documents: created });
    }
  });
}
