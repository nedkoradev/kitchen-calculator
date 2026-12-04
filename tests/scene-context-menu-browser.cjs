const assert = require('node:assert/strict');
const {openKitchen} = require('./browser-harness.cjs');

(async () => {
  const {browser, page, setup, parts} = await openKitchen();
  try {
    await page.addStyleTag({url: '/release-candidate/panels.css'});
    await page.evaluate(async () => {
      const {installSceneContextMenu} = await import('/release-candidate/scene-context-menu.mjs');
      const menu = document.getElementById('assemblyContext');
      const controller = installSceneContextMenu(menu, direction => window.__test.rotateSelectedPart(direction));
      window.openTestContextMenu = (clientX, clientY) => {
        controller.close();
        menu.replaceChildren(...Array.from({length: 5}, () => {
          const button = document.createElement('button');
          button.textContent = 'Свойства';
          return button;
        }));
        controller.open({clientX, clientY});
      };
    });
    const main = page.locator('#assemblyContext:popover-open');
    const submenu = main.locator('.v3SceneContext:popover-open');
    const rotation = main.getByRole('button', {name:'Завъртане', exact:true});
    const inside = async (menu, width, height) => {
      const rect = await menu.boundingBox();
      assert.ok(rect && rect.x >= 5 && rect.y >= 5 && rect.x + rect.width <= width - 5
        && rect.y + rect.height <= height - 5, JSON.stringify(rect));
      return rect;
    };
    const resize = async (width, height) => {
      await page.setViewportSize({width,height});
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    };
    for (const [width, height] of [[1400, 900], [768, 480], [320, 185]]) {
      await resize(width,height);
      for (const [x,y] of [[7,7],[width-7,7],[7,height-7],[width-7,height-7]]) {
        await page.evaluate(([x,y])=>window.openTestContextMenu(x,y),[x,y]);
        const root = await inside(main,width,height);
        if (height === 185) assert.ok(await main.evaluate(menu=>menu.scrollHeight>menu.clientHeight));
        if (x>width/2) assert.ok(root.x<x);
        if (y>height/2) assert.ok(root.y<y);
        await rotation.click();
        const child = await inside(submenu,width,height);
        if(process.env.NEDIQ_MENU_SCREENSHOT && x>width/2 && y>height/2) await page.screenshot({path:process.env.NEDIQ_MENU_SCREENSHOT+'-'+width+'.png'});
        if (x>width/2 && width>400) assert.ok(child.x<root.x);
        await page.keyboard.press('Escape');
        assert.equal(await submenu.count(),0);
      }
    }
    await resize(1400,900);
    const panel = {key:'customA',x:-100,y:500,z:0,w:240,h:260,d:200};
    for (const fixture of [[panel], [{...panel,assembly:'assembly1'},
      {...panel,key:'customB',assembly:'assembly1',x:200}]]) {
      for (const [direction, name] of [[-1,'↶ 90° наляво'],[1,'↷ 90° надясно']]) {
        await setup(fixture);
        const before = await parts();
        await page.evaluate(direction=>window.__test.rotateSelectedPart(direction),direction);
        const expected = await parts();
        assert.notDeepEqual(expected,before);
        await setup(fixture);
        await page.evaluate(()=>window.openTestContextMenu(1050,700));
        await rotation.click();
        await submenu.getByRole('button',{name,exact:true}).click();
        assert.deepEqual(await parts(),expected);
        await page.evaluate(()=>window.__test.undoStep());
        assert.deepEqual(await parts(),before);
        await page.evaluate(()=>window.__test.redoStep());
        assert.deepEqual(await parts(),expected);
      }
    }
    await page.evaluate(() => {
      document.documentElement.lang = 'en';
      window.openTestContextMenu(1050, 700);
    });
    await main.getByRole('button', {name:'Rotation', exact:true}).click();
    assert.equal(await submenu.getByRole('button', {name:'↶ 90° left'}).count(),1);
    assert.equal(await submenu.getByRole('button', {name:'↷ 90° right'}).count(),1);
    console.log('PASS scene context menu viewport, 90° actions and Undo/Redo');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
