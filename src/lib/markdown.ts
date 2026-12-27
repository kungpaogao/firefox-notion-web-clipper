import { MathMLToLaTeX } from 'mathml-to-latex';

// Notion rejects the whole request when the structure is wrong (an image inside a line of text,
// say), so block and inline serialisation are kept apart: inline() only returns text, and anything
// that must stand alone travels as its own Piece.

interface Context {
  base: string;
  /** Images and players found in inline content, to be emitted after the containing block. */
  media: string[];
  /** Formatting and link elements already open. */
  open: readonly string[];
  inCell: boolean;
  /** Escaped figcaption of the surrounding figure, or ''. */
  caption: string;
}

interface Line {
  depth: number;
  marker: string;
  text: string;
}

/** `text` can still be merged into a list item or quote; `block` is final. */
type Piece = { text: string } | { block: string } | { line: Line };

const DROPPED = new Set(
  'script style noscript template button input select textarea svg head title'.split(' '),
);
const BLOCKS = (
  'address article aside blockquote body caption center dd details dialog dir div dl dt ' +
  'fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr li main menu nav ' +
  'ol p pre section summary table tbody td tfoot th thead tr ul'
).split(' ');
const BLOCK_SELECTOR = [...BLOCKS, 'math[display="block"]'].join(',');
const FORMATS: Record<string, string> = {
  b: 'b',
  strong: 'b',
  i: 'i',
  em: 'i',
  s: 's',
  del: 's',
  strike: 's',
  u: 'u',
  ins: 'u',
  mark: 'span',
};
const SUPERSCRIPT = pairs(
  '0123456789+-−=()abcdefghijklmnoprstuvwxyz',
  '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁻⁼⁽⁾ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖʳˢᵗᵘᵛʷˣʸᶻ',
);
const SUBSCRIPT = pairs('0123456789+-−=()aehijklmnoprstuvx', '₀₁₂₃₄₅₆₇₈₉₊₋₋₌₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ');
// Joiners (U+200C, U+200D) are left alone: emoji sequences and several scripts need them.
const ZERO_WIDTH = /[\u200B\u2060\uFEFF]/g;

/** Convert cleaned article HTML to Notion-flavored Markdown (markdown_version v2). */
export function htmlToNotionMarkdown(html: string, baseUrl: string): string {
  const { body } = new DOMParser().parseFromString(html, 'text/html');
  unwrapPlainInlines(body);
  const context = { base: baseUrl, media: [], open: [], inCell: false, caption: '' };
  return render(walk(body, context)).join('\n\n');
}

/**
 * Split Markdown into chunks no larger than `maxBytes` UTF-8 bytes / `maxBlocks` blocks, only at
 * blank lines between top-level blocks, never inside a fenced code block or a $$ block.
 * A single block larger than the limit becomes its own chunk. '' gives [].
 */
export function splitMarkdown(markdown: string, maxBytes = 150_000, maxBlocks = 800): string[] {
  if (!markdown) return [];
  const encoder = new TextEncoder();
  const chunks: string[] = [];
  let parts: string[] = [];
  let bytes = 0;
  let count = 0;
  for (const block of topLevelBlocks(markdown)) {
    const size = encoder.encode(block).length;
    const weight = /^(?:[-*+]|\d+[.)]) /.test(block) ? block.split('\n').length : 1;
    if (parts.length && (bytes + 2 + size > maxBytes || count + weight > maxBlocks)) {
      chunks.push(parts.join('\n\n'));
      parts = [];
      bytes = 0;
      count = 0;
    }
    bytes += (parts.length ? 2 : 0) + size;
    count += weight;
    parts.push(block);
  }
  chunks.push(parts.join('\n\n'));
  return chunks;
}

/** Wrap text in a fenced code block whose fence is longer than any backtick run inside it. */
export function fence(text: string, language = ''): string {
  const ticks = '`'.repeat(Math.max(3, longestBacktickRun(text) + 1));
  return `${ticks}${language}\n${text}\n${ticks}`;
}

