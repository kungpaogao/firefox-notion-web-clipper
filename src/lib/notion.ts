import { fence, splitMarkdown } from './markdown';
import type { DataSource, PropertySchema, PropertyType, SaveRequest } from './types';

export const NOTION_API = 'https://api.notion.com';
export const NOTION_VERSION = '2026-12-01';

const MAX_RETRIES = 3;
const MAX_RETRY_WAIT_MS = 30_000;
const MARKDOWN_PARSE_ERROR = 'Markdown errors blocked parsing';
const MARKDOWN_WARNING =
  'Notion could not parse some of the formatting, so it was saved as raw Markdown.';
const NETWORK_ERROR =
  'Could not reach Notion. Check your connection, and that the extension is allowed to access ' +
  'api.notion.com.';
const TOKEN_ERROR =
  'Notion rejected the token. It may be expired or revoked; paste a new one in settings.';

const PROPERTY_TYPES = new Set<PropertyType>([
  'title',
  'rich_text',
  'url',
  'date',
  'select',
  'multi_select',
  'status',
  'checkbox',
  'number',
  'email',
  'phone_number',
  'files',
]);

/** Error with a message that is fit to show to the user. */
export class NotionError extends Error {
  additionalData: Record<string, unknown> = {};

  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
    this.name = 'NotionError';
  }
}

type JsonObject = Record<string, unknown>;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function asObject(value: unknown): JsonObject | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as JsonObject)
    : null;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

async function readBody(response: Response): Promise<JsonObject | null> {
  const text = await response.text();
  if (!text) return null;
  try {
    return asObject(JSON.parse(text));
  } catch {
    return null;
  }
}

function retryWaitMs(response: Response, body: JsonObject | null, attempt: number): number {
  const header = response.headers.get('Retry-After');
  const fromHeader = header !== null ? Number(header) : NaN;
  const fromBody = Number(asObject(body?.additional_data)?.retry_after);
  const seconds = Number.isFinite(fromHeader)
    ? fromHeader
    : Number.isFinite(fromBody)
      ? fromBody
      : Math.min(2 ** attempt, 30);
  return Math.min(Math.max(seconds, 0) * 1000, MAX_RETRY_WAIT_MS);
}

function isBlockedRateLimit(status: number, body: JsonObject | null): boolean {
  return (
    status === 429 && asString(asObject(body?.additional_data)?.rate_limit_reason) ===
      'public_api_request_blocked'
  );
}

function userMessage(status: number, body: JsonObject | null): string {
  if (status === 401) return TOKEN_ERROR;
  const notionMessage = asString(body?.message);
  if (status === 403 || status === 404) {
    const base = notionMessage || `Notion returned HTTP ${status}.`;
    return `${base} The token may not have access to that database.`;
  }
  if (notionMessage) return notionMessage;
  return `Notion returned HTTP ${status}.`;
}

function notionError(status: number, body: JsonObject | null): NotionError {
  const error = new NotionError(
    userMessage(status, body),
    status,
    asString(body?.code) || 'unknown',
  );
  const extra = asObject(body?.additional_data);
  if (extra) error.additionalData = extra;
  return error;
}

