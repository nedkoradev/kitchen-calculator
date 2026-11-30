import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {composeRules, start, end} from '../rollout-preflight/composite-rules.mjs';
import {protectCopy, verifyCopy, writeNewLocalFile} from '../rollout-preflight/archive.mjs';
import {buildLocalPreview, sheetJsPath} from '../rollout-preflight/staging-html.mjs';
import {createGoogleAccountChoiceProvider} from '../release-candidate/google-account-choice.mjs';

import {betterPlan, mergeLoads, solveTransport, supportRatio} from '../release-candidate/transport-lab.mjs';
import {labPanels} from './fixtures/transport-lab-v016.mjs';
import {solveReference} from './fixtures/transport-lab-v016-reference.mjs';
import {salexVolumePanels} from './fixtures/transport-salex-volume.mjs';

const repositoryFile = path => readFile(new URL('../' + path, import.meta.url), 'utf8');

const transportArea = {w: 1200, d: 800, h: 800, support: .8, rotate: true};

function assertArrangement(result, panels, area) {
  const placed = result.bins.flat();
  const source = new Map(panels.map(panel => [panel.id, panel]));
  assert.deepEqual([...placed, ...result.bad].map(panel => panel.id).sort(), [...source.keys()].sort());
  const overlap = (a, b, axis, size) => Math.max(0,
    Math.min(a[axis] + a[size], b[axis] + b[size]) - Math.max(a[axis], b[axis]));
  for (const load of result.bins) {
    for (const panel of load) {
      const original = source.get(panel.id);
      assert.equal(panel.label, original.label);
      assert.equal(panel.h, original.h);
      assert.ok(panel.w === original.a && panel.d === original.b ||
        area.rotate && panel.w === original.b && panel.d === original.a);
      assert.ok(panel.x >= 0 && panel.y >= 0 && panel.z >= 0 &&
        panel.x + panel.w <= area.w && panel.y + panel.d <= area.d && panel.z + panel.h <= area.h);
      for (const other of load) {
        if (other === panel) continue;
        assert.equal(overlap(panel, other, 'x', 'w') * overlap(panel, other, 'y', 'd') * overlap(panel, other, 'z', 'h'), 0);
      }
      if (panel.z > 0) {
        const supporting = load.filter(other => other.z + other.h === panel.z);
        const surface = supporting.reduce((sum, other) => sum + overlap(panel, other, 'x', 'w') * overlap(panel, other, 'y', 'd'), 0);
        assert.ok(surface >= panel.w * panel.d * area.support);
        assert.ok(supporting.some(other => panel.x + panel.w / 2 >= other.x &&
          panel.x + panel.w / 2 <= other.x + other.w &&
          panel.y + panel.d / 2 >= other.y && panel.y + panel.d / 2 <= other.y + other.d));
      }
    }
  }
}

test('Transport Lab standard and intensive modes meet or beat the pinned Mini Tools reference', (test) => {
  const referenceStart = performance.now();
  const reference = solveReference(labPanels.map(({a, b, h}) => [a, b, h, 1]),
    transportArea.w, transportArea.d, transportArea.h, 12, transportArea.support);
  const referenceMs = performance.now() - referenceStart;
  assert.deepEqual(reference.bins.map(load => load.length), [60, 6]);
  assert.equal(reference.bad.length, 7);
  const start = performance.now();
  const fast = solveTransport(labPanels, transportArea);
  const fastMs = performance.now() - start;
  const deepStart = performance.now();
  const deep = solveTransport(labPanels, transportArea, true);
  test.diagnostic('Transport Lab sample: reference ' + referenceMs.toFixed(0) + ' ms, standard ' + fastMs.toFixed(0) +
    ' ms, intensive ' + (performance.now() - deepStart).toFixed(0) + ' ms');
  assertArrangement(fast, labPanels, transportArea);
  assertArrangement(deep, labPanels, transportArea);
  assert.ok(!betterPlan(reference, fast));
  assert.deepEqual(fast.bins.map(load => load.length), [66]);
  assert.deepEqual(fast.bad.map(panel => panel.id).sort(), reference.bad.map(panel => String(panel.id)).sort());
  assert.ok(fast.height <= transportArea.h);
  assert.equal(deep.bins.length, 1);
  assert.equal(deep.bins[0].length, 66);
  assert.equal(deep.bad.length, 7);
  assert.ok(deep.height <= transportArea.h);
  assert.ok(!betterPlan(fast, deep));
});