function topLevelBlocks(markdown: string): string[] {
  const blocks: string[] = [];
  let lines: string[] = [];
  let closing: RegExp | null = null;
  const all = markdown.split('\n');
  for (const [index, line] of all.entries()) {
    if (closing) {
      lines.push(line);
      if (closing.test(line)) closing = null;
    } else if (line === '' && lines.length && index < all.length - 1) {
      blocks.push(lines.join('\n'));
      lines = [];
    } else {
      lines.push(line);
      closing = closingPattern(line);
    }
  }
  blocks.push(lines.join('\n'));
  return blocks;
}

/** What ends the code or equation block that `line` opens, if it opens one. */
function closingPattern(line: string): RegExp | null {
  if (line.trim() === '$$') return /^\s*\$\$\s*$/;
  const ticks = line.match(/^\s*(`{3,}(?=[^`]*$)|~{3,})/)?.[1];
  return ticks ? new RegExp(`^\\s*${ticks[0]}{${ticks.length},}\\s*$`) : null;
}

// Block serialisation

/** Spans carry no meaning here, but they would hide the `<br><br>` inside them from walk(). */
function unwrapPlainInlines(body: Element): void {
  for (const el of body.querySelectorAll('span, font')) {
    if (!isDropped(el)) el.replaceWith(...el.childNodes);
  }
}

function walk(parent: Node, context: Context): Piece[] {
  const pieces: Piece[] = [];
  let run = '';
  let media: string[] = [];
  const flush = () => {
    const text = finish(run);
    if (text) pieces.push({ text });
    pieces.push(...media.map((block) => ({ block })));
    run = '';
    media = [];
  };
  for (const child of parent.childNodes) {
    if (isElement(child) && !isDropped(child) && isBlock(child)) {
      flush();
      pieces.push(...block(child, context));
    } else if (child.nodeName === 'BR' && /\n\s*$/.test(run)) {
      // Two breaks in a row are how pages without <p> separate paragraphs.
      flush();
    } else {
      run = join(run, inline(child, { ...context, media }));
    }
  }
  flush();
  return pieces;
}

function block(el: Element, context: Context): Piece[] {
  const name = el.localName;
  if (/^h[1-6]$/.test(name)) return heading(el, Math.min(Number(name[1]), 4), context);
  if (el.matches('div[data-callout]')) return quote(walk(el, context));
  if (el.matches('div.callout-title')) return calloutTitle(el, context);
  if (el.id === 'footnotes') return footnotes(el, context);
  switch (name) {
    case 'pre':
      return codeBlock(el);
    case 'blockquote':
      return quote(walk(el, context));
    case 'ul':
    case 'ol':
    case 'menu':
      return list(el, context);
    case 'li':
      return listItem(el, '- ', context);
    case 'table':
      return table(el as HTMLTableElement, context);
    case 'figure':
      return figure(el, context);
    case 'figcaption':
      return context.caption ? [] : walk(el, context);
    case 'hr':
      return [{ block: '---' }];
    case 'math':
      return mathBlock(el);
    default:
      return walk(el, context);
  }
}

function render(pieces: Piece[]): string[] {
  const blocks: string[] = [];
  let lines: Line[] = [];
  const flush = () => {
    if (lines.length) blocks.push(renderList(lines));
    lines = [];
  };
  for (const piece of pieces) {
    if ('line' in piece) {
      lines.push(piece.line);
      continue;
    }
    flush();
    blocks.push('block' in piece ? piece.block : escapeLineStart(piece.text));
  }
  flush();
  return blocks;
}

/** Indentation comes from the ancestors present, so a list resumed after a split starts flush. */
function renderList(lines: Line[]): string {
  const parents: { depth: number; width: number }[] = [];
  return lines
    .map(({ depth, marker, text }) => {
      while (parents.length && parents[parents.length - 1]!.depth >= depth) parents.pop();
      const indent = parents.reduce((sum, parent) => sum + parent.width, 0);
      parents.push({ depth, width: marker.length });
      return ' '.repeat(indent) + marker + text;
    })
    .join('\n');
}

function heading(el: Element, level: number, context: Context): Piece[] {
  const media: string[] = [];
  const text = finish(oneLine(inlineChildren(el, { ...context, media })));
  const blocks = media.map((block) => ({ block }));
  if (!text) return blocks;
  // A trailing run of # would be read as the closing marker.
  return [{ block: `${'#'.repeat(level)} ${text.replace(/ (#+)$/, ' \\$1')}` }, ...blocks];
}

