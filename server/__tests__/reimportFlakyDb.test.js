// Opnieuw inlezen faalt veilig op een haperende database (Task #399): een echte
// queryfout mag niet als "document niet gevonden" gelden en niets aanraken.
// Anders denkt een docent dat het bestand weg is en ontstaat er een dubbele.
// Zie ook ragFolder.test.js voor dezelfde regel bij de RAG-map.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const db = vi.hoisted(() => ({ result: null, tables: [], writes: 0 }));

vi.mock('../lib/supabase.js', async (original) => ({
  ...(await original()),
  supabaseAdmin: {
    from: (table) => {
      db.tables.push(table);
      const q = {
        select: () => q, eq: () => q,
        maybeSingle: async () => db.result,
        update: () => { db.writes += 1; return q; },
        delete: () => { db.writes += 1; return q; },
        insert: () => { db.writes += 1; return q; },
      };
      return q;
    },
  },
}));
vi.mock('../lib/azureOpenai.js', async (original) => ({ ...(await original()), AZURE_EMBEDDINGS_READY: true }));

import { processRagDocumentById } from '../ingestion/pipeline.js';

beforeEach(() => { db.tables = []; db.writes = 0; });

describe('document opzoeken bij opnieuw inlezen', () => {
  it('geeft een queryfout door en raakt status en fragmenten niet aan', async () => {
    db.result = { data: null, error: { message: 'transient PostgREST timeout' } };
    await expect(processRagDocumentById('doc-1')).rejects.toThrow(/opzoeken/i);
    expect(db.writes).toBe(0);
    expect(db.tables).toEqual(['documents']);
  });

  it('onderscheidt dat van een document dat echt weg is', async () => {
    db.result = { data: null, error: null };
    await expect(processRagDocumentById('doc-1')).rejects.toThrow(/niet gevonden/i);
    expect(db.writes).toBe(0);
  });
});