test('transport gives the same physical arrangement for Salex, label, reverse and 20 shuffled orders', (test) => {
  const baselineStart = performance.now();
  const baseline = solveTransport(labPanels, transportArea);
  test.diagnostic('Deterministic transport standard, first run: ' + (performance.now() - baselineStart).toFixed(0) + ' ms');
  assert.deepEqual(baseline.bins.map(load => load.length), [66]);
  assertArrangement(baseline, labPanels, transportArea);
  const byLabel = [...labPanels].sort((a, b) => a.label.localeCompare(b.label, 'bg', {numeric: true}));
  const variants = [byLabel, [...labPanels].reverse()];
  for (let seed = 1; seed <= 20; seed++) {
    let state = seed;
    const shuffle = [...labPanels];
    for (let i = shuffle.length - 1; i > 0; i--) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const j = Math.floor(state / 4294967296 * (i + 1));
      [shuffle[i], shuffle[j]] = [shuffle[j], shuffle[i]];
    }
    variants.push(shuffle);
  }
  assert.equal(new Set([labPanels, ...variants].map(order => order.map(panel => panel.id).join(','))).size, 23);
  for (const [index, order] of variants.entries()) {
    assert.deepEqual(solveTransport(order, transportArea), baseline, 'Different arrangement for input ' + (index + 2));
  }
});

test('transport compares the tallest load before the sum of heights', () => {
  const loads = heights => ({bins: heights.map(h => [{x: 0, y: 0, z: 0, w: 1, d: 1, h}]),
    height: heights.reduce((sum, h) => sum + h, 0)});
  assert.ok(betterPlan(loads([6, 6]), loads([8, 3])));
  assert.ok(!betterPlan(loads([8, 3]), loads([6, 6])));
});

test('intensive volume expansion repacks the Salex project at five widths', (test) => {
  let previous;
  const widths = [[1200, 66], [1300, 66], [1400, 66], [1500, 68], [1600, 72]];
  for (const [w, expected] of widths) {
    const area = {...transportArea, w};
    const start = performance.now();
    // Exercise a different input order in the expanded runs.
    const panels = w === 1200 ? salexVolumePanels : [...salexVolumePanels].reverse();
    const result = solveTransport(panels, area, true, previous);
    const heights = result.bins.map(load => Math.max(...load.map(panel => panel.z + panel.h)));
    test.diagnostic(w + ' mm: ' + result.bins.length + ' loads, heights ' + heights.join(', ') +
      ' mm, ' + (performance.now() - start).toFixed(0) + ' ms');
    assertArrangement(result, salexVolumePanels, area);
    assert.equal(result.bins.flat().length, expected);
    if (w === 1200) {
      assert.equal(result.bins.length, 1);
      assert.ok(heights[0] <= 567, 'The rebuilt lower layers reduce load height from 675 mm');
      previous = {area, bins: result.bins};
    }
    if (w === 1600) {
      assert.deepEqual(result.bins.map(load => load.length), [72]);
      assert.deepEqual(result.bad.map(panel => panel.id), ['Д14-5']);
    }
  }
});

