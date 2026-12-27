import { describe, expect, it } from 'vitest';
import { fence, htmlToNotionMarkdown, splitMarkdown } from '../src/lib/markdown';

const BASE = 'https://example.com/posts/one';
const convert = (html: string) => htmlToNotionMarkdown(html, BASE);
const lines = (...parts: string[]) => parts.join('\n');
const blocks = (...parts: string[]) => parts.join('\n\n');

/** [name, html, expected markdown] */
type Case = [string, string, string];

function table(title: string, cases: Case[]): void {
  describe(title, () => {
    it.each(cases)('%s', (_name, html, expected) => expect(convert(html)).toBe(expected));
  });
}

table('headings and paragraphs', [
  [
    'double breaks separate paragraphs, even inside spans',
    '<div><font>a<br> <br>b<span>c<br><br><br>d</span><br>e</font></div>',
    blocks('a', 'bc', 'd<br />e'),
  ],
  ['levels, h5/h6 capped', '<h1>a</h1><h5>b</h5><h6>c</h6>', blocks('# a', '#### b', '#### c')],
  ['empty heading', '<h2> <span></span> </h2><p>x</p>', 'x'],
  ['heading with breaks and blocks', '<h2><div>A<br>B</div></h2>', '## A B'],
  ['heading closing marker', '<h2>Issue #</h2>', '## Issue \\#'],
  ['hard breaks trimmed', '<p><br> a<br>\n b <br></p>', 'a<br />b'],
  ['whitespace and nbsp', '<p>  a \n <span> b </span>\u00a0\u00a0c\u200b </p>', 'a b c'],
  ['loose text around blocks', '<div>a<div>b</div>c</div>', blocks('a', 'b', 'c')],
  ['block inside inline wrapper', '<b><p>a</p><p>b</p></b>', blocks('a', 'b')],
  ['unknown inline element', '<p>a <x-foo>b</x-foo></p>', 'a b'],
  ['unknown block element', '<x-card><p>a</p></x-card>', 'a'],
  ['rule', '<p>a</p><hr><p>b</p>', blocks('a', '---', 'b')],
  ['nothing', '<div> <script>x()</script><p>&nbsp;</p></div>', ''],
  [
    'dropped elements',
    '<p>a<style>p{}</style><button>b</button><svg><text>c</text></svg><span hidden>d</span>' +
      '<span style="display: none">e</span><noscript>f</noscript><select><option>g</option></select></p>',
    'a',
  ],
]);

table('inline', [
  [
    'formats',
    '<p><strong>a</strong> <em>b</em> <del>c</del> <ins>d</ins></p>',
    '<b>a</b> <i>b</i> <s>c</s> <u>d</u>',
  ],
  ['edge spaces move outside', '<p>a<b> b </b>c</p>', 'a <b>b</b> c'],
  [
    'no empty or nested tags',
    '<p><b></b><i> </i><b><strong>x</strong><i><b>y</b></i></b></p>',
    '<b>x<i>y</i></b>',
  ],
  ['mark', '<p><mark>a</mark></p>', '<span color="yellow_bg">a</span>'],
  [
    'code',
    '<p><code>a_b  *c*</code> <kbd>a`b</kbd> <samp>`x`</samp></p>',
    '`a_b *c*` ``a`b`` `` `x` ``',
  ],
  ['adjacent code', '<p><code>a</code><code>b</code></p>', '`a` `b`'],
  [
    'sup and sub',
    '<p>x<sup>2</sup> H<sub>2</sub>O 4<sup>th</sup> a<sup>Q?</sup></p>',
    'x² H₂O 4ᵗʰ aQ?',
  ],
  [
    'link',
    '<p><a href="/a_(b)?q=<x> y">t [1]</a></p>',
    '[t \\[1\\]](https://example.com/a_%28b%29?q=%3Cx%3E%20y)',
  ],
  ['mailto', '<p><a href="mailto:a@example.com">mail</a></p>', '[mail](mailto:a@example.com)'],
  [
    'unlinkable',
    '<p><a href="javascript:alert(1)">a</a> <a href="#s">b</a> <a href="/posts/one#s">c</a></p>',
    'a b c',
  ],
  ['other page fragment', '<p><a href="two#s">a</a></p>', '[a](https://example.com/posts/two#s)'],
  ['empty link', '<p>a <a href="/x"> </a>b</p>', 'a b'],
  ['link around blocks', '<a href="/x"><h3>T</h3><p>d</p></a>', blocks('### T', 'd')],
  ['bang before link', '<p>Wow!<a href="/x">a</a></p>', 'Wow\\![a](https://example.com/x)'],
  [
    'math',
    '<p>a <math data-latex="x_1 < 2"></math> b</p><math display="block" data-latex="\\sum_i\n\ni"></math>',
    blocks('a $x_1 < 2$ b', lines('$$', '\\sum_i', 'i', '$$')),
  ],
  [
    'math splits a paragraph',
    '<p>a<math display="block" data-latex="y"></math>b</p>',
    blocks('a', '$$\ny\n$$', 'b'),
  ],
  ['math without latex', '<p><math>a*b</math></p>', 'a\\*b'],
  [
    'mathml only, with its bare text as data-latex',
    '<p><math data-latex="x2"><msup><mi>x</mi><mn>2</mn></msup></math></p>',
    '$x^{2}$',
  ],
  [
    'katex selection',
    '<p><span class="katex"><math><semantics><mi>x</mi><annotation encoding="application/x-tex">x^2</annotation></semantics></math><span aria-hidden="true">x2</span></span></p>',
    '$x^2$',
  ],
]);

