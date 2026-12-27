import { describe, expect, it } from 'vitest';
import {
  defaultMapping,
  fieldsForType,
  initialValues,
  toNotionProperties,
} from '../src/lib/properties';
import type { Clip, DataSource, PropertySchema } from '../src/lib/types';

function prop(
  id: string,
  name: string,
  type: PropertySchema['type'],
  options: string[] = [],
): PropertySchema {
  return { id, name, type, options };
}

function source(properties: PropertySchema[]): DataSource {
  return { id: 'ds', name: 'Clips', icon: '', properties };
}

const clip: Clip = {
  url: 'https://example.com/a',
  title: 'Hello',
  author: 'Ada Lovelace, Alan Turing and Grace Hopper',
  description: 'A summary',
  site: 'Example',
  domain: 'example.com',
  image: 'https://cdn.example.com/photos/cover.jpg',
  published: '2024-03-15T23:00:00Z',
  wordCount: 42,
  contentHtml: '',
  selectionHtml: '',
};

describe('fieldsForType', () => {
  it('returns the clip fields each property type can take', () => {
    expect(fieldsForType('url')).toEqual(['url', 'image']);
    expect(fieldsForType('date')).toEqual(['published', 'clipped']);
    expect(fieldsForType('number')).toEqual(['wordCount']);
    expect(fieldsForType('files')).toEqual(['image']);
    expect(fieldsForType('rich_text')).toEqual([
      'url',
      'author',
      'description',
      'site',
      'domain',
      'image',
      'published',
      'clipped',
      'wordCount',
    ]);
    expect(fieldsForType('select')).toEqual(['author', 'site', 'domain']);
    expect(fieldsForType('multi_select')).toEqual(['author', 'site', 'domain']);
    expect(fieldsForType('title')).toEqual([]);
    expect(fieldsForType('status')).toEqual([]);
    expect(fieldsForType('checkbox')).toEqual([]);
  });
});

describe('defaultMapping', () => {
  it('matches whole words, respects type, and never maps the title', () => {
    const mapping = defaultMapping(
      source([
        prop('t', 'Name', 'title'),
        prop('u', 'Page URL', 'url'),
        prop('a', 'Authors', 'rich_text'),
        prop('d', 'Summary', 'rich_text'),
        prop('s', 'Publication', 'select'),
        prop('p', 'Publication date', 'date'),
        prop('c', 'Date added', 'date'),
        prop('i', 'Cover', 'files'),
        prop('w', 'Word count', 'number'),
        prop('x', 'Nearby', 'rich_text'),
      ]),
    );
    expect(mapping).toEqual({
      u: 'url',
      a: 'author',
      d: 'description',
      s: 'site',
      p: 'published',
      c: 'clipped',
      i: 'image',
      w: 'wordCount',
    });
  });

  it('treats source and website as url on url properties, and falls back to the first url property', () => {
    expect(
      defaultMapping(source([prop('t', 'Name', 'title'), prop('u', 'Source', 'url')])),
    ).toEqual({ u: 'url' });
    expect(
      defaultMapping(source([prop('t', 'Name', 'title'), prop('u', 'Website', 'url')])),
    ).toEqual({ u: 'url' });
    expect(
      defaultMapping(
        source([prop('t', 'Name', 'title'), prop('u1', 'Homepage', 'url'), prop('u2', 'Alt', 'url')]),
      ),
    ).toEqual({ u1: 'url' });
  });

  it('prefers image over url for a property such as "Cover URL"', () => {
    const mapping = defaultMapping(
      source([
        prop('t', 'Name', 'title'),
        prop('c', 'Cover URL', 'url'),
        prop('u', 'Link', 'url'),
      ]),
    );
    expect(mapping).toEqual({ c: 'image', u: 'url' });
  });

  it('does not map one field to two properties of the same type', () => {
    const mapping = defaultMapping(
      source([
        prop('t', 'Name', 'title'),
        prop('a1', 'Author', 'rich_text'),
        prop('a2', 'Writer', 'rich_text'),
        prop('a3', 'Author', 'select'),
      ]),
    );
    expect(mapping).toEqual({ a1: 'author', a3: 'author' });
  });
});

