import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { extractClip } from '../src/lib/extract';
import { htmlToNotionMarkdown } from '../src/lib/markdown';

const URL = 'https://example.com/posts/caching';

function page(html: string, url = URL): Document {
  return new JSDOM(html, { url }).window.document;
}

/** Select from the start of the first match of `from` to the end of the match of `to`. */
function select(doc: Document, from: string, to = from): Selection {
  const range = doc.createRange();
  range.setStart(doc.querySelector(from)!, 0);
  const end = doc.querySelector(to)!;
  range.setEnd(end, end.childNodes.length);
  const selection = doc.defaultView!.getSelection()!;
  selection.addRange(range);
  return selection;
}

describe('extractClip', () => {
  const article = readFileSync('test/fixtures/article.html', 'utf8');

  it('extracts an article that converts to Notion Markdown', async () => {
    const doc = page(article);
    const before = doc.documentElement.outerHTML;
    const clip = extractClip(doc, null);
    expect(doc.documentElement.outerHTML).toBe(before);
    expect(JSON.parse(JSON.stringify(clip))).toEqual(clip);
    expect(clip).toMatchObject({
      url: URL,
      title: 'Caching Without Tears',
      author: 'Sam Rivera',
      description: 'A practical tour of cache invalidation.',
      site: 'Example Engineering',
      domain: 'example.com',
      image: 'https://example.com/img/cover.png',
      published: '2026-03-14T09:00:00Z',
      selectionHtml: '',
    });
    expect(clip.wordCount).toBeGreaterThan(100);
    const markdown = htmlToNotionMarkdown(clip.contentHtml, clip.url);
    await expect(`${markdown}\n`).toMatchFileSnapshot('fixtures/article.md');
  });

  it('removes a text fragment and falls back to the url for the title', () => {
    const doc = page('<body><p>x</p></body>', 'https://example.com/a#:~:text=x');
    expect(extractClip(doc, null)).toMatchObject({
      url: 'https://example.com/a',
      title: 'https://example.com/a',
      image: '',
    });
    const anchored = page('<body></body>', 'https://example.com/a#part:~:text=x');
    expect(extractClip(anchored, null).url).toBe('https://example.com/a#part');
  });

  it('drops an image that is not http', () => {
    const doc = page('<head><meta property="og:image" content="data:image/png;base64,AA"></head>');
    expect(extractClip(doc, null).image).toBe('');
  });
});

describe('selectionHtml', () => {
  const html = (body: string, from: string, to?: string) => {
    const doc = page(`<body>${body}</body>`);
    return extractClip(doc, select(doc, from, to)).selectionHtml;
  };

  it('copies the selection', () => {
    expect(html('<p id="a">one <b>two</b></p><p id="b">three</p>', '#a', '#b')).toBe(
      '<p id="a">one <b>two</b></p><p id="b">three</p>',
    );
  });

  it('is empty without visible content', () => {
    expect(html('<p> </p>', 'p')).toBe('');
    const doc = page('<body><p>x</p></body>');
    expect(extractClip(doc, doc.defaultView!.getSelection()).selectionHtml).toBe('');
  });

  it('keeps a lone image', () => {
    expect(html('<p><img src="/i.png"></p>', 'p')).toBe('<img src="/i.png">');
  });

  it('keeps the list around selected items', () => {
    expect(html('<ol start="3"><li>a</li><li>b</li></ol>', 'ol')).toBe(
      '<ol start="3"><li>a</li><li>b</li></ol>',
    );
  });

  it('keeps the table around selected rows', () => {
    const table = '<table><tbody><tr><td>a</td><td>b</td></tr></tbody></table>';
    expect(html(table, 'tbody')).toBe(table);
  });

  it('keeps code preformatted', () => {
    expect(html('<pre><code class="language-js">a\n  b</code></pre>', 'code')).toBe(
      '<pre>a\n  b</pre>',
    );
  });

  it('serialises every range', () => {
    const doc = page('<body><p>a</p><p>b</p></body>');
    const ranges = [...doc.querySelectorAll('p')].map((p) => {
      const range = doc.createRange();
      range.selectNode(p);
      return range;
    });
    // jsdom allows one range; Firefox allows several.
    const selection = {
      isCollapsed: false,
      rangeCount: ranges.length,
      getRangeAt: (i: number) => ranges[i]!,
    } as Selection;
    expect(extractClip(doc, selection).selectionHtml).toBe('<p>a</p><p>b</p>');
  });
});
