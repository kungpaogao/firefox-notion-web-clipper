import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, loadSettings, saveDataSource, saveSettings } from '../src/lib/storage';

const store = new Map<string, unknown>();

/** Stand-in for Web Locks, which jsdom lacks: runs one task at a time. */
function createLocks() {
  let last: Promise<unknown> = Promise.resolve();
  return {
    request: (_name: string, task: () => Promise<unknown>) => {
      const result = last.then(task);
      last = result.catch(() => undefined);
      return result;
    },
  };
}

function installBrowser(): void {
  vi.stubGlobal('navigator', { locks: createLocks() });
  vi.stubGlobal('browser', {
    storage: {
      local: {
        get: vi.fn(async (keys: string[] | null) => {
          const result: Record<string, unknown> = {};
          const names = keys ?? [...store.keys()];
          for (const key of names) {
            if (store.has(key)) result[key] = store.get(key);
          }
          return result;
        }),
        set: vi.fn(async (patch: Record<string, unknown>) => {
          for (const [key, value] of Object.entries(patch)) store.set(key, value);
        }),
      },
    },
    runtime: {
      id: 'ext-id',
      getURL: (path: string) => `moz-extension://ext-id/${path}`,
      onMessage: { addListener: vi.fn() },
    },
    action: {
      setBadgeText: vi.fn(async () => undefined),
    },
  });
}

beforeEach(() => {
  store.clear();
  installBrowser();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
  vi.useRealTimers();
});

describe('storage', () => {
  it('reads all keys in one call and fills gaps from defaults', async () => {
    store.set('token', 'abc');
    store.set('workspaceName', 'Acme');
    await expect(loadSettings()).resolves.toEqual({
      ...DEFAULT_SETTINGS,
      token: 'abc',
      workspaceName: 'Acme',
    });
    expect(browser.storage.local.get).toHaveBeenCalledTimes(1);
  });

  it('writes only the given keys', async () => {
    await saveSettings({ token: 'xyz', defaultDataSourceId: 'ds-1' });
    expect(browser.storage.local.set).toHaveBeenCalledWith({
      token: 'xyz',
      defaultDataSourceId: 'ds-1',
    });
    expect(store.get('token')).toBe('xyz');
    expect(store.has('workspaceName')).toBe(false);
  });

  it('replaces one data source, and does not bring one back after disconnecting', async () => {
    const source = (id: string, name: string) => ({ id, name, icon: '', properties: [] });
    store.set('dataSources', [source('a', 'A'), source('b', 'B')]);
    const updated = [source('a', 'A'), source('b', 'Renamed')];
    await expect(saveDataSource(source('b', 'Renamed'))).resolves.toEqual(updated);
    expect(store.get('dataSources')).toEqual(updated);

    store.set('dataSources', []);
    await expect(saveDataSource(source('b', 'B'))).resolves.toEqual([]);
  });

  it('does not undo a disconnect that happens while it is saving', async () => {
    const source = { id: 'a', name: 'A', icon: '', properties: [] };
    store.set('dataSources', [source]);
    await Promise.all([saveDataSource(source), saveSettings({ token: '', dataSources: [] })]);
    expect(store.get('dataSources')).toEqual([]);
  });
});

describe('background save', () => {
  async function loadBackground() {
    vi.resetModules();
    installBrowser();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ id: 'p1', url: 'https://notion.so/p1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );
    store.set('token', 'secret-token-value');
    await import('../src/background');
    const listener = vi.mocked(browser.runtime.onMessage.addListener).mock.calls[0]?.[0];
    if (!listener) throw new Error('listener missing');
    return listener;
  }

  const saveMessage = {
    type: 'save' as const,
    dataSourceId: 'ds-1',
    properties: { Name: { title: [] } },
    markdown: '',
  };

  it('ignores other messages and untrusted senders', async () => {
    const listener = await loadBackground();
    expect(listener({ type: 'ping' }, { id: 'ext-id' }, () => undefined)).toBeUndefined();
    expect(listener(saveMessage, { id: 'other' }, () => undefined)).toBeUndefined();
    expect(
      listener(
        saveMessage,
        { id: 'ext-id', tab: { url: 'https://example.com' } as browser.tabs.Tab },
        () => undefined,
      ),
    ).toBeUndefined();
  });

  it('saves, remembers the data source, and reports badge success then clears it', async () => {
    vi.useFakeTimers();
    const listener = await loadBackground();
    const result = listener(saveMessage, { id: 'ext-id' }, () => undefined) as Promise<unknown>;
    await expect(result).resolves.toEqual({ ok: true, url: 'https://notion.so/p1' });
    expect(store.get('defaultDataSourceId')).toBe('ds-1');
    expect(browser.action.setBadgeText).toHaveBeenCalledWith({ text: '…' });
    expect(browser.action.setBadgeText).toHaveBeenCalledWith({ text: '✓' });
    await vi.advanceTimersByTimeAsync(4000);
    expect(browser.action.setBadgeText).toHaveBeenCalledWith({ text: '' });
  });

  it('returns errors, leaves the failure badge, and ignores badge failures', async () => {
    const listener = await loadBackground();
    vi.mocked(browser.action.setBadgeText).mockRejectedValue(new Error('no badge'));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline');
      }),
    );
    await expect(
      listener(
        saveMessage,
        { id: 'ext-id', tab: { url: 'moz-extension://ext-id/popup.html' } as browser.tabs.Tab },
        () => undefined,
      ),
    ).resolves.toEqual({
      ok: false,
      error:
        'Could not reach Notion. Check your connection, and that the extension is allowed to access api.notion.com.',
    });
  });
});