table('escaping', [
  ['punctuation', '<p>\\ * _ ` ~ $ [ ] &lt;b> |</p>', '\\\\ \\* \\_ \\` \\~ \\$ \\[ \\] \\<b> \\|'],
  ['dollars', '<p>$5 and $10</p>', '\\$5 and \\$10'],
  ['entities', '<p>&amp;amp; &amp;#12; R&amp;D a &amp; b</p>', '&amp;amp; &amp;#12; R&D a & b'],
  ['shortcodes', '<p>:smile: at 12:00:30 in std::a::b</p>', '\\:smile: at 12:00:30 in std::a::b'],
  ['underscores', '<p>https://a.b/c_d _e_</p>', 'https://a.b/c_d \\_e\\_'],
  ['heading start', '<p># a</p><p>> b</p>', blocks('\\# a', '\\> b')],
  [
    'list start',
    '<p>- a</p><p>+ b</p><p>1. c</p><p>2) d</p>',
    blocks('\\- a', '\\+ b', '1\\. c', '2\\) d'),
  ],
  ['rule start', '<p>---</p><p>===</p><p>- - -</p>', blocks('\\---', '\\===', '\\- - -')],
  ['not block starts', '<p>-5 and 1.5 and +1</p>', '-5 and 1.5 and +1'],
  [
    'inside items and quotes',
    '<ul><li># a</li></ul><blockquote>- b</blockquote>',
    blocks('- \\# a', '> \\- b'),
  ],
]);

table('lists', [
  [
    'nesting by marker width',
    '<ul><li>a<ol start="9"><li>b<ul><li>c</li></ul></li><li>d<ul><li>e</li></ul></li></ol></li></ul>',
    lines('- a', '  9. b', '     - c', '  10. d', '      - e'),
  ],
  [
    'checkboxes',
    '<ul><li><input type="checkbox" checked> a</li><li><p><input type="checkbox">b</p></li></ul>',
    lines('- [x] a', '- [ ] b'),
  ],
  ['paragraphs in an item', '<ul><li><p>a</p><p>b</p></li></ul>', '- a<br />b'],
  [
    'code splits and numbering resumes',
    '<ol start="3"><li>a<pre>x</pre></li><li>b</li></ol>',
    blocks('3. a', '```\nx\n```', '4. b'),
  ],
  [
    'split inside a nested list',
    '<ul><li>a<ul><li>b<table><tr><td>1</td><td>2</td></tr></table></li><li>c<ul><li>d</li></ul></li></ul></li></ul>',
    blocks(lines('- a', '  - b'), lines('|  |  |', '| --- | --- |', '| 1 | 2 |'), lines('- c', '  - d')),
  ],
  [
    'image and trailing text',
    '<ul><li>a<img src="/i.png">b</li><li><blockquote>q</blockquote>after</li><li>z</li></ul>',
    blocks('- a b', '![](https://example.com/i.png)', '> q', 'after', '- z'),
  ],
  ['list without li for nesting', '<ul><li>a</li><ul><li>b</li></ul></ul>', lines('- a', '  - b')],
  ['orphan items from a selection', '<li>a</li><li>b</li>', lines('- a', '- b')],
]);

