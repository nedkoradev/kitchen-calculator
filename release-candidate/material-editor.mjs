import {t} from './i18n.mjs';
import {nedConfirmAction, nedConfirmDelete} from '../ui-messages.mjs';
import {validTextureUrl} from '../grain.mjs';
import {photoOrientation} from '../photo-orientation.mjs';
import {installMaterialPhotoEditor} from '../material-photo-editor.mjs';

const sections = [
  {key: 'pdcMaterials', title: 'ПДЧ материали', fields: [
    ['name', 'Материал'], ['fullW', 'Ширина на цял лист (мм)', 'number'],
    ['fullH', 'Височина на цял лист (мм)', 'number'], ['halfW', 'Ширина на половин лист (мм)', 'number'],
    ['halfH', 'Височина на половин лист (мм)', 'number'], ['fullPrice', 'Цена цял лист (€)', 'number'],
    ['halfPrice', 'Цена половин лист (€)', 'number'], ['color', 'Цвят'],
    ['url', 'Връзка към доставчик'], ['textureUrl', 'Текстура (URL)'],
    ['textureWidthMm', 'Ширина на текстурата (мм)', 'number'],
    ['textureHeightMm', 'Височина на текстурата (мм)', 'number'],
    ['grainRequired', 'Посока на фладера е важна', 'checkbox']]},
  {key: 'backMaterials', title: 'Гръб HDF', fields: [
    ['name', 'Материал'], ['thick', 'Дебелина (мм)', 'number'],
    ['fullW', 'Ширина на цял лист (мм)', 'number'], ['fullH', 'Височина на цял лист (мм)', 'number'],
    ['halfW', 'Ширина на половин лист (мм)', 'number'], ['halfH', 'Височина на половин лист (мм)', 'number'],
    ['fullPrice', 'Цена цял лист (€)', 'number'], ['halfPrice', 'Цена половин лист (€)', 'number'],
    ['color', 'Цвят'], ['url', 'Връзка към доставчик'], ['textureUrl', 'Текстура (URL)'],
    ['textureWidthMm', 'Ширина на текстурата (мм)', 'number'],
    ['textureHeightMm', 'Височина на текстурата (мм)', 'number'],
    ['grainRequired', 'Посока на фладера е важна', 'checkbox']]},
  {key: 'worktops', title: 'Плотове', fields: [
    ['name', 'Материал'], ['fullW', 'Дължина на цял плот (мм)', 'number'],
    ['depth', 'Дълбочина (мм)', 'number'], ['halfW', 'Дължина на половин плот (мм)', 'number'],
    ['quarterW', 'Дължина на 1/4 плот (мм)', 'number'], ['fullPrice', 'Цена цял плот (€)', 'number'],
    ['halfPrice', 'Цена половин плот (€)', 'number'], ['quarterPrice', 'Цена 1/4 плот (€)', 'number'],
    ['color', 'Цвят'], ['url', 'Връзка към доставчик'], ['textureUrl', 'Текстура (URL)'],
    ['textureWidthMm', 'Ширина на текстурата (мм)', 'number'],
    ['textureHeightMm', 'Височина на текстурата (мм)', 'number'],
    ['grainRequired', 'Посока на фладера е важна', 'checkbox']]},
  {key: 'edgeMaterials', title: 'Кантове', fields: [
    ['name', 'Материал'], ['price', 'Цена за метър (€)', 'number'],
    ['color', 'Цвят'], ['url', 'Връзка към доставчик'], ['textureUrl', 'Текстура (URL)'],
    ['textureWidthMm', 'Ширина на текстурата (мм)', 'number'],
    ['textureHeightMm', 'Височина на текстурата (мм)', 'number'],
    ['grainRequired', 'Посока на фладера е важна', 'checkbox']]},
];
const catalogKeys = [...sections.map(section => section.key), 'servicePrices'];
function cloneCatalog(value) {
  const input = value && typeof value === 'object' ? value : {};
  return Object.fromEntries(catalogKeys.map(key => [key, key === 'servicePrices'
    ? structuredClone(input[key] && typeof input[key] === 'object' ? input[key] : {})
    : structuredClone(Array.isArray(input[key]) ? input[key] : [])]));
}
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function action(label, handler) {
  const node = element('button', '', label);
  node.type = 'button';
  node.onclick = handler;
  return node;
}
export function materialSupplierLink(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const url = new URL(raw.trim());
    return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}
