// Markdown knippen langs de kopjes (2026-12-21): formules blijven heel, een
// voorbeeld met zijn uitwerking blijft één fragment, elk fragment kent zijn kopjes.
// De fixture is een echte overgetypte bladzijde uit een open calculusboek (OpenStax, CC BY).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { chunkMarkdown, markdownBlocks, estimateTokens } from '../rag/markdownChunking.js';

const fixture = fs.readFileSync(path.join(__dirname, 'fixtures', 'transcribed-calculus-p230.md'), 'utf8');
const dollars = (t) => (t.match(/\$\$/g) || []).length;

describe('markdownBlocks', () => {
  it('een formuleblok is één blok, ook over meerdere regels en over een paginagrens', () => {
    const blocks = markdownBlocks('<!-- page 4 -->\nTekst ervoor.\n\n$$\na = b\n<!-- page 5 -->\n+ c\n$$\n\nNa.');
    expect(blocks.map((b) => [b.type, b.page])).toEqual([['text', 4], ['math', 4], ['text', 5]]);
    expect(blocks[1].text).toBe('$$\na = b\n+ c\n$$');
    expect(blocks[1].endPage).toBe(5);
  });
  it('$$ op één regel en kopjes', () => {
    const blocks = markdownBlocks('## Kopje\n$$x^2$$\nzin');
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'math', 'text']);
  });
});

describe('chunkMarkdown', () => {
  it('knipt nooit midden in een formule', () => {
    for (const max of [60, 150, 400, 1600]) {
      for (const c of chunkMarkdown(fixture, { targetTokens: Math.min(450, max), maxTokens: max })) {
        expect(dollars(c.text) % 2).toBe(0);
      }
    }
  });
  it('een voorbeeld blijft heel, met de kopjes erboven', () => {
    const chunks = chunkMarkdown(fixture);
    const ex = chunks.find((c) => c.text.includes('Applying the Product Rule to Binomials'));
    expect(ex.text).toMatch(/3x\^5/);
    expect(ex.text.startsWith('Chapter 3 Derivatives › 3.3 Differentiation Rules › The Product Rule')).toBe(true);
    // Het bewijs van de productregel: van de limietdefinitie tot de regel zelf in één fragment.
    const proof = chunks.find((c) => c.text.includes('By applying the limit definition'));
    expect(proof.text).toContain('we arrive at the product rule');
  });
  it('geeft de pagina\'s door', () => {
    const chunks = chunkMarkdown(fixture);
    expect(chunks[0].metadata.pageStart).toBe(1);
    expect(chunks.at(-1).metadata.pageEnd).toBe(2);
    expect(chunks.every((c) => c.metadata.pageStart <= c.metadata.pageEnd)).toBe(true);
  });
  it('alle tekst komt in een fragment terecht', () => {
    const all = chunkMarkdown(fixture).map((c) => c.text).join('\n');
    for (const b of markdownBlocks(fixture)) expect(all).toContain(b.text);
  });
  it('een te lang stuk wordt op een blokgrens geknipt en elk deel kent zijn kopjes', () => {
    const md = `# H\n\n## Sectie\n\n${Array.from({ length: 30 }, (_, i) => `Stap ${i}: ${'woord '.repeat(40)}\n\n$$\nx_${i} = ${i}\n$$`).join('\n\n')}`;
    const chunks = chunkMarkdown(md, { maxTokens: 400 });
    expect(chunks.length).toBeGreaterThan(3);
    for (const c of chunks) {
      expect(estimateTokens(c.text)).toBeLessThan(400 + 40);
      expect(c.text.startsWith('H › Sectie') || c.text.startsWith('# H\n\n## Sectie')).toBe(true);
      expect(dollars(c.text) % 2).toBe(0);
    }
  });
  it('een lange alinea zonder formules wordt op zinnen geknipt', () => {
    const chunks = chunkMarkdown(`Lange tekst. ${'Een zin met woorden. '.repeat(400)}`, { maxTokens: 300 });
    expect(chunks.length).toBeGreaterThan(5);
  });
});
