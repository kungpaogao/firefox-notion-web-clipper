import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fence, splitMarkdown } from '../src/lib/markdown';
import {
  createPage,
  getDataSource,
  getWorkspaceName,
  listDataSources,
  NOTION_API,
  NOTION_VERSION,
  NotionError,
} from '../src/lib/notion';

vi.mock('../src/lib/markdown', () => ({
  splitMarkdown: vi.fn((markdown: string) => (markdown ? markdown.split('\n\n<!--chunk-->\n\n') : [])),
  fence: vi.fn((text: string, language = '') => `\`\`\`${language}\n${text}\n\`\`\``),
}));

const TOKEN = 'secret-token-value';

function jsonResponse(status: number, body: unknown, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

function textResponse(status: number, body: string): Response {
  return new Response(body, { status, headers: { 'Content-Type': 'text/plain' } });
}

function fetchMock(): ReturnType<typeof vi.fn> {
  return fetch as unknown as ReturnType<typeof vi.fn>;
}

function lastCall(): [string, RequestInit] {
  const call = fetchMock().mock.calls.at(-1);
  if (!call) throw new Error('fetch was not called');
  return call as [string, RequestInit];
}

function requestBody(call = lastCall()): unknown {
  return JSON.parse(String(call[1].body));
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('request helper', () => {
  it('sends Authorization, Notion-Version and JSON content type', async () => {
    fetchMock().mockResolvedValue(jsonResponse(200, { bot: { workspace_name: 'Acme' } }));
    await expect(getWorkspaceName(TOKEN)).resolves.toBe('Acme');
    const [url, init] = lastCall();
    expect(url).toBe(`${NOTION_API}/v1/users/me`);
    expect(init.method).toBe('GET');
    expect(init.headers).toEqual({
      Authorization: `Bearer ${TOKEN}`,
      'Notion-Version': NOTION_VERSION,
      'Content-Type': 'application/json',
    });
  });

  it('retries 429 using Retry-After, capped at 30s, at most 3 times', async () => {
    vi.useFakeTimers();
    fetchMock()
      .mockResolvedValueOnce(jsonResponse(429, { message: 'slow down' }, { 'Retry-After': '45' }))
      .mockResolvedValueOnce(jsonResponse(429, { message: 'slow down' }, { 'Retry-After': '1' }))
      .mockResolvedValueOnce(jsonResponse(200, { bot: { workspace_name: 'Acme' } }));

    const pending = getWorkspaceName(TOKEN);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(fetchMock()).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock()).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(pending).resolves.toBe('Acme');
    expect(fetchMock()).toHaveBeenCalledTimes(3);
  });

  it('uses exponential backoff when Retry-After is missing, and retries 529', async () => {
    vi.useFakeTimers();
    fetchMock()
      .mockResolvedValueOnce(jsonResponse(529, { message: 'overloaded' }))
      .mockResolvedValueOnce(jsonResponse(200, { bot: { workspace_name: '' } }));

    const pending = getWorkspaceName(TOKEN);
    await vi.advanceTimersByTimeAsync(999);
    expect(fetchMock()).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(pending).resolves.toBe('');
  });

  it('stops after 3 retries and does not retry public_api_request_blocked or other statuses', async () => {
    vi.useFakeTimers();
    fetchMock().mockImplementation(() =>
      Promise.resolve(jsonResponse(429, { message: 'limited' }, { 'Retry-After': '1' })),
    );
    const limited = getWorkspaceName(TOKEN);
    const limitedExpectation = expect(limited).rejects.toMatchObject({ status: 429 });
    await vi.runAllTimersAsync();
    await limitedExpectation;
    expect(fetchMock()).toHaveBeenCalledTimes(4);

    fetchMock().mockReset();
    fetchMock().mockResolvedValue(
      jsonResponse(429, {
        message: 'blocked',
        additional_data: { rate_limit_reason: 'public_api_request_blocked' },
      }),
    );
    await expect(getWorkspaceName(TOKEN)).rejects.toBeInstanceOf(NotionError);
    expect(fetchMock()).toHaveBeenCalledTimes(1);

    fetchMock().mockReset();
    fetchMock().mockResolvedValue(jsonResponse(500, { message: 'boom', code: 'internal_server_error' }));
    await expect(getWorkspaceName(TOKEN)).rejects.toMatchObject({ message: 'boom', status: 500 });
    expect(fetchMock()).toHaveBeenCalledTimes(1);
  });

  it('throws user-readable errors without the token, including non-JSON bodies', async () => {
    fetchMock().mockRejectedValue(new Error(`connect failed ${TOKEN}`));
    await expect(getWorkspaceName(TOKEN)).rejects.toThrow(
      'Could not reach Notion. Check your connection, and that the extension is allowed to access api.notion.com.',
    );

    fetchMock().mockResolvedValue(jsonResponse(401, { message: 'unauthorized', code: 'unauthorized' }));
    await expect(getWorkspaceName(TOKEN)).rejects.toThrow(
      'Notion rejected the token. It may be expired or revoked; paste a new one in settings.',
    );

    fetchMock().mockResolvedValue(jsonResponse(404, { message: 'Could not find database.' }));
    await expect(getWorkspaceName(TOKEN)).rejects.toThrow(/may not have access to that database/);

    fetchMock().mockResolvedValue(textResponse(502, 'Bad gateway'));
    try {
      await getWorkspaceName(TOKEN);
      throw new Error('expected failure');
    } catch (error) {
      expect(error).toBeInstanceOf(NotionError);
      expect((error as Error).message).toBe('Notion returned HTTP 502.');
      expect((error as Error).message).not.toContain(TOKEN);
    }
  });
});

describe('listDataSources', () => {
  it('paginates, maps supported fields, skips trash and untitled schemas, and sorts', async () => {
    fetchMock()
      .mockResolvedValueOnce(
        jsonResponse(200, {
          has_more: true,
          next_cursor: 'cursor-2',
          results: [
            {
              object: 'data_source',
              id: 'ds-b',
              title: [{ plain_text: 'beta' }, { plain_text: ' notes' }],
              icon: { type: 'emoji', emoji: '📎' },
              in_trash: false,
              properties: {
                Name: { id: 'title', name: 'Name', type: 'title', title: {} },
                Tags: {
                  id: 'tags',
                  name: 'Tags',
                  type: 'multi_select',
                  multi_select: { options: [{ name: 'A' }, { name: 'B' }] },
                },
                Rel: { id: 'rel', name: 'Rel', type: 'relation', relation: {} },
              },
            },
            {
              object: 'data_source',
              id: 'trashed',
              title: [{ plain_text: 'Trash' }],
              in_trash: true,
              properties: { Name: { id: 't', name: 'Name', type: 'title', title: {} } },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonResponse(200, {
          has_more: false,
          next_cursor: null,
          results: [
            {
              object: 'data_source',
              id: 'ds-a',
              title: [],
              icon: { type: 'external', external: { url: 'https://example.com/i.png' } },
              in_trash: false,
              properties: {
                Name: { id: 'title', name: 'Name', type: 'title', title: {} },
                State: {
                  id: 'st',
                  name: 'State',
                  type: 'status',
                  status: { options: [{ name: 'Todo' }] },
                },
              },
            },
            {
              object: 'data_source',
              id: 'no-title',
              title: [{ plain_text: 'Broken' }],
              properties: { Notes: { id: 'n', name: 'Notes', type: 'rich_text', rich_text: {} } },
            },
          ],
        }),
      );

    const sources = await listDataSources(TOKEN);
    expect(requestBody(fetchMock().mock.calls[0] as [string, RequestInit])).toEqual({
      filter: { property: 'object', value: 'data_source' },
      page_size: 100,
    });
    expect(requestBody(fetchMock().mock.calls[1] as [string, RequestInit])).toMatchObject({
      start_cursor: 'cursor-2',
    });
    expect(sources.map((source) => source.name)).toEqual(['beta notes', 'Untitled']);
    expect(sources[0]).toMatchObject({
      id: 'ds-b',
      icon: '📎',
      properties: [
        { id: 'title', name: 'Name', type: 'title', options: [] },
        { id: 'tags', name: 'Tags', type: 'multi_select', options: ['A', 'B'] },
      ],
    });
    expect(sources[1]?.icon).toBe('');
    expect(sources[1]?.properties[1]?.options).toEqual(['Todo']);
  });
});

describe('getDataSource', () => {
  const raw = {
    object: 'data_source',
    id: 'ds-1',
    title: [{ plain_text: 'Reading' }],
    properties: {
      Name: { id: 'title', name: 'Name', type: 'title', title: {} },
      Rel: { id: 'rel', name: 'Rel', type: 'relation', relation: {} },
      Link: { id: 'lk', name: 'Link', type: 'url', url: {} },
    },
  };

  it('reads the current schema of one data source', async () => {
    fetchMock().mockResolvedValue(jsonResponse(200, raw));
    await expect(getDataSource(TOKEN, 'ds-1')).resolves.toEqual({
      id: 'ds-1',
      name: 'Reading',
      icon: '',
      properties: [
        { id: 'title', name: 'Name', type: 'title', options: [] },
        { id: 'lk', name: 'Link', type: 'url', options: [] },
      ],
    });
    expect(lastCall()[0]).toBe(`${NOTION_API}/v1/data_sources/ds-1`);
    expect(lastCall()[1].method).toBe('GET');
  });

  it('fails if the database is in the trash', async () => {
    fetchMock().mockResolvedValue(jsonResponse(200, { ...raw, in_trash: true }));
    await expect(getDataSource(TOKEN, 'ds-1')).rejects.toThrow('in the trash');
  });
});

describe('createPage', () => {
  const save = {
    dataSourceId: 'ds-1',
    properties: { Name: { title: [{ text: { content: 'Hi' } }] } },
    markdown: 'one\n\n<!--chunk-->\n\ntwo',
  };

  it('creates with the first chunk and appends the rest', async () => {
    fetchMock()
      .mockResolvedValueOnce(jsonResponse(200, { id: 'page-1', url: 'https://notion.so/page-1' }))
      .mockResolvedValueOnce(jsonResponse(200, { object: 'page_markdown' }));

    await expect(createPage(TOKEN, save)).resolves.toEqual({ url: 'https://notion.so/page-1' });
    expect(splitMarkdown).toHaveBeenCalledWith(save.markdown);
    expect(requestBody(fetchMock().mock.calls[0] as [string, RequestInit])).toEqual({
      parent: { type: 'data_source_id', data_source_id: 'ds-1' },
      properties: save.properties,
      markdown: 'one',
      markdown_version: 'v2',
    });
    expect((fetchMock().mock.calls[1] as [string, RequestInit])[0]).toBe(
      `${NOTION_API}/v1/pages/page-1/markdown`,
    );
    expect(requestBody(fetchMock().mock.calls[1] as [string, RequestInit])).toEqual({
      type: 'insert_content',
      markdown_version: 'v2',
      insert_content: { content: 'two', position: { type: 'end' } },
    });
  });

  it('omits markdown keys when content is empty', async () => {
    fetchMock().mockResolvedValue(jsonResponse(200, { id: 'p', url: 'https://notion.so/p' }));
    await createPage(TOKEN, { ...save, markdown: '' });
    expect(requestBody()).toEqual({
      parent: { type: 'data_source_id', data_source_id: 'ds-1' },
      properties: save.properties,
    });
  });

  it('retries a markdown parse error once with a fenced chunk', async () => {
    fetchMock()
      .mockResolvedValueOnce(
        jsonResponse(400, { message: 'Markdown errors blocked parsing of the request' }),
      )
      .mockResolvedValueOnce(jsonResponse(200, { id: 'page-1', url: 'https://notion.so/page-1' }))
      .mockResolvedValueOnce(
        jsonResponse(400, { message: 'Markdown errors blocked parsing of the request' }),
      )
      .mockResolvedValueOnce(jsonResponse(200, { object: 'page_markdown' }));

    await expect(createPage(TOKEN, save)).resolves.toEqual({
      url: 'https://notion.so/page-1',
      warning: 'Notion could not parse some of the formatting, so it was saved as raw Markdown.',
    });
    expect(fence).toHaveBeenCalledWith('one', 'markdown');
    expect(requestBody(fetchMock().mock.calls[1] as [string, RequestInit])).toMatchObject({
      markdown: '```markdown\none\n```',
    });
    expect(fence).toHaveBeenCalledWith('two', 'markdown');
  });

  it('returns the url when a later chunk fails after the page exists', async () => {
    fetchMock()
      .mockResolvedValueOnce(jsonResponse(200, { id: 'page-1', url: 'https://notion.so/page-1' }))
      .mockResolvedValueOnce(jsonResponse(500, { message: 'disk full' }));

    await expect(createPage(TOKEN, save)).resolves.toEqual({
      url: 'https://notion.so/page-1',
      warning: 'The page was saved, but part of the content is missing: disk full',
    });
  });

  it('treats a 503 create with committed_resource_id as success', async () => {
    fetchMock()
      .mockResolvedValueOnce(
        jsonResponse(503, {
          message: 'saved',
          additional_data: { committed_resource_id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' },
        }),
      )
      .mockResolvedValueOnce(jsonResponse(200, { object: 'page_markdown' }));

    await expect(createPage(TOKEN, save)).resolves.toEqual({
      url: 'https://www.notion.so/aaaaaaaabbbbccccddddeeeeeeeeeeee',
    });
    expect((fetchMock().mock.calls[1] as [string, RequestInit])[0]).toBe(
      `${NOTION_API}/v1/pages/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/markdown`,
    );
  });
});
