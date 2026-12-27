import type { DataSource, Settings } from './types';

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  text = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  if (text) node.textContent = text;
  return node;
}

export function sourceLabel(source: DataSource): string {
  return source.icon ? `${source.icon} ${source.name}` : source.name;
}

export function sameProperties(a: DataSource, b: DataSource): boolean {
  return JSON.stringify(a.properties) === JSON.stringify(b.properties);
}

export function defaultSource(settings: Settings): DataSource | undefined {
  return (
    settings.dataSources.find((source) => source.id === settings.defaultDataSourceId) ??
    settings.dataSources[0]
  );
}

export function errorText(error: unknown): string {
  return error instanceof Error && error.message ? error.message : String(error);
}