function list(el: Element, context: Context): Piece[] {
  const ordered = el.localName === 'ol';
  let number = Number.parseInt(el.getAttribute('start') ?? '', 10);
  if (Number.isNaN(number)) number = 1;
  return [...el.childNodes].flatMap((child) => {
    if (!isElement(child)) {
      const text = finish(inline(child, context));
      return text ? [{ text }] : [];
    }
    if (isDropped(child)) return [];
    if (child.matches('ul, ol')) return list(child, context).map(nest);
    return listItem(child, ordered ? `${number++}. ` : '- ', context);
  });
}

function nest(piece: Piece): Piece {
  return 'line' in piece ? { line: { ...piece.line, depth: piece.line.depth + 1 } } : piece;
}

/** Leading text becomes the item's line; everything after the first other piece follows it. */
function listItem(el: Element, marker: string, context: Context): Piece[] {
  const head: string[] = [];
  const rest: Piece[] = [];
  for (const piece of walk(el, context)) {
    if ('text' in piece && !rest.length) head.push(piece.text);
    else rest.push(nest(piece));
  }
  if (!head.length) return rest;
  const checkbox = [...el.querySelectorAll('input[type="checkbox"]')].find(
    (input) => input.closest('li') === el,
  );
  const box = checkbox ? (checkbox.hasAttribute('checked') ? '[x] ' : '[ ] ') : '';
  const text = box + escapeLineStart(head.join('<br />'));
  return [{ line: { depth: 0, marker: box ? '- ' : marker, text } }, ...rest];
}

/** Merge runs of text into `>` lines; any other piece splits the quote. */
function quote(pieces: Piece[]): Piece[] {
  const result: Piece[] = [];
  let texts: string[] = [];
  const flush = () => {
    if (texts.length) result.push({ block: `> ${escapeLineStart(texts.join('<br />'))}` });
    texts = [];
  };
  for (const piece of pieces) {
    if ('text' in piece) {
      texts.push(piece.text);
    } else {
      flush();
      result.push(piece);
    }
  }
  flush();
  return result;
}

function calloutTitle(el: Element, context: Context): Piece[] {
  const text = finish(oneLine(inlineChildren(el, { ...context, open: ['b'] })));
  return text ? [{ text: `<b>${text}</b>` }] : [];
}

function footnotes(el: Element, context: Context): Piece[] {
  const pieces = walk(el, context);
  // Defuddle's section may bring its own rule.
  const hasRule = pieces[0] && 'block' in pieces[0] && pieces[0].block === '---';
  return pieces.length && !hasRule ? [{ block: '---' }, ...pieces] : pieces;
}

