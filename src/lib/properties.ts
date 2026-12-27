import type {
  Clip,
  ClipField,
  DataSource,
  FormValues,
  PropertyMapping,
  PropertyType,
} from './types';

export const CLIP_FIELD_LABELS: Record<ClipField, string> = {
  url: 'Page URL',
  author: 'Author',
  description: 'Description',
  site: 'Site name',
  domain: 'Domain',
  image: 'Lead image',
  published: 'Date published',
  clipped: 'Date clipped',
  wordCount: 'Word count',
};

const ALL_FIELDS = Object.keys(CLIP_FIELD_LABELS) as ClipField[];

const NAME_RULES: { field: ClipField; phrases: string[] }[] = [
  { field: 'published', phrases: ['publication date', 'date published'] },
  { field: 'clipped', phrases: ['date added'] },
  { field: 'wordCount', phrases: ['word count'] },
  { field: 'image', phrases: ['image', 'cover', 'thumbnail'] },
  { field: 'url', phrases: ['url', 'link', 'source', 'address'] },
  { field: 'author', phrases: ['author', 'authors', 'creator', 'writer', 'by'] },
  { field: 'description', phrases: ['description', 'summary', 'excerpt', 'abstract'] },
  { field: 'site', phrases: ['site', 'website', 'publisher', 'publication', 'source'] },
  { field: 'domain', phrases: ['domain'] },
  { field: 'published', phrases: ['published', 'publish'] },
  { field: 'clipped', phrases: ['clipped', 'created', 'added', 'saved', 'captured', 'date'] },
  { field: 'wordCount', phrases: ['words'] },
];

