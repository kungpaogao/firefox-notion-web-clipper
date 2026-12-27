import { htmlToNotionMarkdown } from './lib/markdown';
import { getDataSource } from './lib/notion';
import { defaultMapping, initialValues, toNotionProperties } from './lib/properties';
import { loadSettings, saveDataSource } from './lib/storage';
import type {
  Clip,
  DataSource,
  FormValue,
  FormValues,
  PropertySchema,
  PropertyType,
  SaveRequest,
  SaveResult,
} from './lib/types';
import { defaultSource, el, errorText, sameProperties, sourceLabel } from './lib/ui';

type ContentMode = 'selection' | 'full';

interface MultiSelectControl {
  getValue: () => string[];
  setDisabled: (disabled: boolean) => void;
}

interface PropertyControl {
  schema: PropertySchema;
  getValue: () => FormValue;
  setDisabled: (disabled: boolean) => void;
}

function createSettingsIcon(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const circle = document.createElementNS(ns, 'circle');
  circle.setAttribute('cx', '12');
  circle.setAttribute('cy', '12');
  circle.setAttribute('r', '3');

  const path = document.createElementNS(ns, 'path');
  path.setAttribute(
    'd',
    'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
  );

  svg.append(circle, path);
  return svg;
}

function autoResize(textarea: HTMLTextAreaElement): void {
  textarea.style.height = 'auto';
  textarea.style.height = `${textarea.scrollHeight}px`;
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

async function openSettings(): Promise<void> {
  await browser.runtime.openOptionsPage();
  window.close();
}

function createHeader(
  dataSources: DataSource[],
  selectedId: string,
  onSelect: (id: string) => void,
): { header: HTMLElement; dbSelect: HTMLSelectElement } {
  const header = el('header', { class: 'popup-header' });
  const selectLabel = el('label', { for: 'database-select', class: 'visually-hidden' }, 'Database');
  const dbSelect = el('select', { id: 'database-select', class: 'db-select' });

  for (const source of dataSources) {
    const opt = el('option', { value: source.id }, sourceLabel(source));
    if (source.id === selectedId) {
      opt.selected = true;
    }
    dbSelect.append(opt);
  }
  dbSelect.addEventListener('change', () => onSelect(dbSelect.value));

  const settingsBtn = el('button', {
    type: 'button',
    class: 'icon-btn',
    title: 'Settings',
    'aria-label': 'Settings',
  });
  settingsBtn.append(createSettingsIcon());
  settingsBtn.addEventListener('click', () => {
    void openSettings();
  });

  header.append(selectLabel, dbSelect, settingsBtn);
  return { header, dbSelect };
}

function renderSetupView(root: HTMLElement): void {
  root.replaceChildren();
  const panel = el('section', { class: 'state-panel' });
  const title = el('h1', { class: 'state-title' }, 'Set up Notion Clipper');
  const text = el(
    'p',
    { class: 'state-text' },
    'Connect a Notion token and load your databases in settings before clipping.',
  );
  const btn = el('button', { type: 'button', class: 'btn btn-primary' }, 'Open settings');
  btn.addEventListener('click', () => {
    void openSettings();
  });
  panel.append(title, text, btn);
  root.append(panel);
}

function renderCannotClip(container: HTMLElement, reason: string): void {
  container.replaceChildren();
  const panel = el('section', { class: 'state-panel' });
  const title = el('h1', { class: 'state-title' }, "This page can't be clipped.");
  const detail = el('p', { class: 'state-reason' }, reason);
  panel.append(title, detail);
  container.append(panel);
}

function extractInjectionError(results: browser.scripting.InjectionResult[]): string | null {
  const first = results[0];
  if (!first) {
    return null;
  }
  // Firefox reports script errors on InjectionResult.error even when executeScript resolves.
  if ('error' in first && first.error !== undefined && first.error !== null) {
    return errorText(first.error);
  }
  return null;
}

async function clipActiveTab(): Promise<Clip> {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  if (!tab || tab.id === undefined) {
    throw new Error('No active tab found.');
  }
  const injectRes = await browser.scripting.executeScript({
    target: { tabId: tab.id },
    files: ['content.js'],
  });
  const injectErr = extractInjectionError(injectRes);
  if (injectErr) {
    throw new Error(injectErr);
  }

  const callRes = await browser.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => globalThis.clipToNotion?.(),
  });
  const callErr = extractInjectionError(callRes);
  if (callErr) {
    throw new Error(callErr);
  }
  const clip = callRes[0]?.result as Clip | undefined;
  if (!clip) {
    throw new Error('Firefox does not let extensions read this page.');
  }
  return clip;
}

