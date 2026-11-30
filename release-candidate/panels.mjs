import {t} from './i18n.mjs';
import {decorateAction} from '../icons.mjs';
import {nedConfirmAction, nedConfirmDelete, nedPromptName} from '../ui-messages.mjs';
import {createPilotMaterialEditor} from './material-editor.mjs';
import {createTransportReport} from './transport-report.mjs';
import {inCut} from '../appliance.mjs';

const byId = id => document.getElementById(id);
const element = (tag, className) => Object.assign(document.createElement(tag), {className});
const edges = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];
const margin = 6;

function viewport() {
  const view = window.visualViewport;
  return {left: (view?.offsetLeft ?? 0) + margin, top: (view?.offsetTop ?? 0) + margin,
    width: Math.max(1, (view?.width ?? window.innerWidth) - 2 * margin),
    height: Math.max(1, (view?.height ?? window.innerHeight) - 2 * margin)};
}

function limit(rect, area) {
  const width = Math.min(area.width, Math.max(300, rect.width));
  const height = Math.min(area.height, Math.max(240, rect.height));
  return {width, height,
    left: Math.max(area.left, Math.min(rect.left, area.left + area.width - width)),
    top: Math.max(area.top, Math.min(rect.top, area.top + area.height - height))};
}

function action(label, icon, click) {
  const button = Object.assign(document.createElement('button'), {type: 'button', onclick: click});
  if (icon) decorateAction(button, icon, label, {iconOnly: true});
  else button.textContent = label;
  return button;
}

