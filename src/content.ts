import { extractClip } from './lib/extract';

declare global {
  // Set on the content script's isolated global; the page cannot see it.
  var clipToNotion: (() => ReturnType<typeof extractClip>) | undefined;
}

// Injected on demand by the popup, which then calls this through a second executeScript.
globalThis.clipToNotion = () => extractClip(document, window.getSelection());
