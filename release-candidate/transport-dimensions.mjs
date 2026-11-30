import {t} from './i18n.mjs';

const namespace = 'http://www.w3.org/2000/svg';

function element(tag, attributes = {}) {
  const node = document.createElementNS(namespace, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

export function createTransportDimensions(host, project) {
  const svg = element('svg', {class: 'transportDimensionOverlay', role: 'img'});
  const title = element('title');
  const defs = element('defs');
  const lines = element('g');
  const labels = element('g');
  const markerId = 'transport-arrow-' + crypto.randomUUID();
  for (const [suffix, color] of [['size', '#214d83'], ['free', '#287822']]) {
    const marker = element('marker', {id: markerId + suffix, markerWidth: 6, markerHeight: 6,
      refX: 5, refY: 3, orient: 'auto-start-reverse', viewBox: '0 0 6 6'});
    marker.append(element('path', {d: 'M0 0 L6 3 L0 6 Z', fill: color}));
    defs.append(marker);
  }
  svg.append(title, defs, lines, labels);
  host.append(svg);
  let area;
  let sizes;

  function setLoad(load, limits) {
    area = limits;
    sizes = null;
    if (!load.length) return;
    const extent = (key, size) => Math.max(...load.map(panel => panel[key] + panel[size])) -
      Math.min(...load.map(panel => panel[key]));
    sizes = {width: extent('x', 'w'), depth: extent('y', 'd'),
      height: Math.max(...load.map(panel => panel.z + panel.h))};
  }

  function draw(camera) {
    lines.replaceChildren();
    labels.replaceChildren();
    svg.toggleAttribute('hidden', !sizes);
    if (!sizes) return;
    const {clientWidth: width, clientHeight: height} = host;
    if (!width || !height) return;
    svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
    const mm = value => Math.round(value) + t(' мм');
    const range = (used, limit) => Math.round(used) === limit ? mm(limit) : Math.round(used) + ' / ' + mm(limit);
    title.textContent = [
      t('Ширина') + ': ' + range(sizes.width, area.w),
      t('Дължина') + ': ' + range(sizes.depth, area.d),
      t('Височина') + ': ' + range(sizes.height, area.h),
      t('Свободна височина') + ': ' + mm(area.h - sizes.height),
    ].join(' · ');

    function line(a, b, color, arrows = false) {
      const segment = element('line', {x1: a.x, y1: a.y, x2: b.x, y2: b.y,
        stroke: color === 'free' ? '#287822' : '#214d83', 'stroke-width': arrows ? 1.5 : 1});
      if (arrows && Math.hypot(b.x - a.x, b.y - a.y) >= 13) {
        for (const end of ['start', 'end']) segment.setAttribute('marker-' + end, 'url(#' + markerId + color + ')');
      }
      lines.append(segment);
    }

    function dimension(start, end, offset, text, color = 'size', placement = 'floor', kind = '') {
      const a = {x: start.x + offset.x, y: start.y + offset.y};
      const b = {x: end.x + offset.x, y: end.y + offset.y};
      if (![a.x, a.y, b.x, b.y].every(Number.isFinite) ||
        Math.hypot(a.x - b.x, a.y - b.y) < 3) return;
      line(start, a, color);
      line(end, b, color);
      line(a, b, color, true);
      const label = element('text', {'data-dimension': kind, 'text-anchor': placement === 'floor' ? 'middle' : 'start',
        fill: color === 'free' ? '#287822' : '#173f73'});
      label.textContent = text;
      labels.append(label);
      const length = label.getComputedTextLength();
      const centre = (a.x + b.x) / 2;
      const x = placement === 'floor' ? Math.max(length / 2 + 4, Math.min(width - length / 2 - 4, centre)) :
        Math.max(4, Math.min(width - length - 4, Math.max(a.x, b.x) + 5));
      label.setAttribute('x', x);
      label.setAttribute('y', Math.max(12, Math.min(height - 5, (a.y + b.y) / 2 + (placement === 'floor' ? 14 : 4))));
    }

    const x = camera.position.x >= area.w / 2 ? area.w : 0;
    const z = camera.position.z >= area.d / 2 ? area.d : 0;
    const near = project(x, 0, z);
    dimension(project(area.w - x, 0, z), near, {x: 0, y: 13},
      range(sizes.width, area.w), 'size', 'floor', 'width');
    dimension(near, project(x, 0, area.d - z), {x: 0, y: 13},
      range(sizes.depth, area.d), 'size', 'floor', 'depth');

    const corners = [[0, 0], [0, area.d], [area.w, 0], [area.w, area.d]];
    const [hx, hz] = corners.reduce((right, corner) =>
      project(corner[0], area.h / 2, corner[1]).x > project(right[0], area.h / 2, right[1]).x ? corner : right);
    const bottom = project(hx, 0, hz);
    const top = project(hx, area.h, hz);
    const split = project(hx, sizes.height, hz);
    const rulerX = Math.min(width - 114, Math.max(bottom.x, top.x, split.x) + 10);
    const segments = [
      {kind: 'free-height', from: top, to: split, value: area.h - sizes.height, color: 'free', caption: t('свободна')},
      {kind: 'used-height', from: split, to: bottom, value: sizes.height, color: 'size', caption: t('товар')},
    ];
    const labelX = rulerX + 7;
    for (const point of [top, split, bottom]) line(point, {x: rulerX, y: point.y}, 'size');
    const heightLabels = [{kind: 'height-limit', y: top.y - 7, text: mm(area.h), color: 'size'}];
    for (const segment of segments) {
      const from = {x: rulerX, y: segment.from.y};
      const to = {x: rulerX, y: segment.to.y};
      if (Math.abs(from.y - to.y) >= 3) line(from, to, segment.color, true);
      heightLabels.push({kind: segment.kind, y: (from.y + to.y) / 2 + 4,
        text: mm(segment.value) + ' · ' + segment.caption, color: segment.color});
    }
    heightLabels.sort((a, b) => a.y - b.y);
    let nextY = 13;
    for (const [index, mark] of heightLabels.entries()) {
      const y = Math.min(height - 5 - (heightLabels.length - 1 - index) * 16, Math.max(nextY, mark.y));
      nextY = y + 16;
      const label = element('text', {'data-dimension': mark.kind, x: labelX, y,
        fill: mark.color === 'free' ? '#287822' : '#173f73'});
      label.textContent = mark.text;
      labels.append(label);
    }

  }

  return {setLoad, draw};
}