table('quotes and callouts', [
  ['joined paragraphs', '<blockquote><p>a</p><p>b</p></blockquote>', '> a<br />b'],
  [
    'split by non-text',
    '<blockquote><p>a</p><ul><li>b</li></ul><blockquote>c</blockquote><p>d</p></blockquote>',
    blocks('> a', '- b', '> c', '> d'),
  ],
  [
    'callout',
    '<div data-callout="note" class="callout"><div class="callout-title"><div class="callout-title-inner">Note</div></div><div class="callout-content"><p>Body</p></div></div>',
    '> <b>Note</b><br />Body',
  ],
]);

table('code blocks', [
  [
    'language and literal text',
    '<pre><code class="hl language-py">a = "*"\n\n  b</code></pre>',
    '```py\na = "*"\n\n  b\n```',
  ],
  ['data-lang and br', '<pre data-lang="sh">a<br>b\n</pre>', '```sh\na\nb\n```'],
  ['line elements', '<pre><div>a</div><div>b</div><button>Copy</button></pre>', '```\na\nb\n```'],
  ['backticks', '<pre>```\nx\n```</pre>', '````\n```\nx\n```\n````'],
  ['empty', '<pre> </pre>', ''],
]);

table('tables', [
  [
    'header, padding, pipes, colspan and breaks',
    '<table><caption>Cap</caption><tr><th>a|b</th><th><code>c|d</code></th><th>e</th></tr>' +
      '<tr><td colspan="2"><p>f</p><p>g<br>h</p></td></tr></table>',
    blocks('Cap', lines('| a\\|b | `c\\|d` | e |', '| --- | --- | --- |', '| f<br />g<br />h |  |  |')),
  ],
  [
    'blocks and images in cells',
    '<table><tr><td><ul><li>a</li><li>b</li></ul></td><td><img src="/i.png" alt="pic"><pre>x\ny</pre></td></tr></table>',
    lines('|  |  |', '| --- | --- |', '| a<br />b | [pic](https://example.com/i.png)`x y` |'),
  ],
  ['layout table', '<table><tr><td><h2>T</h2><p>x</p></td></tr></table>', blocks('## T', 'x')],
]);

const image = (name: string, caption = '') => `![${caption}](https://example.com/${name})`;

table('images and media', [
  [
    'hoisted from paragraph',
    '<p>a <img src="/i.png" alt="x]"> b</p>',
    blocks('a b', image('i.png', 'x\\]')),
  ],
  ['hoisted from link', '<p><a href="/x"><img src="/i.png"></a></p>', image('i.png')],
  ['hoisted from heading', '<h2>T<img src="/i.png"></h2>', blocks('## T', image('i.png'))],
  [
    'figure caption',
    '<figure><a href="/x"><img src="/i.png" alt="alt"></a><figcaption>The <b>cap</b></figcaption></figure>',
    image('i.png', 'The cap'),
  ],
  [
    'figure without image',
    '<figure><pre>x</pre><figcaption>cap</figcaption></figure>',
    blocks('```\nx\n```', 'cap'),
  ],
  [
    'unusable sources',
    '<p>a<img src="data:image/png;base64,AA"><img src="blob:x"><img><img src="ftp://h/i"></p>',
    'a',
  ],
  ['parens in source', '<img src="/i (1).png">', image('i%20%281%29.png')],
  [
    'srcset for a placeholder',
    '<img src="data:image/gif;base64,AA" srcset="/w_1,c/s.png 100w, /w_2,c/l.png 800w">',
    image('w_2,c/l.png'),
  ],
  ['lazy data-src', '<img data-src="/i.png">', image('i.png')],
  [
    'video and audio',
    '<p>a<video src="/v.mp4?a=1&amp;b=2"></video><audio><source src="/a.mp3"></audio><video src="blob:x">no</video></p>',
    blocks('a', '<video source="https://example.com/v.mp4?a=1&amp;b=2" />', '<audio source="https://example.com/a.mp3" />'),
  ],
  [
    'players',
    '<iframe src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0"></iframe>' +
      '<iframe src="https://player.vimeo.com/video/123?h=ab"></iframe>' +
      '<iframe src="https://www.youtube.com/embed/videoseries?list=1"></iframe>' +
      '<iframe src="about:blank"></iframe>',
    blocks(
      '<video source="https://www.youtube.com/watch?v=dQw4w9WgXcQ" />',
      '<video source="https://vimeo.com/123/ab" />',
      '<embed source="https://www.youtube.com/embed/videoseries?list=1" />',
    ),
  ],
]);