export function fitWindow(dialog, title, {floating, initial, changed} = {}) {
  const head = dialog.querySelector(':scope > .dialogHead') ?? element('div', 'dialogHead');
  if (!head.parentNode) {
    const heading = document.createElement('strong');
    heading.textContent = title;
    head.append(heading);
    dialog.prepend(head);
  }
  if (!dialog.getAttribute('aria-labelledby')) dialog.setAttribute('aria-label', title);
  const content = element('div', 'pilotWindowBody');
  content.append(...Array.from(dialog.children).filter(node => node !== head));
  dialog.append(content);
  dialog.classList.add('pilotWindow');
  const controls = element('div', 'pilotWindowControls');
  // Keep the existing shared dialog close action and drag handle.
  let close = head.querySelector('button');
  if (!close) {
    close = action(t('Затваряне на прозореца'), 'close', () => dialog.requestClose());
    head.append(close);
  }
  const maximize = action('Разгъни прозореца', 'room', toggle);
  controls.append(maximize);
  close.after(controls);
  let saved = initial;
  let expanded = false;
  let restoreFocus;

  function compact() { return !floating && viewport().width < 620; }
  function apply(rect) {
    const x = Number.parseFloat(dialog.style.getPropertyValue('--dialog-x')) || 0;
    const y = Number.parseFloat(dialog.style.getPropertyValue('--dialog-y')) || 0;
    if (!floating) {
      dialog.style.removeProperty('--dialog-x');
      dialog.style.removeProperty('--dialog-y');
    }
    const position = floating ? {...rect, left: rect.left - x, top: rect.top - y} : rect;
    for (const [key, value] of Object.entries(position)) dialog.style.setProperty('--pilot-' + key, value + 'px');
  }
  function layout() {
    const area = viewport();
    const width = Math.round(area.width * 0.8);
    const height = Math.round(area.height * 0.8);
    apply(compact() || expanded ? area : limit(saved ?? floating?.() ?? {
      width, height, left: area.left + (area.width - width) / 2, top: area.top + (area.height - height) / 2,
    }, area));
    dialog.dataset.full = String(compact() || expanded);
    maximize.hidden = compact();
    decorateAction(maximize, 'room', expanded ? 'Възстанови прозореца' : 'Разгъни прозореца', {iconOnly: true});
    maximize.setAttribute('aria-pressed', String(expanded));
  }
  function remember() {
    if (dialog.open && !compact() && !expanded) {
      saved = dialog.getBoundingClientRect().toJSON();
      changed?.(saved);
    }
  }
  function toggle() {
    remember();
    expanded = !expanded;
    layout();
  }
  const keyboard = action('Премести или преоразмери прозореца', 'group', () => keyboard.focus());
  keyboard.className = 'pilotKeyboardMove';
  keyboard.title = 'Стрелки: преместване. Shift + стрелки: размер.';
  keyboard.setAttribute('aria-description', keyboard.title);
  controls.prepend(keyboard);
  keyboard.addEventListener('keydown', event => {
    const delta = {ArrowLeft: [-24, 0], ArrowRight: [24, 0], ArrowUp: [0, -24], ArrowDown: [0, 24]}[event.key];
    if (!delta || compact() || expanded) return;
    event.preventDefault();
    const rect = dialog.getBoundingClientRect().toJSON();
    const [x, y] = delta;
    if (event.shiftKey) { rect.width += x; rect.height += y; }
    else { rect.left += x; rect.top += y; }
    saved = limit(rect, viewport());
    apply(saved);
    changed?.(saved);
  });
  head.addEventListener('pointerdown', event => {
    if ((compact() || expanded) && !event.target.closest('button')) event.stopImmediatePropagation();
  }, true);
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    head.addEventListener(event, e => {
      if (!floating || !e.target.closest('button')) remember();
    });
  }
  for (const direction of edges) {
    const handle = element('span', 'pilotResize');
    handle.dataset.edge = direction;
    handle.setAttribute('aria-hidden', 'true');
    let start;
    handle.onpointerdown = event => {
      if (!event.isPrimary || event.button !== 0 || compact() || expanded) return;
      event.preventDefault();
      handle.setPointerCapture(event.pointerId);
      start = {x: event.clientX, y: event.clientY, rect: dialog.getBoundingClientRect().toJSON()};
    };
    handle.onpointermove = event => {
      if (!start || !handle.hasPointerCapture(event.pointerId)) return;
      const area = viewport();
      const {left, top, width, height, right, bottom} = start.rect;
      const x = event.clientX - start.x, y = event.clientY - start.y;
      const nextLeft = direction.includes('w') ? Math.max(area.left, Math.min(right - 300, left + x)) : left;
      const nextTop = direction.includes('n') ? Math.max(area.top, Math.min(bottom - 240, top + y)) : top;
      saved = limit({left: nextLeft, top: nextTop,
        width: direction.includes('w') ? right - nextLeft : direction.includes('e') ? Math.min(width + x, area.left + area.width - left) : width,
        height: direction.includes('n') ? bottom - nextTop : direction.includes('s') ? Math.min(height + y, area.top + area.height - top) : height,
      }, area);
      apply(saved);
    };
    handle.onlostpointercapture = () => { if (start && saved) changed?.(saved); start = undefined; };
    dialog.append(handle);
  }
  const resize = () => { if (dialog.open) layout(); };
  window.addEventListener('resize', resize);
  window.visualViewport?.addEventListener('resize', resize);
  window.visualViewport?.addEventListener('scroll', resize);
  dialog.addEventListener('beforetoggle', event => {
    if (event.newState !== 'open') return;
    restoreFocus = document.activeElement;
    layout();
  });
  dialog.addEventListener('close', () => {
    if (!dialog.open && restoreFocus?.isConnected) {
      restoreFocus.focus();
    }
  });
  if (!dialog.isConnected) document.body.append(dialog);
  return {dialog, content, show() {
    if (dialog.open) return;
    if (floating) dialog.show();
    else dialog.showModal();
    const focus = content.querySelector('button:not([disabled]), select, input') ?? close;
    focus.focus();
  }};
}

