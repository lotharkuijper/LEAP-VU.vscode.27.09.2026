# Cursusmateriaal, RAG en begrippen

Besluiten en werking van LEAP op dit gebied, zoals ze in de oude CLAUDE.md stonden. Geen instructies die altijd gelden, maar naslag: lees dit als je aan dit onderdeel werkt, en werk het bij als een besluit verandert.

## RAG, ingestion and concept extraction

LEAP is built around course document ingestion, RAG chunking, concept extraction, quiz generation and teacher-scoped source validation. Everything here serves one rule: answers, questions and concepts come from the course material, not from model creativity.

### Evidence and source mix
- The LLM must not drift into LLM-only quiz generation when course-source evidence is weak.
- Teacher-controlled source mixing must remain intact.
- Question generation and concept extraction must be checked against real document chunks and embeddings, not just model creativity.
- Do not down-rank evidence quality by changing the source mix in a way that hides missing ingestion problems.
- Do not silently accept a "no result" state when document ingestion is broken.
- Do not assume Supabase or Azure config is correct without checking the live runtime config and DB records.

### Concept extraction
- Concept extraction reads the WHOLE course: all chunks per document, in windows of ~12k characters (`server/concepts/conceptConsolidation.js`), one LLM call per window, and every candidate keeps its `source_document_ids`. Never go back to a single sample of chunks (it used to cover 5% of E&B1).
- Duplicates are handled in three ways:
  - Sure cases are merged automatically (`planSureMerges`): spelling variants (`conceptKey`), and a concept whose name is stored as an alias of another concept. An extraction candidate that matches an existing alias is never inserted as a new concept.
  - Synonyms, abbreviations and translations go through the LLM synonym step (narrow, automatic); the other names are stored as `aliases`.
  - Doubtful cases are shown to the teacher as suggestions (`/api/admin/concepts/merge-suggestions` in `server/concepts/routes.js`, broad prompt `buildDuplicateSuggestionPrompt`, including variants with a qualifier). Every concept should appear only once: a module concept that also exists as a course concept is listed first (`kind: 'crossClass'`), and the course concept is kept.
- Merging always goes through the DB function `merge_concepts`, which moves all references along.
- Concept names start with a capital letter (2026-12-10, product owner): extraction stores names through `capitalizeConceptName` (`server/concepts/conceptConsolidation.js`). A symbol in front ("t-toets", "p-waarde", "χ²-toets") and a fixed spelling ("mRNA", "pH") stay as they are, because there the case carries meaning. Existing names were converted once on 2026-12-10. Matching on names (quiz topics, analytics, leerlijn) ignores case, so this changes no links.
- Minimum and maximum number of concepts are set per course on the Concepts step (`extraction.min_concepts` / `max_concepts`). Selection is `selectConcepts` (`server/concepts/conceptConsolidation.js`): one by one, highest match (RAG score on a fixed 0.40–0.90 scale, evidence count, multi-document core term) minus overlap (cosine to already chosen), with a small bonus for an unrepresented document. Below the minimum, top up only from candidates WITH evidence (≥1 chunk) under the evidence threshold, stored as `needs_review`; never without evidence. A shortfall is reported, not padded.
- The frontend runs extraction as a background job (`runConceptExtraction` in `src/lib/conceptExtractionJob.ts`; job state `conceptJobs` in `server/concepts/routes.js`), because a request of several minutes gets cut off by proxies. Every window retries rate limits, 5xx and network errors (ECONNRESET) and never throws; windows that still fail are named in the result message, never dropped silently (Microbiologie, 534 windows, 2026-10-18).
- Verify chunking before concept extraction.
- Concepts never leak between courses: `/api/concepts` returns only the course's own concepts (no fallback to concepts without a course; without a course only the manage view sees everything). Query expansion (`server/rag/queryExpansion.js`, `src/services/queryExpansion.ts`) uses only the concept's own aliases, key points and definition, with no static synonym list.
- `concepts.key_points` contains technical labels (`course_id:…`, `[RAG-…]`); filter them out (`cleanKeyPoints` / `realKeyPoints`) before they reach a prompt or a search query (see `docs/decisions/leren-met-ai.md`).

### Searching for concepts: one place, three choices (2026-11-25, product owner)
- The Concepts step has one panel, "Begrippen zoeken" (`src/components/material/ConceptSearchPanel.tsx`, pure helpers in `src/lib/conceptSearch.ts`). The old "Hergenereer begrippenlijst" button, the "documents changed, consider regenerating" banner and the empty "Globale seeds" block (concepts without a course; there are none, and students never see them) are gone. Each choice says what happens to the existing list:
  - **Only in new or chosen files** (default when there are any): reads only those documents and adds.
  - **In all course material, add**: reads everything and adds only what is missing.
  - **Rebuild the list** (with a confirmation): `replace: true`, always from all material.
