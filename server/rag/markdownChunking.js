// Markdown in fragmenten knippen langs de kopjes (2026-12-21).
//
// Voor Markdown-bestanden en overgetypte pdf's (pageTranscription.js). Anders dan
// chunkPlainText knipt dit nooit midden in een formule ($$…$$) of codeblok, en
// blijft een stuk onder één kopje (een voorbeeld met zijn uitwerking, een stelling
// met bewijs) zoveel mogelijk één fragment: een afleiding is alleen bruikbaar als
// hij heel is. Elk fragment begint met de kopjes waar het onder valt, zodat ook
// een fragment dat midden in een paragraaf begint zijn context houdt.
//
// Paginamarkeringen `<!-- page N -->` (op een eigen regel) geven de pagina's door
// aan metadata.pageStart/pageEnd.

const PAGE_MARK_RE = /^<!--\s*page\s+(\d+)\s*-->$/i;
const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*\s*$/;

/** Ruwe schatting: LaTeX heeft weinig spaties, dus tellen per teken en niet per woord. */
export const estimateTokens = (text) => Math.ceil(String(text || '').length / 4);

/**
 * Blokken van de tekst: kopjes, formuleblokken, codeblokken en alinea's, elk met
 * de pagina waarop het begint.
 */
export function markdownBlocks(markdown) {
  const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let page = null;
  let para = [];
  let paraPage = null;
  const flush = () => {
    const text = para.join('\n').trim();
    if (text) blocks.push({ type: 'text', text, page: paraPage });
    para = [];
    paraPage = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    const mark = trimmed.match(PAGE_MARK_RE);
    if (mark) {
      flush();
      page = Number(mark[1]);
      continue;
    }
    const fence = trimmed.startsWith('$$') ? '$$' : trimmed.startsWith('```') ? '```' : null;
    // Een blok dat op dezelfde regel sluit ($$ x $$) staat al compleet.
    const closedOnSameLine = fence && trimmed.length > fence.length && trimmed.endsWith(fence) && trimmed !== fence;
    if (fence) {
      flush();
      const body = [line];
      const startPage = page;
      if (!closedOnSameLine) {
        while (i + 1 < lines.length) {
          i += 1;
          const inner = lines[i];
          const innerMark = inner.trim().match(PAGE_MARK_RE);
          // Een paginagrens midden in een formule: de formule blijft heel, de pagina telt vanaf hier.
          if (innerMark) { page = Number(innerMark[1]); continue; }
          body.push(inner);
          if (inner.trim().endsWith(fence)) break;
        }
      }
      blocks.push({ type: fence === '$$' ? 'math' : 'code', text: body.join('\n').trim(), page: startPage, endPage: page });
      continue;
    }
    const heading = trimmed.match(HEADING_RE);
    if (heading) {
      flush();
      blocks.push({ type: 'heading', level: heading[1].length, text: heading[2].trim(), page });
      continue;
    }
    if (!trimmed) { flush(); continue; }
    if (!para.length) paraPage = page;
    para.push(line);
  }
  flush();
  return blocks;
}

/**
 * Knip Markdown in fragmenten: [{ text, metadata: { section, pageStart?, pageEnd? } }].
 * targetTokens: kleine stukken onder opeenvolgende kopjes worden tot hier samengevoegd.
 * maxTokens: tot hier blijft een stuk onder één kopje heel; daarboven wordt het
 * op een blokgrens geknipt (nooit in een formule) en krijgt elk deel de kopjes mee.
 */
export function chunkMarkdown(markdown, { targetTokens = 450, maxTokens = 1600 } = {}) {
  const chunks = [];
  const path = []; // [{ level, text }]
  let current = null;
  const pathText = () => path.map((h) => h.text).join(' › ');

  const start = (prefix) => {
    current = { parts: [], tokens: 0, prefix, section: pathText(), pageStart: null, pageEnd: null };
  };
  const finish = () => {
    if (current && current.parts.some((p) => p.type !== 'heading')) {
      const body = current.parts.map((p) => (p.type === 'heading' ? `${'#'.repeat(p.level)} ${p.text}` : p.text)).join('\n\n');
      const metadata = { section: current.section };
      if (current.pageStart != null) {
        metadata.pageStart = current.pageStart;
        metadata.pageEnd = current.pageEnd;
      }
      chunks.push({ text: current.prefix ? `${current.prefix}\n\n${body}` : body, metadata });
    }
    current = null;
  };
  const add = (block) => {
    current.parts.push(block);
    current.tokens += estimateTokens(block.text);
    if (block.page != null) {
      if (current.pageStart == null) current.pageStart = block.page;
      current.pageEnd = Math.max(current.pageEnd ?? block.page, block.endPage ?? block.page);
    }
  };

  for (const block of markdownBlocks(markdown).flatMap((b) => splitLongText(b, maxTokens))) {
    if (block.type === 'heading') {
      while (path.length && path[path.length - 1].level >= block.level) path.pop();
      const parent = pathText();
      path.push({ level: block.level, text: block.text });
      // Een nieuw kopje begint een nieuw fragment, tenzij het lopende nog te klein
      // is om op zichzelf te staan: dan schuift dit kopje erbij.
      if (current && current.tokens >= targetTokens / 3) finish();
      if (!current) start(parent);
      current.section = pathText();
      add(block);
      continue;
    }
    if (current && current.tokens + estimateTokens(block.text) > maxTokens && current.parts.some((p) => p.type !== 'heading')) finish();
    if (!current) start(pathText());
    add(block);
  }
  finish();
  return chunks;
}

/** Een alinea die op zichzelf al te lang is, knippen op zinnen. Formules en code blijven heel. */
function splitLongText(block, maxTokens) {
  if (block.type !== 'text' || estimateTokens(block.text) <= maxTokens) return [block];
  const out = [];
  let buf = '';
  for (const sentence of block.text.split(/(?<=[.!?])\s+/)) {
    if (buf && estimateTokens(`${buf} ${sentence}`) > maxTokens) { out.push(buf); buf = sentence; } else { buf = buf ? `${buf} ${sentence}` : sentence; }
  }
  if (buf) out.push(buf);
  return out.map((text) => ({ ...block, text }));
}