function protectMaterialEditors(onApply) {
  const formState = form => Array.from(form.querySelectorAll('input,select,textarea'),
    input => [input.type === 'file' ? input.files.length : input.value, input.checked]);
  const observed = new WeakSet();
  new MutationObserver(records => {
    for (const {target} of records) {
      if (!target.open || observed.has(target) || !target.matches('dialog.materialEditDialog')) continue;
      // This legacy guard owns only the v2 material forms. The v3 cloud base
      // editor has its own cancel/dirty confirmation; observing both causes
      // duplicate confirmation dialogs and can discard the wrong draft.
      if (target.classList.contains('pilotMaterialEditorDialog')) continue;
      if (!target.querySelector('.materialAppearance,.extraServiceRows')) continue;
      const form = target.querySelector('form');
      if (!form) continue;
      observed.add(target);
      const initial = JSON.stringify(formState(form));
      let confirming = false;
      target.addEventListener('cancel', async event => {
        if (JSON.stringify(formState(form)) === initial) return;
        event.preventDefault();
        if (confirming) return;
        confirming = true;
        try {
          if (await nedConfirmAction('Има незаписани промени. Да ги отхвърля ли?')) target.close();
        } finally { confirming = false; }
      });
      form.addEventListener('submit', () => queueMicrotask(() => { if (!target.open) onApply(); }));
    }
  }).observe(document.body, {subtree: true, attributes: true, attributeFilter: ['open']});
}

