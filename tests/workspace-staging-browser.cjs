const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const fs = require('node:fs');
const path = require('node:path');

(async () => {
  const {createEmulatorBackend} = await import('./emulator/workspace-rc-backend.mjs');
  const {startLocalStaging} = await import('../rollout-preflight/stage-server.mjs');
  const {fixtureDocuments} = await import('./fixtures/workspace-real-editor.mjs');
  const backend = await createEmulatorBackend();
  let stage, browser;
  try {
    await backend.identity('stage-pilot');
    const [fixture, model] = fixtureDocuments();
    const {folders} = await import('./fixtures/workspace-real-store.mjs');
    await backend.db.doc('workspace_v3/stage-pilot/documents/' + fixture.id).set(fixture);
    await backend.db.doc('workspace_v3/stage-pilot/names/' + fixture.nameKey).set({id: fixture.id});
    await Promise.all([
      backend.db.doc('users/stage-pilot/materials/base_a').set({
        name: 'База A',
        pdcMaterials: [{name: 'A плоскост', color: '#aabbcc', fullW: 2800, fullH: 2070, fullPrice: 42}],
        edgeMaterials: [{name: 'A кант', color: '#333333', price: 1.5}],
        backMaterials: [{name: 'A HDF', thick: 3, fullW: 2800, fullH: 2070, fullPrice: 20}],
        worktops: [{name: 'A плот', fullW: 3000, depth: 600, fullPrice: 90}],
        servicePrices: {cutStart: 2},
      }),
      backend.db.doc('users/stage-pilot/materials/base_b').set({
        name: 'База B',
        pdcMaterials: [{name: 'B плоскост', color: '#ddeeff', url: 'https://supplier.example.test/b-board',
          textureUrl: 'materials/textures/staging-decor.png', fullW: 2500, fullH: 1830, fullPrice: 55}],
        edgeMaterials: [{name: 'B кант', color: '#ffffff', price: 2}],
        backMaterials: [{name: 'B HDF', thick: 4, fullW: 2500, fullH: 1830, fullPrice: 28}],
        worktops: [{name: 'B плот', fullW: 3100, depth: 620, fullPrice: 110}],
        servicePrices: {cutStart: 3},
      }),
      backend.db.doc('users/stage-pilot/materials/_app_preferences').set({
        schemaVersion: 1,
        defaultMaterialBaseId: 'base_a',
      }),
    ]);
    stage = await startLocalStaging({enabled: true});
    assert.equal((await fetch(stage.origin + '/release-candidate/google-account-choice.mjs')).status, 200,
      'The v3 Google account choice module must be served by the existing safe asset allowlist');
    assert.equal((await fetch(stage.origin + '/cloud.js')).status, 404);
    assert.equal((await fetch(stage.origin + '/sw.js')).status, 404);
    const disabled = await startLocalStaging();
    try {
      assert.doesNotMatch(await (await fetch(disabled.origin)).text(), /staging-auth\.mjs|src="\.\/cloud\.js"/);
      assert.equal((await fetch(disabled.origin + '/staging-api', {method: 'POST'})).status, 404);
    } finally { await disabled.close(); }
    browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
      args: ['--no-sandbox', '--enable-unsafe-swiftshader'],
      proxy: process.env.HTTPS_PROXY ? {server: process.env.HTTPS_PROXY, bypass: '127.0.0.1,localhost'} : undefined});
    const page = await browser.newPage({viewport: {width: 390, height: 820}});
    const sheetJsRequests = new Set();
    page.on('request', request => {
      if (request.url().includes('xlsx')) sheetJsRequests.add(request.url());
    });
    const outside = [];
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.hostname === '127.0.0.1') return route.continue();
      if (url.hostname === 'cdn.jsdelivr.net') {
        if (!process.env.KITCHEN_CDN_CACHE) return route.continue();
        const filename = path.join(process.env.KITCHEN_CDN_CACHE, path.basename(url.pathname));
        return route.fulfill({contentType: 'application/javascript', body: fs.readFileSync(filename)});
      }
      outside.push(url.host);
      return route.abort();
    });
    let releaseCatalog;
    const catalogGate = new Promise(resolve => { releaseCatalog = resolve; });
    await page.route('**/materials/default.json', async route => {
      await catalogGate;
      await route.continue();
    });
    const photoBytes = fs.readFileSync(path.join(__dirname, 'fixtures/grain.png'));
    await page.route('**/materials/textures/staging-decor.png*', route =>
      route.fulfill({status: 200, contentType: 'image/png', body: photoBytes}));
    await page.route('https://api.github.com/repos/nedkoradev/kitchen-calculator/contents/materials/textures', route =>
      route.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify([{
        type: 'file', name: 'staging-decor.png',
        download_url: stage.origin + '/materials/textures/staging-decor.png',
      }])}));
    await page.goto(stage.origin + '/', {waitUntil: 'domcontentloaded'});
    const panel = page.locator('#staging-auth');
    await panel.getByText('Local test sign-in').waitFor();
    await page.evaluate(() => { window.languageTestPage = true; });
    await page.getByRole('button', {name: 'Sign in with Google', exact: true}).waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    const englishWelcome = panel.getByRole('region', {name: 'Welcome to NED-IQ'});
    await englishWelcome.getByText('From concept to creation.', {exact: true}).waitFor();
    assert.deepEqual(await englishWelcome.locator('h3').allTextContents(),
      ['Design with freedom', 'Build your own library', 'Control every detail', 'Prepare for production', 'Optimize transportation', 'Work from anywhere']);
    assert.equal(await englishWelcome.getByRole('button').count(), 0);
    assert.equal(await panel.getByRole('button', {name: 'Sign in with Google'}).isVisible(), true);
    await page.getByRole('button', {name: 'Български', exact: true}).click();
    await panel.getByText('Локален тестов вход').waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), 'bg');
    await page.waitForFunction(() => !document.documentElement.classList.contains('ned-booting'));
    for (const selector of ['#modeProject', '#modeConstructor', '#mainNavigation',
      '#shellModes', '#shellMenus', '#shellTools', '#headerRight', 'main']) {
      const legacy = page.locator(selector);
      if (await legacy.count()) assert.equal(await legacy.isVisible(), false,
        'Signed-out v3 must not show the legacy UI: ' + selector);
    }
    assert.equal(await panel.getByRole('button', {name: 'Вход с Google'}).isVisible(), true);
    assert.equal(await page.locator('header strong').first().isVisible(), true,
      'The NED-IQ brand remains visible before sign-in');
    assert.equal(await page.evaluate(() => document.querySelector('main').inert), true);
    assert.equal(await page.getByLabel('Тестов профил').count(), 0);
    const welcome = panel.locator('#v3Welcome');
    await welcome.waitFor();
    assert.deepEqual(await welcome.locator('h3').allTextContents(),
      ['Проектирайте свободно', 'Изградете своя библиотека', 'Контролирайте всеки детайл', 'Подгответе производството', 'Оптимизирайте транспорта', 'Работете отвсякъде']);
    await welcome.getByText('От идеята до готовата мебел.', {exact: true}).waitFor();
    assert.equal(await welcome.getByRole('button').count(), 0);
    for(const width of [390, 900, 1400]){
      await page.setViewportSize({width,height:820});
      const welcomeBounds = await welcome.boundingBox();
      const googleBounds = await panel.getByRole('button', {name: 'Вход с Google'}).boundingBox();
      assert.ok(welcomeBounds.y + welcomeBounds.height <= googleBounds.y);
      assert.ok(googleBounds.y + googleBounds.height <= 820);
    }
    await page.setViewportSize({width:390,height:820});
    await welcome.getByRole('checkbox', {name: 'Показвай при стартиране'}).uncheck();
    await welcome.waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>localStorage.getItem('nedIQ.help.showAtStartup')), 'off');
    assert.equal(await panel.getByRole('button', {name: 'Вход с Google'}).isVisible(), true);
    await panel.getByLabel('Имейл').fill('stage-pilot@fixture.invalid');
    await panel.getByLabel('Парола').fill('fixture-password');
    const signIn = page.waitForResponse(response => response.url().includes('accounts:signInWithPassword'));
    try {
      await panel.getByLabel('Парола').press('Enter');
      assert.ok((await signIn).ok());
      await page.waitForFunction(() => window.firebase.auth(window.firebase.app('workspace-pilot')).currentUser !== null);
      assert.equal(await page.evaluate(() => document.querySelector('main').inert), true);
      assert.equal(await page.locator('#integration-status').count(), 0);
    } finally {
      releaseCatalog();
    }
    await panel.getByText('Профилът е удостоверен').waitFor();
    await welcome.waitFor({state: 'hidden'});
    await page.locator('#integration-status').getByText(/Готово/).waitFor();
    await page.getByRole('button', {name: 'English', exact: true}).click();
    await page.getByText('Signed in', {exact: true}).waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    await page.waitForFunction(() => !document.querySelector('main').inert);
    assert.equal(await page.locator('#fileMenu summary').textContent(), 'File');
    assert.equal(await page.locator('#libraryMenu summary').textContent(), 'Library');
    const viewMenu = page.locator('#viewMenu');
    await viewMenu.locator('summary').click();
    await viewMenu.getByText('Panel labels', {exact: true}).waitFor();
    await viewMenu.getByText('50% transparency', {exact: true}).waitFor();
    await viewMenu.locator('summary').click();
    for (const [id, title] of [
      ['viewPanX', 'Pan view left and right'],
      ['viewPanY', 'Pan view up and down'],
      ['nedSemitransparencyToggle', '50% transparency'],
      ['nedDimensionsToggle', 'Show or hide dimensions'],
    ]) {
      assert.equal(await page.locator('#' + id).getAttribute('title'), title);
      assert.equal(await page.locator('#' + id).getAttribute('aria-label'), title);
    }
    assert.equal(await page.evaluate(() => window.languageTestPage), true);
    const fileMenu = page.locator('#fileMenu');
    await fileMenu.getByText('File', {exact: true}).click();
    await fileMenu.getByRole('menuitem', {name: 'Save project as…', exact: true}).waitFor();
    const fileItems = await fileMenu.getByRole('menuitem').allTextContents();
    assert.deepEqual(fileItems.slice(0,4), ['New project', 'Open project…', 'Save project', 'Save project as…']);
    assert.deepEqual(fileItems.slice(4), ['Print…', 'Export PDF…', 'Export JPEG']);
    assert.equal(await fileMenu.locator('#draftRestore, #draftDownload, #draftImport').count(), 0);
    await fileMenu.getByRole('menuitem', {name: 'Save project as…', exact: true}).click();
    const saveDialogEn = page.getByRole('dialog', {name: 'Name and folder'});
    await saveDialogEn.getByLabel('Document name').waitFor();
    await saveDialogEn.getByLabel('Folder', {exact: true}).waitFor();
    await saveDialogEn.getByRole('button', {name: 'Cancel', exact: true}).click();
    await page.locator('#helpMenu summary').click();
    await page.getByRole('menuitem', {name: 'Full guide', exact: true}).click();
    const fullGuide = page.getByRole('dialog', {name: 'Full guide', exact: true});
    await fullGuide.getByLabel('Full guide section').selectOption({label: 'Reading reports'});
    await fullGuide.getByText(/The Salex export produces an XLSX workbook in Bulgarian/).waitFor();
    await fullGuide.getByRole('button', {name: 'Close window'}).click();
    await page.getByRole('button', {name: 'Български', exact: true}).click();
    await panel.getByText('Профилът е удостоверен').waitFor();
    await fileMenu.getByText('Файл', {exact: true}).click();
    await fileMenu.getByRole('menuitem', {name: 'Запази проект като…', exact: true}).waitFor();
    assert.equal(await fileMenu.getByRole('menuitem').count(), 7);
    assert.equal(await fileMenu.locator('#draftRestore, #draftDownload, #draftImport').count(), 0);
    await fileMenu.getByText('Файл', {exact: true}).click();
    assert.equal(await page.locator('#viewPanX').getAttribute('title'), 'Изглед наляво и надясно');
    await page.locator('#reportsMenu summary').click();
    await page.getByRole('menuitem', {name: 'Подреждане за транспорт', exact: true}).waitFor();
    await page.locator('#reportsMenu summary').click();
    assert.equal(await page.locator('#shellTools').isVisible(), true,
      'The authenticated v3 tool shell must become visible');

    // Desktop uses one vertical toolbar; narrow screens retain horizontal touch targets.
    for (const width of [1400, 1000, 900, 768, 390, 320]) {
      await page.setViewportSize({width, height: 820});
      await page.waitForFunction(desktop => document.body.classList.contains('v3VerticalToolbar') === desktop, width > 900);
      assert.equal(await page.locator('#shellTools > #shellBottomTools .historyTools #undoStep').count(), 1);
      assert.equal(await page.locator('#shellTools #viewControlsDock').count(), 1);
      const geometry = await page.evaluate(() => {
        const rect = id => document.getElementById(id).getBoundingClientRect();
        return {toolbar: rect('shellTools').toJSON(), view: rect('view').toJSON(),
          undo: rect('undoStep').toJSON(), dimensions: rect('nedDimensionsToggle').toJSON(),
          status: rect('integration-status').toJSON(), header: document.querySelector('header').getBoundingClientRect().toJSON(),
          main: document.querySelector('main').getBoundingClientRect().toJSON(), viewportHeight: innerHeight,
          structure: rect('structureToggle').toJSON(), inspector: rect('inspectorPanel').toJSON(), menus: rect('shellMenus').toJSON(),
          tools: [...document.querySelectorAll('#shellTools button')].filter(button => button.getClientRects().length &&
            getComputedStyle(button).visibility === 'visible').map(button => button.getBoundingClientRect().toJSON()),
          scrollWidth: document.documentElement.scrollWidth};
      });
      if (width > 900) {
        assert.equal(await page.locator('main > #shellTools').count(), 1);
        assert.equal(geometry.toolbar.width, 40);
        assert.ok(geometry.view.left >= geometry.toolbar.right && geometry.view.left - geometry.toolbar.right <= 8);
        assert.ok(geometry.inspector.left >= geometry.view.right && geometry.inspector.left - geometry.view.right <= 9);
        assert.ok(geometry.structure.top < geometry.undo.top);
        assert.ok(Math.abs(geometry.toolbar.top - geometry.view.top) <= 6);
        assert.ok(geometry.dimensions.top > geometry.undo.top);
        assert.ok(Math.abs(geometry.undo.left - geometry.dimensions.left) <= 2);
        for (const button of geometry.tools) {
          assert.ok(Math.abs(button.left - geometry.undo.left) <= 2, 'Every desktop tool shares the same column');
          assert.equal(button.width, 28);
          assert.equal(button.height, 28);
        }
        assert.equal(geometry.inspector.width, width > 1100 ? 187 : 167);
        assert.ok(Math.abs(geometry.main.top - geometry.menus.bottom) <= 2);
      } else {
        assert.equal(await page.locator('body > #shellTools').count(), 1);
        assert.ok(geometry.toolbar.bottom <= geometry.view.top + 1);
        assert.ok(Math.abs(geometry.undo.top - geometry.dimensions.top) <= 2);
      }
      assert.equal(await page.locator('#projectStructure').isVisible(), false);
      const toggle = page.locator(width > 900 ? '#structureToggle' : '#mobileOutlineToggle');
      await toggle.click();
      assert.equal(await page.locator('#projectStructure:modal').count(), 0);
      const floating = await page.locator('#projectStructure').boundingBox();
      assert.ok(floating.x >= 0 && floating.x + floating.width <= width);
      assert.ok(floating.y >= 0 && floating.y + floating.height <= geometry.viewportHeight);
      assert.deepEqual(await page.locator('#view').evaluate(node => node.getBoundingClientRect().toJSON()), geometry.view);
      await page.locator('#projectStructure .nedDialogClose').click();
      assert.equal(geometry.undo.width, width > 900 ? 28 : 44);
      assert.equal(geometry.dimensions.width, width > 900 ? 28 : 44);
      assert.ok(geometry.status.top >= geometry.header.top && geometry.status.bottom <= geometry.header.bottom + 1);
      assert.equal(geometry.status.width, 18);
      assert.ok(geometry.main.bottom >= geometry.viewportHeight - 2, 'The scene uses the former footer height');
      assert.ok(geometry.scrollWidth <= width);
      await page.locator('#nedDimensionsToggle').scrollIntoViewIfNeeded();
      const last = await page.locator('#nedDimensionsToggle').boundingBox();
      assert.ok(last.x >= -1 && last.x + last.width <= width + 1);
    }
    // All buttons remain reachable even on a short desktop viewport.
    await page.setViewportSize({width: 1400, height: 480});
    await page.waitForFunction(() => document.body.classList.contains('v3VerticalToolbar'));
    await page.locator('#nedDimensionsToggle').scrollIntoViewIfNeeded();
    const shortToolbar = await page.locator('#shellTools').boundingBox();
    const shortLast = await page.locator('#nedDimensionsToggle').boundingBox();
    assert.ok(shortLast.y >= shortToolbar.y - 1 && shortLast.y + shortLast.height <= shortToolbar.y + shortToolbar.height + 1);
    assert.ok(await page.locator('#shellTools').evaluate(node => node.scrollTop > 0));
    await page.setViewportSize({width: 390, height: 820});
    await page.waitForFunction(() => !document.body.classList.contains('v3VerticalToolbar'));
    await page.locator('#shellTools').evaluate(node => { node.scrollLeft = 0; });

    // Exercise the public dropdown layout with the actual authenticated shell.
    await panel.evaluate(node => {
      const account = document.createElement('details');
      account.className = 'publicAccountMenu';
      const summary = document.createElement('summary');
      summary.textContent = 'fixture@example.test';
      const logout = document.createElement('button');
      logout.textContent = 'Изход';
      account.append(summary, logout);
      node.prepend(account);
    });
    const accountMenu = panel.locator('.publicAccountMenu');
    await accountMenu.locator('summary').click();
    const exit = accountMenu.getByRole('button', {name: 'Изход'});
    await exit.click({trial: true});
    await accountMenu.evaluate(node => node.remove());

    const library = page.locator('#libraryMenu summary');
    const openLibrary = async () => {
      await library.click();
      await page.getByRole('menuitem', {name: 'Проекти', exact: true}).click();
    };
    const operations = [];
    page.on('request', request => {
      if (request.url().endsWith('/staging-api')) operations.push(request.postDataJSON()?.operation);
    });
    const draftDocument = async partCount => {
      const handle = await page.waitForFunction(count => {
        const key = 'nedIQ.workspace.test.v1:' + JSON.stringify(['stage-pilot', 'stage-pilot']);
        const draft = JSON.parse(localStorage.getItem(key));
        const document = draft && JSON.parse(draft.text).document;
        return document?.parts.length === count && document;
      }, partCount, {timeout: 5000});
      try { return await handle.jsonValue(); }
      finally { await handle.dispose(); }
    };
    const status = page.locator('#integration-status');
    await library.waitFor({state: 'visible'});
    assert.equal(await page.locator('header #staging-auth [role="status"]').count(), 1);
    await page.setViewportSize({width: 1400, height: 900});
    await page.waitForFunction(() => document.body.classList.contains('v3VerticalToolbar'));
    const stageTop = (await page.locator('main').boundingBox()).y;
    const menus = await page.locator('#shellMenus').boundingBox();
    assert.ok(Math.abs(stageTop - (menus.y + menus.height)) <= 2, 'The desktop workspace starts directly below the menus');
    assert.equal(await page.locator('#projectNewCabinet').getAttribute('title'), 'Нов шкаф');
    await page.locator('#projectAddHorizontal').click();
    await status.getByText(/Незаписани промени/).waitFor({timeout: 5000});
    assert.equal(await status.getAttribute('data-state'), 'warning');
    assert.match(await status.getAttribute('title'), /Незаписани промени/);
    const single = await draftDocument(1);
    assert.equal(single.parts.length, 1);
    assert.equal(single.parts[0].finish.material, 0);
    assert.equal(single.parts[0].part.assembly, undefined);
    assert.ok(single.materials.pdcMaterials[0]);
    assert.match(await page.locator('#groupList').textContent(), /Хоризонтален детайл/);

    await page.locator('#projectNewCabinet').click();
    const cabinet = page.getByRole('dialog', {name: 'Нов шкаф', exact: true});
    await cabinet.getByText('Конструкция и рафтове', {exact: true}).click();
    await cabinet.getByLabel('Брой вътрешни рафтове').fill('0');
    await cabinet.getByRole('button', {name: 'Създай шкаф', exact: true}).click();
    await cabinet.waitFor({state: 'detached', timeout: 5000});
    await page.waitForFunction(() => document.querySelector('#groupList').textContent.includes('Долен шкаф'));
    let combined = await draftDocument(14);
    assert.equal(combined.parts.length, 14);
    assert.deepEqual(combined.parts[0], single.parts[0]);
    const groupId = combined.parts[1].part.assembly;
    assert.equal(combined.groups[groupId], 'Долен шкаф');
    assert.ok(combined.parts.slice(1).every(({part}) => part.assembly === groupId));
    assert.ok(operations.every(operation => ['pending', 'list', 'materialBases', 'materialBaseRead', 'readModel', 'readProject'].includes(operation)),
      'Object creation must commit locally before any Firestore write');

    await page.keyboard.press('Control+z');
    await draftDocument(1);
    await page.keyboard.press('Control+Shift+z');
    assert.deepEqual(await draftDocument(14), combined);
    const outline = page.getByRole('dialog', {name: 'Структура', exact: true});
    await page.locator('#structureToggle').click();
    await outline.getByRole('button', {name: 'Детайли', exact: true}).click();
    const outlineRows = outline.locator('[data-part-key]');
    assert.equal(await outlineRows.count(), 14);
    assert.deepEqual((await outlineRows.allTextContents()).map(text => text.split(' · ')[0]),
      ['Д1-1', ...Array.from({length: 13}, (_, index) => 'Д2-' + (index + 1))]);
    const search = outline.getByRole('searchbox');
    const tenth = outlineRows.filter({hasText: /^Д2-10 · /});
    await search.fill('Д2-10');
    assert.equal(await outlineRows.count(), 1);
    await tenth.click();
    assert.equal(await tenth.getAttribute('aria-pressed'), 'true');
    assert.match(await page.locator('#inspectorTitle').textContent(), /Д2-10/);
    assert.equal(await page.locator('#inspectorPanel #dialogDone').isVisible(), false);
    const name = (await tenth.textContent()).split(' · ')[1];
    await search.fill(name);
    assert.ok(await tenth.isVisible());
    await search.fill('');
    await page.getByRole('button', {name: 'English', exact: true}).click();
    const englishOutline = page.getByRole('dialog', {name: 'Outline', exact: true});
    await englishOutline.getByRole('searchbox', {name: 'Search by label or name'}).waitFor();
    assert.equal((await englishOutline.locator("[data-part-key]").filter({hasText: /^Д2-10 · /}).textContent()).split(' · ')[1], name);
    await page.getByRole('button', {name: 'Български', exact: true}).click();
    await search.fill('Д2-10');
    await page.locator('#nedPartNamesToggle').click();
    await page.locator('[data-part-anchor]').first().waitFor({state: 'attached'});
    const pick = await page.evaluate(currentKey => {
      const canvas = document.querySelector('#view canvas');
      for (const anchor of document.querySelectorAll('[data-part-anchor]')) {
        const key = anchor.dataset.partAnchor;
        if (key === currentKey) continue;
        const rect = anchor.getBoundingClientRect();
        const x = rect.x + rect.width / 2;
        const y = rect.y + rect.height / 2;
        if (document.elementFromPoint(x, y) === canvas) return {x, y, key};
      }
    }, await tenth.getAttribute('data-part-key'));
    assert.ok(pick, 'The canvas still receives pointer input outside the outline');
    await page.keyboard.down('Control');
    try { await page.mouse.click(pick.x, pick.y); }
    finally { await page.keyboard.up('Control'); }
    assert.equal(await search.inputValue(), '');
    const selectedRow = outlineRows.and(outline.locator('[aria-pressed=true]'));
    assert.equal(await selectedRow.getAttribute('data-part-key'), pick.key);
    const rowRect = await selectedRow.boundingBox();
    const listRect = await outline.locator('.pilotWindowBody').boundingBox();
    assert.ok(rowRect.y >= listRect.y && rowRect.y + rowRect.height <= listRect.y + listRect.height + 1);
    await page.locator('#nedPartNamesToggle').click();
    await outline.getByRole('button', {name: 'Групи', exact: true}).click();
    const outlineBefore = await outline.boundingBox();
    const outlineHead = await outline.locator('.dialogHead').boundingBox();
    await page.mouse.move(outlineHead.x + 25, outlineHead.y + outlineHead.height / 2);
    await page.mouse.down();
    await page.mouse.move(outlineHead.x + 75, outlineHead.y + outlineHead.height / 2 + 25);
    await page.mouse.up();
    const outlineMoved = await outline.boundingBox();
    assert.ok(outlineMoved.x >= outlineBefore.x + 48 && outlineMoved.y >= outlineBefore.y + 23);
    const outlineResize = await outline.locator('[data-edge=se]').boundingBox();
    await page.mouse.move(outlineResize.x + outlineResize.width / 2, outlineResize.y + outlineResize.height / 2);
    await page.mouse.down();
    await page.mouse.move(outlineResize.x + outlineResize.width / 2 + 30, outlineResize.y + outlineResize.height / 2 + 20);
    await page.mouse.up();
    const outlineResized = await outline.boundingBox();
    assert.ok(outlineResized.width >= outlineMoved.width + 28 && outlineResized.height >= outlineMoved.height + 18);
    await outline.locator('.nedDialogClose').click();
    await page.locator('#structureToggle').click();
    assert.deepEqual(await outline.boundingBox(), outlineResized);
    await outline.locator('.nedDialogClose').click();
    await page.setViewportSize({width:390,height:820});
    await page.locator('#mobileOutlineToggle').click();
    await outline.getByRole('button', {name:'Детайли', exact:true}).click();
    const mobilePart = outline.locator('[data-part-key]').filter({hasText:/^Д2-10 · /});
    await mobilePart.click();
    assert.equal(await page.locator('#inspectorPanel').isVisible(), true);
    assert.match(await page.locator('#inspectorTitle').textContent(), /Д2-10/);
    await page.locator('#mobileInspectorClose').click();
    assert.equal(await page.locator('#inspectorPanel').isVisible(), false);
    await outline.getByRole('button', {name:'Групи', exact:true}).click();
    await page.keyboard.press('Escape');
    await outline.waitFor({state:'hidden'});
    await page.setViewportSize({width:1400,height:900});
    await page.locator('#structureToggle').click();
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('nediq.v3.structure.placement'))),
      {left: outlineResized.x, top: outlineResized.y, width: outlineResized.width, height: outlineResized.height});
    assert.deepEqual(await draftDocument(14), combined, 'Outline interactions do not modify document data');

    // Reattach the selection after replaying the cabinet creation.
    await page.locator('#groupList').getByText('Долен шкаф', {exact: false}).first().click();
    await outline.locator('.nedDialogClose').click();

    // Group locks apply to the outer cabinet without changing individual panel locks.
    const width = page.locator('#partW');
    const initialWidth = await width.inputValue();
    await page.locator('#lockW').check();
    assert.equal(await width.isDisabled(), true);
    await width.evaluate(field => {
      field.valueAsNumber += 100;
      field.dispatchEvent(new Event('change', {bubbles: true}));
    });
    assert.equal(await width.inputValue(), initialWidth);
    await page.locator('#lockW').uncheck();
    assert.equal(await width.isEnabled(), true);
    await page.locator('#lockW').check();

    const itemSection = page.locator('[data-inspector-section=general]');
    if (await itemSection.getAttribute('open') === null) await itemSection.locator('summary').click();
    await page.locator('#itemCostCategory').selectOption('hardware');
    const extraPrice = page.locator('#itemCostAmount');
    await extraPrice.fill('27.50');
    await extraPrice.press('Tab');
    await page.waitForFunction(() => {
      const key = 'nedIQ.workspace.test.v1:' + JSON.stringify(['stage-pilot', 'stage-pilot']);
      const draft = JSON.parse(localStorage.getItem(key));
      return draft && JSON.parse(draft.text).document.parts[1].part.groupProperties?.some(row => row?.extraCost?.cents === 2750);
    });
    await page.locator('#structureToggle').click();
    await outline.getByRole('button', {name: 'Детайли', exact: true}).click();
    await outline.locator('[data-part-key]').first().click();
    await outline.locator('.nedDialogClose').click();
    await page.locator('#itemCostCategory').selectOption('appliance');
    await extraPrice.fill('125.25');
    await extraPrice.press('Tab');
    await page.waitForFunction(() => {
      const key = 'nedIQ.workspace.test.v1:' + JSON.stringify(['stage-pilot', 'stage-pilot']);
      const draft = JSON.parse(localStorage.getItem(key));
      return draft && JSON.parse(draft.text).document.parts.some(({part}) => part.extraCost?.cents === 12525);
    });
    await page.locator('#structureToggle').click();
    await outline.getByRole('button', {name: 'Групи', exact: true}).click();
    await page.locator('#groupList').getByText('Долен шкаф', {exact: false}).first().click();
    await outline.locator('.nedDialogClose').click();
    combined = await draftDocument(14);
    assert.equal(combined.parts[1].part.groupProperties.find(Boolean).locks.w, true);
    const scene = page.locator('#view canvas');
    const canvas = await scene.elementHandle();
    const initialSelection = await page.locator('#groupList').innerHTML();
    const initialUndo = await page.locator('#undoStep').isEnabled();
    const initialRedo = await page.locator('#redoStep').isEnabled();
    const assertScene = async () => {
      assert.equal(await canvas.evaluate(node => node === document.querySelector('#view canvas')), true);
      assert.equal(await scene.isVisible(), true);
      assert.equal(await page.locator('#groupList').innerHTML(), initialSelection);
      assert.deepEqual(await draftDocument(14), combined);
      assert.equal(await page.locator('#undoStep').isEnabled(), initialUndo);
      assert.equal(await page.locator('#redoStep').isEnabled(), initialRedo);
      assert.match(await status.innerText(), /Незаписани промени/);
    };
    const touch = await page.context().newCDPSession(page);
    const tap = async locator => {
      const box = await locator.boundingBox();
      assert.ok(box);
      await touch.send('Input.dispatchTouchEvent', {type: 'touchStart',
        touchPoints: [{x: box.x + box.width / 2, y: box.y + box.height / 2}]});
      await touch.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
    };
    const drag = async (target, dx, dy, inset = 4) => {
      const box = await target.boundingBox();
      assert.ok(box);
      await page.mouse.move(box.x + inset, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + inset + dx, box.y + box.height / 2 + dy, {steps: 8});
      await page.mouse.up();
    };
    const materialsMenu = page.locator('#shellSettings summary');
    const openMaterials = async () => {
      await materialsMenu.click();
      await page.locator('#navMaterials').click();
    };
    const materials = page.getByRole('dialog', {name: 'Материали', exact: true});
    await openMaterials();
    await materials.locator('.pilotMaterialPreviewSection tbody tr').first().waitFor();
    await assertScene();
    const centered = await materials.boundingBox();
    await drag(materials.locator('.dialogHead'), 36, 24, 110);
    const moved = await materials.boundingBox();
    assert.ok(moved.x > centered.x + 20 && moved.y > centered.y + 12);
    await drag(materials.locator('[data-edge="se"]'), 32, 22);
    const resized = await materials.boundingBox();
    assert.ok(resized.width > moved.width + 20 && resized.height > moved.height + 12);
    const keyboardMove = materials.getByRole('button', {name: 'Премести или преоразмери прозореца'});
    await keyboardMove.focus();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Shift+ArrowUp');
    const adjusted = await materials.boundingBox();
    assert.equal(adjusted.x, resized.x - 24);
    assert.equal(adjusted.height, resized.height - 24);
    await materials.getByRole('button', {name: 'Разгъни прозореца'}).click();
    assert.ok((await materials.boundingBox()).width > adjusted.width);
    await materials.getByRole('button', {name: 'Възстанови прозореца'}).click();
    assert.deepEqual(await materials.boundingBox(), adjusted);
    await page.keyboard.press('Escape');
    await materials.waitFor({state: 'hidden'});
    assert.equal(await materialsMenu.evaluate(summary => document.activeElement === summary), true);
    await openMaterials();
    assert.deepEqual(await materials.boundingBox(), adjusted);
    await materials.getByRole('button', {name: 'Промени', exact: true}).first().click();
    const materialEditor = page.getByRole('dialog', {name: 'Промени материал'});
    await materialEditor.getByRole('textbox', {name: 'Материал'}).fill('Временно име');
    await page.keyboard.press('Escape');
    await page.getByRole('dialog', {name: 'Потвърждение', exact: true}).getByRole('button', {name: 'Отказ', exact: true}).click();
    assert.equal(await materialEditor.isVisible(), true);
    await materialEditor.getByRole('button', {name: 'Отказ', exact: true}).click();
    await page.getByRole('dialog', {name: 'Потвърждение', exact: true}).getByRole('button', {name: 'Потвърди', exact: true}).click();
    await materialEditor.waitFor({state: 'hidden'});
    await materials.getByRole('button', {name: 'Затваряне на прозореца', exact: true}).click();
    await assertScene();

    const reports = page.getByRole('dialog', {name: 'Справки', exact: true});
    await page.locator('#reportsMenu summary').click();
    await page.locator('#navCut').click();
    await reports.locator('#projectCutList tbody tr').first().waitFor();
    const cutTable = reports.locator('#projectCutList table');
    assert.deepEqual((await cutTable.locator('thead th').allTextContents()).slice(3, 5),
      ['Размер А (фладер)', 'Размер Б']);
    const sizeCells = await cutTable.locator('tbody tr').first().locator('td').allTextContents();
    assert.equal(sizeCells.length, 8);
    assert.match(sizeCells[3], /^\d+(?:\.\d+)? мм(?: ↔)?$/);
    assert.match(sizeCells[4], /^\d+(?:\.\d+)? мм$/);
    assert.equal(await cutTable.locator('tfoot td').first().getAttribute('colspan'), '7');
    const testLoad = await cutTable.locator('tbody tr').evaluateAll(rows => {
      const dimensions = new Map();
      for (const {cells} of rows) {
        const sizes = [3, 4, 5].map(index => Number.parseFloat(cells[index].textContent));
        const key = sizes.join(',');
        const count = (dimensions.get(key) ?? 0) + Number(cells[2].textContent);
        if (count > 1) return sizes;
        dimensions.set(key, count);
      }
      throw new Error('Expected two identical panels in the generated cabinet');
    });
    assert.deepEqual([...sheetJsRequests], [stage.origin + '/staging-sdk/xlsx-0.20.3.min.js']);
    assert.equal(await page.evaluate(() => XLSX.version), '0.20.3');
    const download = page.waitForEvent('download');
    await reports.locator('#exportProjectCut').click();
    const workbookFile = await download;
    assert.equal(workbookFile.suggestedFilename(), 'Salex_RIK_order.xlsx');
    const encoded = fs.readFileSync(await workbookFile.path()).toString('base64');
    const rows = await page.evaluate(bytes => {
      const workbook = XLSX.read(bytes, {type: 'base64'});
      return XLSX.utils.sheet_to_json(workbook.Sheets.RIK_order, {header: 1, defval: ''});
    }, encoded);
    assert.equal(rows[0].length, 17);
    assert.equal(rows[0][6], 'забележка');
    assert.ok(rows.slice(1).some(row => Number.isInteger(row[3]) && Number.isInteger(row[4])));

    await assertScene();
    await reports.getByRole('button', {name: 'Себестойност', exact: true}).click();
    await reports.locator('#projectCosts tbody tr').first().waitFor();
    const hardwareRow = reports.locator('#projectCosts [data-user-label]').filter({hasText: 'Долен шкаф'});
    assert.equal(await hardwareRow.count(), 1);
    assert.match(await hardwareRow.innerText(), /27\.50 €/);
    const mainCosts = reports.locator('#projectCosts table:not(.applianceCosts)');
    const applianceCosts = reports.locator('#projectCosts table.applianceCosts');
    assert.equal(await applianceCosts.count(), 1);
    const hardwareHeading = mainCosts.locator('tbody tr.hardwareStart');
    assert.equal(await hardwareHeading.innerText(), 'ОБКОВ');
    assert.equal(await hardwareHeading.locator('td').count(), 1);
    assert.equal(await hardwareHeading.locator('td').getAttribute('colspan'), '7');
    assert.equal(await mainCosts.locator('.costSectionIntro td').first().innerText(), 'Кантове/Разкрой/Услуги/');
    assert.match(await mainCosts.locator('tbody').innerText(), /СУМА ОБКОВ\s+27\.50 €/);
    assert.match(await applianceCosts.locator('tbody').innerText(), /СУМА УРЕДИ\s+125\.25 €/);
    const totals = await mainCosts.locator('tbody tr').evaluateAll(rows => Object.fromEntries(
      rows.filter(row => row.cells.length === 7)
        .map(row => [row.cells[0].textContent, row.cells[6].textContent])));
    assert.ok(Math.abs(Number.parseFloat(totals['ОБЩА СУМА']) -
      (Number.parseFloat(totals['СУМА ПЛОСКОСТИ']) +
        Number.parseFloat(totals['СУМА КАНТОВЕ + УСЛУГИ']) + 27.50)) <= 0.011);
    assert.equal(await mainCosts.locator('.costHighlight').count(), 3);
    assert.equal(await mainCosts.locator('.costHighlight').first().locator('td').first()
      .evaluate(cell => getComputedStyle(cell).backgroundColor), 'rgb(220, 231, 244)');
    assert.equal(await mainCosts.locator('.costGrandTotal td').first()
      .evaluate(cell => getComputedStyle(cell).borderTopWidth), '2px');
    assert.ok((await applianceCosts.boundingBox()).width < (await mainCosts.boundingBox()).width);
    assert.equal(await applianceCosts.locator('.costHighlight td').first()
      .evaluate(cell => getComputedStyle(cell).backgroundColor), 'rgb(220, 231, 244)');
    await reports.getByRole('button', {name: 'Затваряне на прозореца', exact: true}).click();
    await page.getByRole('button', {name: 'English', exact: true}).click();
    await page.locator('#reportsMenu summary').click();
    await page.locator('#navCosts').click();
    const englishCosts = page.locator('#pilotReports #projectCosts');
    await englishCosts.locator('table').first().waitFor({state: 'attached'});
    const englishCostText = await englishCosts.textContent();
    assert.match(englishCostText, /HARDWARE/);
    assert.match(englishCostText, /HARDWARE SUBTOTAL/);
    assert.match(englishCostText, /APPLIANCE SUBTOTAL/);
    assert.match(englishCostText, /Appliances — not included in the grand total/);
    await page.locator('#pilotReports').getByRole('button', {name: 'Close window', exact: true}).click();
    await page.getByRole('button', {name: 'Български', exact: true}).click();
    await page.locator('#reportsMenu summary').click();
    await page.locator('#navCosts').click();
    const transportButton = reports.getByRole('button', {name: 'Подреждане за транспорт', exact: true});
    const workerReady = page.waitForEvent('worker');
    await transportButton.click();
    const initialWorker = await workerReady;
    assert.ok(initialWorker.url().endsWith('/release-candidate/transport-worker.mjs'));
    const statusText = reports.locator('.transportSummary [role=status]');
    await statusText.getByText(/Готово/).waitFor();
    const transport3d = reports.locator('.transportCanvas canvas');
    const transport2d = reports.getByRole('img', {name: 'Слоеве — поглед отгоре'});
    await transport3d.waitFor();
    await transport2d.locator('[data-part-label]').first().waitFor();
    assert.match(await transport2d.locator('[data-part-label]').first().textContent(), /Д\d+-\d+/);
    assert.ok(await reports.locator('.transportTable tbody tr').count() > 0);
    const desktop3d = await transport3d.boundingBox();
    const desktop2d = await transport2d.boundingBox();
    assert.ok(desktop2d.x > desktop3d.x && Math.abs(desktop2d.y - desktop3d.y) <= 2);
    await page.setViewportSize({width: 390, height: 820});
    assert.ok((await transport2d.boundingBox()).y > (await transport3d.boundingBox()).y);
    await page.setViewportSize({width: 1400, height: 900});
    const loadDimensions = reports.locator('.transportCanvas .transportDimensionOverlay');
    await loadDimensions.locator('[data-dimension="free-height"]').waitFor();
    assert.match(await loadDimensions.locator('[data-dimension="height-limit"]').textContent(), /^800 мм$/);
    assert.match(await loadDimensions.locator('[data-dimension="used-height"]').textContent(), /мм · товар/);
    assert.match(await loadDimensions.locator('[data-dimension="free-height"]').textContent(), /мм · свободна/);
    assert.ok(await loadDimensions.locator('line[marker-start][marker-end]').count() >= 3);
    assert.equal(await reports.locator('.transportDimensions').count(), 0);
    const heights = await loadDimensions.locator('[data-dimension$="height"], [data-dimension="height-limit"]')
      .evaluateAll(labels => labels.map(label => Number(label.getAttribute('y'))).sort((a, b) => a - b));
    assert.equal(heights.length, 3);
    assert.ok(heights[1] - heights[0] >= 16 && heights[2] - heights[1] >= 16);
    const widthArrow = loadDimensions.locator('[data-dimension="width"]');
    const originalX = await widthArrow.getAttribute('x');
    await transport3d.scrollIntoViewIfNeeded();
    const loadBounds = await transport3d.boundingBox();
    await page.mouse.move(loadBounds.x + loadBounds.width / 2, loadBounds.y + loadBounds.height / 2);
    await page.mouse.down();
    await page.mouse.move(loadBounds.x + loadBounds.width * .62, loadBounds.y + loadBounds.height * .53, {steps: 5});
    await page.mouse.up();
    assert.notEqual(await widthArrow.getAttribute('x'), originalX, 'Dimension projection follows orbit controls');
    assert.match(await reports.locator('.transportSummary strong').textContent(), /Товари: \d+ \((?:.*кг.*|липсват данни)\) · Подредени:/);
    assert.match(await reports.getByRole('combobox', {name: 'Товар', exact: true}).locator('option').first().textContent(),
      /бр\. · (?:.*кг.*|липсват данни)/);
    assert.equal(await reports.getByLabel('Максимална височина (мм)').inputValue(), '800');
    assert.equal(await reports.getByLabel('Минимална опора').inputValue(), '0.8');

    const widthField = reports.getByLabel('Ширина на товарната площ (мм)');
    await reports.getByLabel('Разреши завъртане на 90°').uncheck();
    for (const [label, value] of [
      ['Ширина на товарната площ (мм)', testLoad[0]],
      ['Дължина на товарната площ (мм)', testLoad[1]],
      ['Максимална височина (мм)', testLoad[2]],
    ]) await reports.getByLabel(label).fill(String(value));
    const loadPicker = reports.getByRole('combobox', {name: 'Товар', exact: true});
    await page.waitForFunction(() => document.querySelector('.transportReport').textContent.includes('Готово') &&
      document.querySelector('.transportReport > section select').options.length > 1);
    await loadPicker.selectOption('1');
    await transport2d.locator('[data-part-label]').first().waitFor();
    const improving = page.waitForEvent('worker');
    await reports.getByRole('button', {name: 'Подобри подреждането', exact: true}).click();
    await improving;
    await widthField.fill('1');
    await statusText.getByText(/Готово/).waitFor();
    const outsideTable = reports.locator('.transportTable').last();
    assert.equal(await loadPicker.locator('option').count(), 0);
    assert.equal(await outsideTable.locator('tbody tr').count(), (await cutTable.locator('tbody tr td:nth-child(3)').allTextContents())
      .reduce((sum, quantity) => sum + Number(quantity), 0));
    await reports.getByRole('button', {name: 'Разкрой', exact: true}).click();
    await reports.locator('#projectCutList tbody tr').first().waitFor();

    await page.keyboard.press('Escape');
    await reports.waitFor({state: 'hidden'});
    await backend.db.doc('workspace_v3/stage-pilot/settings/folders').set({folders, revision: 1});
    await backend.db.doc('workspace_v3/stage-pilot/documents/' + model.id).set(model);
    await openLibrary();
    const libraryWindow = page.getByRole('dialog', {name: 'Обща библиотека', exact: true});
    await libraryWindow.getByRole('navigation', {name: 'Папки на библиотеката'}).waitFor({state: 'visible'});
    assert.equal(await libraryWindow.locator('.pilotLibraryFolderTab').count(), 2);
    await libraryWindow.getByRole('button', {name: 'Модели', exact: true}).click();
    await libraryWindow.getByRole('button', {name: 'Рафтове', exact: true}).click();
    const insert = libraryWindow.getByRole('button', {name: 'Добави модел · ' + model.name});
    await insert.waitFor();
    await insert.locator('.pilotLibraryThumbnail svg').waitFor();
    assert.ok(await insert.locator('.pilotLibraryThumbnail polygon').count() > 0,
      'Library should show the actual saved model panels, not a generic cabinet icon');
    assert.equal(await insert.locator('svg.actionSvg').count(), 0);
    assert.equal(await libraryWindow.getByRole('button', {name: 'Действия за ' + model.name}).isVisible(), true);
    await insert.click({button: 'right'});
    const modelActions = libraryWindow.getByRole('menu', {name: 'Действия за ' + model.name});
    for (const name of ['Преименувай', 'Премести в папка', 'Копирай в папка', 'Изтрий']) {
      assert.equal(await modelActions.getByRole('menuitem', {name, exact: true}).isVisible(), true);
    }
    assert.equal(await modelActions.getByRole('menuitem', {name: 'Копирай в папка'}).isEnabled(), true);
    await page.keyboard.press('Escape');
    assert.equal(await modelActions.count(), 0, 'Escape closes the context menu without closing the library');
    assert.equal(await libraryWindow.isVisible(), true);
    await libraryWindow.getByRole('button', {name: 'Проекти', exact: true}).click();
    const projectTile = libraryWindow.getByRole('button', {name: 'Отвори проект · Контролна кухня'});
    await projectTile.waitFor();
    await projectTile.locator('.pilotLibraryThumbnail svg').waitFor();
    assert.ok(await projectTile.locator('.pilotLibraryThumbnail polygon').count() > 0,
      'Project thumbnail should render the saved scene geometry');
    await projectTile.click({button: 'right'});
    const projectActions = libraryWindow.getByRole('menu', {name: 'Действия за Контролна кухня'});
    for (const name of ['Преименувай', 'Премести в папка', 'Копирай в папка', 'Изтрий']) {
      assert.equal(await projectActions.getByRole('menuitem', {name, exact: true}).isVisible(), true);
    }
    assert.equal(await projectActions.getByRole('menuitem', {name: 'Премести в папка'}).isDisabled(), true);
    assert.equal(await projectActions.getByRole('menuitem', {name: 'Копирай в папка'}).isEnabled(), true);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await libraryWindow.waitFor({state: 'hidden'});
    await backend.db.doc('workspace_v3/stage-pilot/documents/' + model.id).delete();
    await backend.db.doc('workspace_v3/stage-pilot/settings/folders').delete();
    await assertScene();
    assert.ok(operations.every(operation => ['pending', 'list', 'materialBases', 'materialBaseRead', 'readModel', 'readProject'].includes(operation)));

    const settingsButton = page.locator('#settingsButton');
    const settings = page.getByRole('dialog', {name: 'Настройки', exact: true});
    await settingsButton.click();
    await settings.getByRole('button', {name: 'Изход', exact: true}).waitFor();
    const journalCheck = page.waitForResponse(response => response.url().endsWith('/staging-api') &&
      response.request().postDataJSON()?.operation === 'pending');
    await settings.getByRole('button', {name: 'Провери журнала', exact: true}).click();
    assert.deepEqual(await (await journalCheck).json(), {result: null});
    await settings.getByRole('button', {name: /Снимки за фладер/}).click();
    const photos = page.getByRole('dialog', {name: 'Снимки за фладер', exact: true});
    await photos.waitFor();
    await assertScene();
    await page.keyboard.press('Escape');
    await photos.waitFor({state: 'hidden'});
    await page.keyboard.press('Escape');
    await settings.waitFor({state: 'hidden'});
    await assertScene();
    assert.ok(operations.every(operation => ['pending', 'list', 'materialBases', 'materialBaseRead', 'readModel', 'readProject'].includes(operation)));

    for (const width of [900, 390, 320]) {
      await page.setViewportSize({width, height: 820});
      await openMaterials();
      await materials.waitFor();
      const box = await materials.boundingBox();
      assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.height <= 820);
      if (width < 620) {
        assert.ok(box.width >= width - 16);
        assert.ok(await materials.locator('.pilotWindowBody').evaluate(body => body.scrollHeight > body.clientHeight));
      }
      const close = materials.getByRole('button', {name: 'Затваряне на прозореца', exact: true});
      if (width < 620) await tap(close);
      else await close.click();
      await materials.waitFor({state: 'hidden'});
    }
    await touch.detach();
    await page.setViewportSize({width: 1400, height: 900});
    await assertScene();
    const waitForGroupCharge = cents => page.waitForFunction(expected => {
      const key = 'nedIQ.workspace.test.v1:' + JSON.stringify(['stage-pilot', 'stage-pilot']);
      const draft = JSON.parse(localStorage.getItem(key));
      if (!draft) return false;
      const part = JSON.parse(draft.text).document.parts[1]?.part;
      return part && (part.groupProperties?.find(Boolean)?.extraCost?.cents ?? null) === expected;
    }, cents);
    const waitForApplianceCharge = present => page.waitForFunction(expected => {
      const key = 'nedIQ.workspace.test.v1:' + JSON.stringify(['stage-pilot', 'stage-pilot']);
      const draft = JSON.parse(localStorage.getItem(key));
      return draft && JSON.parse(draft.text).document.parts.some(({part}) => part.extraCost?.cents === 12525) === expected;
    }, present);
    await page.keyboard.press('Control+z');
    await waitForApplianceCharge(false);
    await page.keyboard.press('Control+z');
    await waitForGroupCharge(null);
    await page.keyboard.press('Control+Shift+z');
    await waitForGroupCharge(2750);
    await page.keyboard.press('Control+Shift+z');
    await waitForApplianceCharge(true);
    assert.deepEqual(await draftDocument(14), combined);

    const savedName = 'Обекти от пилота';
    const awaitOperation = (operation, id) => page.waitForResponse(response => {
      if (!response.url().endsWith('/staging-api')) return false;
      const payload = response.request().postDataJSON();
      return payload?.operation === operation && (id === undefined || payload.request?.id === id);
    });
    const saveDialog = page.getByRole('dialog', {name: 'Име и папка'});
    const destination = saveDialog.getByLabel('Папка', {exact: true});
    await page.keyboard.press('Control+s');
    await saveDialog.getByText('„Проекти“ е единствената налична папка.').waitFor();
    assert.equal(await destination.inputValue(), '');
    assert.deepEqual(await destination.locator('option').allTextContents(), ['Избери папка…', 'Проекти']);
    await saveDialog.getByRole('button', {name: 'Отказ'}).click();
    assert.ok(!operations.includes('write') && !operations.includes('changeFolder'));
    const write = awaitOperation('write');
    const savedJournal = awaitOperation('acknowledge');
    await page.keyboard.press('Control+s');
    await page.getByRole('textbox', {name: 'Име на документа'}).fill(savedName);
    await page.getByRole('dialog', {name: 'Име и папка'}).getByLabel('Папка', {exact: true}).selectOption({label: 'Проекти'});
    await page.getByRole('dialog').getByRole('button', {name: 'Запази', exact: true}).click();
    const {result: saved} = await (await write).json();
    assert.equal(saved.revision, 1);
    assert.deepEqual(await (await savedJournal).json(), {result: null});
    await status.getByText(/Готово.*Обекти от пилота/).waitFor();
    assert.equal(await status.getAttribute('data-state'), 'ready');
    const persisted = (await backend.db.doc('workspace_v3/stage-pilot/documents/' + saved.id).get()).data();
    assert.deepEqual(persisted.parts, combined.parts);
    assert.deepEqual(persisted.groups, combined.groups);
    assert.deepEqual(persisted.materials, combined.materials);

    await page.keyboard.press('Control+n');
    await status.getByText(/Готово.*Нов проект/).waitFor();
    assert.equal((await draftDocument(0)).parts.length, 0);
    await openLibrary();
    const read = awaitOperation('readProject', saved.id);
    await page.getByRole('button', {name: 'Отвори проект · ' + savedName, exact: true}).click();
    assert.deepEqual((await (await read).json()).result, persisted);
    await status.getByText(/Готово.*Обекти от пилота/).waitFor();
    assert.deepEqual(await draftDocument(14), persisted);
    const reopenedList = await page.locator('#groupList').textContent();
    assert.match(reopenedList, /Долен шкаф/);
    assert.match(reopenedList, /Хоризонтален детайл/);

    await page.setViewportSize({width: 390, height: 820});
    await openLibrary();
    await page.getByRole('button', {name: 'Отвори проект · Контролна кухня', exact: true}).click();
    await page.locator('#integration-status').getByText(/Контролна кухня/).waitFor();
    await page.keyboard.press('Control+Shift+s');
    await saveDialog.getByLabel('Име на документа').fill('Пилотно копие');
    const createFolder = async name => {
      await saveDialog.getByRole('button', {name: 'Нова папка'}).click();
      const folderDialog = page.getByRole('dialog', {name: 'Наименование'});
      await folderDialog.getByRole('textbox').fill(name);
      const response = awaitOperation('changeFolder');
      await folderDialog.getByRole('button', {name: 'Запази'}).click();
      assert.ok((await (await response).json()).result);
      await destination.locator('option').filter({hasText: name}).last().waitFor({state: 'attached'});
    };
    await createFolder('Потребителска');
    await createFolder('Вложена');
    assert.deepEqual(await destination.locator('option').allTextContents(),
      ['Избери папка…', 'Проекти', 'Потребителска', 'Потребителска / Вложена']);
    const nestedId = await destination.inputValue();
    assert.notEqual(nestedId, '');
    const copyWrite = awaitOperation('write');
    await saveDialog.getByRole('button', {name: 'Запази', exact: true}).click();
    const {result: copy} = await (await copyWrite).json();
    assert.notEqual(copy.id, fixture.id);
    await status.getByText(/Готово.*Пилотно копие/).waitFor();
    const copyRef = backend.db.doc('workspace_v3/stage-pilot/documents/' + copy.id);
    const copyDocument = (await copyRef.get()).data();
    assert.equal(copyDocument.folderId, nestedId);
    assert.equal(copyDocument.type, 'model');
    assert.deepEqual((await backend.db.doc('workspace_v3/stage-pilot/documents/' + fixture.id).get()).data(), fixture);
    const overwrite = awaitOperation('acknowledge');
    await page.keyboard.press('Control+s');
    await overwrite;
    assert.equal(await saveDialog.isVisible(), false);
    assert.equal((await copyRef.get()).data().revision, 2);
    assert.equal((await copyRef.get()).data().folderId, nestedId);

    await page.reload();
    await panel.getByText('Профилът е удостоверен').waitFor();
    await status.getByText(/Възстановена чернова/).waitFor();
    assert.equal((await draftDocument(fixture.parts.length)).id, copy.id);
    await page.keyboard.press('Control+n');
    await status.getByText(/Готово.*Нов проект/).waitFor();
    await page.keyboard.press('Control+s');
    await saveDialog.getByLabel('Име на документа').fill('Първи запис в папка');
    await destination.selectOption({label: 'Потребителска / Вложена'});
    const firstWrite = awaitOperation('write');
    await saveDialog.getByRole('button', {name: 'Запази', exact: true}).click();
    const {result: first} = await (await firstWrite).json();
    await status.getByText(/Готово.*Първи запис в папка/).waitFor();
    assert.notEqual(first.id, copy.id);
    const firstDocument = (await backend.db.doc('workspace_v3/stage-pilot/documents/' + first.id).get()).data();
    assert.equal(firstDocument.folderId, nestedId);
    assert.equal(firstDocument.type, 'model');
    await openLibrary();
    await page.getByRole('button', {name: 'Отвори проект · Контролна кухня', exact: true}).click();
    await status.getByText(/Готово.*Контролна кухня/).waitFor();
    const acknowledgement = page.waitForResponse(response => response.url().endsWith('/staging-api') &&
      response.request().method() === 'POST' && response.request().postDataJSON()?.operation === 'acknowledge');
    await page.keyboard.press('Control+s');
    assert.deepEqual(await (await acknowledgement).json(), {result: null});
    await library.waitFor({state: 'visible'});
    const stored = await backend.db.doc('workspace_v3/stage-pilot/documents/' + fixture.id).get();
    assert.equal(stored.data().revision, 2);
    await page.reload();
    await panel.getByText('Профилът е удостоверен').waitFor();
    await page.locator('#integration-status').getByText(/Възстановена чернова/).waitFor();

    await openMaterials();
    await materials.getByLabel('Активна материална база').waitFor();
    assert.deepEqual(await materials.locator('#pilotActiveMaterialBase option').allTextContents(),
      ['Избери база…', 'База A', 'База B']);
    await materials.getByLabel('Активна материална база').selectOption('base_b');
    // The status text can already contain the document-snapshot warning from
    // Base A. Wait for the selected catalog to finish loading, not stale status.
    await page.waitForFunction(() => document.querySelector('.pilotMaterialPreviewTitle')?.textContent === 'База B' &&
      document.querySelector('#pilotActiveMaterialBase')?.value === 'base_b');
    assert.match(await materials.locator('.pilotMaterialPreviewTitle').textContent(), /База B/);
    assert.match(await materials.locator('.pilotMaterialPreviewSection').first().textContent(), /B плоскост/);
    assert.equal(await materials.locator('#projectExtraPane').isVisible(), false,
      'The current document must not be shown as a second editable material catalog');
    assert.equal(await materials.locator('.pilotMaterialBasePreview').locator('table').count(), 4);
    const selectedBaseTable = materials.locator('.pilotMaterialPreviewSection').first();
    assert.equal(await selectedBaseTable.getByRole('button', {name: 'Промени'}).count(), 1);
    const supplier = selectedBaseTable.locator('a.pilotMaterialSupplierLink');
    assert.equal(await supplier.getAttribute('href'), 'https://supplier.example.test/b-board');
    assert.equal(await supplier.getAttribute('target'), '_blank');
    assert.equal(await supplier.getAttribute('rel'), 'noopener noreferrer');
    const preview = selectedBaseTable.locator('img.pilotMaterialTextureThumb');
    await preview.waitFor();
    await page.waitForFunction(() => document.querySelector('.pilotMaterialTextureThumb')?.naturalWidth > 0);
    await selectedBaseTable.getByRole('button', {name: 'Промени'}).click();
    const baseEditorDialog = page.getByRole('dialog', {name: 'Промени материал'});
    const colorPicker = baseEditorDialog.locator('input[type="color"][aria-label="Цвят"]');
    assert.equal(await colorPicker.isVisible(), true);
    assert.equal(await baseEditorDialog.getByRole('button', {name: 'Избери цвят'}).isVisible(), true);
    assert.equal(await baseEditorDialog.getByRole('button', {name: 'Избери снимка'}).isVisible(), true);
    assert.equal(await baseEditorDialog.getByRole('button', {name: 'Снимка от компютъра'}).isVisible(), true);
    assert.equal(await baseEditorDialog.locator('#materialPhotoUpload').getAttribute('type'), 'file');
    await colorPicker.fill('#2468ac');
    await baseEditorDialog.getByRole('textbox', {name: 'Материал'}).fill('B плоскост редакция');
    const price = baseEditorDialog.getByRole('spinbutton', {name: 'Цена цял лист (€)', exact: true});
    await price.fill('85');
    const rejectSave = async route => {
      if (route.request().postDataJSON()?.operation === 'materialBaseSave') {
        return route.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify({error: {code: 'unavailable'}})});
      }
      return route.fallback();
    };
    await page.route('**/staging-api', rejectSave);
    await baseEditorDialog.getByRole('button', {name: 'Запази в базата', exact: true}).click();
    await baseEditorDialog.getByText('Записът не е потвърден. Опитай отново.', {exact: true}).waitFor();
    assert.equal(await price.inputValue(), '85');
    assert.equal((await backend.db.doc('users/stage-pilot/materials/base_b').get()).data().pdcMaterials[0].fullPrice, 55);
    await page.unroute('**/staging-api', rejectSave);
    await baseEditorDialog.getByRole('button', {name: 'Запази в базата', exact: true}).click();
    await baseEditorDialog.waitFor({state: 'hidden'});
    assert.match(await selectedBaseTable.textContent(), /B плоскост редакция/);
    assert.equal(await selectedBaseTable.locator('img.pilotMaterialTextureThumb').count(), 0,
      'Choosing a color replaces the photo preview with the color swatch');
    assert.equal(await selectedBaseTable.locator('.pilotMaterialSwatch').count(), 1);
    await materials.getByText('Промените са успешно записани в базата.', {exact: true}).waitFor();
    let savedMaterial = (await backend.db.doc('users/stage-pilot/materials/base_b').get()).data().pdcMaterials[0];
    assert.equal(savedMaterial.name, 'B плоскост редакция');
    assert.equal(savedMaterial.fullPrice, 85);
    assert.equal(savedMaterial.color, '#2468ac');
    assert.equal(savedMaterial.textureUrl, undefined);
    assert.equal(savedMaterial.url, 'https://supplier.example.test/b-board');
    assert.deepEqual((await backend.db.doc('workspace_v3/stage-pilot/documents/' + fixture.id).get()).data().materials,
      fixture.materials);
    // Choose an existing GitHub photo through the shared v2 photo picker.
    await selectedBaseTable.getByRole('button', {name: 'Промени'}).click();
    const photoDialog = page.getByRole('dialog', {name: 'Промени материал'});
    await photoDialog.getByRole('button', {name: 'Избери снимка'}).click();
    const gallery = page.locator('dialog.materialEditDialog').filter({hasText: 'Избери снимка за фладер'});
    await gallery.getByRole('button', {name: 'staging-decor.png'}).click();
    await page.waitForFunction(() => document.querySelector('#materialPhotoStatus')?.textContent.includes('Снимката е проверена'));
    await photoDialog.getByRole('button', {name: 'Запази в базата', exact: true}).click();
    await photoDialog.waitFor({state: 'hidden'});
    await selectedBaseTable.locator('img.pilotMaterialTextureThumb').waitFor();
    await materials.getByText('Промените са успешно записани в базата.', {exact: true}).waitFor();
    savedMaterial = (await backend.db.doc('users/stage-pilot/materials/base_b').get()).data().pdcMaterials[0];
    assert.equal(savedMaterial.textureUrl, 'materials/textures/staging-decor.png');
    assert.equal(savedMaterial.color, '#2468ac');
    assert.ok(!JSON.stringify(savedMaterial).includes('blob:'));
    assert.deepEqual((await backend.db.doc('workspace_v3/stage-pilot/documents/' + fixture.id).get()).data().materials,
      fixture.materials);
    // Add and delete a real material through the same acknowledged save path.
    await selectedBaseTable.getByRole('button', {name: 'Нов материал', exact: true}).click();
    const addMaterial = page.getByRole('dialog', {name: 'Нов материал', exact: true});
    await addMaterial.getByRole('textbox', {name: 'Материал', exact: true}).fill('Тестов материал');
    await addMaterial.getByRole('button', {name: 'Запази в базата', exact: true}).click();
    await addMaterial.waitFor({state: 'hidden'});
    assert.equal((await backend.db.doc('users/stage-pilot/materials/base_b').get()).data().pdcMaterials.length, 2);
    await selectedBaseTable.getByRole('row').filter({hasText: 'Тестов материал'}).getByRole('button', {name: 'Изтрий', exact: true}).click();
    await page.getByRole('dialog', {name: 'Потвърждение за изтриване', exact: true}).getByRole('button', {name: 'Изтрий', exact: true}).click();
    await selectedBaseTable.getByRole('row').filter({hasText: 'Тестов материал'}).waitFor({state: 'hidden'});
    assert.equal((await backend.db.doc('users/stage-pilot/materials/base_b').get()).data().pdcMaterials.length, 1);
    const servicePrice = materials.getByRole('spinbutton', {name: 'Цена за cutStart', exact: true});
    await servicePrice.fill('4');
    await servicePrice.press('Tab');
    await materials.getByText('Промените са успешно записани в базата.', {exact: true}).waitFor();
    assert.equal((await backend.db.doc('users/stage-pilot/materials/base_b').get()).data().servicePrices.cutStart, 4);
    await materials.getByLabel('Активна материална база').selectOption('base_a');
    await page.waitForFunction(() => document.querySelector('.pilotMaterialPreviewSection')?.textContent.includes('A плоскост'));
    assert.equal(await materials.locator('.pilotMaterialPreviewSection').first().textContent().then(v => v.includes('B плоскост редакция')), false);
    await materials.getByLabel('Активна материална база').selectOption('base_b');
    await page.waitForFunction(() => document.querySelector('.pilotMaterialPreviewSection')?.textContent.includes('B плоскост редакция'));
    for (let attempt = 0; attempt < 20; attempt++) {
      const preference = (await backend.db.doc('users/stage-pilot/materials/_app_preferences').get()).data();
      if (preference?.defaultMaterialBaseId === 'base_b') break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.equal((await backend.db.doc('users/stage-pilot/materials/_app_preferences').get()).data().defaultMaterialBaseId, 'base_b');
    assert.deepEqual((await backend.db.doc('workspace_v3/stage-pilot/documents/' + fixture.id).get()).data().materials,
      fixture.materials);
    await materials.getByRole('button', {name: 'Преименувай', exact: true}).click();
    const renameDialog = page.getByRole('dialog', {name: 'Преименуване', exact: true});
    await renameDialog.getByRole('textbox').fill('База Beta');
    await renameDialog.getByRole('button', {name: 'Преименувай', exact: true}).click();
    await page.waitForFunction(() => document.querySelector('.pilotMaterialBaseStatus')?.textContent.includes('преименувана'));
    await materials.getByRole('button', {name: 'Нова база', exact: true}).click();
    const createDialog = page.getByRole('dialog', {name: 'Нова материална база', exact: true});
    await createDialog.getByRole('textbox').fill('База C');
    await createDialog.getByRole('button', {name: 'Създай', exact: true}).click();
    await page.waitForFunction(() => document.querySelector('.pilotMaterialBaseStatus')?.textContent.includes('Създадена е база'));
    await materials.getByRole('button', {name: 'Запази базата', exact: true}).click();
    await materials.getByText('Промените са успешно записани в базата.', {exact: true}).waitFor();
    const cRows = await Promise.all((await backend.db.collection('users/stage-pilot/materials').listDocuments()).map(ref => ref.get()));
    assert.equal(cRows.some(row => row.exists && row.data().name === 'База C'), true);
    await materials.getByRole('button', {name: 'Изтрий базата', exact: true}).click();
    const deleteDialog = page.getByRole('dialog', {name: 'Потвърждение за изтриване', exact: true});
    await deleteDialog.getByRole('button', {name: 'Изтрий', exact: true}).click();
    await page.waitForFunction(() => document.querySelector('.pilotMaterialBaseStatus')?.textContent.includes('е изтрита'));
    await materials.getByLabel('Активна материална база').selectOption('base_b');
    await page.waitForFunction(() => document.querySelector('.pilotMaterialBaseStatus')?.textContent.includes('Активна база'));
    assert.equal((await backend.db.doc('users/stage-pilot/materials/base_b').get()).data().name, 'База Beta');
    await materials.getByRole('button', {name: 'Затваряне на прозореца', exact: true}).click();
    await materials.waitFor({state: 'hidden'});

    // Recreate the isolated folder manifest removed by the earlier test section.
    // The real library list is driven by this manifest, not by the documents.
    await backend.db.doc('workspace_v3/stage-pilot/settings/folders').set({folders, revision: 1});
    // Model tile primary click reuses insertModel and preserves the current document.
    await backend.db.doc('workspace_v3/stage-pilot/documents/' + model.id).set(model);
    const beforeInsert = await draftDocument(2);
    await openLibrary();
    const insertWindow = page.getByRole('dialog', {name: 'Обща библиотека', exact: true});
    await insertWindow.getByRole('button', {name: 'Модели', exact: true}).click();
    await insertWindow.getByRole('button', {name: 'Рафтове', exact: true}).click();
    const insertRequest = awaitOperation('readModel', model.id);
    await insertWindow.getByRole('button', {name: 'Добави модел · ' + model.name}).click();
    assert.equal((await (await insertRequest).json()).result.id, model.id);
    await insertWindow.waitFor({state: 'hidden'});
    const inserted = await draftDocument(3);
    assert.equal(inserted.id, beforeInsert.id);
    assert.equal(inserted.parts.length, beforeInsert.parts.length + model.parts.length);
    await backend.db.doc('workspace_v3/stage-pilot/documents/' + model.id).delete();
    await page.evaluate(() => { window.languageTestPage = true; });

    await page.getByRole('button', {name: 'English', exact: true}).click();
    assert.equal(await page.evaluate(() => window.languageTestPage), true);
    assert.deepEqual(await draftDocument(3), inserted);
    await page.getByText('Signed in', {exact: true}).waitFor();
    await page.waitForFunction(() => !document.querySelector('main').inert);
    await page.locator('#reportsMenu summary').click();
    await page.locator('#navCut').click();
    const englishReports = page.getByRole('dialog', {name: 'Reports', exact: true});
    await englishReports.getByRole('columnheader', {name: 'Dimension A (grain)'}).waitFor();
    await englishReports.locator('#projectCutList tbody tr').first().waitFor();
    const englishDownload = page.waitForEvent('download');
    await englishReports.getByRole('button', {name: 'Export Salex workbook (.xlsx)'}).click();
    const englishWorkbook = await englishDownload;
    assert.equal(englishWorkbook.suggestedFilename(), 'Salex_RIK_order.xlsx');
    const englishBytes = fs.readFileSync(await englishWorkbook.path()).toString('base64');
    const englishRows = await page.evaluate(bytes => {
      const book = XLSX.read(bytes, {type: 'base64'});
      return XLSX.utils.sheet_to_json(book.Sheets.RIK_order, {header: 1, defval: ''});
    }, englishBytes);
    assert.deepEqual(englishRows[0], rows[0]);
    assert.ok(englishRows.length > 1);
    await englishReports.getByRole('button', {name: 'Costs', exact: true}).click();
    await englishReports.getByText('GRAND TOTAL', {exact: true}).waitFor();
    await englishReports.getByRole('button', {name: 'Close window'}).click();
    await page.locator('#reportsMenu summary').click();
    await page.getByRole('menuitem', {name: 'Transport layout', exact: true}).click();
    await englishReports.getByLabel('Maximum height (mm)').waitFor();
    await englishReports.locator('.transportSummary').getByText(/Loads: \d+ \((?:.*kg.*|data unavailable)\)/).waitFor();
    await englishReports.getByRole('button', {name: 'Close window'}).click();
    await settingsButton.click();
    await page.getByRole('dialog', {name: 'Settings', exact: true}).getByRole('button', {name: 'Sign out', exact: true}).click();
    await page.getByText('Local test sign-in', {exact: true}).waitFor();
    assert.equal(await page.locator('html').getAttribute('lang'), 'en');
    assert.equal(await page.evaluate(() => window.languageTestPage), undefined);
    await page.getByRole('button', {name: 'Български', exact: true}).click();
    await panel.getByText('Локален тестов вход').waitFor();
    assert.equal(await page.evaluate(() => document.querySelector('main').inert), true);
    assert.equal(await page.locator('#mainNavigation').isVisible(), false,
      'Signing out must restore the same v3 pre-login shield');
    assert.deepEqual(outside, []);
    assert.deepEqual(errors, []);
    console.log('PASS staged Auth, persistent 3D scene, pilot windows, Firestore save/reopen and mobile reload');
  } finally {
    await browser?.close();
    await stage?.close();
    await backend.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
