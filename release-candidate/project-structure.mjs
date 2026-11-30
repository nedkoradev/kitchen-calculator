import {installDocumentTree} from '../document-tree.mjs';
import {decorateAction} from '../icons.mjs';
import {partLabelIndex} from '../part-labels.mjs';
import {appStorage} from '../safe-storage.mjs';
import {onLanguageChange, t, translateMarkup} from './i18n.mjs';
import {fitWindow} from './panels.mjs';

const placementKey = 'nediq.v3.structure.placement';
const labelOrder = new Intl.Collator('bg', {numeric: true});
const byId = id => document.getElementById(id);

function storedPlacement() {
  try {
    const rect = JSON.parse(appStorage.getItem(placementKey));
    if (rect && ['left', 'top', 'width', 'height'].every(key => Number.isFinite(rect[key]))) return rect;
  } catch {}
}

export function installProjectStructure(options) {
  installDocumentTree(options);
  window.addEventListener('nediq-structure-ready', () => {
    const outline = byId('outlinePanel');
    const main = outline.parentNode;
    const dialog = document.createElement('dialog');
    dialog.id = 'projectStructure';
    dialog.setAttribute('aria-labelledby', 'structureTitle');
    dialog.innerHTML = `<div class="dialogHead"><strong id="structureTitle">Структура</strong></div>
      <nav class="structureModes" aria-label="Режими на структурата">
        <button type="button" aria-pressed="true">Групи</button>
        <button type="button" aria-pressed="false">Детайли</button>
      </nav>`;
    const [groups, details] = dialog.querySelectorAll('.structureModes button');
    const panelList = document.createElement('section');
    panelList.className = 'structureParts';
    panelList.hidden = true;
    panelList.innerHTML = `<input type="search" aria-label="Търси по етикет или наименование" placeholder="Търси по етикет или наименование">
      <ul class="documentTree"></ul><p class="projectHint" role="status" hidden></p>`;
    const search = panelList.querySelector('input');
    const list = panelList.querySelector('ul');
    const empty = panelList.querySelector('p');
    const tree = byId('groupList');
    const actions = outline.querySelector('.outlineActions');
    const hierarchy = document.createElement('section');
    hierarchy.append(tree, actions);
    dialog.append(hierarchy, panelList);
    main.append(dialog);

    const view = fitWindow(dialog, 'Структура', {
      floating: () => {
        const stage = byId('view').getBoundingClientRect();
        return {left: stage.left + 8, top: stage.top + 8, width: Math.min(340, innerWidth - 42),
          height: Math.min(500, Math.max(250, stage.height * .75))};
      },
      initial: storedPlacement(),
      changed: ({left, top, width, height}) => appStorage.setItem(placementKey, JSON.stringify({left, top, width, height})),
    });
    const desktopToggle = document.createElement('button');
    desktopToggle.type = 'button';
    desktopToggle.id = 'structureToggle';
    decorateAction(desktopToggle, 'group', 'Структура', {iconOnly: true});
    byId('shellTools').prepend(desktopToggle);
    const legacyToggle = byId('mobileOutlineToggle');
    const mobileToggle = document.createElement('button');
    mobileToggle.type = 'button';
    mobileToggle.id = legacyToggle.id;
    mobileToggle.textContent = 'Структура';
    decorateAction(mobileToggle, 'group', 'Структура');
    legacyToggle.replaceWith(mobileToggle);
    const toggles = [desktopToggle, mobileToggle];
    for (const toggle of toggles) {
      toggle.setAttribute('aria-controls', dialog.id);
      toggle.setAttribute('aria-expanded', 'false');
      toggle.onclick = () => {
        if (dialog.open) dialog.close();
        else {
          view.show();
          for (const button of toggles) button.setAttribute('aria-expanded', 'true');
          previousActive = undefined;
          renderParts();
        }
      };
    }
    dialog.addEventListener('close', () => {
      if (!dialog.open) for (const button of toggles) button.setAttribute('aria-expanded', 'false');
    });
    dialog.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      dialog.close();
    });
    new MutationObserver(() => {
      if (main.classList.contains('catalogMode') || main.inert) dialog.close();
    }).observe(main, {attributes: true, attributeFilter: ['class', 'inert']});

    let previousRows;
    let previousActive;
    function renderParts(revealSelection = false) {
      if (!dialog.open || panelList.hidden) return;
      const {parts, partNames, selected} = options.getState();
      const ids = partLabelIndex(parts);
      const panels = parts.map(({key}) => ({key, label: ids.get(key), name: partNames[key] || '—'}));
      let filter = search.value.trim().toLowerCase();
      const matches = ({label, name}) => (label + ' ' + name).toLowerCase().includes(filter);
      const selectedPanel = panels.find(({key}) => key === selected);
      if (revealSelection && selected !== previousActive && selectedPanel && !matches(selectedPanel)) {
        search.value = '';
        filter = '';
      }
      const rows = panels.filter(matches).sort((a, b) => labelOrder.compare(a.label, b.label));
      const signature = JSON.stringify(rows);
      const changed = signature !== previousRows;
      if (changed) {
        previousRows = signature;
        const focusedKey = document.activeElement?.dataset.partKey;
        list.replaceChildren(...rows.map(({key, label, name}) => {
          const row = document.createElement('li');
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'treeItem';
          button.dataset.partKey = key;
          button.dataset.userLabel = '';
          button.textContent = label + (name ? ' · ' + name : '');
          button.onclick = () => options.select({kind: 'part', keys: [key]}, false);
          row.append(button);
          return row;
        }));
        [...list.querySelectorAll('button')].find(button => button.dataset.partKey === focusedKey)?.focus({preventScroll: true});
        empty.hidden = !!rows.length;
        empty.textContent = t(parts.length ? 'Няма намерени детайли.' : 'Няма детайли.');
      }
      for (const button of list.querySelectorAll('button')) {
        const active = button.dataset.partKey === selected;
        button.setAttribute('aria-pressed', String(active));
        if (active && (changed || previousActive !== selected)) button.parentElement.scrollIntoView({block: 'nearest', inline: 'nearest'});
      }
      previousActive = selected;
    }
    function setMode(showParts) {
      groups.setAttribute('aria-pressed', String(!showParts));
      details.setAttribute('aria-pressed', String(showParts));
      hierarchy.hidden = showParts;
      panelList.hidden = !showParts;
      previousActive = undefined;
      renderParts();
    }
    groups.onclick = () => setMode(false);
    details.onclick = () => setMode(true);
    search.oninput = () => renderParts();
    for (const event of ['ned-selection-change', 'ned-document-change', 'ned-document-state']) {
      window.addEventListener(event, () => {
        localizeTree();
        renderParts(event === 'ned-selection-change');
      });
    }
    function localizeTree() {
      translateMarkup(tree, {descendants: false});
      const hint = tree.querySelector('.projectHint');
      if (hint) hint.textContent = t('Няма детайли. Добавете шкаф от библиотеката или нов детайл.');
      const hintText = 'Избира текущата външна група; детайлите се редактират отделно.';
      for (const button of tree.querySelectorAll('[data-tree-kind="group"]')) {
        if (button.closest('li').parentElement.closest('details')) button.title = t(hintText);
      }
      translateMarkup(actions);
    }
    const localize = () => {
      localizeTree();
      translateMarkup(dialog.querySelector(".dialogHead"));
      translateMarkup(dialog.querySelector(".structureModes"));
      translateMarkup(search);
      for (const toggle of toggles) translateMarkup(toggle);
      previousRows = undefined;
      renderParts();
    };
    onLanguageChange(localize);
    localize();
  }, {once: true});
}