- What has been searched is recorded per document in `__concepts_regen_<course>__` (`searched`: documentId → time; `server/concepts/conceptSearchScope.js`). A document is "new or changed" when it was never read or was updated after it was read; documents whose windows failed do not count as read. Courses without that record fall back to "added after the last search". `GET /api/admin/concepts/search-scope` lists the material with that flag.
- When adding to an existing list, new concepts are stored as `needs_review`: students see them only after the teacher approves them, and the teacher reviews only what is new. The first extraction (empty list) stays directly visible. Existing concepts, visibility choices, aliases and merges are never touched by adding.
- A concept the teacher deletes does not come back by itself: its `conceptKey` goes to `__concepts_regen_removed_<course>__` (the last 2000) and extraction skips candidates whose name or alias matches. The panel shows the count with "Laat ze weer toe" (`POST /api/admin/concepts/removed-reset`).
- Hide instead of delete (`keepAsHidden` in `server/concepts/conceptSearchScope.js`): a concept that students can see (approved) or that has itembank sections or chosen quiz sources is hidden on the first delete and on rebuild; the rest is deleted. Deleting a hidden concept again deletes it. `DELETE /api/admin/concepts/:id` is open to the course's teachers (owner course via `conceptCourseId`: `course_id` before the old key_points tag), not only admins.
- Privacy: that choice NEVER depends on student data (e.g. whether students explained the concept), because the outcome would tell the teacher what students did. `teacherPrivacy.test.js` guards this.
- Key-value records (`chatbot_prompts`, `__…__` keys) go through `server/lib/keyValue.js`.
- "Klaar voor studenten" shows, per concept students get, how LEAP explains it (the definition) and its sources; hidden and to-review concepts on request. The teacher corrects an explanation in the concept drawer (`PATCH /api/admin/concepts/:id`, course staff only, same owner rule); Ik leg uit and the quiz use that definition. "Voorbeeldvraag" stays as a secondary action. The routes live in `server/concepts/searchScopeRoutes.js`.
- The "documents changed" readiness warning stays for "Klaar voor studenten" (it links to Begrippen); on the Begrippen step itself it is left out, because the search panel already preselects the new files.
- A warning never links to the step you are already on (`WarningList` `currentStep`).

### Ingestion and chunking
- Uploads are read in through one queue (`server/ingestion/processingQueue.js`, 2 at a time; rate limits are re-queued, not failed). Count chunks in the database (GROUP BY), never by fetching chunk rows in the browser: the API returns at most 1000 rows.
- A document that collapses into a single giant chunk is a failure mode and must be diagnosed.
- Office files should be converted to readable plain text; never write `[object Object]` into stored chunks.
- For ingestion and chunking fixes, add a reproduction/regression test.

### Formulas, Markdown and books (2026-12-21, product owner)
- Goal: formula-rich material must arrive whole and correct, so that a student's derivation can be compared with the one in the course material. "Het echt goed gaat met de formules; dat is essentieel."
- Many PDFs draw their formulas instead of storing them as text: pdf.js then returns "Let and be differentiable functions. Then" without the formulas (seen in an OpenStax calculus book; a Markdown conversion of that book lacked them too). Such a PDF is read **transcribed** (`documents.read_mode = 'transcribe'`, migration `20261221100000_document_transcription` + rollback): every page is rendered (`@napi-rs/canvas`) and the chat model types it out as Markdown with LaTeX (`server/ingestion/pageTranscription.js`). The prompt only allows copying: never solving, correcting or completing.
- Check per page: two independent rounds must agree on the mathematics (`mathAgrees`: layout and `\text{}` annotations do not count, a different number does; a real case was 18x^3 against 18x^2). If not, more rounds until two agree (at most 5). The words pdf.js does find must be in the transcription (≥ 85%). A page that fails either check is stored as uncertain and the teacher sees its page number in the file list.
- Every page goes to `document_page_transcripts` as soon as it is done (server only, RLS on without policies), so reading again, a server restart or a deploy never pays twice; `resumeTranscriptions` restarts unfinished documents after a restart. A new version of the file starts over.
- Markdown (uploaded `.md` and transcriptions) is cut along its headings (`server/rag/markdownChunking.js`): never inside a `$` block, a section under one heading (an example with its solution, a theorem with its proof) stays one fragment up to ~1600 tokens, and every fragment starts with its heading path. Chosen over sending neighbouring fragments at search time: the search runs in two places (server and browser), a whole fragment works in both.
- Leerstof is stored with the type that belongs to its extension (`storageMime`), not the browser's: the storage only accepts pdf, Word, PowerPoint and plain text, so `.md` (text/markdown or no type) was refused. The viewer shows `.md` with formatted formulas.
- Books (`server/documents/bookImport.js`, `bookRoutes.js`): the teacher uploads one PDF up to 200 MB (raw body, not base64). LEAP proposes chapters from the top-level bookmarks, or blocks of 30 pages without bookmarks. Contents, preface, index, references and answer keys are OFF by default (decision 2026-12-21: LEAP can do nothing useful with answers, and they give the solutions away). The teacher may switch parts on or off and rename them, not change pages. Each chosen part becomes its own transcribed PDF document (purpose course material), split further above 45 MB or 400 pages. The `rag_sources` bucket takes files up to 50 MB (migration 20261221110000): every chapter carries the fonts embedded in the whole book, so a chapter of a normal textbook is already 25–35 MB. If one chapter fails, the others are still created. The whole book is never stored (the storage refuses files above 50 MB); between upload and choice it is kept in server memory, at most 30 minutes and one book per teacher.
- Not built (yet): reading the table of contents with the model when a PDF has no bookmarks; a side-by-side check of an uncertain page in the screen.