/** Clip fields that make sense for a property type. [] means it can only be filled by hand. */
export function fieldsForType(type: PropertyType): ClipField[] {
  switch (type) {
    case 'url':
      return ['url', 'image'];
    case 'date':
      return ['published', 'clipped'];
    case 'number':
      return ['wordCount'];
    case 'files':
      return ['image'];
    case 'rich_text':
      return [...ALL_FIELDS];
    case 'select':
    case 'multi_select':
      return ['author', 'site', 'domain'];
    default:
      return [];
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasPhrase(name: string, phrase: string): boolean {
  return new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(phrase)}(?:$|[^a-z0-9])`, 'i').test(name);
}

function fieldFromName(name: string, type: PropertyType): ClipField | undefined {
  const allowed = new Set(fieldsForType(type));
  for (const rule of NAME_RULES) {
    if (!allowed.has(rule.field)) continue;
    if (rule.phrases.some((phrase) => hasPhrase(name, phrase))) return rule.field;
  }
  return undefined;
}

/** Guess a mapping from property names and types. Never maps the title property. */
export function defaultMapping(source: DataSource): PropertyMapping {
  const mapping: PropertyMapping = {};
  const used = new Set<string>();

  for (const property of source.properties) {
    if (property.type === 'title') continue;
    const field = fieldFromName(property.name, property.type);
    if (!field) continue;
    const key = `${property.type}:${field}`;
    if (used.has(key)) continue;
    mapping[property.id] = field;
    used.add(key);
  }

  const urlMapped = source.properties.some(
    (property) => property.type === 'url' && mapping[property.id] === 'url',
  );
  if (!urlMapped) {
    const firstUrl = source.properties.find((property) => property.type === 'url');
    if (firstUrl) mapping[firstUrl.id] = 'url';
  }
  return mapping;
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function localDate(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function publishedDate(value: string): string {
  const leading = value.match(/^(\d{4}-\d{2}-\d{2})/);
  if (leading?.[1]) return leading[1];
  if (!value) return '';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? '' : localDate(parsed);
}

function matchOption(value: string, options: string[]): string {
  const found = options.find((option) => option.toLowerCase() === value.toLowerCase());
  return found ?? value;
}

function stripCommas(value: string): string {
  return value.replaceAll(',', '').trim();
}

function splitAuthors(value: string): string[] {
  return value
    .split(/,|\s+and\s+|&/i)
    .map(stripCommas)
    .filter((part) => part !== '');
}

function clipText(field: ClipField, clip: Clip, now: Date): string {
  switch (field) {
    case 'url':
      return clip.url;
    case 'author':
      return clip.author;
    case 'description':
      return clip.description;
    case 'site':
      return clip.site;
    case 'domain':
      return clip.domain;
    case 'image':
      return clip.image;
    case 'published':
      return clip.published;
    case 'clipped':
      return localDate(now);
    case 'wordCount':
      return String(clip.wordCount);
  }
}

function emptyValue(type: PropertyType): string | string[] | boolean {
  if (type === 'checkbox') return false;
  if (type === 'multi_select') return [];
  return '';
}

/** Initial popup values for every property of the source. The title property gets clip.title. */
export function initialValues(
  source: DataSource,
  mapping: PropertyMapping,
  clip: Clip,
  now: Date,
): FormValues {
  const values: FormValues = {};
  for (const property of source.properties) {
    if (property.type === 'title') {
      values[property.id] = clip.title;
      continue;
    }
    const field = mapping[property.id];
    if (!field) {
      values[property.id] = emptyValue(property.type);
      continue;
    }
    const raw = clipText(field, clip, now);
    if (property.type === 'date') {
      values[property.id] = field === 'clipped' ? localDate(now) : publishedDate(raw);
      continue;
    }
    if (property.type === 'multi_select') {
      const parts = field === 'author' ? splitAuthors(raw) : raw ? [stripCommas(raw)] : [];
      values[property.id] = parts.map((part) => matchOption(part, property.options));
      continue;
    }
    if (property.type === 'select' || property.type === 'status') {
      const cleaned = property.type === 'select' ? stripCommas(raw) : raw.trim();
      values[property.id] = cleaned ? matchOption(cleaned, property.options) : '';
      continue;
    }
    if (property.type === 'checkbox') {
      values[property.id] = false;
      continue;
    }
    values[property.id] = raw;
  }
  return values;
}

function splitRichText(text: string): { type: 'text'; text: { content: string } }[] {
  const parts: { type: 'text'; text: { content: string } }[] = [];
  let index = 0;
  while (index < text.length && parts.length < 100) {
    let end = Math.min(index + 2000, text.length);
    if (end < text.length) {
      const code = text.charCodeAt(end - 1);
      if (code >= 0xd800 && code <= 0xdbff) end -= 1;
    }
    parts.push({ type: 'text', text: { content: text.slice(index, end) } });
    index = end;
  }
  return parts;
}

function fileName(url: string): string {
  try {
    const segment = new URL(url).pathname.split('/').filter(Boolean).pop() ?? '';
    const name = decodeURIComponent(segment).slice(0, 100);
    return name || 'image';
  } catch {
    return 'image';
  }
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Build the Notion API `properties` object, keyed by property name, leaving out unset values. */
export function toNotionProperties(
  source: DataSource,
  values: FormValues,
): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  for (const property of source.properties) {
    const value = values[property.id];
    switch (property.type) {
      case 'title': {
        const title = asString(value) || 'Untitled';
        properties[property.name] = { title: splitRichText(title) };
        break;
      }
      case 'rich_text': {
        const text = asString(value);
        if (text) properties[property.name] = { rich_text: splitRichText(text) };
        break;
      }
      case 'url': {
        const url = asString(value);
        if (url) properties[property.name] = { url };
        break;
      }
      case 'email': {
        const email = asString(value);
        if (email) properties[property.name] = { email };
        break;
      }
      case 'phone_number': {
        const phone = asString(value);
        if (phone) properties[property.name] = { phone_number: phone };
        break;
      }
      case 'number': {
        const raw = asString(value);
        if (!raw) break;
        const number = Number(raw);
        if (Number.isFinite(number)) properties[property.name] = { number };
        break;
      }
      case 'checkbox': {
        if (value === true) properties[property.name] = { checkbox: true };
        break;
      }
      case 'date': {
        const start = asString(value);
        if (start) properties[property.name] = { date: { start } };
        break;
      }
      case 'select': {
        const name = asString(value);
        if (name) properties[property.name] = { select: { name } };
        break;
      }
      case 'status': {
        const name = asString(value);
        if (name) properties[property.name] = { status: { name } };
        break;
      }
      case 'multi_select': {
        const names = Array.isArray(value)
          ? value.map((item) => item.trim()).filter((item) => item !== '')
          : [];
        if (names.length > 0) {
          properties[property.name] = { multi_select: names.map((name) => ({ name })) };
        }
        break;
      }
      case 'files': {
        const url = asString(value);
        if (url) {
          properties[property.name] = {
            files: [{ type: 'external', name: fileName(url), external: { url } }],
          };
        }
        break;
      }
    }
  }
  return properties;
}