describe('initialValues', () => {
  const schema = source([
    prop('t', 'Name', 'title'),
    prop('a', 'Author', 'multi_select', ['Ada Lovelace']),
    prop('s', 'Site', 'select', ['Example']),
    prop('p', 'Published', 'date'),
    prop('c', 'Clipped', 'date'),
    prop('k', 'Done', 'checkbox'),
    prop('n', 'Notes', 'rich_text'),
  ]);

  it('fills every property, using local dates and existing option names', () => {
    const now = new Date(2026, 11, 25, 23, 30);
    const values = initialValues(
      schema,
      { a: 'author', s: 'site', p: 'published', c: 'clipped' },
      clip,
      now,
    );
    expect(values).toEqual({
      t: 'Hello',
      a: ['Ada Lovelace', 'Alan Turing', 'Grace Hopper'],
      s: 'Example',
      p: '2024-03-15',
      c: '2026-12-25',
      k: false,
      n: '',
    });
  });

  it('parses a published date without a leading ISO day, and strips commas from select values', () => {
    const values = initialValues(
      source([prop('t', 'Name', 'title'), prop('s', 'Site', 'select'), prop('p', 'Published', 'date')]),
      { s: 'site', p: 'published' },
      { ...clip, site: 'The Verge, Media', published: 'March 15, 2024 12:00:00' },
      new Date(2026, 0, 1),
    );
    expect(values.s).toBe('The Verge Media');
    expect(values.p).toBe('2024-03-15');
  });
});

describe('toNotionProperties', () => {
  it('keys by name, omits unset values, and always writes a title', () => {
    const schema = source([
      prop('t', 'Name', 'title'),
      prop('u', 'URL', 'url'),
      prop('n', 'Notes', 'rich_text'),
      prop('k', 'Done', 'checkbox'),
      prop('w', 'Words', 'number'),
      prop('d', 'When', 'date'),
      prop('s', 'Site', 'select'),
      prop('m', 'Authors', 'multi_select'),
      prop('f', 'Cover', 'files'),
      prop('st', 'State', 'status'),
    ]);
    expect(
      toNotionProperties(schema, {
        t: '  ',
        u: ' https://example.com ',
        n: '',
        k: false,
        w: 'nope',
        d: '',
        s: '',
        m: [],
        f: '',
        st: '',
      }),
    ).toEqual({
      Name: { title: [{ type: 'text', text: { content: 'Untitled' } }] },
      URL: { url: 'https://example.com' },
    });

    expect(
      toNotionProperties(schema, {
        t: 'Hello',
        k: true,
        w: '42',
        d: '2026-12-25',
        s: 'Example',
        m: ['Ada'],
        f: 'https://cdn.example.com/photos/cover.jpg',
        st: 'Todo',
        n: 'Hi',
      }),
    ).toMatchObject({
      Done: { checkbox: true },
      Words: { number: 42 },
      When: { date: { start: '2026-12-25' } },
      Site: { select: { name: 'Example' } },
      Authors: { multi_select: [{ name: 'Ada' }] },
      Cover: {
        files: [
          {
            type: 'external',
            name: 'cover.jpg',
            external: { url: 'https://cdn.example.com/photos/cover.jpg' },
          },
        ],
      },
      State: { status: { name: 'Todo' } },
    });
  });

  it('splits rich text at 2000 characters without cutting a surrogate pair, max 100 parts', () => {
    const emoji = '😀';
    const text = `${'a'.repeat(1999)}${emoji}${'b'.repeat(10)}`;
    const result = toNotionProperties(source([prop('t', 'Name', 'title')]), { t: text });
    const title = (result.Name as { title: { text: { content: string } }[] }).title;
    expect(title[0]?.text.content).toBe('a'.repeat(1999));
    expect(title[1]?.text.content.startsWith(emoji)).toBe(true);

    const huge = 'x'.repeat(2000 * 101);
    const clipped = toNotionProperties(source([prop('t', 'Name', 'title')]), { t: huge });
    expect((clipped.Name as { title: unknown[] }).title).toHaveLength(100);
  });
});