export function installPilotPanels({renderMaterials, renderReport, transportContext, transportCatalog, logout, fallback, openSharing, onMaterialApply, canEdit}) {
  const create = (id, title, existing = byId(id)) => {
    const dialog = existing ?? document.createElement('dialog');
    dialog.id = id;
    return fitWindow(dialog, title);
  };
  const materials = create('pilotMaterials', t('Материали'));
  const reports = create('pilotReports', t('Справки'));
  const library = create('pilotLibrary', t('Обща библиотека'));
  const settings = create('settingsDialog', t('Настройки'));
  const space = create('nedSpaceDialog', t('Информация за хранилището'));
  const photos = create('nedPhotosDialog', t('Снимки за фладер'));
  create('helpDialog', t('Помощ'));
  create('uiCatalogDialog', t('UI каталог'));
  const extra = byId('projectExtraPane');
  const baseBar = element('section', 'pilotMaterialBaseBar');
  baseBar.hidden = true;
  const baseField = document.createElement('label');
  baseField.className = 'pilotMaterialBaseField';
  const baseLabel = document.createElement('span');
  baseLabel.textContent = t('Активна материална база');
  const baseSelect = document.createElement('select');
  baseSelect.id = 'pilotActiveMaterialBase';
  baseSelect.setAttribute('aria-label', t('Активна материална база'));
  baseField.append(baseLabel, baseSelect);
  const baseActions = element('div', 'pilotMaterialBaseActions');
  const baseStatus = document.createElement('p');
  baseStatus.className = 'pilotMaterialBaseStatus';
  baseStatus.setAttribute('role', 'status');
  const basePreview = element('div', 'pilotMaterialBasePreview');
  baseBar.append(baseField, baseActions, baseStatus, basePreview);
  materials.content.append(baseBar);
  materials.content.append(extra);
  let materialControlApi = null;
  let reloadBaseButton = null;

  function setBaseStatus(message, isError = false) {
    baseStatus.textContent = message;
    baseStatus.classList.toggle('pilotError', isError);
    if (reloadBaseButton) reloadBaseButton.hidden = !isError || message !== t('Базата е променена в друг прозорец. Откажи редакцията и зареди базата отново.');
    baseStatus.classList.toggle('pilotSuccess', !isError && message === t('Промените са успешно записани в базата.'));
  }
  function setBaseOptions(result = {}) {
    const items = Array.isArray(result.items) ? result.items : [];
    const prior = baseSelect.value;
    baseSelect.replaceChildren(new Option(items.length ? 'Избери база…' : 'Няма материални бази', ''));
    for (const item of items) baseSelect.add(new Option(item.name, item.id));
    baseSelect.value = items.some(item => item.id === prior) ? prior :
      items.some(item => item.id === result.defaultBaseId) ? result.defaultBaseId :
      items.some(item => item.id === materialControlApi?.activeBaseId) ? materialControlApi.activeBaseId : '';
  }
  function setActiveBase(id, name) {
    baseSelect.value = id || '';
    baseSelect.dataset.activeId = id || '';
    baseSelect.dataset.activeName = name || '';
  }
  let savingBase = false;
  function setBaseBusy(busy) {
    savingBase = busy;
    baseSelect.disabled = busy;
    baseActions.inert = busy;
    basePreview.inert = busy;
    baseBar.setAttribute('aria-busy', String(busy));
  }
  const baseEditor = createPilotMaterialEditor(basePreview, dirty => {
    if (dirty) setBaseStatus(t('Има незаписани промени. Натисни „Запази базата“.'));
  }, async candidate => {
    if (savingBase || !materialControlApi) throw Error('unavailable');
    setBaseBusy(true);
    setBaseStatus(t('Записване в базата…'));
    try {
      const result = await materialControlApi.save(candidate);
      setBaseStatus(t('Промените са успешно записани в базата.'));
      return result;
    } catch (error) {
      setBaseStatus(t(error.code === 'material-base-conflict' || error.message === 'material-base-conflict'
        ? 'Базата е променена в друг прозорец. Откажи редакцията и зареди базата отново.'
        : 'Записът не е потвърден. Опитай отново.'), true);
      throw error;
    } finally { setBaseBusy(false); }
  });
  materials.dialog.addEventListener('cancel', async event => {
    if (savingBase || baseEditor.isPending()) { event.preventDefault(); return; }
    if (!baseEditor.isDirty()) return;
    event.preventDefault();
    if (await nedConfirmAction('Има незаписани промени в материалната база. Да ги отхвърля ли?')) {
      // Reload the confirmed catalog before closing, rather than silently
      // leaving a dirty copy that could be accidentally saved later.
      try {
        await materialControlApi.activate(baseEditor.id, true, true);
        materials.dialog.close();
      } catch (error) { setBaseStatus(error.message, true); }
    }
  });
  function showBasePreview(base) {
    basePreview.hidden = !base;
    baseEditor.setBase(base);
  }
  function installMaterialBases(api) {
    materialControlApi = api;
    baseBar.hidden = false;
    baseActions.replaceChildren();
    const textAction = (label, icon, click) => {
      const node = Object.assign(document.createElement('button'), {type: 'button', onclick: click});
      node.textContent = label;
      decorateAction(node, icon, label);
      return node;
    };
    const create = textAction(t('Нова база'), 'horizontal', async () => {
      const name = await nedPromptName('Име на новата материална база', '', {
        heading: t('Нова материална база'),
        okLabel: t('Създай'),
      });
      if (!name) return;
      create.disabled = save.disabled = true;
      try {
        const result = await api.create(name, baseEditor.getData());
        setActiveBase(result.id, result.name);
        showBasePreview(result);
        setBaseStatus('Създадена е база „' + result.name + '“.');
      } catch (error) {
        setBaseStatus(error.message, true);
      } finally {
        create.disabled = save.disabled = false;
      }
    });
    const save = textAction(t('Запази базата'), 'save', async () => {
      if (savingBase || !baseEditor.id) return;
      try { await baseEditor.save(); } catch { /* shared save path displays the error */ }
    });
    const rename = textAction(t('Преименувай'), 'edit', async () => {
      const current = baseSelect.dataset.activeName;
      if (!baseSelect.dataset.activeId) {
        setBaseStatus('Избери база за преименуване.', true);
        return;
      }
      const name = await nedPromptName('Ново име на материалната база', current, {
        heading: 'Преименуване',
        okLabel: t('Преименувай'),
      });
      if (!name) return;
      rename.disabled = true;
      try {
        const result = await api.rename(baseSelect.dataset.activeId, name);
        setActiveBase(result.id, result.name);
        setBaseStatus('Базата е преименувана на „' + result.name + '“.');
        const listing = await api.refresh();
        setBaseOptions(listing);
        setActiveBase(result.id, result.name);
      } catch (error) {
        setBaseStatus(error.message, true);
      } finally {
        rename.disabled = false;
      }
    });
    const remove = textAction(t('Изтрий базата'), 'trash', async () => {
      const id = baseSelect.dataset.activeId;
      const name = baseSelect.dataset.activeName;
      if (!id) {
        setBaseStatus('Избери база за изтриване.', true);
        return;
      }
      if (!await nedConfirmDelete('Да изтрия ли материалната база „' + name + '“?')) return;
      remove.disabled = true;
      try {
        await api.remove(id);
        showBasePreview(null);
        setActiveBase('', '');
        setBaseStatus('Базата „' + name + '“ е изтрита.');
        const listing = await api.refresh();
        setBaseOptions(listing);
      } catch (error) {
        setBaseStatus(error.message, true);
      } finally {
        remove.disabled = false;
      }
    });
    reloadBaseButton = textAction(t('Презареди базата'), 'open', async () => {
      if (savingBase || baseEditor.isPending() || !baseEditor.id) return;
      if (baseEditor.isDirty() && !await nedConfirmAction('Има незаписани промени в материалната база. Да ги отхвърля ли?')) return;
      setBaseBusy(true);
      try {
        const base = await api.activate(baseEditor.id, true, true);
        setBaseStatus(t('Базата е заредена отново.'));
      } catch (error) { setBaseStatus(error.message, true); reloadBaseButton.hidden = false; }
      finally { setBaseBusy(false); }
    });
    reloadBaseButton.hidden = true;
    baseActions.append(create, save, rename, remove, reloadBaseButton);
    baseSelect.onchange = async () => {
      if (savingBase || baseEditor.isPending()) { baseSelect.value = baseEditor.id; return; }
      const requested = baseSelect.value;
      if (!requested) return;
      if (baseEditor.isDirty() && !await nedConfirmAction('Има незаписани промени в материалната база. Да ги отхвърля ли?')) {
        baseSelect.value = baseEditor.id;
        return;
      }
      baseSelect.disabled = true;
      try {
        const base = await api.activate(requested, false, true);
        setActiveBase(base.id, base.name);
        showBasePreview(base);
        if (!baseStatus.textContent.includes('Записаният документ запазва своята материална база')) {
          setBaseStatus('Активна база: ' + base.name);
        }
      } catch (error) {
        baseSelect.value = baseEditor.id;
        setBaseStatus(error.message, true);
      } finally {
        baseSelect.disabled = false;
      }
    };
    void api.refresh().then(result => setBaseOptions(result)).catch(error => setBaseStatus(error.message, true));
  }
  const results = byId('projectResults');
  // Reuse the report tables without switching the editor out of its 3D tab.
  reports.content.append(results);
  const summaries = ['projectSummary', 'projectCutPane', 'projectCostPane'];
  const transport = createTransportReport(inCut, transportCatalog);
  reports.content.append(transport.root);
  reports.dialog.addEventListener('close', () => { if (!reports.dialog.open) transport.hide(); });
  function showReport(kind, scope) {
    if (!canEdit()) return;
    if (kind === 'transport') {
      results.hidden = true;
      transport.show(transportContext(scope));
    } else {
      transport.hide();
      renderReport(scope);
      if (results.parentElement !== reports.content) reports.content.append(results);
      results.hidden = false;
      for (const id of summaries) byId(id).hidden = id !== 'projectSummary' && id !== (kind === 'costs' ? 'projectCostPane' : 'projectCutPane');
    }
    for (const [type, button] of reportButtons) button.setAttribute('aria-pressed', String(type === kind));
    reports.show();
  }
  // Share the library's responsive tab navigation with the reports window.
  const reportChoices = element('nav', 'pilotLibraryFolderBar');
  reportChoices.setAttribute('aria-label', t('Вид справка'));
  const reportButtons = [
    ['cut', action(t('Разкрой'), null, () => showReport('cut'))],
    ['costs', action(t('Себестойност'), null, () => showReport('costs'))],
    ['transport', action(t('Подреждане за транспорт'), null, () => showReport('transport'))],
  ];
  for (const [kind, button] of reportButtons) {
    button.classList.add('pilotLibraryFolderTab');
    button.setAttribute('aria-pressed', String(kind === 'cut'));
    reportChoices.append(button);
  }
  reports.content.prepend(reportChoices);
  function showMaterials() {
    if (!canEdit()) return;
    if (extra.parentElement !== materials.content) materials.content.append(extra);
    if (materialControlApi) void materialControlApi.refresh().catch(error => setBaseStatus(error.message, true));
    // The legacy editor belongs to the current document, not the selected cloud base.
    // Never show it beside the editable, isolated cloud catalog.
    extra.hidden = true;
    materials.show();
    if (materialControlApi && !baseEditor.id && baseSelect.value) {
      void materialControlApi.activate(baseSelect.value, false, true).catch(error => setBaseStatus(error.message, true));
    }
  }
  const sections = settings.content.querySelector('.settingsSections');
  const addSection = (title, control) => {
    const section = document.createElement('section');
    const heading = document.createElement('h3');
    heading.textContent = title;
    section.append(heading, control);
    sections.append(section);
  };
  if (logout) addSection('Акаунт', logout);
  if (fallback) addSection('За приложението', fallback);
  const diagnostics = element('div', 'pilotDiagnostics');
  addSection('Диагностика', diagnostics);

  const projectsMenuItem = byId('libraryMenu')?.querySelector('[role="menuitem"]');
  if (projectsMenuItem) projectsMenuItem.onclick = () => byId('navLibrary').click();
  byId('commandLogout')?.remove();
  const sharingControl = byId('sharingOpen');
  if (sharingControl && openSharing) sharingControl.onclick = () => {
    sharingControl.closest('details').open = false;
    settings.dialog.close();
    openSharing();
  };
  else sharingControl?.remove();
  const transportMenuItem = action(t('Подреждане за транспорт'), null);
  transportMenuItem.id = 'navTransport';
  transportMenuItem.setAttribute('role', 'menuitem');
  byId('reportsMenu').querySelector('.documentMenuItems').append(transportMenuItem);
  const commands = new Map([
    ['navMaterials', showMaterials], ['navCut', () => showReport('cut')], ['navCosts', () => showReport('costs')],
    ['navTransport', () => showReport('transport')],
    ['tabProjectCut', () => showReport('cut')], ['tabProjectCosts', () => showReport('costs')],
    ['nedSpaceOpen', space.show], ['nedPhotosOpen', photos.show],
    ['foldersOpen', () => byId('navLibrary').click()],
  ]);
  window.addEventListener('click', event => {
    const trigger = event.target.closest?.('button');
    const command = commands.get(trigger?.id);
    if (command && document.body.dataset.stageAuth === 'active') {
      event.preventDefault();
      event.stopImmediatePropagation();
      const menu = trigger.closest('.shellMenu[open]');
      if (menu) {
        menu.open = false;
        menu.querySelector('summary').focus();
      }
      command();
    }
  }, true);
  window.addEventListener('ned-report-request', event => {
    if (document.body.dataset.stageAuth !== 'active') return;
    event.stopImmediatePropagation();
    showReport(event.detail?.kind, event.detail?.scope);
  }, true);
  protectMaterialEditors(onMaterialApply);
  let finishLibrary;
  library.dialog.addEventListener('close', () => { if (!library.dialog.open) finishLibrary?.(null); });
  return {
    diagnostics,
    installMaterialBases,
    setMaterialBases: setBaseOptions,
    setActiveMaterialBase: setActiveBase,
    showMaterialBasePreview: showBasePreview,
    setMaterialBaseStatus: setBaseStatus,
    library(build) {
      if (library.dialog.open) return Promise.resolve(null);
      return new Promise(resolve => {
        finishLibrary = result => {
          finishLibrary = undefined;
          library.dialog.close();
          resolve(result);
        };
        library.content.replaceChildren();
        build(library.content, finishLibrary);
        library.show();
      });
    },
  };
}
