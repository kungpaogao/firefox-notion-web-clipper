import { getDataSource, getWorkspaceName, listDataSources } from './lib/notion';
import { CLIP_FIELD_LABELS, defaultMapping, fieldsForType } from './lib/properties';
import { loadSettings, saveDataSource, saveSettings } from './lib/storage';
import type { ClipField, DataSource, PropertyType } from './lib/types';
import { defaultSource, el, errorText, sameProperties, sourceLabel } from './lib/ui';

const NOTION_ORIGIN = 'https://api.notion.com/*';
const CONNECTIONS_URL = 'https://app.notion.com/developers/connections';
const TOKENS_URL = 'https://www.notion.so/developers/tokens';
const OBSIDIAN_CLIPPER_URL = 'https://github.com/obsidianmd/obsidian-clipper';
const DEFUDDLE_URL = 'https://github.com/kepano/defuddle';
const PROJECT_URL = 'https://github.com/kungpaogao/firefox-notion-web-clipper';

const PROPERTY_TYPE_LABELS: Record<PropertyType, string> = {
  title: 'Title',
  rich_text: 'Text',
  url: 'URL',
  date: 'Date',
  select: 'Select',
  multi_select: 'Multi-select',
  status: 'Status',
  checkbox: 'Checkbox',
  number: 'Number',
  email: 'Email',
  phone_number: 'Phone',
  files: 'Files',
};

function formatDbCount(count: number): string {
  return count === 1 ? '1 database' : `${count} databases`;
}

function link(href: string, text: string): HTMLAnchorElement {
  return el('a', { href, target: '_blank', rel: 'noopener' }, text);
}

function buildCredits(): HTMLElement {
  const credit = el('p', { class: 'help-text' });
  credit.append(
    'Inspired by ',
    link(OBSIDIAN_CLIPPER_URL, 'Obsidian Web Clipper'),
    '. Uses its page parser, ',
    link(DEFUDDLE_URL, 'Defuddle'),
    '.',
  );
  const project = el('p', { class: 'help-text' });
  project.append(link(PROJECT_URL, 'Notion Clipper on GitHub'));

  const section = el('section', { class: 'section credits' });
  section.append(el('h2', { class: 'section-title' }, 'Credits'), credit, project);
  return section;
}

function buildInstructions(): HTMLElement {
  const some = el('li');
  some.append(
    el('strong', {}, 'Only pages you pick: '),
    'create a ',
    link(CONNECTIONS_URL, 'developer connection'),
    ' and set its Content access.',
  );
  const all = el('li');
  all.append(
    el('strong', {}, 'Full access: '),
    'create a ',
    link(TOKENS_URL, 'personal access token'),
    ' with the "Notion API" capability.',
  );

  const list = el('ul', { class: 'help-text help-list' });
  list.append(some, all);
  return list;
}

function buildSharingNote(): HTMLParagraphElement {
  return el(
    'p',
    { class: 'help-text' },
    "This token can't see any databases. Add some under your connection's Content access, or check " +
      'that your personal access token has the "Notion API" capability. Then click Refresh databases.',
  );
}