test('transport keeps different thicknesses, reacts to volume and accounts for empty projects', () => {
  const panels = [{id: 'p1', label: 'Д1-1', a: 800, b: 1200, h: 18},
    {id: 'p2', label: 'Д1-2', a: 1200, b: 800, h: 3},
    {id: 'p3', label: 'Д2-1', a: 1500, b: 800, h: 38}];
  const low = {...transportArea, h: 18};
  const high = {...transportArea, h: 21, support: 1};
  const short = solveTransport(panels, low);
  const tall = solveTransport(panels, high);
  assert.equal(short.bins.length, 2);
  assert.equal(tall.bins.length, 1);
  assert.equal(tall.height, 21);
  assert.deepEqual(tall.bad.map(panel => panel.id), ['p3']);
  assertArrangement(short, panels, low);
  assertArrangement(tall, panels, high);
  assert.deepEqual(solveTransport(panels, {...high, rotate: false}).bad.map(panel => panel.id).sort(), ['p1', 'p3']);
  assert.deepEqual(solveTransport([], high, true), {bins: [], bad: [], height: 0});
});

test('transport enforces the selected support ratio and the geometric centre', () => {
  const supports = [{x: 0, y: 0, w: 80, d: 100}];
  assert.equal(supportRatio(0, 0, 100, 100, 18, supports), .8);
  assert.ok(supportRatio(0, 0, 100, 100, 18, supports) < .9);
  const centreGap = [{x: 0, y: 0, w: 45, d: 100}, {x: 55, y: 0, w: 45, d: 100}];
  assert.equal(supportRatio(0, 0, 100, 100, 18, centreGap), 0);
});

test('merging loads preserves every panel and supports smaller charges at a new height', () => {
  const panels = [{id: 'p1', a: 1200, b: 800, h: 18}, {id: 'p2', a: 1100, b: 790, h: 38}];
  const separate = {bins: panels.map(panel => [{...panel, x: 0, y: 0, z: 0, w: panel.a, d: panel.b}]), bad: []};
  const result = mergeLoads(separate, transportArea);
  assert.equal(result.bins.length, 1);
  assert.equal(result.height, 56);
  assertArrangement(result, panels, transportArea);
});

test('v3 Google popup requests account choice on every explicit login', async () => {
  const constructed = [];
  class FakeGoogleAuthProvider {
    constructor() { constructed.push(this); this.parameters = []; }
    setCustomParameters(parameters) { this.parameters.push(structuredClone(parameters)); }
  }
  const first = createGoogleAccountChoiceProvider(FakeGoogleAuthProvider);
  const second = createGoogleAccountChoiceProvider(FakeGoogleAuthProvider);
  assert.notEqual(first, second, 'A fresh Google provider is used for every login');
  assert.deepEqual(constructed, [first, second]);
  assert.deepEqual(first.parameters, [{prompt: 'select_account'}]);
  assert.deepEqual(second.parameters, [{prompt: 'select_account'}]);
  const auth = await repositoryFile('rollout-preflight/staging-auth.mjs');
  assert.match(auth, /auth\.signInWithPopup\(\s*createGoogleAccountChoiceProvider\(window\.firebase\.auth\.GoogleAuthProvider\)/);
  assert.match(auth, /auth\.signOut\(\)/, 'Logout remains explicit and unchanged');
  assert.doesNotMatch(auth, /localStorage\.clear\(|sessionStorage\.clear\(/);
});

test('composite rules retain the exact legacy rules and reject changes at the insertion boundary', async () => {
  const legacy = await repositoryFile('firestore.rules');
  const proposed = await repositoryFile('tests/emulator/workspace-v3.rules');
  const candidate = composeRules(legacy, proposed);
  assert.match(candidate, /match \/workspace_v3\/\{owner\}/);
  const prefix = candidate.indexOf(start);
  const suffix = candidate.indexOf(end) + end.length + 1;
  assert.equal(candidate.slice(0, prefix) + candidate.slice(suffix), legacy);
  assert.throws(() => composeRules(legacy, proposed.replace('match /workspace_v3/', 'match /users/')));
  assert.throws(() => composeRules(candidate, proposed));
});

test('authenticated encryption validates SHA-256 and rejects different passphrases or modified ciphertext', () => {
  const json = Buffer.from('{"ownerUid":"fixture","projects":[{"marker":"fixture-private"}],"cabinets":[],"folders":[],"drafts":[]}\n');
  const passphrase = Buffer.from('synthetic passphrase only for this unit test');
  const encrypted = protectCopy(json, passphrase);
  assert.doesNotMatch(encrypted.toString(), /fixture-private|ownerUid/);
  const verified = verifyCopy(encrypted, passphrase);
  assert.deepEqual(verified.bytes, json);
  assert.equal(verified.manifest.source.sha256, createHash('sha256').update(json).digest('hex'));
  assert.equal(verified.manifest.counts.projects, 1);
  assert.throws(() => verifyCopy(encrypted, Buffer.from('different synthetic passphrase for this test')));
  const broken = JSON.parse(encrypted);
  const ciphertext = Buffer.from(broken.ciphertext, 'base64');
  ciphertext[0] ^= 1;
  broken.ciphertext = ciphertext.toString('base64');
  assert.throws(() => verifyCopy(Buffer.from(JSON.stringify(broken)), passphrase));
});

test('local output does not overwrite an existing backup', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'ned-iq-backup-test-'));
  try {
    const file = join(scratch, 'pilot.enc');
    await writeNewLocalFile(file, Buffer.from('original'));
    await assert.rejects(writeNewLocalFile(file, Buffer.from('replacement')), {code: 'EEXIST'});
    assert.equal(await readFile(file, 'utf8'), 'original');
  } finally { await rm(scratch, {recursive: true, force: true}); }
});

