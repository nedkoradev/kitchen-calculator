import {onLanguageChange, t, translateMarkup} from './i18n.mjs';
import {cutLayout} from '../grain.mjs';
import {partLabelIndex} from '../part-labels.mjs';
import {reportInputs} from '../report-context.mjs';
import {betterPlan} from './transport-lab.mjs';
import {renderTransportLayer} from './transport-layer-view.mjs';
import {appStorage} from '../safe-storage.mjs';
import {createDataTable} from '../ui-components.mjs';
import {createTransportView} from './transport-view.mjs';

const node = (tag, text) => {
  const element = document.createElement(tag);
  if (text) element.textContent = text;
  return element;
};

function button(text, click) {
  const control = node('button', text);
  control.type = 'button';
  control.onclick = click;
  return control;
}

function field(form, text, input) {
  const label = node('label', text);
  label.append(input);
  form.append(label);
  return input;
}

function number(form, label, value) {
  const input = node('input');
  Object.assign(input, {type: 'number', min: '1', max: '100000', step: '1', required: true, value});
  return field(form, label, input);
}

function toggle(form, label, checked = false) {
  const input = node('input');
  Object.assign(input, {type: 'checkbox', checked});
  return field(form, label, input);
}

const normalize = value => String(value ?? '').normalize('NFKC').trim().toLowerCase();

export function panelsFor(context, include, liveCatalog) {
  const {customParts, allParts, finishes, selectedBoard, labels} = reportInputs(context);
  const ids = partLabelIndex(allParts);
  return customParts.filter(part => include(part, finishes[part.key])).map(part => {
    const finish = finishes[part.key];
    const material = selectedBoard(finish);
    const {A: w, B: d, thickness} = cutLayout(part, finish, material);
    const key = {back: 'backMaterials', worktop: 'worktops'}[finish.materialType] ?? 'pdcMaterials';
    const matches = (liveCatalog?.[key] ?? []).filter(candidate => material &&
      (material.id ? candidate.id === material.id : normalize(material.name) && normalize(candidate.name) === normalize(material.name)));
    const weight = matches.length === 1 ? matches[0].weightKgM2 : !liveCatalog ? material?.weightKgM2 : null;
    return {id: part.key, label: ids.get(part.key) ?? labels[part.key],
      a: w, b: d, h: thickness, material: material?.name ?? '', color: /^#[\da-f]{6}$/i.test(material?.color) ? material.color : '#c4aa86',
      kg: Number.isFinite(weight) && weight > 0 ? w * d / 1e6 * weight : null};
  });
}

function weightLabel(parts, weights) {
  const knownWeights = parts.map(panel => weights.get(panel.id)).filter(Number.isFinite);
  const known = knownWeights.length;
  const kg = knownWeights.reduce((total, weight) => total + weight, 0);
  return known ? '~' + new Intl.NumberFormat(document.documentElement.lang === 'en' ? 'en-GB' : 'bg-BG', {maximumFractionDigits: 2}).format(kg) +
    t(' кг') + (known < parts.length ? t(' за ') + known + t(' от ') + parts.length + t(' детайла') : '') :
    parts.length ? t('липсват данни') : t('0 кг');
}

const settingsKey = 'nediq.v3.transportSettings';
const preference = () => {
  try { return JSON.parse(appStorage.getItem(settingsKey)) ?? {}; }
  catch { return {}; }
};

