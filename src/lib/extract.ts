import Defuddle from 'defuddle';
import type { Clip } from './types';

/** Extract a clip from a live document. Runs in the content script; must not modify the page. */
export function extractClip(doc: Document, selection: Selection | null): Clip {
  const url = doc.URL.replace(/:~:.*$/, '').replace(/#$/, '');
  // parse() with useAsync off never touches the network; parseAsync() can.
  const page = new Defuddle(doc, { url, useAsync: false }).parse();
  return {
    url,
    title: page.title || doc.title || url,
    author: page.author || '',
    description: page.description || '',
    site: page.site || '',
    domain: page.domain || '',
    image: httpUrl(page.image, doc.baseURI),
    published: page.published || '',
    wordCount: page.wordCount || 0,
    contentHtml: page.content || '',
    selectionHtml: selectionHtml(doc, selection),
  };
}

function httpUrl(value: string, base: string): string {
  if (!value) return '';
  try {
    const url = new URL(value, base);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

function selectionHtml(doc: Document, selection: Selection | null): string {
  if (!selection || selection.isCollapsed) return '';
  // An inert document, so copies of images and custom elements do not load or run.
  const container = doc.implementation.createHTMLDocument('').createElement('div');
  for (let i = 0; i < selection.rangeCount; i++) {
    container.append(copyRange(selection.getRangeAt(i), container.ownerDocument));
  }
  const empty = !container.textContent.trim() && !container.querySelector('img');
  return empty ? '' : container.innerHTML;
}

/**
 * cloneContents() omits the ancestors of a range, which loses the meaning of list items, table
 * rows and preformatted text. Put those back.
 */
function copyRange(range: Range, inert: Document): Node {
  let content: Node = inert.importNode(range.cloneContents(), true);
  const start = range.commonAncestorContainer;
  // Not `instanceof`: the node may come from another realm.
  let el = start.nodeType === 1 ? (start as Element) : start.parentElement;
  const wrap = (ancestor: Element) => {
    const copy = inert.importNode(ancestor, false);
    copy.append(content);
    content = copy;
  };
  const pre = el?.closest('pre');
  if (pre) {
    wrap(pre);
  } else {
    while (el?.matches('ul, ol, table, thead, tbody, tfoot, tr')) {
      wrap(el);
      el = el.parentElement;
    }
  }
  return content;
}
