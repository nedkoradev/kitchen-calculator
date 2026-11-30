// Adapted from NED-IQ Transport Lab v0.16 (mini-tools commit 0642508edb9c87bf8ea73585f6e7b8e3a1fe46ba).
// Coordinates follow the Lab: x/y on the deck, z above the deck; h is panel thickness.
function orientations(a, b, rotate) {
  return rotate && a !== b ? [[a, b], [b, a]] : [[a, b]];
}

export function supportRatio(x, y, w, d, z, supports) {
  if (!z) return 1;
  const cx = x + w / 2;
  const cy = y + d / 2;
  if (!supports.some(r => cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.d)) return 0;
  let area = 0;
  for (const r of supports) {
    area += Math.max(0, Math.min(x + w, r.x + r.w) - Math.max(x, r.x)) *
      Math.max(0, Math.min(y + d, r.y + r.d) - Math.max(y, r.y));
  }
  return area / (w * d);
}

// Tie-break by immutable physical identity. Neither the project nor the export
// order participates in the sort or in the assignment of random weights.
function comparePanels(a, b) {
  return b.a - a.a || b.b - a.b || b.h - a.h || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

const startingScores = [
  p => p.a * p.b,
  p => Math.max(p.a, p.b),
  p => Math.min(p.a, p.b),
  p => p.a + p.b,
  p => p.h,
];

function layeredSearch(good, {w: W, d: D, h: H, support: S, rotate}, attempts, wide, {priority = new Set(), start = 0, target = null, prefix = [], foundation = false, spread = false} = {}) {
  let best = null;
  let seed = 91;
  function rnd() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  function overlap(x, y, w, d, r) {
    return (
      Math.max(0, Math.min(x + w, r.x + r.w) - Math.max(x, r.x)) *
      Math.max(0, Math.min(y + d, r.y + r.d) - Math.max(y, r.y))
    );
  }
  const fixed = new Set(prefix.map(panel => panel.id));
  const orders = startingScores.map(score => [...good].sort((a, b) => score(b) - score(a) || comparePanels(a, b)));
  for (let t = 0; t < attempts; t++) {
    const weights = new Map(
      good.map((q) => [q.id, t === 0 ? 1 : Math.exp((rnd() - 0.5) * (wide ? 2.5 : 0.6))]),
    );
    // Advance the seed through skipped attempts so resumed searches use the same sequence.
    if (t < start) continue;
    const order = orders[t % orders.length];
    let rem = fixed.size ? order.filter(panel => !fixed.has(panel.id)) : order.slice();
    const bins = [];
    while (rem.length || (!bins.length && prefix.length)) {
      const bin = bins.length ? [] : prefix.map(panel => ({...panel}));
      while (rem.length) {
        let pick = null;
        let levels = [0, ...new Set(bin.map((q) => q.z + q.h))].sort(
          (a, b) => a - b,
        );
        for (let z of levels) {
          let supports = bin.filter((q) => q.z + q.h === z),
            obstacles = bin.filter((q) => q.z + q.h > z);
          let xs0 = [
              0,
              ...supports.flatMap((q) => [q.x, q.x + q.w]),
              ...obstacles.flatMap((q) => [q.x, q.x + q.w]),
            ],
            ys0 = [
              0,
              ...supports.flatMap((q) => [q.y, q.y + q.d]),
              ...obstacles.flatMap((q) => [q.y, q.y + q.d]),
            ];
          let seen = new Set();
          for (let q of rem) {
            let key = [q.a, q.b, q.h].join();
            if (seen.has(key)) continue;
            seen.add(key);
            if (z + q.h > H) continue;
            for (const [w, d] of orientations(q.a, q.b, rotate)) {
              if (w > W || d > D) continue;
              const weightedArea = w * d * weights.get(q.id);
              const priorityBonus = (z === 0 || foundation) && priority.has(q.id)
                ? W * D * 10 / (foundation ? 1 + z : 1) : 0;
              const aspectBonus = t % 3 === 1 ? Math.max(w, d) * 100 : 0;
              const boundaryFactor = spread ? (z === 0 ? 400 : 40) : foundation && z === 0 ? 350 : wide ? (t % 4) * 35 : 0;
              const supportFactor = wide ? (t % 4) * 0.2 : 0;
              const peers = wide && t % 3 === 2 ? bin.filter(r => r.z + r.h === z + q.h) : [];
              // No origin or support can exceed this score for this orientation.
              const upperBound = priorityBonus + weightedArea * (1 + supportFactor) + aspectBonus +
                (w + d) * (boundaryFactor + 200 * peers.length);
              if (pick && upperBound <= pick.score) continue;
              const blockers = obstacles.filter(r => r.z < z + q.h);
              let xs = [
                  ...new Set([...xs0, ...xs0.map((x) => x - w), W - w]),
                ].filter((x) => x >= 0 && x + w <= W),
                ys = [
                  ...new Set([...ys0, ...ys0.map((y) => y - d), D - d]),
                ].filter((y) => y >= 0 && y + d <= D);
              for (let x of xs)
                for (let y of ys) {
                  if (blockers.some(r => overlap(x, y, w, d, r) > 0)) continue;
                  const contact = supportRatio(x, y, w, d, z, supports);
                  if (contact < S) continue;
                  const score = priorityBonus + weightedArea * (1 + supportFactor * contact) + aspectBonus +
                    (wide && t % 3 === 2
                      ? peers.reduce(
                          (a, r) =>
                            a +
                            (Math.abs(r.x + r.w - x) < 1 ||
                            Math.abs(x + w - r.x) < 1
                              ? Math.max(
                                  0,
                                  Math.min(y + d, r.y + r.d) - Math.max(y, r.y),
                                )
                              : 0) +
                            (Math.abs(r.y + r.d - y) < 1 ||
                            Math.abs(y + d - r.y) < 1
                              ? Math.max(
                                  0,
                                  Math.min(x + w, r.x + r.w) - Math.max(x, r.x),
                                )
                              : 0),
                          0,
                        ) * 200
                      : 0) +
                    ((x === 0 || x + w === W ? d : 0) +
                      (y === 0 || y + d === D ? w : 0)) * boundaryFactor -
                    (!wide || t % 4 === 0 ? (x + y) * 0.01 : 0);
                  if (!pick || score > pick.score)
                    pick = { ...q, x, y, z, w, d, score };
                }
            }
          }
          if (pick) break;
        }
        if (!pick) break;
        delete pick.score;
        bin.push(pick);
        rem = rem.filter((q) => q.id !== pick.id);
      }
      if (!bin.length) throw Error("No progress");
      bins.push(bin);
    }
    let height = bins.reduce(
      (a, b) => a + Math.max(...b.map((q) => q.z + q.h)),
      0,
    );
    const candidate = {bins, height};
    if (betterPlan(candidate, best)) best = candidate;
    if ((!wide && bins.length === 1) || bins.length === target) break;
  }
  return best;
}
function compact(result, {w: W, d: D, support: S, rotate}) {
  function area(q, p) {
    return (
      Math.max(0, Math.min(q.x + q.w, p.x + p.w) - Math.max(q.x, p.x)) *
      Math.max(0, Math.min(q.y + q.d, p.y + p.d) - Math.max(q.y, p.y))
    );
  }
  function valid(q, b) {
    if (q.z === 0) return true;
    let p = b.filter((p) => p.z + p.h === q.z);
    return supportRatio(q.x, q.y, q.w, q.d, q.z, p) >= S;
  }
  for (let b of result.bins) {
    for (let pass = 0; pass < 100; pass++) {
      let moved = false;
      for (let q of [...b].sort((a, b) => b.z - a.z)) {
        let rest = b.filter((p) => p !== q);
        if (rest.some((p) => p.z === q.z + q.h && area(q, p))) continue;
        let best = null;
        for (let z of [0, ...new Set(rest.map((p) => p.z + p.h))].sort(
          (a, b) => a - b,
        )) {
          if (z >= q.z) break;
          for (const [w, d] of orientations(q.w, q.d, rotate)) {
            let xs = new Set([0, W - w]),
              ys = new Set([0, D - d]);
            for (let p of rest) {
              for (let x of [p.x, p.x + p.w, p.x - w, p.x + p.w - w]) xs.add(x);
              for (let y of [p.y, p.y + p.d, p.y - d, p.y + p.d - d]) ys.add(y);
            }
            for (let x of xs)
              for (let y of ys) {
                if (x < 0 || y < 0 || x + w > W || y + d > D) continue;
                let c = { ...q, x, y, z, w, d };
                if (
                  rest.some((p) => p.z < z + q.h && p.z + p.h > z && area(c, p))
                )
                  continue;
                if (!valid(c, rest)) continue;
                best = c;
                break;
              }
            if (best) break;
          }
          if (best) break;
        }
        if (best) {
          Object.assign(q, best);
          moved = true;
        }
      }
      if (!moved) break;
    }
  }
  result.height = result.bins.reduce(
    (a, b) => a + Math.max(0, ...b.map((q) => q.z + q.h)),
    0,
  );
  return result;
}
export function mergeLoads(result, {w: W, d: D, h: H, support: S, rotate}) {
  function overlap(q, p) {
    return (
      Math.max(0, Math.min(q.x + q.w, p.x + p.w) - Math.max(q.x, p.x)) *
      Math.max(0, Math.min(q.y + q.d, p.y + p.d) - Math.max(q.y, p.y))
    );
  }
  for (let i = result.bins.length - 1; i > 0; i--) {
    let source = result.bins[i],
      targets = result.bins.slice(0, i).map((b) => b.map((q) => ({ ...q }))),
      ok = true;
    for (let q of [...source].sort((a, b) => b.w * b.d - a.w * a.d)) {
      let best = null;
      for (let b of targets) {
        let levels = [0, ...new Set(b.map((p) => p.z + p.h))].sort(
          (a, b) => a - b,
        );
        for (let z of levels) {
          if (z + q.h > H || (best && z >= best.q.z)) break;
          let sup = b.filter((p) => p.z + p.h === z);
          for (const [w, d] of orientations(q.w, q.d, rotate)) {
            let xs = new Set([0, W - w]),
              ys = new Set([0, D - d]);
            for (let p of b) {
              for (let x of [p.x, p.x + p.w, p.x - w, p.x + p.w - w]) xs.add(x);
              for (let y of [p.y, p.y + p.d, p.y - d, p.y + p.d - d]) ys.add(y);
            }
            for (let x of xs)
              for (let y of ys) {
                if (x < 0 || y < 0 || x + w > W || y + d > D) continue;
                let c = { ...q, x, y, z, w, d };
                if (
                  b.some((p) => p.z < z + q.h && p.z + p.h > z && overlap(c, p))
                )
                  continue;
                if (supportRatio(x, y, w, d, z, sup) < S) continue;
                if (!best || z < best.q.z) best = { b, q: c };
              }
          }
          if (best && best.q.z === z) break;
        }
      }
      if (!best) {
        ok = false;
        break;
      }
      best.b.push(best.q);
    }
    if (ok) result.bins.splice(0, i + 1, ...targets);
  }
  result.height = result.bins.reduce(
    (a, b) => a + Math.max(0, ...b.map((q) => q.z + q.h)),
    0,
  );
  return result;
}

function planScore(plan) {
  let maxHeight = 0;
  let envelope = 0;
  let minVolume = Infinity;
  let maxVolume = 0;
  for (const load of plan.bins) {
    let height = 0, left = Infinity, front = Infinity, right = 0, back = 0, volume = 0;
    for (const p of load) {
      height = Math.max(height, p.z + p.h);
      left = Math.min(left, p.x);
      front = Math.min(front, p.y);
      right = Math.max(right, p.x + p.w);
      back = Math.max(back, p.y + p.d);
      volume += p.w * p.d * p.h;
    }
    maxHeight = Math.max(maxHeight, height);
    envelope += (right - left) * (back - front) * height;
    minVolume = Math.min(minVolume, volume);
    maxVolume = Math.max(maxVolume, volume);
  }
  return [maxHeight, envelope, plan.bins.length ? maxVolume - minVolume : 0, plan.height];
}

export function betterPlan(candidate, current) {
  if (!current) return true;
  if (candidate.bins.length !== current.bins.length) return candidate.bins.length < current.bins.length;
  const a = planScore(candidate);
  const b = planScore(current);
  const index = a.findIndex((value, i) => value !== b[i]);
  return index !== -1 && a[index] < b[index];
}

export function solveTransport(panels, area, deep = false, previous = null) {
  const good = [];
  const bad = [];
  for (const part of [...panels].sort(comparePanels)) {
    const fits = part.h <= area.h && orientations(part.a, part.b, area.rotate)
      .some(([w, d]) => w <= area.w && d <= area.d);
    (fits ? good : bad).push(part);
  }
  if (!good.length) return {bins: [], bad, height: 0};
  const finish = result => compact(mergeLoads(result, area), area);
  const layer = finish(layeredSearch(good, area, deep ? 12 : 8, false));
  const standardWideAttempts = 8;
  const intensiveWideAttempts = 100;
  // The first wide attempt has the same scoring, ordering and weights as
  // the first layered attempt. Start wide at one to avoid solving it twice.
  const wide = finish(layeredSearch(good, area, deep ? intensiveWideAttempts : standardWideAttempts, true, {start: 1}));
  let best = betterPlan(wide, layer) ? wide : layer;
  if (best.bins.length > 1) {
    const priority = new Set(best.bins.at(-1).map(part => part.id));
    const alternative = finish(layeredSearch(good, area, deep ? 12 : 2, true, {priority}));
    if (betterPlan(alternative, best)) best = alternative;
  }
  if (!deep) {
    // A volume lower bound allows the standard button to stop as soon as the
    // extra seeded attempts reach a provably minimal number of loads.
    const volume = good.reduce((sum, panel) => sum + panel.a * panel.b * panel.h, 0);
    const target = Math.ceil(volume / (area.w * area.d * area.h));
    if (best.bins.length > target) {
      const extra = finish(layeredSearch(good, area, intensiveWideAttempts, true,
        {start: standardWideAttempts, target}));
      if (betterPlan(extra, best)) best = extra;
    }
  }
  if (deep && (best.bins.length > 1 || previous)) best = improveExpandedVolume(good, area, best, previous);
  if (deep) best = spreadLowLayers(good, area, best);
  return {...best, bad};
}

function growDeck(base, good, area) {
  const z = Math.max(...base.map(panel => panel.z + panel.h));
  const supports = base.filter(panel => panel.z + panel.h === z);
  const depth = Math.max(...supports.map(panel => panel.y + panel.d)) - Math.min(...supports.map(panel => panel.y));
  const used = new Set(base.map(panel => panel.id));
  const thicknessCounts = new Map();
  for (const panel of good) {
    if (!used.has(panel.id) && z + panel.h <= area.h) {
      thicknessCounts.set(panel.h, (thicknessCounts.get(panel.h) ?? 0) + 1);
    }
  }
  const thickness = [...thicknessCounts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0];
  const deck = [];
  while (true) {
    let best;
    for (const panel of good) {
      if (panel.h !== thickness || used.has(panel.id)) continue;
      for (const [w, d] of orientations(panel.a, panel.b, area.rotate)) {
        if (d < depth || d > area.d || w > area.w || (best && w * d <= best.w * best.d)) continue;
        const xs = new Set([0, area.w - w, ...supports.flatMap(p => [p.x, p.x + p.w - w]), ...deck.map(p => p.x + p.w)]);
        const ys = new Set([0, area.d - d, (area.d - d) / 2, ...supports.flatMap(p => [p.y, p.y + p.d - d])]);
        for (const x of xs) for (const y of ys) {
          if (x < 0 || x + w > area.w || y < 0 || y + d > area.d ||
            deck.some(p => x < p.x + p.w && p.x < x + w && y < p.y + p.d && p.y < y + d) ||
            supportRatio(x, y, w, d, z, supports) < area.support) continue;
          if (!best || w * d > best.w * best.d) best = {...panel, x, y, z, w, d};
        }
      }
    }
    if (!best) return deck;
    deck.push(best);
    used.add(best.id);
  }
}

function compatiblePrefix(load, good, area) {
  const byId = new Map(good.map(panel => [panel.id, panel]));
  const used = new Set();
  const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w &&
    a.y < b.y + b.d && b.y < a.y + a.d;
  for (const p of load) {
    const original = byId.get(p.id);
    if (!original || used.has(p.id) || original.h !== p.h ||
      !orientations(original.a, original.b, area.rotate).some(([w, d]) => p.w === w && p.d === d) ||
      ![p.x, p.y, p.z].every(value => Number.isFinite(value) && value >= 0) ||
      p.x + p.w > area.w || p.y + p.d > area.d || p.z + p.h > area.h) return false;
    used.add(p.id);
    if (load.some(q => q !== p && p.z < q.z + q.h && q.z < p.z + p.h && overlap(p, q))) return false;
    const supports = load.filter(q => q.z + q.h === p.z);
    if (supportRatio(p.x, p.y, p.w, p.d, p.z, supports) < area.support) return false;
  }
  return true;
}

function improveExpandedVolume(good, area, initial, previous) {
  let best = initial;
  const volume = good.reduce((sum, p) => sum + p.a * p.b * p.h, 0);
  const target = Math.ceil(volume / (area.w * area.d * area.h));

  function consider(candidate, limits = area) {
    const finished = compact(mergeLoads(candidate, limits), limits);
    if (betterPlan(finished, best)) best = finished;
  }

  const priorArea = previous?.area;
  const compatible = priorArea && priorArea.w <= area.w && priorArea.d <= area.d && priorArea.h <= area.h &&
    priorArea.support >= area.support && (!priorArea.rotate || area.rotate);
  const retained = compatible ? previous.bins : [];
  if (retained?.length === 1 && retained[0].length === good.length && compatiblePrefix(retained[0], good, area)) {
    consider({bins: [retained[0].map(panel => ({...panel}))]});
  }
  if (best.bins.length <= target) return best;

  const smallerWidth = Math.max(1, Math.floor(area.w * .75));
  const newPanels = good.filter(panel => !orientations(panel.a, panel.b, area.rotate)
    .some(([w, d]) => w <= smallerWidth && d <= area.d));
  const longPanels = newPanels.length ? newPanels :
    good.filter(panel => Math.max(panel.a, panel.b) * 4 >= Math.max(area.w, area.d) * 3);
  const priority = new Set(longPanels.map(panel => panel.id));

  // Build a central base from the long, broad panels, then widen its top
  // with a coplanar layer of equal-thickness panels before repacking.
  const broad = longPanels.filter(panel => Math.min(panel.a, panel.b) >= area.d / 2);
  if (broad.length) {
    const tallBase = layeredSearch(broad, area, 1, true).bins[0];
    const slack = area.d - Math.max(...tallBase.map(panel => panel.y + panel.d));
    const base = tallBase.map(panel => ({...panel, y: panel.y + slack / 2}));
    const prefix = [...base, ...growDeck(base, good, area)];
    if (compatiblePrefix(prefix, good, area)) consider(layeredSearch(good, area, 25, true, {prefix, target}));
  }

  // Try the exact smaller plan, then keep only its lower layers and rebuild.
  // A horizontal prefix never removes the supporting geometry below it.
  const smaller = newPanels.length && solveTransport(good, {...area, w: smallerWidth});
  for (const load of [retained[0], ...(smaller ? smaller.bins.slice(0, 1) : [])]) {
    if (!load?.length) continue;
    if (!compatiblePrefix(load, good, area)) continue;
    for (const fraction of [1, .5, .25]) {
      const cutoff = Math.max(...load.map(panel => panel.z + panel.h)) * fraction;
      const prefix = load.filter(panel => panel.z < cutoff);
      consider(layeredSearch(good, area, 3, true, {prefix, priority, foundation: true, target}));
    }
  }

  if (best.bins.length > target) {
    const first = best.bins[0];
    const top = Math.max(...first.map(panel => panel.z + panel.h));
    const fromOtherLoads = new Set(best.bins.slice(1).flat().map(panel => panel.id));
    for (const fraction of [.4, .65]) {
      const prefix = first.filter(panel => panel.z < top * fraction);
      consider(layeredSearch(good, area, 5, true, {prefix, priority: fromOtherLoads, target}));
    }
  }

  // Repack both loads together using the long pieces as foundations. Reducing
  // the search height nudges the placement towards wider horizontal layers.
  for (const fraction of [1, .85, .7]) {
    const h = Math.max(Math.ceil(area.h * fraction), Math.max(...good.map(panel => panel.h)));
    const limits = {...area, h};
    const floorPriority = new Set([...priority, ...best.bins.at(-1).map(panel => panel.id)]);
    consider(layeredSearch(good, limits, 8, true, {priority, foundation: true, target}), limits);
    consider(layeredSearch(good, limits, 6, true, {priority: floorPriority, target}), limits);
  }
  return best;
}

function spreadLowLayers(good, area, initial) {
  let best = initial;
  const {bins} = initial;
  const tallest = Math.max(...bins.flat().map(panel => panel.z + panel.h));
  const volume = good.reduce((sum, panel) => sum + panel.a * panel.b * panel.h, 0);
  const lowerBound = Math.max(Math.ceil(volume / (area.w * area.d * bins.length)),
    Math.max(...good.map(panel => panel.h)));
  function consider(limits, prefix, attempts, target = null) {
    const trial = layeredSearch(good, limits, attempts, true, {prefix, spread: true, target});
    const compacted = compact(mergeLoads(trial, limits), limits);
    if (betterPlan(compacted, best)) best = compacted;
  }

  // Keep just the foundation and rebuild every upper layer under a lower cap.
  // The extra search stops once the known load count fits below that cap.
  const lowCap = Math.max(lowerBound, Math.floor(tallest * .95));
  if (lowCap < tallest) {
    const floor = bins[0].filter(panel => panel.z + panel.h <= lowCap / 8);
    consider({...area, h: lowCap}, floor, 80, bins.length);
  }
  const caps = new Set([.9, .8, .7].map(fraction => Math.max(lowerBound, Math.floor(tallest * fraction))));
  for (const h of caps) {
    if (h >= tallest) continue;
    const limits = {...area, h};
    const keep = bins[0].filter(panel => panel.z + panel.h <= h * .35);
    for (const prefix of keep.length ? [[], keep] : [[]]) {
      consider(limits, prefix, 6);
    }
  }
  return best;
}