export function createTransportReport(includeInCut, loadCatalog) {
  const root = node('section');
  root.className = 'transportReport';
  root.hidden = true;

  const form = node('form');
  form.className = 'transportParameters';
  const saved = preference();
  const width = number(form, 'Ширина на товарната площ (мм)', saved.w ?? 1200);
  const depth = number(form, 'Дължина на товарната площ (мм)', saved.d ?? 800);
  const height = number(form, 'Максимална височина (мм)', saved.h ?? 800);
  const support = node('select');
  for (const percent of [80, 90, 100]) support.add(new Option(percent + '%', String(percent / 100)));
  support.value = String([.8, .9, 1].includes(saved.support) ? saved.support : .8);
  field(form, 'Минимална опора', support);
  const rotate = toggle(form, 'Разреши завъртане на 90°', saved.rotate !== false);
  const optimise = node('button', 'Оптимизирай');
  optimise.className = 'nedPrimaryButton';
  const improve = button('Подобри подреждането', () => run(true));
  form.append(optimise, improve);

  const status = node('p');
  status.setAttribute('role', 'status');
  const total = node('strong');
  const summary = node('div');
  summary.className = 'transportSummary';
  summary.append(total, status);

  const left = node('section');
  const right = node('section');
  const loadPicker = field(left, 'Товар', node('select'));
  const layerPicker = field(right, 'Слой', node('select'));
  const host = node('div');
  host.className = 'transportCanvas';
  host.dataset.transportView = '3d';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.classList.add('transportCanvas');
  svg.setAttribute('viewBox', '0 0 650 400');
  svg.setAttribute('role', 'img');
  const dimensions = node('p');
  dimensions.className = 'transportDimensions';
  const visual = node('div');
  visual.className = 'transportVisual';
  visual.append(host, dimensions);
  const rows = node('div');
  const bad = node('div');
  rows.className = bad.className = 'transportTable';
  const badHeading = node('h3', 'Извън габаритите');
  left.append(visual, rows);
  right.append(svg, badHeading, bad);
  const note = node('p', 'Геометричната опора не гарантира устойчивост или товароносимост при транспорт.');
  note.className = 'projectHint';
  root.append(form, summary, left, right, note);

  let view, worker, timer, result, contextKey, catalogRequest = 0;
  let panels = [];
  const previousPlans = new Map();
  let weights = new Map();
  let area = getArea();
  let progress = 'Подготвяне на подредбата…';
  let elapsedMs = null;

  function getArea() {
    return {w: width.valueAsNumber, d: depth.valueAsNumber, h: height.valueAsNumber,
      support: Number(support.value), rotate: rotate.checked};
  }

  function renderStatus() {
    status.textContent = t(progress) + (elapsedMs === null ? '' : ' · ' +
      new Intl.NumberFormat(document.documentElement.lang, {maximumFractionDigits: 2}).format(elapsedMs / 1000) + t(' сек'));
  }

  function renderLayer() {
    const load = result?.bins[Number(loadPicker.value)] ?? [];
    renderTransportLayer(svg, load, area, Number(layerPicker.value));
  }

  function table(items, placed) {
    const headings = ['Етикет', 'Размери (мм)', 'Материал', 'Брой'];
    if (placed) headings.push('Позиция X / Y / Z (мм)');
    return createDataTable(headings.map(t), items.map(panel => [
      panel.label, [placed ? panel.w : panel.a, placed ? panel.d : panel.b, panel.h].join(' × '),
      panel.material || '—', 1, ...(placed ? [[panel.x, panel.y, panel.z].join(' / ')] : []),
    ]));
  }

  function renderLoad(resetCamera = true) {
    const load = result?.bins[Number(loadPicker.value)] ?? [];
    const selectedLayer = layerPicker.value;
    const levels = [...new Set(load.map(panel => panel.z))].sort((a, b) => a - b);
    layerPicker.replaceChildren(...levels.map((z, index) =>
      new Option(t('Слой ') + (index + 1) + ' · Z=' + z + t(' мм'), z)));
    if (levels.includes(Number(selectedLayer))) layerPicker.value = selectedLayer || String(levels[0]);
    layerPicker.disabled = !levels.length;
    if (resetCamera) view?.update(load, area);
    renderLayer();
    const extent = (axis, dimension) => load.length
      ? Math.max(...load.map(panel => panel[axis] + panel[dimension])) - Math.min(...load.map(panel => panel[axis]))
      : 0;
    const usedHeight = extent('z', 'h');
    dimensions.hidden = !load.length;
    dimensions.textContent = [
      [t('Ширина'), extent('x', 'w'), area.w],
      [t('Дължина'), extent('y', 'd'), area.d],
      [t('Височина'), usedHeight, area.h],
    ].map(([name, used, limit]) => name + ': ' + used + ' / ' + limit + t(' мм')).join(' · ') +
      ' · ' + t('Свободна височина') + ': ' + (area.h - usedHeight) + t(' мм');
    rows.replaceChildren(table(load, true));
  }

  function renderSummary() {
    const selectedLoad = loadPicker.value;
    loadPicker.replaceChildren(...(result?.bins ?? []).map((load, index) =>
      new Option(t('Товар ') + (index + 1) + ' · ' + load.length + t(' бр.') + ' · ' + weightLabel(load, weights), index)));
    if (Number(selectedLoad) < loadPicker.options.length) loadPicker.value = selectedLoad || '0';
    loadPicker.disabled = loadPicker.options.length === 0;
    const placed = result?.bins.flat() ?? [];
    total.textContent = result ? t('Товари: ') + result.bins.length + ' (' + weightLabel(placed, weights) + ')' +
      t(' · Подредени: ') + placed.length + ' · ' + t('Извън габаритите') + ': ' + result.bad.length : '';
  }

  function render(resetCamera = true) {
    renderSummary();
    bad.replaceChildren(table(result?.bad ?? [], false));
    renderLoad(resetCamera);
    renderStatus();
  }

  function cancel() {
    clearTimeout(timer);
    worker?.terminate();
    worker = null;
    optimise.disabled = false;
    improve.disabled = false;
  }

  function run(deep = false) {
    cancel();
    if (!form.reportValidity()) return;
    const nextArea = getArea();
    const unchanged = JSON.stringify(nextArea) === JSON.stringify(area);
    if (!unchanged) result = null;
    area = nextArea;
    appStorage.setItem(settingsKey, JSON.stringify(area));
    elapsedMs = null;
    if (!panels.length) {
      result = {bins: [], bad: [], height: 0};
      progress = 'Няма детайли за подреждане.';
      render();
      return;
    }
    progress = 'Изчисляване…';
    render(!result);
    optimise.disabled = true;
    improve.disabled = true;
    const fail = () => {
      cancel();
      progress = 'Оптимизацията не завърши. Опитайте отново.';
      renderStatus();
    };
    try { worker = new Worker(new URL('./transport-worker.mjs', import.meta.url), {type: 'module'}); }
    catch { fail(); return; }
    const current = worker;
    worker.onmessage = ({data}) => {
      if (worker !== current || root.hidden) return;
      if (data.failed) { fail(); return; }
      cancel();
      const improved = betterPlan(data.result, result);
      if (improved) result = data.result;
      if (result.bins.length === 1) {
        previousPlans.set(JSON.stringify(area), {area, bins: result.bins});
        if (previousPlans.size > 8) previousPlans.delete(previousPlans.keys().next().value);
      }
      elapsedMs = data.elapsedMs;
      progress = improved ? 'Готово' : 'Запазена е по-добрата подредба.';
      render(improved);
    };
    worker.onerror = () => { if (worker === current) fail(); };
    const previous = deep ? [...previousPlans.values()].filter(({area: prior}) =>
      prior.w <= area.w && prior.d <= area.d && prior.h <= area.h &&
      (prior.w < area.w || prior.d < area.d || prior.h < area.h) &&
      prior.support >= area.support && (!prior.rotate || area.rotate))
      .sort((a, b) => b.bins[0].length - a.bins[0].length)[0] : undefined;
    worker.postMessage({panels, area, deep, previous});
  }

  form.onsubmit = event => { event.preventDefault(); run(); };
  form.addEventListener('input', () => {
    cancel();
    result = null;
    elapsedMs = null;
    progress = 'Изчакване на новите параметри…';
    render();
    timer = setTimeout(() => {
      if (root.hidden) return;
      if (form.checkValidity()) run();
      else { progress = 'Въведете валидни размери на транспортния обем.'; renderStatus(); }
    }, 350);
  });
  loadPicker.onchange = () => { layerPicker.value = ''; renderLoad(); };
  layerPicker.onchange = renderLayer;
  function localize() {
    translateMarkup(form);
    translateMarkup(left.querySelector('label'), {includeOptions: false});
    translateMarkup(right.querySelector('label'), {includeOptions: false});
    translateMarkup(badHeading);
    note.textContent = t('Геометричната опора не гарантира устойчивост или товароносимост при транспорт.');
    view?.localize();
    if (!root.hidden) render(false);
  }
  onLanguageChange(localize);
  localize();

  return {root, show(context) {
    root.hidden = false;
    if (!view) {
      try { view = createTransportView(host); }
      catch { host.textContent = t('3D изгледът изисква WebGL.'); }
    }
    const nextKey = JSON.stringify([context.documentId, context.revision, context.scope]);
    if (contextKey !== nextKey) {
      cancel();
      contextKey = nextKey;
      previousPlans.clear();
      panels = panelsFor(context, includeInCut);
      weights = new Map(panels.map(panel => [panel.id, panel.kg]));
      result = null;
    }
    if (!result && !worker) run();
    else render();
    const ticket = ++catalogRequest;
    void loadCatalog?.(context.snapshot.materials.activeBase).then(catalog => {
      if (!catalog || ticket !== catalogRequest || root.hidden) return;
      weights = new Map(panelsFor(context, includeInCut, catalog).map(panel => [panel.id, panel.kg]));
      renderSummary();
    }).catch(() => {});
  }, hide() {
    root.hidden = true;
    catalogRequest++;
    cancel();
    view?.dispose();
    view = null;
  }};
}