### Replacing a file and reading it again (2026-12-16, product owner)
- "Nieuwe versie" (step 1) replaces a file and keeps the document id, so its purpose, place in the leerlijn and links stay. Uploading a file with the same name and purpose asks: replace (default) or keep both. Not for websites (they have their own refresh) or project files.
- The document row points to the new file in the same transaction that stores the new chunks (`server/documents/documentReader.js`), so text and file always match. Anything that changes a document's file first reserves it (`reader.hold`) and then loads the row. If reading fails, the old version stays in use and the teacher is told.
- After every read, concept evidence moves to the matching new passage (`server/concepts/evidenceRelink.js`). If the passage is gone, that evidence is removed: LEAP never cites text that is no longer in the file. The teacher sees which concepts to check; concepts themselves are never deleted or hidden automatically.
- One set of actions per file, in step 1 (`FileActions`): new version, change purpose, read again, download, delete. Step 2 (`ProcessingStep`) only shows whether reading went well and reads again. Both use the same routes and the one queue; deleting one file or many is the same route and shows the consequences first.
- Outcomes of reading live in memory (one replica) for a day. After a restart during reading, the old version is still in use.

### Starting over with the course material (2026-12-16, product owner)
- A teacher of the course can clear the material at the bottom of step 1 (`ResetMaterialPanel`, `server/courses/courseReset.js`), after typing the course name; the server checks the name too.
- Deleted: files and websites, the leerlijn, concepts with evidence and quiz sources, the RAG settings and source mix of the course. Kept: members, projects and their files, image exercises, Studiecafé, course info text, tutor instructions, and the students' chats, quiz results and journals.
- Student explanations hang on a concept (`ON DELETE CASCADE`) and disappear too. The dialog always says so in a fixed sentence and never shows whether or how many there are (privacy).
- Refused (409) while a concept search runs for the course: it would store old concepts afterwards.

### YouTube video as a source (2026-11-18, test phase)
- A teacher adds a video with its link plus the transcript pasted from YouTube's "Show transcript" panel (SRT/WebVTT also work). `POST /api/admin/import-youtube` in `server/ingestion/youtubeRoutes.js`; pure helpers in `server/ingestion/youtubeImport.js`. Only a teacher of the course or an admin, only purpose course_material or course_info.
- LEAP fetches nothing from YouTube except the title via oEmbed: downloading captions or frames breaks YouTube's terms and is blocked from Azure. Use only videos whose maker gave permission or that carry an open licence.
- Stored as an ordinary web document (`file_type 'web'`, `file_path` = canonical video URL, no `web_source_id`), so opening, purpose change, deletion and concept extraction work exactly as for documents. Concepts from a video are treated like concepts from any document.
- Chunks are cut per time window (~1 minute, at a sentence end) and carry `metadata.source 'youtube'`, `videoId`, `timeStart`, `timeEnd`. The chunk text starts with `[Video m:ss–m:ss]`. Chat and Ik leg uit show "▶ m:ss" in the source list and open YouTube at that moment.
- Grounding: a transcript says nothing about what is shown on screen. Chunks where the speaker refers to the image ("hier zie je", "as you can see") get `visualRef` and a note telling the model not to describe or guess what is shown, but to send the student to that moment in the video.
- Not yet: reading on-screen text or describing images (needs the video file from the maker), a place in the leerlijn (web documents are excluded there).