test('v3 material supplier links are safe external HTTP(S) URLs', async () => {
  const {materialSupplierLink} = await import('../release-candidate/material-editor.mjs');
  assert.equal(materialSupplierLink('https://supplier.example.test/decor'), 'https://supplier.example.test/decor');
  assert.equal(materialSupplierLink('http://supplier.example.test/decor'), 'http://supplier.example.test/decor');
  for (const unsafe of ['javascript:alert(1)', 'data:text/html,hi', '/relative/path',
    'https://user:secret@supplier.example.test/product', '', null]) {
    assert.equal(materialSupplierLink(unsafe), null);
  }
});

test('legacy v2 Pages publishes independently of v3 and rejects an attached custom domain', async () => {
  const workflow = await repositoryFile('.github/workflows/pages.yml');
  assert.match(workflow, /push:\s*\n\s*branches:\s*\[main\]/);
  assert.doesNotMatch(workflow, /if:\s*github\.event_name == 'workflow_dispatch' \|\| vars\.NEDIQ_V3_AUTO_DEPLOY/);
  assert.match(workflow, /site\.data\.build_type !== 'workflow'/);
  assert.match(workflow, /site\.data\.cname/);
  assert.match(workflow, /Remove the Custom domain/);
  assert.match(workflow, /actions\/deploy-pages@v4/);
});

test('staging preview contains no legacy cloud entrypoint, reset or worker even when disabled', async () => {
  const source = await repositoryFile('index.html');
  const {major, minor} = JSON.parse(await repositoryFile('_data/version.json'));
  const preview = buildLocalPreview(source);
  const activated = buildLocalPreview(source, {enabled: true, authOrigin: 'http://127.0.0.1:9100'});
  assert.doesNotMatch(preview, /staging-auth\.mjs/);
  assert.match(activated, /staging-auth\.mjs/);
  assert.match(source, /xlsx@0\.18\.5/);
  assert.match(preview, /xlsx@0\.18\.5/);
  assert.doesNotMatch(activated, /xlsx@0\.18\.5/);
  assert.ok(activated.includes('<script src="' + sheetJsPath + '"></script>'));
  for (const html of [preview, activated]) {
    assert.doesNotMatch(html, /src="\.\/(cloud\.js|local-reset\.js|app-release\.js)"/);
    assert.ok(html.includes('<span id="appVersion">v' + major + '.' + minor + '</span>'));
  }
  assert.throws(() => buildLocalPreview(source, {enabled: true, authOrigin: 'https://example.invalid'}));
  assert.throws(() => buildLocalPreview(source.replace('}build();frame();', ''), {enabled: true, authOrigin: 'http://127.0.0.1:9100'}));
});
