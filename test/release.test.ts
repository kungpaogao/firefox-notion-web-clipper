import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8'));

describe('release files', () => {
  const manifest = readJson('src/manifest.json');

  it('lists updates under the ID that Firefox looks for', () => {
    const { id } = manifest.browser_specific_settings.gecko;
    expect(Object.keys(readJson('updates.json').addons)).toEqual([id]);
  });

  it('uses one version number', () => {
    expect(readJson('package.json').version).toBe(manifest.version);
  });
});
