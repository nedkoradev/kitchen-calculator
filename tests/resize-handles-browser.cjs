const assert = require('node:assert/strict');
const {openKitchen} = require('./browser-harness.cjs');

(async () => {
  const {browser,page,errors,setup,parts} = await openKitchen({extraHooks: `
    window.__resizeMarker = (axis, sign, corner) => {
      const marker = selectionOverlay.children.find(item => {
        const sides = item.userData.resizeSides ?? item.userData.groupHandle;
        return sides?.[axis] === sign && (Object.keys(sides).length === 3) === corner;
      });
      if (!marker) throw Error('Missing resize marker');
      const p = marker.position, end = p.clone(); end[axis] += 100;
      const a = screenPos(p), b = screenPos(end);
      return {...a, dx:(b.x-a.x)/100, dy:(b.y-a.y)/100};
    };
  `});
  const panel = {key:'customA',x:0,y:500,z:0,w:240,h:260,d:200};
  const axes = [['x','w'],['y','h'],['z','d']];
  const edge = (items,axis,dim,sign) => Math[sign<0?'min':'max'](
    ...items.map(part=>part[axis]+sign*part[dim]/2));
  try {
    for (const kind of ['edge','corner','group','rotated group']) {
      const fixture = kind.endsWith('group')
        ? [{...panel,assembly:'assembly1'}, {...panel,key:'customB',assembly:'assembly1',x:300}]
        : [panel];
      for (const [axis,dim] of axes) for (const sign of [-1,1]) {
        await setup(fixture);
        if (kind==='rotated group') await page.evaluate(() => window.__test.rotateSelectedPart(1));
        await page.evaluate(() => window.__test.view('perspective'));
        const before = await parts();
        const marker = await page.evaluate(([axis,sign,corner])=>window.__resizeMarker(axis,sign,corner),
          [axis,sign,kind==='corner']);
        await page.mouse.move(marker.x,marker.y);
        await page.mouse.down();
        await page.mouse.move(marker.x+marker.dx*sign*100,marker.y+marker.dy*sign*100,{steps:10});
        await page.mouse.up();
        const after = await parts();
        assert.equal(edge(after,axis,dim,-sign),edge(before,axis,dim,-sign),kind+' holds '+axis);
        assert.ok(sign*(edge(after,axis,dim,sign)-edge(before,axis,dim,sign))>0,kind+' moves '+axis);
        await page.evaluate(()=>window.__test.undoStep());
        assert.deepEqual(await parts(),before);
        await page.evaluate(()=>window.__test.redoStep());
        assert.deepEqual(await parts(),after);
      }
    }
    assert.deepEqual(errors,[]);
    console.log('PASS opposite face stays fixed for edge, corner and group handles along X, Y and Z');
  } finally { await browser.close(); }
})().catch(error => {console.error(error);process.exitCode=1;});
