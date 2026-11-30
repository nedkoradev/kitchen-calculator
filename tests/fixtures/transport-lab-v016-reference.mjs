// Test-only reference from mini-tools commit 0642508edb9c87bf8ea73585f6e7b8e3a1fe46ba.
// Only the five functions called by the v0.16 optimizer are included.
function layerSolve(data, W, D, H, N, S = 0.8) {
  let all = data
      .flatMap(([a, b, h, n]) => Array.from({ length: n }, () => ({ a, b, h })))
      .map((q, i) => ({ ...q, id: i + 1 })),
    bad = all.filter(
      (q) => q.h > H || !((q.a <= W && q.b <= D) || (q.b <= W && q.a <= D)),
    ),
    good = all.filter((q) => !bad.includes(q)),
    best = null,
    seed = 91;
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
  for (let t = 0; t < Math.min(N, 100); t++) {
    let rem = good.slice(),
      bins = [];
    let weights = new Map(
      good.map((q) => [q.id, t === 0 ? 1 : Math.exp((rnd() - 0.5) * 0.6)]),
    );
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
            for (let [w, d] of [
              [q.a, q.b],
              [q.b, q.a],
            ]) {
              if (w > W || d > D) continue;
              let xs = [
                  ...new Set([...xs0, ...xs0.map((x) => x - w), W - w]),
                ].filter((x) => x >= 0 && x + w <= W),
                ys = [
                  ...new Set([...ys0, ...ys0.map((y) => y - d), D - d]),
                ].filter((y) => y >= 0 && y + d <= D);
              for (let x of xs)
                for (let y of ys) {
                  if (
                    obstacles.some(
                      (r) => r.z < z + q.h && overlap(x, y, w, d, r) > 0,
                    )
                  )
                    continue;
                  if (
                    z &&
                    (supports.reduce((a, r) => a + overlap(x, y, w, d, r), 0) <
                      w * d * S ||
                      !supports.some(
                        (r) =>
                          x + w / 2 >= r.x &&
                          x + w / 2 <= r.x + r.w &&
                          y + d / 2 >= r.y &&
                          y + d / 2 <= r.y + r.d,
                      ))
                  )
                    continue;
                  let score =
                    w * d * weights.get(q.id) +
                    (t % 3 === 1 ? Math.max(w, d) * 100 : 0) -
                    (x + y) * 0.01;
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
    if (
      !best ||
      bins.length < best.bins.length ||
      (bins.length === best.bins.length && height < best.height)
    )
      best = { bins, bad, height };
    if (bins.length === 1) break;
  }
  return best;
}
function wideSolve(data, W, D, H, N, S = 0.8, priority = []) {
  let all = data
      .flatMap(([a, b, h, n]) => Array.from({ length: n }, () => ({ a, b, h })))
      .map((q, i) => ({ ...q, id: i + 1 })),
    bad = all.filter(
      (q) => q.h > H || !((q.a <= W && q.b <= D) || (q.b <= W && q.a <= D)),
    ),
    good = all.filter((q) => !bad.includes(q)),
    best = null,
    seed = 91;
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
  for (let t = 0; t < Math.min(N, 100); t++) {
    let rem = good.slice(),
      bins = [];
    let weights = new Map(
      good.map((q) => [q.id, t === 0 ? 1 : Math.exp((rnd() - 0.5) * 2.5)]),
    );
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
            for (let [w, d] of [
              [q.a, q.b],
              [q.b, q.a],
            ]) {
              if (w > W || d > D) continue;
              let xs = [
                  ...new Set([...xs0, ...xs0.map((x) => x - w), W - w]),
                ].filter((x) => x >= 0 && x + w <= W),
                ys = [
                  ...new Set([...ys0, ...ys0.map((y) => y - d), D - d]),
                ].filter((y) => y >= 0 && y + d <= D);
              for (let x of xs)
                for (let y of ys) {
                  if (
                    obstacles.some(
                      (r) => r.z < z + q.h && overlap(x, y, w, d, r) > 0,
                    )
                  )
                    continue;
                  if (
                    z &&
                    (supports.reduce((a, r) => a + overlap(x, y, w, d, r), 0) <
                      w * d * S ||
                      !supports.some(
                        (r) =>
                          x + w / 2 >= r.x &&
                          x + w / 2 <= r.x + r.w &&
                          y + d / 2 >= r.y &&
                          y + d / 2 <= r.y + r.d,
                      ))
                  )
                    continue;
                  let contact = z
                    ? supports.reduce((a, r) => a + overlap(x, y, w, d, r), 0) /
                      (w * d)
                    : 1;
                  let peers = bin.filter((r) => r.z + r.h === z + q.h);
                  let score =
                    (z === 0 && priority.includes(q.id) ? W * D * 10 : 0) +
                    w * d * weights.get(q.id) * (1 + (t % 4) * 0.2 * contact) +
                    (t % 3 === 1 ? Math.max(w, d) * 100 : 0) +
                    (t % 3 === 2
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
                    (t % 4 === 0
                      ? 0
                      : ((x === 0 || x + w === W ? d : 0) +
                          (y === 0 || y + d === D ? w : 0)) *
                        (t % 4) *
                        35) -
                    (t % 4 === 0 ? (x + y) * 0.01 : 0);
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
    if (
      !best ||
      bins.length < best.bins.length ||
      (bins.length === best.bins.length && height < best.height)
    )
      best = { bins, bad, height };
  }
  return best;
}
function compact(result, W, D, H, S) {
  function area(q, p) {
    return (
      Math.max(0, Math.min(q.x + q.w, p.x + p.w) - Math.max(q.x, p.x)) *
      Math.max(0, Math.min(q.y + q.d, p.y + p.d) - Math.max(q.y, p.y))
    );
  }
  function valid(q, b) {
    if (q.z === 0) return true;
    let p = b.filter((p) => p.z + p.h === q.z);
    return (
      p.reduce((a, p) => a + area(q, p), 0) >= S * q.w * q.d &&
      p.some(
        (p) =>
          q.x + q.w / 2 >= p.x &&
          q.x + q.w / 2 <= p.x + p.w &&
          q.y + q.d / 2 >= p.y &&
          q.y + q.d / 2 <= p.y + p.d,
      )
    );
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
          for (let [w, d] of [
            [q.w, q.d],
            [q.d, q.w],
          ]) {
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
function mergeLoads(result, W, D, H, S) {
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
          for (let [w, d] of [
            [q.w, q.d],
            [q.d, q.w],
          ]) {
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
                if (
                  z &&
                  (sup.reduce((a, p) => a + overlap(c, p), 0) < S * w * d ||
                    !sup.some(
                      (p) =>
                        x + w / 2 >= p.x &&
                        x + w / 2 <= p.x + p.w &&
                        y + d / 2 >= p.y &&
                        y + d / 2 <= p.y + p.d,
                    ))
                )
                  continue;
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
export function solveReference(data, W, D, H, N, S = 0.8, deep = false) {
  let a = layerSolve(data, W, D, H, deep ? Math.min(N, 100) : 2, S);
  let b = wideSolve(data, W, D, H, deep ? 100 : 8, S);
  let best = [a, b].sort(
    (x, y) => x.bins.length - y.bins.length || x.height - y.height,
  )[0];
  best = compact(mergeLoads(best, W, D, H, S), W, D, H, S);
  if (best.bins.length > 1) {
    let ids = best.bins.at(-1).map((q) => q.id);
    let alt = compact(
      mergeLoads(wideSolve(data, W, D, H, deep ? 12 : 2, S, ids), W, D, H, S),
      W,
      D,
      H,
      S,
    );
    if (
      alt.bins.length < best.bins.length ||
      (alt.bins.length === best.bins.length && alt.height < best.height)
    )
      best = alt;
  }
  return best;
}