function codeBlock(el: Element): Piece[] {
  const text = preText(el).replace(/\r\n?/g, '\n').replace(ZERO_WIDTH, '').replace(/\n+$/, '');
  if (!text.trim()) return [];
  const sources = [el, el.querySelector('code')];
  const language = sources
    .map(
      (source) =>
        source?.getAttribute('data-lang') ??
        source?.getAttribute('class')?.match(/(?:^|\s)language-(\S+)/)?.[1],
    )
    .find((value) => value && /^[\w+#.-]+$/.test(value));
  return [{ block: fence(text, language ?? '') }];
}

function preText(node: Node): string {
  if (!isElement(node)) return node.nodeType === Node.TEXT_NODE ? (node.textContent ?? '') : '';
  if (isDropped(node)) return '';
  if (node.localName === 'br') return '\n';
  const text = [...node.childNodes].map(preText).join('');
  // Some highlighters render one element per line with no newline characters.
  return node.matches('div, li, tr, p') && !text.endsWith('\n') ? `${text}\n` : text;
}

function mathBlock(el: Element): Piece[] {
  const latex = latexOf(el).replace(/\n\s*\n/g, '\n');
  if (latex) return [{ block: `$$\n${latex}\n$$` }];
  const text = finish(escapeText(clean(el.textContent)));
  return text ? [{ text }] : [];
}

function latexOf(el: Element): string {
  const annotation = el.querySelector('annotation[encoding="application/x-tex"]');
  const latex = (el.getAttribute('data-latex') ?? annotation?.textContent ?? '').trim();
  // When a page has MathML only, Defuddle fills data-latex with its bare text ("x2" for x²).
  const bare = (text: string) => text.replace(/\s+/g, '');
  if (!el.querySelector('mi, mn, mo') || (latex && bare(latex) !== bare(el.textContent))) {
    return latex;
  }
  try {
    return MathMLToLaTeX.convert(new XMLSerializer().serializeToString(el)).trim();
  } catch {
    return latex;
  }
}

function figure(el: Element, context: Context): Piece[] {
  const caption = el.querySelector('figcaption');
  const hasImage = [...el.querySelectorAll('img')].some((img) => imageUrl(img, context.base));
  if (!caption || !hasImage) return walk(el, context);
  return walk(el, { ...context, caption: escapeText(clean(caption.textContent).trim()) });
}

function table(el: HTMLTableElement, context: Context): Piece[] {
  const rows = [...el.rows];
  const cells = rows.flatMap((row) => [...row.cells]);
  const caption = el.caption ? walk(el.caption, context) : [];
  // A single cell is layout, not data.
  if (cells.length === 1) return [...caption, ...walk(cells[0]!, context)];

  const grid = rows.map((row) =>
    [...row.cells].flatMap((cell) => {
      const span = Math.min(cell.colSpan, 100);
      return [tableCell(cell, context), ...Array<string>(span - 1).fill('')];
    }),
  );
  if (!grid.some((row) => row.some(Boolean))) return caption;

  const width = Math.max(...grid.map((row) => row.length));
  const first = rows[0]!;
  const hasHeader =
    first.parentElement?.localName === 'thead' ||
    [...first.cells].every((cell) => cell.localName === 'th');
  const header = hasHeader ? grid.shift()! : [];
  const line = (row: string[]) =>
    `| ${Array.from({ length: width }, (_, i) => row[i] ?? '').join(' | ')} |`;
  const separator = line(Array<string>(width).fill('---'));
  return [...caption, { block: [line(header), separator, ...grid.map(line)].join('\n') }];
}

function tableCell(cell: Element, context: Context): string {
  const raw = inlineChildren(cell, { ...context, inCell: true });
  return finish(raw.replace(/\n[\n ]*/g, '\n').trim()).replace(
    // Pipes in code spans and equations are not escaped yet.
    /(?<!\\)((?:\\\\)*)\|/g,
    '$1\\|',
  );
}

// Inline serialisation. Line breaks are '\n' until finish().

function inline(node: Node, context: Context): string {
  if (node.nodeType === Node.TEXT_NODE) return escapeText(clean(node.textContent));
  if (!isElement(node) || isDropped(node)) return '';
  const name = node.localName;
  switch (name) {
    case 'br':
      return '\n';
    case 'img':
      return image(node, context);
    case 'video':
    case 'audio':
    case 'iframe':
      return player(node, context);
    case 'math':
      return inlineMath(node);
    case 'a':
      return link(node, context);
    case 'code':
    case 'kbd':
    case 'samp':
    case 'tt':
    case 'pre':
      return codeSpan(node.textContent);
    case 'sup':
      // Defuddle's footnote reference.
      if (node.id.startsWith('fnref:')) {
        return `\\[${escapeText(clean(node.textContent).trim())}\\]`;
      }
      return script(node, SUPERSCRIPT, context);
    case 'sub':
      return script(node, SUBSCRIPT, context);
  }
  const tag = FORMATS[name];
  if (tag && !context.open.includes(tag)) {
    const inner = inlineChildren(node, { ...context, open: [...context.open, tag] });
    const attributes = name === 'mark' ? ' color="yellow_bg"' : '';
    return surround(inner, `<${tag}${attributes}>`, `</${tag}>`);
  }
  const inner = inlineChildren(node, context);
  return isBlock(node) ? `\n${inner}\n` : inner;
}

function inlineChildren(el: Element, context: Context): string {
  return [...el.childNodes].reduce((text, child) => join(text, inline(child, context)), '');
}

/** Concatenate, keeping neighbours from fusing into different syntax. */
function join(before: string, after: string): string {
  // "!" followed by a link would be an image.
  if (before.endsWith('!') && after.startsWith('[')) return `${before.slice(0, -1)}\\!${after}`;
  // Two code spans or equations must not share delimiters.
  if (/(^|[^\\])[`$]$/.test(before) && after[0] === before.at(-1)) return `${before} ${after}`;
  return before + after;
}

/** Wrap the non-blank part of `inner`; blank content gets no wrapper at all. */
function surround(inner: string, open: string, close: string): string {
  const [, lead, text, trail] = inner.match(/^(\s*)([\s\S]*?)(\s*)$/)!;
  return text ? `${lead}${open}${text}${close}${trail}` : inner;
}

function finish(text: string): string {
  return text
    .replace(/ *\n */g, '\n')
    .replace(/ {2,}/g, ' ')
    .trim()
    .replace(/\n/g, '<br />');
}

function oneLine(text: string): string {
  return text.replace(/\n/g, ' ');
}

function link(el: Element, context: Context): string {
  if (context.open.includes('a')) return inlineChildren(el, context);
  const href = el.getAttribute('href')?.trim() ?? '';
  const inner = inlineChildren(el, { ...context, open: [...context.open, 'a'] });
  if (isBackReference(el, href)) return '';
  const url = href.startsWith('#') ? null : resolve(href, context.base, ['mailto:']);
  if (!url || isSamePage(url, context.base)) return inner;
  return surround(oneLine(inner), '[', `](${encodeUrl(url)})`);
}

function isBackReference(el: Element, href: string): boolean {
  return (
    el.classList.contains('footnote-backref') ||
    (href.includes('#') && /^[\s↩↑\uFE0E]*↩[\s↩↑\uFE0E]*$/.test(el.textContent))
  );
}

function isSamePage(url: URL, base: string): boolean {
  const page = (href: string) => href.split('#')[0];
  return url.href.includes('#') && page(url.href) === page(resolve(base, base)?.href ?? '');
}

function codeSpan(content: string): string {
  const text = clean(content);
  if (!text.trim()) return text;
  const ticks = '`'.repeat(longestBacktickRun(text) + 1);
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return `${ticks}${pad}${text}${pad}${ticks}`;
}

function inlineMath(el: Element): string {
  const latex = latexOf(el).replace(/\s+/g, ' ');
  return latex ? `$${latex}$` : escapeText(clean(el.textContent));
}

function script(el: Element, characters: Map<string, string>, context: Context): string {
  const text = el.textContent.trim();
  const mapped = [...text].map((character) => characters.get(character.toLowerCase()));
  if (el.children.length || !text || mapped.includes(undefined)) {
    return inlineChildren(el, context);
  }
  return mapped.join('');
}

function image(el: Element, context: Context): string {
  const url = imageUrl(el, context.base);
  if (!url) return '';
  const alt = escapeText(clean(el.getAttribute('alt')).trim());
  const markdown = `![${context.caption || alt}](${encodeUrl(url)})`;
  return standalone(markdown, alt || 'image', url, context);
}

/** Emit `markdown` as its own block; table cells cannot hold blocks, so they get a link. */
function standalone(markdown: string, label: string, url: URL, context: Context): string {
  if (!context.inCell) {
    context.media.push(markdown);
    return ' ';
  }
  return context.open.includes('a') ? label : `[${label}](${encodeUrl(url)})`;
}

function imageUrl(img: Element, base: string): URL | null {
  const src = img.getAttribute('src')?.trim();
  if (src && !src.startsWith('data:')) return resolve(src, base);
  const candidates = [
    largestCandidate(img.getAttribute('data-srcset') ?? img.getAttribute('srcset')),
    img.getAttribute('data-src'),
    img.getAttribute('data-lazy-src'),
    img.getAttribute('data-original'),
  ];
  return candidates.map((value) => resolve(value, base)).find(Boolean) ?? null;
}

function largestCandidate(srcset: string | null): string | null {
  // URLs may contain commas, so only a comma that ends a candidate separates them.
  const candidates = [...(srcset ?? '').matchAll(/(\S+)(?:\s+([\d.]+)[wx])?\s*(?:,|$)/g)];
  candidates.sort((a, b) => Number(b[2] ?? 1) - Number(a[2] ?? 1));
  return candidates[0]?.[1] ?? null;
}

function player(el: Element, context: Context): string {
  let tag = el.localName;
  const src =
    tag === 'iframe'
      ? el.getAttribute('src') || el.getAttribute('data-src')
      : el.getAttribute('src') || el.querySelector('source[src]')?.getAttribute('src');
  let url = resolve(src, context.base);
  if (!url) return '';
  if (tag === 'iframe') {
    const page = videoPage(url);
    tag = page ? 'video' : 'embed';
    url = page ?? url;
  }
  return standalone(`<${tag} source="${escapeXml(url.href)}" />`, tag, url, context);
}

/** The watch page for a YouTube or Vimeo player URL. */
function videoPage(url: URL): URL | null {
  const youtube =
    /^(www\.|m\.)?youtube(-nocookie)?\.com$/.test(url.hostname) &&
    url.pathname.match(/^\/embed\/(?!videoseries)([\w-]{11})$/);
  if (youtube) return new URL(`https://www.youtube.com/watch?v=${youtube[1]}`);
  const vimeo = url.hostname === 'player.vimeo.com' && url.pathname.match(/^\/video\/(\d+)$/);
  if (!vimeo) return null;
  // Unlisted videos need their hash.
  const hash = url.searchParams.get('h');
  return new URL(`https://vimeo.com/${vimeo[1]}${hash ? `/${encodeURIComponent(hash)}` : ''}`);
}

// Helpers

function isElement(node: Node): node is Element {
  return node.nodeType === Node.ELEMENT_NODE;
}

function isDropped(el: Element): boolean {
  return (
    DROPPED.has(el.localName) ||
    el.hasAttribute('hidden') ||
    el.getAttribute('aria-hidden') === 'true' ||
    /display\s*:\s*none|visibility\s*:\s*hidden/i.test(el.getAttribute('style') ?? '')
  );
}

/** Block elements, and anything wrapped around one. */
function isBlock(el: Element): boolean {
  return el.matches(BLOCK_SELECTOR) || el.querySelector(BLOCK_SELECTOR) !== null;
}

function clean(text: string | null): string {
  return (text ?? '').replace(ZERO_WIDTH, '').replace(/\s+/g, ' ');
}

// Markdown punctuation, `:emoji:` shortcodes, and `&` that would read as an entity. An underscore
// inside a word never starts emphasis, and escaping it would corrupt URLs written as text.
const SPECIAL = /[\\*`~$[\]<|]|(?<!\w)_|_(?!\w)|(?<![\w:]):(?=[a-z][\w+-]*:)|&(?=#?\w+;)/gi;

function escapeText(text: string): string {
  return text.replace(SPECIAL, (match) => (match === '&' ? '&amp;' : `\\${match}`));
}

/** Stop the start of a line from being read as a heading, quote, list or rule. */
function escapeLineStart(line: string): string {
  return line
    .replace(/^(?:#|>|\+(?=\s|$)|-(?=[\s-]|$)|=(?=={2}))/, '\\$&')
    .replace(/^(\d+)([.)])(?=\s|$)/, '$1\\$2');
}

function escapeXml(text: string): string {
  const entities: Record<string, string> = { '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot' };
  return text.replace(/[&<>"]/g, (character) => `&${entities[character]};`);
}

function resolve(value: string | null | undefined, base: string, extra: string[] = []): URL | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim(), base || undefined);
    return ['http:', 'https:', ...extra].includes(url.protocol) ? url : null;
  } catch {
    return null;
  }
}

function encodeUrl(url: URL): string {
  return url.href.replace(
    /[()<> |]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function longestBacktickRun(text: string): number {
  return Math.max(0, ...[...text.matchAll(/`+/g)].map((match) => match[0].length));
}

function pairs(from: string, to: string): Map<string, string> {
  const targets = [...to];
  return new Map([...from].map((character, i) => [character, targets[i]!]));
}