function summary(section, material) {
  if (section.key === 'edgeMaterials') return ['—', material.price ?? '—'];
  if (section.key === 'worktops') return [
    [material.fullW, material.depth].filter(v => v !== undefined).join(' × ') + ' мм',
    [material.fullPrice, material.halfPrice, material.quarterPrice].filter(v => v !== undefined).join(' / ') + ' €'];
  return [[material.fullW, material.fullH].filter(v => v !== undefined).join(' × ') + ' мм',
    [material.fullPrice, material.halfPrice].filter(v => v !== undefined).join(' / ') + ' €'];
}

/**
 * v3-only editor for the selected cloud material base, independent from the
 * current workspace document's embedded catalog. Explicit material actions
 * commit a candidate only after the cloud acknowledges the selected base.
 */
export function createPilotMaterialEditor(container, onDirty = () => {}, persist = async () => { throw Error('unavailable'); }) {
  let selected = null, catalog = null, baseline = null, pending = false, generation = 0;
  let formDirty = () => false;
  const dirty = () => catalog !== null && JSON.stringify(catalog) !== baseline;
  const announce = () => onDirty(dirty());
  window.addEventListener('beforeunload', event => {
    if (pending || dirty() || formDirty()) { event.preventDefault(); event.returnValue = ''; }
  });
  async function commit(candidate) {
    if (pending || !selected?.id) throw Error('unavailable');
    const epoch = generation;
    const target = {...selected};
    pending = true;
    try {
      const result = await persist({...target, data: structuredClone(candidate)});
      if (epoch !== generation || result.id !== target.id) throw Error('material-base-conflict');
      selected = {id: result.id, name: result.name, catalogToken: result.catalogToken};
      catalog = cloneCatalog(result.data);
      baseline = JSON.stringify(catalog);
      render();
      announce();
      return result;
    } finally { pending = false; }
  }
  const message = error => t(error.code === 'material-base-conflict' || error.message === 'material-base-conflict'
    ? 'Базата е променена в друг прозорец. Откажи редакцията и зареди базата отново.'
    : 'Записът не е потвърден. Опитай отново.');

  function openForm(section, index) {
    if (pending) return;
    const epoch = generation;
    const original = index === null ? {} : catalog[section.key][index];
    const draft = structuredClone(original);
    delete draft.weightThicknessMm;
    const popup = element('dialog', 'materialEditDialog pilotMaterialEditorDialog');
    popup.setAttribute('aria-label', index === null ? t('Нов материал') : t('Промени материал'));
    const form = element('form', 'pilotMaterialEditorForm');
    const title = element('h3', '', index === null ? t('Нов материал') : t('Промени материал'));
    const appearance = element('section', 'materialAppearance pilotMaterialAppearance');
    appearance.append(element('h4', '', t('Декор и текстура')));
    // Reuse the verified v2 gallery, GitHub upload guidance and photo validation.
    // A local file is only a preview: no blob/data URL is ever saved in the catalog.
    const readPhoto = installMaterialPhotoEditor(appearance, original, popup);
    // The shared picker can select repository images; expose its validated
    // local-file workflow as well, without uploading or persisting raw bytes.
    appearance.querySelector('.materialActions')?.append(action(t('Снимка от компютъра'),
      () => appearance.querySelector('#materialPhotoUpload')?.click()));
    const inputs = new Map();
    const weightFields = section.key === 'edgeMaterials' ? [] : [
      ['weightKgM2', 'Тегло (кг/м²)', 'number'],
    ];
    const fields = [...section.fields, ...weightFields];
    for (const [key, sourceLabel, kind] of fields) {
      const label = t(sourceLabel);
      if (key === 'textureUrl') continue; // The shared photo chooser owns this field.
      const row = element('label', 'pilotMaterialEditorField');
      row.append(element('span', '', label));
      const input = document.createElement('input');
      input.type = key === 'color' ? 'color' : kind === 'checkbox' ? 'checkbox' : kind === 'number' ? 'number' : 'text';
      if (kind === 'number') input.step = 'any';
      if (kind === 'checkbox') input.checked = !!draft[key];
      else input.value = key === 'color' ? /^#[0-9a-f]{6}$/i.test(draft.color || '') ? draft.color : '#ffffff' : draft[key] ?? '';
      if (key === 'name') input.required = true;
      input.setAttribute('aria-label', label);
      inputs.set(key, input);
      row.append(input);
      if (key === 'color') {
        // Keep an actual, keyboard-operable native color picker rather than
        // a text-only field; preserve existing colors until explicitly changed.
        input.addEventListener('input', () => {
          input.dataset.changed = 'true';
          readPhoto.useColor();
        });
        row.append(action(t('Избери цвят'), () => input.click()));
        appearance.insertBefore(row, appearance.children[1] || null);
      } else form.append(row);
    }
    form.prepend(appearance);
    const controls = element('div', 'materialActions');
    const save = action(t('Запази в базата'), () => {});
    save.classList.add('nedPrimaryButton');
    save.type = 'submit';
    save.onclick = null;
    const initialInputs = () => JSON.stringify([...inputs].map(([key, input]) =>
      [key, input.type === 'checkbox' ? input.checked : input.value]));
    const startingInputs = initialInputs();
    const startingPhoto = appearance.querySelector('#materialTextureUrl')?.value;
    formDirty = () => popup.open && (initialInputs() !== startingInputs ||
      appearance.querySelector('#materialTextureUrl')?.value !== startingPhoto ||
      readPhoto() !== (validTextureUrl(original.textureUrl) || ''));
    const guardedClose = async () => {
      if (pending) return;
      if (formDirty() &&
          !await nedConfirmAction('Има незаписани промени. Да ги отхвърля ли?')) return;
      popup.close();
    };
    const cancel = action(t('Отказ'), () => { void guardedClose(); });
    popup.addEventListener('cancel', event => {
      event.preventDefault();
      void guardedClose();
    });
    controls.append(cancel, save);
    form.prepend(title);
    const status = element('p', 'pilotMaterialSaveStatus');
    status.setAttribute('role', 'status');
    form.append(status, controls);
    form.onsubmit = async event => {
      event.preventDefault();
      if (pending) return;
      if (epoch !== generation) { status.textContent = message(Error('material-base-conflict')); return; }
      for (const [key, , kind] of fields) {
        const input = inputs.get(key);
        if (kind === 'checkbox') {
          if (input.checked || Object.hasOwn(draft, key)) draft[key] = input.checked;
          continue;
        }
        if (key === 'textureUrl' || (key === 'color' && input.dataset.changed !== 'true')) continue;
        if (input.value.trim() === '') {
          delete draft[key];
          continue;
        }
        if (kind === 'number') {
          const number = Number(input.value);
          if (!Number.isFinite(number) || number < 0) { input.setCustomValidity(t('Невалидна стойност')); input.reportValidity(); return; }
          draft[key] = number;
        } else draft[key] = input.value.trim();
      }
      if (!draft.name?.trim()) return;
      const textureUrl = validTextureUrl(readPhoto());
      if (textureUrl) {
        draft.textureUrl = textureUrl;
        if (textureUrl !== original.textureUrl) {
          draft.textureGrainDirection = photoOrientation({textureUrl});
        }
      } else {
        delete draft.textureUrl;
        delete draft.textureGrainDirection;
      }
      const candidate = cloneCatalog(catalog);
      if (index === null) candidate[section.key].push(structuredClone(draft));
      else candidate[section.key][index] = structuredClone(draft);
      const controls = [...form.querySelectorAll('button,input,select,textarea')].filter(node => !node.disabled);
      controls.forEach(node => { node.disabled = true; });
      status.classList.remove('pilotError');
      status.textContent = t('Записване в базата…');
      try {
        await commit(candidate);
        popup.close();
      } catch (error) {
        status.classList.add('pilotError');
        status.textContent = message(error);
      } finally {
        controls.forEach(node => { node.disabled = false; });
      }
    };
    popup.append(form);
    popup.onclose = () => { formDirty = () => false; popup.remove(); };
    document.body.append(popup);
    popup.showModal();
  }

  function render() {
    container.replaceChildren();
    if (!selected) {
      container.append(element('p', 'pilotMaterialEditorHint', 'Избери материална база, за да видиш и редактираш материалите.'));
      return;
    }
    container.append(element('h3', 'pilotMaterialPreviewTitle', selected.name));
    container.append(element('p', 'pilotMaterialEditorHint',
      t('Промените се записват в избраната база. Вече записаните проекти не се променят.')));
    for (const section of sections) {
      const block = element('section', 'pilotMaterialPreviewSection');
      block.append(element('h3', '', t(section.title)));
      const scroll = element('div', 'pilotMaterialTableScroll');
      const table = element('table', 'pilotMaterialPreviewTable');
      const headers = table.createTHead().insertRow();
      for (const label of [t('Материал'), t('Размери'), t('Цени'), t('Действия')]) headers.append(element('th', '', label));
      const body = table.createTBody();
      catalog[section.key].forEach((item, index) => {
        const row = body.insertRow();
        const [size, price] = summary(section, item);
        const materialCell = row.insertCell();
        const identity = element('span', 'pilotMaterialIdentity');
        const swatch = element('span', 'pilotMaterialSwatch');
        swatch.style.backgroundColor = item.color || '#ffffff';
        swatch.title = t('Цвят на материала');
        const photo = validTextureUrl(item.textureUrl);
        if (photo) {
          const thumbnail = document.createElement('img');
          thumbnail.className = 'pilotMaterialTextureThumb';
          thumbnail.src = photo;
          thumbnail.alt = 'Декор ' + (item.name || t('Без име'));
          thumbnail.loading = 'lazy';
          thumbnail.onerror = () => thumbnail.replaceWith(swatch);
          identity.append(thumbnail);
        } else identity.append(swatch);
        const supplier = materialSupplierLink(item.url);
        if (supplier) {
          const link = element('a', 'pilotMaterialSupplierLink', item.name || t('Без име'));
          link.href = supplier;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          identity.append(link);
        } else identity.append(document.createTextNode(item.name || t('Без име')));
        materialCell.append(identity);
        row.insertCell().textContent = size;
        row.insertCell().textContent = String(price);
        const commands = row.insertCell();
        commands.className = 'pilotMaterialRowActions';
        commands.append(action(t('Промени'), () => openForm(section, index)),
          action(t('Изтрий'), async () => {
            if (pending) return;
            const epoch = generation;
            if (!await nedConfirmDelete('Да изтрия ли материала „' + (item.name || t('Без име')) + '“ от тази база?') || pending || epoch !== generation) return;
            const candidate = cloneCatalog(catalog);
            candidate[section.key].splice(index, 1);
            try { await commit(candidate); } catch { /* parent displays the failed write; retain original row */ }
          }));
      });
      if (!catalog[section.key].length) {
        const empty = body.insertRow().insertCell();
        empty.colSpan = 4;
        empty.textContent = t('Няма материали.');
      }
      scroll.append(table);
      block.append(scroll, action(t('Нов материал'), () => openForm(section, null)));
      container.append(block);
    }
    const services = element('section', 'pilotMaterialPreviewSection');
    services.append(element('h3', '', t('Услуги')));
    for (const [key, value] of Object.entries(catalog.servicePrices)) {
      const label = element('label', 'pilotMaterialServiceField');
      label.append(element('span', '', key));
      const input = document.createElement('input');
      input.type = 'number';
      input.step = 'any';
      input.value = value ?? '';
      input.setAttribute('aria-label', 'Цена за ' + key);
      input.onchange = async () => {
        if (pending || input.value === '') { input.value = catalog.servicePrices[key] ?? ''; return; }
        const number = Number(input.value);
        if (!Number.isFinite(number) || number < 0) { input.value = value; return; }
        catalog.servicePrices[key] = number;
        announce();
        try { await commit(catalog); } catch { /* keep the unsaved value for explicit retry */ }
      };
      label.append(input);
      services.append(label);
    }
    container.append(services);
  }

  return {
    setBase(base) {
      generation++;
      selected = base ? {id: base.id, name: base.name, catalogToken: base.catalogToken} : null;
      catalog = base ? cloneCatalog(base.data) : null;
      baseline = catalog ? JSON.stringify(catalog) : null;
      render();
      announce();
    },
    getData() { return catalog ? structuredClone(catalog) : null; },
    isDirty: dirty,
    isPending: () => pending,
    save: () => commit(catalog),
    markSaved(base) {
      this.setBase(base);
    },
    get id() { return selected?.id || ''; },
  };
}