function buildMultiSelect(
  id: string,
  schema: PropertySchema,
  initial: string[],
): { element: HTMLElement; control: MultiSelectControl } {
  const values = [...initial];
  const wrapper = el('div', { class: 'chip-field' });
  const listId = `${id}-options`;
  const datalist = el('datalist', { id: listId });
  for (const option of schema.options) {
    datalist.append(el('option', { value: option }));
  }

  const input = el('input', {
    id,
    type: 'text',
    class: 'chip-input',
    list: listId,
    autocomplete: 'off',
    placeholder: values.length === 0 ? 'Add item...' : '',
  });

  let disabled = false;

  const renderChips = () => {
    for (const chip of wrapper.querySelectorAll('.chip')) {
      chip.remove();
    }
    for (let i = 0; i < values.length; i++) {
      const value = values[i];
      if (value === undefined) {
        continue;
      }
      const chip = el('span', { class: 'chip' });
      chip.append(el('span', { class: 'chip-text' }, value));
      const removeBtn = el('button', {
        type: 'button',
        class: 'chip-remove',
        'aria-label': `Remove ${value}`,
      }, '×');
      removeBtn.disabled = disabled;
      removeBtn.addEventListener('click', () => {
        values.splice(i, 1);
        renderChips();
      });
      chip.append(removeBtn);
      wrapper.insertBefore(chip, input);
    }
    input.placeholder = values.length === 0 ? 'Add item...' : '';
  };

  const addValue = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed || values.includes(trimmed)) {
      return;
    }
    values.push(trimmed);
    renderChips();
  };

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      addValue(input.value);
      input.value = '';
    } else if (e.key === ',') {
      e.preventDefault();
      addValue(input.value);
      input.value = '';
    } else if (e.key === 'Backspace' && input.value === '' && values.length > 0) {
      values.pop();
      renderChips();
    }
  });

  input.addEventListener('input', () => {
    if (input.value.includes(',')) {
      const parts = input.value.split(',');
      const trailing = parts.pop() ?? '';
      for (const part of parts) {
        addValue(part);
      }
      input.value = trailing;
    }
  });

  wrapper.addEventListener('click', (e) => {
    if (e.target === wrapper && !disabled) {
      input.focus();
    }
  });

  wrapper.append(input, datalist);
  renderChips();

  return {
    element: wrapper,
    control: {
      // Include text the user typed but did not confirm with Enter.
      getValue: () => {
        const pending = input.value.trim();
        return pending && !values.includes(pending) ? [...values, pending] : [...values];
      },
      setDisabled: (next: boolean) => {
        disabled = next;
        input.disabled = next;
        for (const btn of wrapper.querySelectorAll<HTMLButtonElement>('.chip-remove')) {
          btn.disabled = next;
        }
      },
    },
  };
}

const INPUT_TYPES: Partial<Record<PropertyType, string>> = {
  url: 'url',
  email: 'email',
  phone_number: 'tel',
  number: 'number',
  date: 'date',
  files: 'url',
};

