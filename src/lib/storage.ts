import type { DataSource, Settings } from './types';

export const DEFAULT_SETTINGS: Settings = {
  token: '',
  workspaceName: '',
  dataSources: [],
  defaultDataSourceId: '',
  mappings: {},
};

const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[];

/** Read settings from browser.storage.local, filling gaps from DEFAULT_SETTINGS. */
export async function loadSettings(): Promise<Settings> {
  const stored = await browser.storage.local.get(SETTING_KEYS);
  const settings = { ...DEFAULT_SETTINGS };
  for (const key of SETTING_KEYS) {
    if (stored[key] !== undefined) {
      (settings[key] as Settings[typeof key]) = stored[key] as Settings[typeof key];
    }
  }
  return settings;
}

/** Writes take turns across the popup, settings and background pages, so none undoes another. */
function exclusively<T>(write: () => Promise<T>): Promise<T> {
  return navigator.locks.request('settings', write) as Promise<T>;
}

/** Write only the given keys. */
export function saveSettings(patch: Partial<Settings>): Promise<void> {
  return exclusively(() => browser.storage.local.set(patch));
}

/** Replace the stored copy of one data source. Returns the updated list. */
export function saveDataSource(source: DataSource): Promise<DataSource[]> {
  return exclusively(async () => {
    const stored = (await loadSettings()).dataSources;
    const dataSources = stored.map((other) => (other.id === source.id ? source : other));
    await browser.storage.local.set({ dataSources });
    return dataSources;
  });
}