async function notionRequest(
  token: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<JsonObject> {
  for (let attempt = 0; ; attempt++) {
    let response: Response;
    try {
      response = await fetch(`${NOTION_API}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          'Notion-Version': NOTION_VERSION,
          'Content-Type': 'application/json',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new NotionError(NETWORK_ERROR, 0, 'network_error');
    }

    const parsed = await readBody(response);
    if (response.ok) return parsed ?? {};

    const retryable =
      (response.status === 429 || response.status === 529) &&
      !isBlockedRateLimit(response.status, parsed) &&
      attempt < MAX_RETRIES;
    if (retryable) {
      await sleep(retryWaitMs(response, parsed, attempt));
      continue;
    }
    throw notionError(response.status, parsed);
  }
}

/** Check the token. Returns the workspace name ('' if Notion does not report one). */
export async function getWorkspaceName(token: string): Promise<string> {
  const me = await notionRequest(token, 'GET', '/v1/users/me');
  return asString(asObject(me.bot)?.workspace_name);
}

function isPropertyType(value: string): value is PropertyType {
  return PROPERTY_TYPES.has(value as PropertyType);
}

function optionNames(prop: JsonObject, type: PropertyType): string[] {
  if (type !== 'select' && type !== 'multi_select' && type !== 'status') return [];
  const config = asObject(prop[type]);
  const options = Array.isArray(config?.options) ? config.options : [];
  return options
    .map((option) => asString(asObject(option)?.name))
    .filter((name) => name !== '');
}

function mapProperties(raw: unknown): PropertySchema[] {
  const properties = asObject(raw);
  if (!properties) return [];
  const mapped: PropertySchema[] = [];
  for (const value of Object.values(properties)) {
    const prop = asObject(value);
    if (!prop) continue;
    const type = asString(prop.type);
    if (!isPropertyType(type)) continue;
    mapped.push({
      id: asString(prop.id),
      name: asString(prop.name),
      type,
      options: optionNames(prop, type),
    });
  }
  return mapped;
}

function dataSourceName(title: unknown): string {
  if (!Array.isArray(title)) return 'Untitled';
  const name = title.map((item) => asString(asObject(item)?.plain_text)).join('');
  return name || 'Untitled';
}

function dataSourceIcon(icon: unknown): string {
  const value = asObject(icon);
  return value?.type === 'emoji' ? asString(value.emoji) : '';
}

function toDataSource(raw: unknown): DataSource | null {
  const source = asObject(raw);
  if (!source || source.object !== 'data_source' || source.in_trash === true) return null;
  const properties = mapProperties(source.properties);
  if (!properties.some((property) => property.type === 'title')) return null;
  return {
    id: asString(source.id),
    name: dataSourceName(source.title),
    icon: dataSourceIcon(source.icon),
    properties,
  };
}

/** Every data source the token can see, with supported properties only, sorted by name. */
export async function listDataSources(token: string): Promise<DataSource[]> {
  const sources: DataSource[] = [];
  let cursor: string | undefined;
  do {
    const page = await notionRequest(token, 'POST', '/v1/search', {
      filter: { property: 'object', value: 'data_source' },
      page_size: 100,
      ...(cursor ? { start_cursor: cursor } : {}),
    });
    const results = Array.isArray(page.results) ? page.results : [];
    for (const result of results) {
      const source = toDataSource(result);
      if (source) sources.push(source);
    }
    cursor = page.has_more === true ? asString(page.next_cursor) || undefined : undefined;
  } while (cursor);
  sources.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  return sources;
}

/** The data source as it is in Notion now. */
export async function getDataSource(token: string, id: string): Promise<DataSource> {
  const source = toDataSource(await notionRequest(token, 'GET', `/v1/data_sources/${id}`));
  if (!source) throw new NotionError('That database is in the trash in Notion.', 404, 'in_trash');
  return source;
}

function pageUrl(id: string): string {
  return `https://www.notion.so/${id.replaceAll('-', '')}`;
}

function isMarkdownParseError(error: unknown): boolean {
  return (
    error instanceof NotionError &&
    error.status === 400 &&
    error.message.includes(MARKDOWN_PARSE_ERROR)
  );
}

function createBody(
  dataSourceId: string,
  properties: Record<string, unknown>,
  markdown?: string,
): JsonObject {
  const body: JsonObject = {
    parent: { type: 'data_source_id', data_source_id: dataSourceId },
    properties,
  };
  if (markdown !== undefined) {
    body.markdown = markdown;
    body.markdown_version = 'v2';
  }
  return body;
}

function insertBody(markdown: string): JsonObject {
  return {
    type: 'insert_content',
    markdown_version: 'v2',
    insert_content: { content: markdown, position: { type: 'end' } },
  };
}

async function postPage(
  token: string,
  dataSourceId: string,
  properties: Record<string, unknown>,
  markdown?: string,
): Promise<{ id: string; url: string }> {
  try {
    const page = await notionRequest(
      token,
      'POST',
      '/v1/pages',
      createBody(dataSourceId, properties, markdown),
    );
    const id = asString(page.id);
    return { id, url: asString(page.url) || pageUrl(id) };
  } catch (error) {
    if (error instanceof NotionError && error.status === 503) {
      const id = asString(error.additionalData.committed_resource_id);
      if (id) return { id, url: pageUrl(id) };
    }
    throw error;
  }
}

/** Send Markdown; if Notion cannot parse it, send it again as a code block. */
async function withFallback<T>(
  markdown: string,
  send: (markdown: string) => Promise<T>,
): Promise<{ result: T; degraded: boolean }> {
  try {
    return { result: await send(markdown), degraded: false };
  } catch (error) {
    if (!isMarkdownParseError(error)) throw error;
    return { result: await send(fence(markdown, 'markdown')), degraded: true };
  }
}

/** Create the page, including long content that needs several requests. */
export async function createPage(
  token: string,
  { dataSourceId, properties, markdown }: Omit<SaveRequest, 'type'>,
): Promise<{ url: string; warning?: string }> {
  const [first, ...rest] = splitMarkdown(markdown);
  if (first === undefined) {
    return { url: (await postPage(token, dataSourceId, properties)).url };
  }

  const created = await withFallback(first, (content) =>
    postPage(token, dataSourceId, properties, content),
  );
  const { id, url } = created.result;
  let { degraded } = created;
  try {
    for (const chunk of rest) {
      const appended = await withFallback(chunk, (content) =>
        notionRequest(token, 'PATCH', `/v1/pages/${id}/markdown`, insertBody(content)),
      );
      degraded ||= appended.degraded;
    }
  } catch (error) {
    // The page exists by now, so failing would invite a duplicate.
    const message = error instanceof Error ? error.message : String(error);
    return { url, warning: `The page was saved, but part of the content is missing: ${message}` };
  }
  return degraded ? { url, warning: MARKDOWN_WARNING } : { url };
}
