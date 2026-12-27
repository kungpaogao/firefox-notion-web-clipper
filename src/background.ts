import { createPage } from './lib/notion';
import { loadSettings, saveSettings } from './lib/storage';
import type { SaveRequest, SaveResult } from './lib/types';

let badgeTimer: ReturnType<typeof setTimeout> | undefined;

async function setBadge(text: string): Promise<void> {
  try {
    await browser.action.setBadgeText({ text });
  } catch {
    // Badge updates are best-effort; a failure must not change the save result.
  }
}

function clearBadgeTimer(): void {
  if (badgeTimer !== undefined) {
    clearTimeout(badgeTimer);
    badgeTimer = undefined;
  }
}

function isSaveRequest(message: unknown): message is SaveRequest {
  return (
    message !== null &&
    typeof message === 'object' &&
    (message as { type?: unknown }).type === 'save'
  );
}

function isTrustedSender(sender: browser.runtime.MessageSender): boolean {
  if (sender.id !== browser.runtime.id) return false;
  if (!sender.tab) return true;
  const url = sender.tab.url;
  return typeof url === 'string' && url.startsWith(browser.runtime.getURL(''));
}

async function save(request: SaveRequest): Promise<SaveResult> {
  clearBadgeTimer();
  await setBadge('…');
  try {
    const settings = await loadSettings();
    const result = await createPage(settings.token, {
      dataSourceId: request.dataSourceId,
      properties: request.properties,
      markdown: request.markdown,
    });
    try {
      await saveSettings({ defaultDataSourceId: request.dataSourceId });
    } catch {
      // The page is already in Notion; remembering the database is secondary.
    }
    await setBadge('✓');
    badgeTimer = setTimeout(() => {
      badgeTimer = undefined;
      void setBadge('');
    }, 4000);
    return result.warning
      ? { ok: true, url: result.url, warning: result.warning }
      : { ok: true, url: result.url };
  } catch (error) {
    await setBadge('!');
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: message };
  }
}

browser.runtime.onMessage.addListener((message, sender) => {
  if (!isSaveRequest(message) || !isTrustedSender(sender)) return undefined;
  return save(message);
});
