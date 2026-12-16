// De pdf-weergave van een Office-bestand blijft alleen in de opslag staan als het
// document dat bestand nog gebruikt (server/ingestion/pipeline.js, 2026-12-16).
import { describe, it, expect, vi, beforeEach } from 'vitest';

const db = vi.hoisted(() => ({ result: null, removed: [] }));

vi.mock('../lib/supabase.js', async (original) => ({
  ...(await original()),
  supabaseAdmin: {
    from: () => {
      const q = { select: () => q, eq: () => q, maybeSingle: async () => db.result };
      return q;
    },
    storage: { from: () => ({ upload: async () => ({ error: null }), remove: async (p) => { db.removed.push(...p); return {}; } }) },
  },
}));

import { storeRendition } from '../ingestion/pipeline.js';

const doc = { id: 'd', bucket: 'rag_sources', file_path: 'F/nieuw.docx' };
const now = (data, error = null) => { db.result = { data, error }; };
beforeEach(() => { db.removed = []; });

describe('pdf-weergave bewaren', () => {
  it('blijft staan zolang het document dit bestand gebruikt, of er een nieuwe versie van krijgt', async () => {
    now({ bucket: 'rag_sources', file_path: 'F/nieuw.docx' });
    await storeRendition(doc, Buffer.from('x'));
    now({ bucket: 'rag_sources', file_path: 'F/oud.docx' });
    await storeRendition({ ...doc, previous_path: 'F/oud.docx' }, Buffer.from('x'));
    expect(db.removed).toEqual([]);
  });

  it.each([
    ['verwijderd', null, null],
    ['alleen voor docenten', { bucket: 'documents', file_path: '' }, null],
    ['vervangen', { bucket: 'rag_sources', file_path: 'F/anders.docx' }, null],
    ['niet te controleren', null, { message: 'timeout' }],
  ])('gaat weg als het document intussen is: %s', async (_naam, data, error) => {
    now(data, error);
    await expect(storeRendition(doc, Buffer.from('x'))).rejects.toThrow();
    expect(db.removed).toHaveLength(1);
  });
});