function buildPropertyRow(
  schema: PropertySchema,
  prefill: FormValue | undefined,
  index: number,
): { row: HTMLElement; control: PropertyControl } {
  const row = el('div', { class: 'prop-row' });
  const inputId = `prop-${index}`;
  const label = el('label', { for: inputId, class: 'prop-label', title: schema.name }, schema.name);
  const controlWrap = el('div', { class: 'prop-control' });

  let control: PropertyControl;

  switch (schema.type) {
    case 'checkbox': {
      const input = el('input', { id: inputId, type: 'checkbox', class: 'field-checkbox' });
      input.checked = prefill === true;
      controlWrap.append(input);
      control = {
        schema,
        getValue: () => input.checked,
        setDisabled: (disabled) => {
          input.disabled = disabled;
        },
      };
      break;
    }
    case 'rich_text': {
      const textarea = el('textarea', {
        id: inputId,
        rows: '1',
        class: 'field-textarea',
      });
      textarea.value = typeof prefill === 'string' ? prefill : '';
      textarea.addEventListener('input', () => autoResize(textarea));
      requestAnimationFrame(() => autoResize(textarea));
      controlWrap.append(textarea);
      control = {
        schema,
        getValue: () => textarea.value,
        setDisabled: (disabled) => {
          textarea.disabled = disabled;
        },
      };
      break;
    }
    case 'select':
    case 'status': {
      const select = el('select', { id: inputId, class: 'field-select' });
      select.append(el('option', { value: '' }, ''));
      const initialStr = typeof prefill === 'string' ? prefill : '';
      const optionSet = new Set(schema.options);
      for (const option of schema.options) {
        select.append(el('option', { value: option }, option));
      }
      // Status options cannot be created via the Notion API; select options can.
      if (schema.type === 'select' && initialStr && !optionSet.has(initialStr)) {
        select.append(el('option', { value: initialStr }, initialStr));
      }
      if (initialStr && (schema.type === 'select' || optionSet.has(initialStr))) {
        select.value = initialStr;
      }
      controlWrap.append(select);
      control = {
        schema,
        getValue: () => select.value,
        setDisabled: (disabled) => {
          select.disabled = disabled;
        },
      };
      break;
    }
    case 'multi_select': {
      const initialArr = Array.isArray(prefill) ? prefill : [];
      const built = buildMultiSelect(inputId, schema, initialArr);
      controlWrap.append(built.element);
      control = {
        schema,
        getValue: built.control.getValue,
        setDisabled: built.control.setDisabled,
      };
      break;
    }
    default: {
      const input = el('input', {
        id: inputId,
        type: INPUT_TYPES[schema.type] ?? 'text',
        class: 'field-input',
      });
      if (schema.type === 'number') {
        input.step = 'any';
      } else if (input.type === 'url') {
        input.placeholder = 'https://...';
      }
      input.value = typeof prefill === 'string' ? prefill : '';
      controlWrap.append(input);
      control = {
        schema,
        getValue: () => input.value,
        setDisabled: (disabled) => {
          input.disabled = disabled;
        },
      };
    }
  }

  row.append(label, controlWrap);
  return { row, control };
}

