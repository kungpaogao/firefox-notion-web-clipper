/** What the content script extracts from the page. Plain JSON: it crosses an executeScript boundary. */
export interface Clip {
  /** Canonical-ish page URL, without a `#:~:text=` fragment. */
  url: string;
  title: string;
  author: string;
  description: string;
  site: string;
  domain: string;
  /** Absolute http(s) URL of the lead image, or ''. */
  image: string;
  /** As published by the page; usually ISO 8601, but may be any string. '' if unknown. */
  published: string;
  wordCount: number;
  /** Cleaned article HTML from Defuddle. */
  contentHtml: string;
  /** HTML of the user's text selection, or '' if there is none. */
  selectionHtml: string;
}

/** A piece of clip metadata that can prefill a database property. */
export type ClipField =
  | 'url'
  | 'author'
  | 'description'
  | 'site'
  | 'domain'
  | 'image'
  | 'published'
  | 'clipped'
  | 'wordCount';

/** Property types the clipper can write. All others are dropped when the schema is read. */
export type PropertyType =
  | 'title'
  | 'rich_text'
  | 'url'
  | 'date'
  | 'select'
  | 'multi_select'
  | 'status'
  | 'checkbox'
  | 'number'
  | 'email'
  | 'phone_number'
  | 'files';

export interface PropertySchema {
  id: string;
  name: string;
  type: PropertyType;
  /** Option names, for select / multi_select / status. Empty for other types. */
  options: string[];
}

/** One Notion data source (what the Notion UI calls a database). */
export interface DataSource {
  id: string;
  name: string;
  /** Emoji icon, or ''. */
  icon: string;
  properties: PropertySchema[];
}

/** Property id -> clip field that prefills it. Properties that are absent start empty. */
export type PropertyMapping = Record<string, ClipField>;

/**
 * Editable value of one property in the popup.
 * checkbox: boolean. multi_select: string[]. date: 'YYYY-MM-DD'. files: a single URL. Others: string.
 * '' / [] / false mean "not set".
 */
export type FormValue = string | string[] | boolean;

/** Property id -> value. */
export type FormValues = Record<string, FormValue>;

export interface Settings {
  token: string;
  workspaceName: string;
  dataSources: DataSource[];
  /** Data source preselected in the popup: the last one used, or the one picked in settings. */
  defaultDataSourceId: string;
  /** Data source id -> mapping the user customised. Absent: use defaultMapping(). */
  mappings: Record<string, PropertyMapping>;
}

export interface SaveRequest {
  type: 'save';
  dataSourceId: string;
  /** Notion API `properties` object, keyed by property name. */
  properties: Record<string, unknown>;
  /** Notion-flavored Markdown (v2) body. May be ''. */
  markdown: string;
}

export type SaveResult =
  /** `warning` is set when the page was created but its content was degraded or incomplete. */
  { ok: true; url: string; warning?: string } | { ok: false; error: string };