table('footnotes', [
  [
    'references and section',
    '<p>a<sup id="fnref:1"><a href="#fn:1">1</a></sup></p><div id="footnotes"><ol><li id="fn:1"><p>Note. ' +
      '<a href="https://example.com/posts/one#fnref:1" class="footnote-backref">↩</a></p></li></ol></div>',
    blocks('a\\[1\\]', '---', '1. Note.'),
  ],
]);

/** Messy inputs that try to produce structures Notion rejects. */
const MESSY = [
  '<p>a<a href="/x">b<img src="/i.png">c</a><em><img src="/j.png"></em>!<img src="/k.png"></p>',
  '<ul><li><p>a</p><p></p><p>b<br><br>c</p><figure><img src="/i.png"></figure><h3>h</h3></li></ul>',
  '<blockquote><br><br><p>a<br><br>b</p><p> </p><img src="/i.png"><table><tr><td></td></tr></table></blockquote>',
  '<table><tr><td><img src="/i.png"><iframe src="https://example.com/e"></iframe></td><td><hr>\n\n</td></tr></table>',
  '<span><div>a<span><p>b</p></span></div></span><h2><p><br></p><video src="/v.mp4"></video>t</h2>',
  '<p>&lt;div>x&lt;/div> &lt;br> <code>![i](u) <br> <p></p></code><pre>y</pre></p><a href="/x">\n\n<br></a>',
  '<ol><li><ol><li><ol><li><pre>x\n\ny</pre>t<img src="/i.png"></li></ol></li></ol></li></ol>',
];

describe('invariants', () => {
  it.each(MESSY)('%s', (html) => {
    const outside = convert(html).replace(/^(`{3,}|\$\$).*\n[\s\S]*?\n\1$/gm, 'FENCE');
    for (const line of outside.split('\n')) {
      const text = line.replace(/(`+) ?.*?\1/g, 'CODE');
      if (/(?<!\\)!\[/.test(text)) expect(text).toMatch(/^!\[[^\]]*\]\([^)\s]*\)$/);
      const tags = text.match(/(?<!\\)<[^>]*>/g) ?? [];
      for (const tag of tags) {
        expect(tag).toMatch(/^<(\/?[bisu]|br \/|span color="yellow_bg"|\/span|(video|audio|embed) source="[^"]*" \/)>$/);
      }
    }
    for (const block of outside.split('\n\n')) {
      expect(block).not.toBe('');
      expect(block.startsWith('\n') || block.endsWith('\n')).toBe(false);
    }
  });
});

describe('fence', () => {
  it('outgrows the longest backtick run', () => {
    expect(fence('a')).toBe('```\na\n```');
    expect(fence('a ```` b', 'md')).toBe('`````md\na ```` b\n`````');
  });
});

describe('splitMarkdown', () => {
  it('returns no chunks for nothing', () => expect(splitMarkdown('')).toEqual([]));

  it('splits only between blocks', () => {
    const code = '```\na\n\nb\n```';
    const math = '$$\nc\n\nd\n$$';
    expect(splitMarkdown(blocks('p', code, math, 'q'), 1)).toEqual(['p', code, math, 'q']);
  });

  it('packs up to the byte limit, counting UTF-8', () => {
    expect(splitMarkdown(blocks('éé', 'éé', 'a'), 10)).toEqual([blocks('éé', 'éé'), 'a']);
    expect(splitMarkdown(blocks('éé', 'éé'), 9)).toEqual(['éé', 'éé']);
  });

  it('counts each line of a list towards the block limit', () => {
    const list = lines('- a', '- b', '- c');
    expect(splitMarkdown(blocks('p', list, 'q'), 1000, 3)).toEqual(['p', list, 'q']);
    expect(splitMarkdown(blocks('p', list, 'q'), 1000, 4)).toEqual([blocks('p', list), 'q']);
  });

  it('tolerates an unclosed fence', () => {
    expect(splitMarkdown('p\n\n```\na\n\nb', 1)).toEqual(['p', '```\na\n\nb']);
  });

  it('does not take inline code for a fence', () => {
    expect(splitMarkdown(blocks('``` a`` ```', 'b'), 1)).toEqual(['``` a`` ```', 'b']);
  });

  it('round-trips', () => {
    for (const markdown of [convert(MESSY.join('')), 'a\n', 'a\n\n', 'a\n\n\n\nb', '\n\na']) {
      expect(splitMarkdown(markdown, 1).join('\n\n')).toBe(markdown);
    }
  });
});