async function main(): Promise<void> {
  void browser.action.setBadgeText({ text: '' }).catch(() => {});

  const root = document.getElementById('app');
  if (!root) {
    return;
  }

  const settings = await loadSettings();
  const initialSource = defaultSource(settings);
  if (!settings.token || !initialSource) {
    renderSetupView(root);
    return;
  }

  let currentSource: DataSource = initialSource;
  let currentClip: Clip | null = null;
  let propertyControls: PropertyControl[] = [];
  let prefilled: FormValues = {};
  let saving = false;
  let saved = false;
  let contentMode: ContentMode = 'full';
  const contentByMode: Partial<Record<ContentMode, string>> = {};

  const { header, dbSelect } = createHeader(settings.dataSources, currentSource.id, (id) => {
    const next = settings.dataSources.find((ds) => ds.id === id);
    if (!next || next.id === currentSource.id) {
      return;
    }
    currentSource = next;
    setStatus('');
    if (currentClip) {
      renderProperties(currentSource, currentClip);
    }
    void refreshSchema();
  });

  const body = el('div', { class: 'clip-form' });
  const scrollArea = el('div', { class: 'form-scroll' });
  const loadingBanner = el('div', { class: 'loading-banner', role: 'status' }, 'Reading page...');

  const titleLabel = el('label', { for: 'title-input', class: 'visually-hidden' }, 'Title');
  const titleInput = el('textarea', {
    id: 'title-input',
    rows: '1',
    class: 'title-input',
    placeholder: 'Page title',
  });
  titleInput.disabled = true;

  titleInput.addEventListener('input', () => {
    if (/\r|\n/.test(titleInput.value)) {
      const pos = titleInput.selectionStart;
      const before = titleInput.value.slice(0, pos).replace(/\r?\n/g, ' ');
      titleInput.value = titleInput.value.replace(/\r?\n/g, ' ');
      titleInput.setSelectionRange(before.length, before.length);
    }
    autoResize(titleInput);
  });
  titleInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      titleInput.blur();
    }
  });

  const propertiesList = el('div', { class: 'properties-list' });

  const contentSection = el('section', { class: 'content-section' });
  const contentBar = el('div', { class: 'content-bar' });
  const contentLabel = el('label', { for: 'content-input', class: 'content-label' }, 'Content');

  const selectionToggleLabel = el('label', { class: 'toggle-label' });
  selectionToggleLabel.hidden = true;
  const selectionToggle = el('input', { type: 'checkbox', class: 'field-checkbox' });
  selectionToggle.checked = true;
  selectionToggleLabel.append(selectionToggle, document.createTextNode('Selection only'));

  contentBar.append(contentLabel, selectionToggleLabel);

  const contentTextarea = el('textarea', {
    id: 'content-input',
    rows: '10',
    class: 'content-textarea',
    spellcheck: 'false',
  });
  contentTextarea.disabled = true;

  const contentHint = el(
    'p',
    { class: 'content-hint' },
    'No readable content found. Only the properties will be saved.',
  );
  contentHint.hidden = true;

  const updateContentHint = () => {
    contentHint.hidden = contentTextarea.value.trim().length > 0 || currentClip === null;
  };

  contentTextarea.addEventListener('input', () => {
    contentByMode[contentMode] = contentTextarea.value;
    updateContentHint();
  });

  const getModeMarkdown = (clip: Clip, mode: ContentMode): string => {
    const cached = contentByMode[mode];
    if (cached !== undefined) {
      return cached;
    }
    const html = mode === 'selection' ? clip.selectionHtml : clip.contentHtml;
    const md = html ? htmlToNotionMarkdown(html, clip.url) : '';
    contentByMode[mode] = md;
    return md;
  };

  selectionToggle.addEventListener('change', () => {
    if (!currentClip) {
      return;
    }
    contentByMode[contentMode] = contentTextarea.value;
    contentMode = selectionToggle.checked ? 'selection' : 'full';
    contentTextarea.value = getModeMarkdown(currentClip, contentMode);
    updateContentHint();
  });

  contentSection.append(contentBar, contentTextarea, contentHint);
  scrollArea.append(loadingBanner, titleLabel, titleInput, propertiesList, contentSection);

  const footer = el('footer', { class: 'popup-footer' });
  const statusLine = el('p', { class: 'status-line', role: 'status', 'aria-live': 'polite' });
  const saveBtn = el('button', { type: 'button', class: 'btn btn-primary' }, 'Save');
  saveBtn.disabled = true;
  footer.append(statusLine, saveBtn);

  body.append(scrollArea, footer);
  root.replaceChildren(header, body);

  const setStatus = (message: string, kind: '' | 'error' | 'warning' | 'success' = '') => {
    statusLine.textContent = message;
    statusLine.className = kind ? `status-line is-${kind}` : 'status-line';
  };

  const setFormDisabled = (disabled: boolean) => {
    dbSelect.disabled = disabled;
    titleInput.disabled = disabled;
    selectionToggle.disabled = disabled;
    contentTextarea.disabled = disabled;
    saveBtn.disabled = disabled;
    for (const control of propertyControls) {
      control.setDisabled(disabled);
    }
  };

  const renderProperties = (source: DataSource, clip: Clip, edits: FormValues = {}) => {
    const mapping = settings.mappings[source.id] ?? defaultMapping(source);
    const values = initialValues(source, mapping, clip, new Date());
    propertiesList.replaceChildren();
    propertyControls = [];
    prefilled = {};

    const nonTitleProps = source.properties.filter((p) => p.type !== 'title');
    for (let i = 0; i < nonTitleProps.length; i++) {
      const schema = nonTitleProps[i];
      if (!schema) {
        continue;
      }
      let built = buildPropertyRow(schema, values[schema.id], i);
      prefilled[schema.id] = built.control.getValue();
      const edit = edits[schema.id];
      if (edit !== undefined) {
        built = buildPropertyRow(schema, edit, i);
      }
      propertyControls.push(built.control);
      propertiesList.append(built.row);
    }
  };

  /** Values the user changed, for properties that still have the same type in `next`. */
  const editsFor = (next: DataSource): FormValues => {
    const edits: FormValues = {};
    for (const { schema, getValue } of propertyControls) {
      const value = getValue();
      const kept = next.properties.some((p) => p.id === schema.id && p.type === schema.type);
      if (kept && JSON.stringify(value) !== JSON.stringify(prefilled[schema.id])) {
        edits[schema.id] = value;
      }
    }
    return edits;
  };

  /** The form is drawn from the stored schema; redraw it if the database changed in Notion since. */
  const refreshSchema = async () => {
    const { id } = currentSource;
    try {
      const fresh = await getDataSource(settings.token, id);
      settings.dataSources = await saveDataSource(fresh);
      const option = [...dbSelect.options].find((o) => o.value === id);
      if (option) {
        option.textContent = sourceLabel(fresh);
      }
      // While saving, the form must keep matching what was sent. A failed save refreshes again.
      if (currentSource.id !== id || saving || saved) {
        return;
      }
      const changed = !sameProperties(currentSource, fresh);
      const edits = editsFor(fresh);
      currentSource = fresh;
      if (changed && currentClip) {
        renderProperties(fresh, currentClip, edits);
      }
    } catch (err) {
      if (currentSource.id === id && !saving && !saved && !statusLine.textContent) {
        setStatus(errorText(err), 'error');
      }
    }
  };

  const renderSavedFooter = (url: string, warning?: string) => {
    footer.replaceChildren();
    const row = el('div', { class: 'footer-row' });
    row.append(el('span', { class: 'saved-label', role: 'status' }, 'Saved'));
    const openBtn = el('button', { type: 'button', class: 'btn btn-saved-open' }, 'Open in Notion');
    openBtn.addEventListener('click', () => {
      if (isSafeHttpUrl(url)) {
        void browser.tabs.create({ url }).finally(() => window.close());
      } else {
        window.close();
      }
    });
    row.append(openBtn);
    footer.append(row);

    if (warning) {
      footer.append(el('p', { class: 'status-line is-warning', role: 'status' }, warning));
    }
  };

  const handleSave = async () => {
    if (saving || saved || !currentClip) {
      return;
    }
    saving = true;
    saveBtn.textContent = 'Saving...';
    setStatus('');
    setFormDisabled(true);

    const values: FormValues = {};
    const titleProp = currentSource.properties.find((p) => p.type === 'title');
    if (titleProp) {
      values[titleProp.id] = titleInput.value.trim();
    }
    for (const control of propertyControls) {
      values[control.schema.id] = control.getValue();
    }

    const request: SaveRequest = {
      type: 'save',
      dataSourceId: currentSource.id,
      properties: toNotionProperties(currentSource, values),
      markdown: contentTextarea.value,
    };

    try {
      const result = (await browser.runtime.sendMessage(request)) as SaveResult | undefined;
      if (!result) {
        throw new Error('No response from background script.');
      }
      if (!result.ok) {
        throw new Error(result.error);
      }
      saved = true;
      renderSavedFooter(result.url, result.warning);
    } catch (err) {
      setStatus(errorText(err), 'error');
      saveBtn.textContent = 'Save';
      setFormDisabled(false);
    } finally {
      saving = false;
    }
    if (!saved) {
      void refreshSchema();
    }
  };

  saveBtn.addEventListener('click', () => {
    void handleSave();
  });

  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      void handleSave();
    }
  });

  void refreshSchema();

  try {
    const clip = await clipActiveTab();
    currentClip = clip;
    loadingBanner.remove();

    const mapping = settings.mappings[currentSource.id] ?? defaultMapping(currentSource);
    const values = initialValues(currentSource, mapping, clip, new Date());
    const titleProp = currentSource.properties.find((p) => p.type === 'title');
    const prefilledTitle = titleProp && typeof values[titleProp.id] === 'string'
      ? (values[titleProp.id] as string)
      : clip.title;

    titleInput.value = prefilledTitle.replace(/\r?\n/g, ' ');
    titleInput.disabled = false;
    autoResize(titleInput);

    renderProperties(currentSource, clip);

    const hasSelection = clip.selectionHtml.trim().length > 0;
    selectionToggleLabel.hidden = !hasSelection;
    selectionToggle.checked = hasSelection;
    contentMode = hasSelection ? 'selection' : 'full';
    contentTextarea.value = getModeMarkdown(clip, contentMode);
    contentTextarea.disabled = false;
    updateContentHint();

    saveBtn.disabled = false;
  } catch (err) {
    dbSelect.disabled = true;
    renderCannotClip(body, errorText(err));
  }
}

void main();