### Search
- Searching across languages (`server/rag/crossLingual.js`, `POST /api/rag/query-variants`): when the question's language differs from the course material's majority language, the server translates the question and `searchRelevantChunksWithStats` (`src/services/rag.service.ts`) searches with both, keeping the best score per passage. Never blocking: on any failure it searches with the original question only.
- The tutor chat always gets a short course overview (`server/courses/courseOverview.js`: name, description, leerlijn units or material titles, approved concepts) for orientation questions; it is explicitly not a source for content explanations.

### Verify
- `npx vitest run server/__tests__/ragProcessing.test.js`
- `npx vitest run server/__tests__/conceptExtraction.test.js server/__tests__/conceptConsolidation.test.js`
- `node --env-file=.env scripts/check-document-viewer.mjs`: document viewer in a real browser (text layer for selecting and copying, zoom, full screen via the Fullscreen API, "Vraag in de chat").

## Leerlijn (learning path) and concept order

### Learning path / leerlijn (2026-10-16)
- Teachers can order course material into units (Beheer → Cursusmateriaal → Bestanden → Leerlijn): `course_units` (position; EQUAL position = side by side) and `course_unit_documents` (per course). NO dates: it is the build-up of the material, not a schedule (students outside the course period and externals). Proposal from file numbering (`proposeUnits`). Code: `server/courses/courseUnits.js`, migration `20261016130000_course_units` (+ rollback).
- Tutor chat: the question sets the anchor (unit with most similarity among the sources, or the student's own choice "Ik werk aan …", stored only in the browser). The leerlijn block (before the language/level block) labels units earlier / anchor / parallel / later; the tutor builds on earlier units and refers ahead sparingly, EXCEPT to units the student already practised (own quiz attempts, explanations and chat sources, `practiceByUnit`, threshold 2). Retrieval is never restricted.
- Re-check with `node --env-file=.env scripts/eval-leerlijn.mjs` (real model, no writes): later-unit terms must drop with the leerlijn (B < A) and come back when that unit was practised (C > B).

### Concept order (2026-10-24)
- `server/concepts/conceptOrder.js`, `GET /api/concepts/order`, cached 5 min per course: every concept gets the place where it FIRST occurs in the material (leerlijn unit position → file numbering within the unit → chunk_index of the first evidence fragment; without a leerlijn the file numbering via `proposeUnits`; unnumbered/unassigned files go last; no evidence → `source_document_ids`, else "place unknown").
- Ik leg uit and the quiz topic list show concepts in that order, grouped per unit in Ik leg uit, with a dot in ONE hue (brand 300 → 950, light = start, dark = end; `src/lib/conceptOrder.ts`) plus the meaning in words (tooltip/aria) and a legend.
- Nothing is hidden or locked (decision 2026-10-24: students may already know later concepts). "Aanbevolen om mee te beginnen" = the first concepts in course order not yet explained; "Jouw voortgang" breaks ties (e.g. among new concepts) by course order. The chat is deliberately not involved.

## Course features on/off (2026-10-15)

- Teachers switch student parts per course in Beheer → Onderdelen aan/uit (`CourseFeaturesAdminTab`): chat, explain, quiz, projects, journal, studiecafe. `courses.features` stores only what is OFF (`{"quiz": false}`); a missing key means on. Switching off hides, it never deletes.
- One rule everywhere: `server/courses/courseFeatures.js` (server) and `src/lib/courseFeatures.ts` (browser, must stay identical; a test compares them). Course teachers and admins keep using a disabled part, labelled "uit voor studenten".
- Enforced in three layers:
  - browser: menu, dashboard tiles, `CourseFeatureGate` per page (in `ProtectedRoute`, `src/App.tsx`), and links between parts (`useCourseFeatures().visible(f)`);
  - server: `rejectIfFeatureOff` / `courseFeatureOnFor` (`server/lib/courseFeatureGate.js`). `/api/chat` serves chat, explain and quiz, so only the part named by `featureForChatRequest` is blocked;
  - database: `leap_course_feature_on` in the insert policies of conversations, quiz_attempts and learning_journal_entries (migration `20261015100000_course_features`, rollback in `supabase/rollback/`).
- Every server write to `learning_journal_entries` must first check the journal switch; `server/__tests__/courseFeatures.test.js` fails otherwise. Evaluator reports ("Feedback op ons proces") are stored in `project_group_assessments` and shown in the project room; a member can save them to their own journal only when it is on.
- OPT-IN features (`OPT_IN_FEATURES`; on only with an explicit `true`): `attachments` (see `docs/decisions/leren-met-ai.md`) and `formulaEditor` (see `docs/decisions/leren-met-ai.md`).
- Sub-switches of explain: `explainSelf` / `explainImprove` (`EXPLAIN_PARTS`; see `docs/decisions/leren-met-ai.md`).