async function main(): Promise<void> {
  const root = document.getElementById('app');
  if (!root) {
    return;
  }

  let settings = await loadSettings();
  let connectionMessage = '';
  let connectionKind: '' | 'error' | 'success' = '';
  let mappingSavedTimer: number | undefined;
  let mappingQueue: Promise<void> = Promise.resolve();

  const showQuietSaved = (node: HTMLElement, text: string) => {
    node.textContent = text;
    if (mappingSavedTimer !== undefined) {
      window.clearTimeout(mappingSavedTimer);
    }
    mappingSavedTimer = window.setTimeout(() => {
      node.textContent = '';
    }, 2000);
  };

  const render = () => {
    root.replaceChildren();

    const header = el('header', { class: 'page-header' });
    const icon = el('img', { src: 'icons/icon.svg', alt: '', class: 'page-icon' });
    header.append(icon, el('h1', { class: 'page-title' }, 'Notion Clipper'));
    root.append(header);

    const connSection = el('section', { class: 'section' });
    connSection.append(el('h2', { class: 'section-title' }, 'Connection'));
    const connCard = el('div', { class: 'card' });
    const connStatus = el('p', {
      class: connectionKind ? `status-line is-${connectionKind}` : 'status-line',
      role: 'status',
      'aria-live': 'polite',
    }, connectionMessage);

    const setConnStatus = (msg: string, kind: '' | 'error' | 'success' = '') => {
      connectionMessage = msg;
      connectionKind = kind;
      connStatus.textContent = msg;
      connStatus.className = kind ? `status-line is-${kind}` : 'status-line';
    };

    if (!settings.token) {
      const tokenField = el('div', { class: 'field' });
      const tokenLabel = el('label', { for: 'token-input', class: 'field-label' }, 'Notion token');
      const inputRow = el('div', { class: 'input-row' });
      const tokenInput = el('input', {
        id: 'token-input',
        type: 'password',
        class: 'input',
        autocomplete: 'off',
        spellcheck: 'false',
        placeholder: 'ntn_...',
      });

      const toggleBtn = el('button', {
        type: 'button',
        class: 'btn',
        'aria-pressed': 'false',
      }, 'Show');
      toggleBtn.addEventListener('click', () => {
        const showing = tokenInput.type === 'text';
        tokenInput.type = showing ? 'password' : 'text';
        toggleBtn.textContent = showing ? 'Show' : 'Hide';
        toggleBtn.setAttribute('aria-pressed', showing ? 'false' : 'true');
      });

      const connectBtn = el('button', { type: 'button', class: 'btn btn-primary' }, 'Connect');

      const handleConnect = () => {
        const token = tokenInput.value.trim();
        if (!token) {
          setConnStatus('Paste a Notion token first.', 'error');
          tokenInput.focus();
          return;
        }

        // Request host permission synchronously before any await to preserve the user gesture.
        const permPromise = browser.permissions.request({ origins: [NOTION_ORIGIN] });
        connectBtn.disabled = true;
        tokenInput.disabled = true;
        toggleBtn.disabled = true;
        connectBtn.textContent = 'Connecting...';
        setConnStatus('');

        void (async () => {
          try {
            const granted = await permPromise;
            if (!granted) {
              setConnStatus(
                'Access to api.notion.com is required to read your databases and save clipped pages.',
                'error',
              );
              return;
            }

            const [workspaceName, dataSources] = await Promise.all([
              getWorkspaceName(token),
              listDataSources(token),
            ]);

            const defaultDataSourceId = dataSources.some(
              (ds) => ds.id === settings.defaultDataSourceId,
            )
              ? settings.defaultDataSourceId
              : (dataSources[0]?.id ?? '');

            await saveSettings({ token, workspaceName, dataSources, defaultDataSourceId });
            settings = { ...settings, token, workspaceName, dataSources, defaultDataSourceId };
            tokenInput.value = '';

            render();
          } catch (err) {
            setConnStatus(errorText(err), 'error');
          } finally {
            connectBtn.disabled = false;
            tokenInput.disabled = false;
            toggleBtn.disabled = false;
            connectBtn.textContent = 'Connect';
          }
        })();
      };

      connectBtn.addEventListener('click', handleConnect);
      tokenInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          handleConnect();
        }
      });

      inputRow.append(tokenInput, toggleBtn, connectBtn);
      tokenField.append(tokenLabel, inputRow);
      connCard.append(tokenField, buildInstructions(), connStatus);
    } else {
      const row = el('div', { class: 'connected-row' });
      const info = el('div', { class: 'connected-info' });
      const wsLabel = settings.workspaceName
        ? `Connected to ${settings.workspaceName}`
        : 'Connected to Notion';
      info.append(
        el('p', { class: 'connected-workspace' }, wsLabel),
        el('p', { class: 'connected-meta' }, formatDbCount(settings.dataSources.length)),
      );

      const actions = el('div', { class: 'button-group' });
      const refreshBtn = el('button', { type: 'button', class: 'btn' }, 'Refresh databases');
      const disconnectBtn = el(
        'button',
        { type: 'button', class: 'btn btn-danger' },
        'Disconnect',
      );

      refreshBtn.addEventListener('click', () => {
        void (async () => {
          refreshBtn.disabled = true;
          disconnectBtn.disabled = true;
          refreshBtn.textContent = 'Refreshing...';
          setConnStatus('');
          try {
            const fresh = await loadSettings();
            if (!fresh.token) {
              settings = fresh;
              render();
              return;
            }
            const dataSources = await listDataSources(fresh.token);
            const defaultDataSourceId = dataSources.some(
              (ds) => ds.id === fresh.defaultDataSourceId,
            )
              ? fresh.defaultDataSourceId
              : (dataSources[0]?.id ?? '');
            await saveSettings({ dataSources, defaultDataSourceId });
            settings = { ...fresh, dataSources, defaultDataSourceId };
            setConnStatus(`Refreshed (${formatDbCount(dataSources.length)}).`, 'success');
            render();
          } catch (err) {
            setConnStatus(errorText(err), 'error');
          } finally {
            refreshBtn.disabled = false;
            disconnectBtn.disabled = false;
            refreshBtn.textContent = 'Refresh databases';
          }
        })();
      });

      disconnectBtn.addEventListener('click', () => {
        void (async () => {
          // The default database and mappings are kept for when an expired token is replaced.
          const patch = { token: '', workspaceName: '', dataSources: [] };
          await saveSettings(patch);
          settings = { ...settings, ...patch };
          setConnStatus('Disconnected. Your default database and mappings were kept.');
          render();
        })();
      });

      actions.append(refreshBtn, disconnectBtn);
      row.append(info, actions);
      connCard.append(row);
      if (settings.dataSources.length === 0) {
        connCard.append(buildSharingNote());
      }
      connCard.append(connStatus);
    }

    connSection.append(connCard);
    const credits = buildCredits();
    root.append(connSection, credits);

    if (!settings.token || settings.dataSources.length === 0) {
      return;
    }

    const activeSource = defaultSource(settings);
    if (!activeSource) {
      return;
    }

    const dbSection = el('section', { class: 'section' });
    dbSection.append(el('h2', { class: 'section-title' }, 'Default database'));

    const dbField = el('div', { class: 'field' });
    const dbLabel = el(
      'label',
      { for: 'default-db-select', class: 'field-label' },
      'Database preselected in the popup',
    );
    const dbSelect = el('select', { id: 'default-db-select', class: 'select' });
    for (const source of settings.dataSources) {
      const opt = el('option', { value: source.id }, sourceLabel(source));
      if (source.id === activeSource.id) {
        opt.selected = true;
      }
      dbSelect.append(opt);
    }

    const mappingSection = el('section', { class: 'section' });
    const mappingHeader = el('div', { class: 'section-header' });
    const mappingTitle = el('h2', { class: 'section-title' }, 'Property mapping');
    const mappingActions = el('div', { class: 'mapping-actions' });
    const mappingStatus = el('span', { class: 'quiet-status', role: 'status', 'aria-live': 'polite' });
    const resetBtn = el('button', { type: 'button', class: 'btn btn-sm' }, 'Reset to automatic');
    mappingActions.append(mappingStatus, resetBtn);
    mappingHeader.append(mappingTitle, mappingActions);

    const mappingNote = el(
      'p',
      { class: 'help-text' },
      'Choose which page metadata prefills each property. The title property is always the page title.',
    );
    const tableContainer = el('div');

    let selectedSourceId = activeSource.id;

    const renderMappingTable = (source: DataSource) => {
      const hasCustom = Object.prototype.hasOwnProperty.call(settings.mappings, source.id);
      resetBtn.disabled = !hasCustom;
      tableContainer.replaceChildren();

      const nonTitleProps = source.properties.filter((p) => p.type !== 'title');
      if (nonTitleProps.length === 0) {
        tableContainer.append(
          el('p', { class: 'help-text' }, 'This database has no other supported properties.'),
        );
        return;
      }

      const activeMapping = settings.mappings[source.id] ?? defaultMapping(source);
      const wrap = el('div', { class: 'table-wrap' });
      const table = el('table', { class: 'mapping-table' });
      const thead = el('thead');
      const headRow = el('tr');
      headRow.append(
        el('th', { scope: 'col' }, 'Property'),
        el('th', { scope: 'col' }, 'Type'),
        el('th', { scope: 'col' }, 'Prefill from'),
      );
      thead.append(headRow);
      table.append(thead);

      const tbody = el('tbody');
      for (const prop of nonTitleProps) {
        const tr = el('tr');
        tr.append(
          el('td', { class: 'prop-name' }, prop.name),
          el('td', { class: 'prop-type' }, PROPERTY_TYPE_LABELS[prop.type]),
        );

        const mapCell = el('td', { class: 'prop-map-cell' });
        const allowedFields = fieldsForType(prop.type);

        if (allowedFields.length === 0) {
          mapCell.append(el('span', { class: 'manual-note' }, 'Fill in by hand'));
        } else {
          const select = el('select', {
            class: 'select',
            'aria-label': `Prefill ${prop.name}`,
          });
          select.append(el('option', { value: '' }, 'Leave empty'));
          for (const field of allowedFields) {
            select.append(el('option', { value: field }, CLIP_FIELD_LABELS[field]));
          }
          select.value = activeMapping[prop.id] ?? '';

          select.addEventListener('change', () => {
            const sourceId = source.id;
            const propId = prop.id;
            const chosen = select.value as ClipField | '';
            mappingQueue = mappingQueue
              .then(async () => {
                const fresh = await loadSettings();
                const freshSource = fresh.dataSources.find((ds) => ds.id === sourceId) ?? source;
                const nextMapping = { ...(fresh.mappings[sourceId] ?? defaultMapping(freshSource)) };
                if (chosen === '') {
                  delete nextMapping[propId];
                } else {
                  nextMapping[propId] = chosen;
                }
                const nextMappings = { ...fresh.mappings, [sourceId]: nextMapping };
                await saveSettings({ mappings: nextMappings });
                settings = { ...fresh, mappings: nextMappings };
                resetBtn.disabled = false;
                showQuietSaved(mappingStatus, 'Saved');
              })
              .catch((err) => {
                mappingStatus.textContent = errorText(err);
              });
          });

          mapCell.append(select);
        }

        tr.append(mapCell);
        tbody.append(tr);
      }

      table.append(tbody);
      wrap.append(table);
      tableContainer.append(wrap);
    };

    /** The table is drawn from the stored schema; redraw it if the database changed in Notion since. */
    const refreshSchema = async (shown: DataSource) => {
      const isShown = () => tableContainer.isConnected && selectedSourceId === shown.id;
      try {
        const fresh = await getDataSource(settings.token, shown.id);
        const dataSources = await saveDataSource(fresh);
        settings = { ...settings, dataSources };
        if (isShown() && !sameProperties(shown, fresh)) {
          renderMappingTable(fresh);
        }
      } catch (err) {
        if (isShown()) {
          setConnStatus(errorText(err), 'error');
        }
      }
    };

    dbSelect.addEventListener('change', () => {
      const nextId = dbSelect.value;
      const nextSource = settings.dataSources.find((ds) => ds.id === nextId);
      if (!nextSource) {
        return;
      }
      selectedSourceId = nextId;
      void saveSettings({ defaultDataSourceId: nextId }).then(() => {
        settings = { ...settings, defaultDataSourceId: nextId };
      });
      mappingStatus.textContent = '';
      renderMappingTable(nextSource);
      void refreshSchema(nextSource);
    });

    resetBtn.addEventListener('click', () => {
      const sourceId = selectedSourceId;
      mappingQueue = mappingQueue
        .then(async () => {
          const fresh = await loadSettings();
          const nextMappings = { ...fresh.mappings };
          delete nextMappings[sourceId];
          await saveSettings({ mappings: nextMappings });
          settings = { ...fresh, mappings: nextMappings };
          const current = settings.dataSources.find((ds) => ds.id === sourceId);
          if (current) {
            renderMappingTable(current);
          }
          showQuietSaved(mappingStatus, 'Saved');
        })
        .catch((err) => {
          mappingStatus.textContent = errorText(err);
        });
    });

    dbField.append(dbLabel, dbSelect);
    dbSection.append(dbField);
    mappingSection.append(mappingHeader, mappingNote, tableContainer);

    renderMappingTable(activeSource);
    credits.before(dbSection, mappingSection);
    void refreshSchema(activeSource);
  };

  render();
}

void main();
