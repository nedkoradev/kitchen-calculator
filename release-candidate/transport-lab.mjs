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

function layeredSearch(good, {w: W, d: D, h: H, support: S, rotate}, attempts, wide, {priority = new Set(), start = 0, target = null} = {}) {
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
  const orders = startingScores.map(score => [...good].sort((a, b) => score(b) - score(a) || comparePanels(a, b)));
  for (let t = 0; t < attempts; t++) {
    const weights = new Map(
      good.map((q) => [q.id, t === 0 ? 1 : Math.exp((rnd() - 0.5) * (wide ? 2.5 : 0.6))]),
    );
    // Advance the seed through skipped attempts so resumed searches use the same sequence.
    if (t < start) continue;
    let rem = orders[t % orders.length].slice();
    const bins = [];
    while (rem.length) {
      let bin = [];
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
              const priorityBonus = z === 0 && priority.has(q.id) ? W * D * 10 : 0;
              const aspectBonus = t % 3 === 1 ? Math.max(w, d) * 100 : 0;
              const boundaryFactor = wide ? (t % 4) * 35 : 0;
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

export function solveTransport(panels, area, deep = false) {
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
  return {...best, bad};
}
