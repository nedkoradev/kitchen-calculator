import {t} from './i18n.mjs';

const svgNamespace = 'http://www.w3.org/2000/svg';

function element(tag, attributes, text) {
  const node = document.createElementNS(svgNamespace, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (text !== undefined) node.textContent = text;
  return node;
}

export function renderTransportLayer(svg, load, area, elevation) {
  svg.replaceChildren();
  svg.setAttribute('aria-label', t('Слоеве — поглед отгоре'));
  const scale = Math.min(614 / area.w, 364 / area.d);
  const deckWidth = area.w * scale;
  const deckDepth = area.d * scale;
  const left = (650 - deckWidth) / 2;
  const top = (400 - deckDepth) / 2;
  svg.append(element('rect', {x: left, y: top, width: deckWidth, height: deckDepth,
    fill: 'none', stroke: '#75899c', 'stroke-dasharray': '4 3'}));
  for (const panel of load) {
    if (panel.z > elevation || panel.z + panel.h <= elevation) continue;
    const x = left + panel.x * scale;
    const y = top + panel.y * scale;
    const width = panel.w * scale;
    const depth = panel.d * scale;
    const group = element('svg', {x, y, width, height: depth, 'data-panel-id': panel.id});
    const unit = t(' мм');
    const label = panel.label;
    const length = panel.w + unit;
    const breadth = panel.d + unit;
    group.append(element('title', {}, label + ' · ' + length + ' × ' + breadth),
      element('rect', {width, height: depth, fill: panel.z === elevation ? '#a4c8e5' : '#dce3eb',
        stroke: '#496178'}));
    const text = (value, attributes) => element('text', {fill: '#19334e', 'font-size': 12, ...attributes}, value);
    group.append(text(label, {x: 4, y: 14, 'data-part-label': ''}));
    if (width >= 95 && depth >= 52) {
      group.append(text(length, {x: width / 2, y: depth - 4, 'text-anchor': 'middle'}),
        text(breadth, {transform: 'translate(' + (width - 4) + ' ' + depth / 2 + ') rotate(-90)', 'text-anchor': 'middle'}));
    } else {
      const compact = t('Д ') + panel.w + ' / ' + t('Ш ') + panel.d;
      if (width >= 86 && depth >= 30) group.append(text(compact, {x: 4, y: 27, 'font-size': 10}));
      else if (depth >= 86 && width >= 21) group.append(text(compact, {transform: 'translate(' + (width - 3) + ' ' + (depth - 3) + ') rotate(-90)', 'font-size': 10}));
      else if (width >= 45 && depth >= 44) {
        group.append(text(t('Д ') + panel.w, {x: 3, y: 26, 'font-size': 10}),
          text(t('Ш ') + panel.d, {x: 3, y: 38, 'font-size': 10}));
      }
    }
    svg.append(group);
  }
}
