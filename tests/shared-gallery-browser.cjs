const assert = require('node:assert/strict');
const {openKitchen} = require('./browser-harness.cjs');

(async () => {
  const {browser,page} = await openKitchen();
  try {
    let admin = false;
    const existing = 'a'.repeat(64)+'.webp';
    const uploaded = 'b'.repeat(64)+'.webp';
    const refrigerator = '561b74642e67dd6537786841c962241178dba8bcf8d2c5e91e629c2541b2826c.webp';
    const metadata = {};
    const shared = 'https://raw.githubusercontent.com/nedkoradev/nediq-gallery/main/photos/';
    await page.route('https://raw.githubusercontent.com/nedkoradev/**', route => route.fulfill({status:404}));
    await page.route('https://api.github.com/repos/nedkoradev/kitchen-calculator/contents/materials/textures?**', route =>
      route.fulfill({json:[{type:'file',name:'Светъл дъб.jpg'}]}));
    await page.route('https://api.github.com/repos/nedkoradev/nediq-gallery/git/trees/**', route =>
      route.fulfill({json:{tree:[{type:'blob',path:'photos/'+existing},{type:'blob',path:'photos/'+refrigerator},
        ...(metadata[shared+uploaded] ? [{type:'blob',path:'photos/'+uploaded}] : [])]}}));
    await page.route('**/gallery-upload', route => {
      if (!admin) return route.fulfill({status:403,json:{}});
      if (route.request().headers()['x-nediq-gallery'] === 'check') return route.fulfill({json:{}});
      assert.equal(decodeURIComponent(route.request().headers()['x-nediq-photo-name']), 'Тест.png');
      metadata[shared+uploaded] = {originalName:'Тест.png'};
      return route.fulfill({status:201,json:{url:shared+uploaded,entry:metadata[shared+uploaded]}});
    });
    await page.route('**/gallery-metadata', route => {
      if (route.request().method()==='GET') return route.fulfill({json:metadata});
      if (!admin) return route.fulfill({status:403,json:{}});
      const {url, action, name} = route.request().postDataJSON();
      metadata[url] = {...metadata[url], ...(action==='hide' ? {hidden:true} : {name})};
      return route.fulfill({json:{}});
    });
    await page.evaluate(async () => {
      const {installSharedPhotoGallery} = await import('/release-candidate/gallery-client.mjs');
      installSharedPhotoGallery(async ()=>'fixture-token');
      window.openTestGallery = () => document.getElementById('textureManagerOpen').click();
    });
    const dialog = page.getByRole('dialog',{name:'Обща галерия',exact:true});
    await page.evaluate(()=>window.openTestGallery());
    const old = dialog.getByText('Светъл дъб.jpg',{exact:true});
    await old.waitFor();
    await dialog.getByText(existing,{exact:true}).waitFor();
    await dialog.getByText('Хладилник Gorenje',{exact:true}).waitFor();
    assert.equal(await dialog.getByRole('link',{name:'Отвори',exact:true}).count(),3);
    assert.equal(await dialog.getByRole('button',{name:'Изтрий',exact:true}).count(),0);
    assert.equal(await dialog.getByRole('button',{name:'Добави снимки'}).count(),0);
    const oldTile = dialog.locator('.textureManagerCard').filter({has:page.getByText('Светъл дъб.jpg',{exact:true})});
    await oldTile.locator('select').selectOption('horizontal');
    const stored = await page.evaluate(()=>JSON.parse(localStorage.getItem('kitchenDesigner.photoOrientations')));
    assert.equal(stored['materials/textures/'+encodeURIComponent('Светъл дъб.jpg')],'horizontal');
    await dialog.locator('.dialogHead button').first().click();

    admin = true;
    await page.evaluate(()=>window.openTestGallery());
    await dialog.getByRole('button',{name:'Добави снимки'}).waitFor();
    await dialog.locator('input[type=file]').setInputFiles({
      name:'Тест.png',mimeType:'image/png',buffer:Buffer.from('test payload'),
    });
    await dialog.getByText('Тест.png',{exact:true}).waitFor();
    const uploadTile = dialog.locator('.textureManagerCard').filter({has:page.getByText('Тест.png',{exact:true})});
    await uploadTile.getByRole('button',{name:'Преименувай',exact:true}).click();
    const rename = page.getByRole('dialog',{name:'Преименувай',exact:true});
    await rename.getByRole('textbox').fill('Ново име');
    await rename.getByRole('button',{name:'Запази',exact:true}).click();
    const renamed = dialog.locator('.textureManagerCard').filter({has:page.getByText('Ново име',{exact:true})});
    assert.equal(await renamed.getByRole('link',{name:'Отвори',exact:true}).getAttribute('href'),shared+uploaded);
    await renamed.getByRole('button',{name:'Изтрий',exact:true}).click();
    const confirmation = page.getByRole('dialog',{name:'Потвърждение за изтриване',exact:true});
    await confirmation.getByRole('button',{name:'Отказ',exact:true}).click();
    assert.equal(await renamed.count(),1);
    await renamed.getByRole('button',{name:'Изтрий',exact:true}).click();
    await confirmation.getByRole('button',{name:'Изтрий',exact:true}).click();
    await renamed.waitFor({state:'detached'});
    await dialog.getByRole('button',{name:'Обнови',exact:true}).click();
    await dialog.getByText('Хладилник Gorenje',{exact:true}).waitFor();
    assert.equal(await dialog.locator('img[src="'+shared+uploaded+'"]').count(),0);
    await dialog.locator('.dialogHead button').first().click();

    await page.evaluate(async () => {
      const {openApplianceEditor} = await import('/appliance.mjs');
      openApplianceEditor({onSave:()=>{}});
    });
    await page.locator('#applianceDialog #chooseMaterialPhoto').click();
    await dialog.getByText('Светъл дъб.jpg',{exact:true}).click();
    assert.equal(await page.locator('#materialTextureUrl').inputValue(),
      'materials/textures/'+encodeURIComponent('Светъл дъб.jpg'));
    await page.locator('#applianceDialog').getByRole('button',{name:'Отказ',exact:true}).click();

    await page.evaluate(async () => {
      const {createPilotMaterialEditor} = await import('/release-candidate/material-editor.mjs');
      const host = document.createElement('div');
      document.body.append(host);
      const editor = createPilotMaterialEditor(host);
      editor.setBase({id:'fixture',name:'Fixture',data:{pdcMaterials:[{name:'Дъб',color:'#ffffff'}]}});
    });
    await page.getByRole('button',{name:'Промени',exact:true}).click();
    await page.locator('#chooseMaterialPhoto').click();
    await dialog.getByText(existing,{exact:true}).click();
    assert.equal(await page.locator('#materialTextureUrl').inputValue(),shared+existing);
    console.log('PASS gallery refresh, URL-preserving rename, confirmed hide, admin upload and editor selection');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
