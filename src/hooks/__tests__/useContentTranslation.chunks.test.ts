import { describe, it, expect } from 'vitest';
import { chunkFragments } from '../useContentTranslation';

// Een cursus met honderden begrippen moet in porties naar /api/translate-content,
// want de server weigert meer dan 50 fragmenten of 24000 tekens per aanvraag.
describe('chunkFragments', () => {
  const items = (n: number, len = 10) => Array.from({ length: n }, (_, i) => ({ key: `k${i}`, text: 'x'.repeat(len) }));

  it('splitst een lange lijst in porties van hoogstens 50', () => {
    const chunks = chunkFragments(items(230));
    expect(chunks.map(c => c.length)).toEqual([50, 50, 50, 50, 30]);
    expect(chunks.flat()).toHaveLength(230);
  });

  it('splitst ook op het aantal tekens', () => {
    const chunks = chunkFragments(items(5, 9000));
    expect(chunks.every(c => c.reduce((s, x) => s + x.text.length, 0) <= 20000)).toBe(true);
    expect(chunks.flat()).toHaveLength(5);
  });

  it('zet een te lang fragment in een eigen portie en verliest niets', () => {
    const chunks = chunkFragments([{ text: 'a' }, { text: 'b'.repeat(30000) }, { text: 'c' }]);
    expect(chunks.map(c => c.length)).toEqual([1, 1, 1]);
  });

  it('geeft niets terug voor een lege lijst', () => {
    expect(chunkFragments([])).toEqual([]);
  });
});
