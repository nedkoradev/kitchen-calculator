import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createGalleryUpload, decodeGalleryImage} from '../release-candidate/gallery-upload.mjs';

const origin = 'https://nediq.eu';
const request = (token, body, requestOrigin = origin) => new Request(origin + '/gallery-upload', {
  method: 'POST', headers: {authorization: 'Bearer ' + token, origin: requestOrigin}, body,
});
const fixture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aL5sAAAAASUVORK5CYII=', 'base64');

test('gallery upload isolates writes to the configured admin and repository', async () => {
  let calls = 0;
  let received;
  const handle = createGalleryUpload({
    adminUid: 'owner', credential: 'fixture-secret',
    auth: {verifyIdToken: async token => ({uid: token, email_verified: true, firebase: {sign_in_provider: 'google.com'}})},
    decode: async bytes => bytes,
    fetcher: async (url, options) => {
      calls++;
      received = {url, content: JSON.parse(options.body), method: options.method};
      return new Response(null, {status: 201});
    },
  });
  assert.equal((await handle(request('other', fixture), origin)).status, 403);
  assert.equal((await handle(request('owner', fixture, 'https://example.test'), origin)).status, 403);
  assert.equal((await handle(request('owner', Buffer.alloc(10 * 1024 * 1024 + 1)), origin)).status, 413);
  assert.equal(calls, 0);
  const added = await handle(request('owner', fixture), origin);
  assert.equal(added.status, 201);
  assert.match((await added.json()).url, /^https:\/\/raw\.githubusercontent\.com\/nedkoradev\/nediq-gallery\/main\/photos\/[\da-f]{64}\.webp$/);
  assert.match(received.url, /^https:\/\/api\.github\.com\/repos\/nedkoradev\/nediq-gallery\/contents\/photos\//);
  assert.equal(received.method, 'PUT');
  assert.equal(received.content.branch, 'main');
  assert.equal(calls, 1);
});

test('gallery requires decodable images and normalizes them to WebP', async () => {
  const {default: sharp} = await import('sharp');
  const png = await sharp({create: {width: 2, height: 2, channels: 3, background: '#456789'}}).png().toBuffer();
  const normalized = await decodeGalleryImage(png);
  const small = await sharp(normalized).metadata();
  assert.deepEqual([small.format, small.width, small.height], ['webp', 2, 2]);
  for (const [width, height] of [[3200, 1200], [1200, 3200]]) {
    const source = await sharp({create: {width, height, channels: 3, background: '#456789'}}).jpeg().toBuffer();
    const result = await sharp(await decodeGalleryImage(source)).metadata();
    assert.deepEqual([result.format, result.width, result.height], ['webp', width / 2, height / 2]);
  }
  const sideways = await sharp({create: {width: 3200, height: 1200, channels: 3, background: '#456789'}})
    .withMetadata({orientation: 6}).jpeg().toBuffer();
  const upright = await sharp(await decodeGalleryImage(sideways)).metadata();
  assert.deepEqual([upright.width, upright.height, upright.orientation], [600, 1600, undefined]);
  await assert.rejects(decodeGalleryImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>')));
  await assert.rejects(decodeGalleryImage(Buffer.from('not an image')));
});

test('upstream failures expose fixed categories without logging tokens, URLs or response bodies', async () => {
  for (const [status, error] of [[401, 'github-credential'], [403, 'github-forbidden'],
    [404, 'github-repository'], [409, 'github-conflict'], [422, 'github-rejected'],
    [429, 'github-rate-limit'], [503, 'github-unavailable']]) {
    const reports = [];
    const handle = createGalleryUpload({
      adminUid: 'owner', credential: 'fixture-secret\n', decode: async bytes => bytes,
      auth: {verifyIdToken: async () => ({uid: 'owner', email_verified: true,
        firebase: {sign_in_provider: 'google.com'}})},
      fetcher: async (_, options) => {
        assert.equal(options.headers.authorization, 'Bearer fixture-secret');
        return new Response('private upstream details', {status: options.method === 'PUT' ? status : 404});
      },
      report: details => reports.push(details),
    });
    const result = await handle(request('owner', fixture), origin);
    assert.equal(result.status, 502);
    assert.deepEqual(await result.json(), {error});
    assert.deepEqual(reports, [{reason: error, upstreamStatus: status}]);
  }
});

test('admin can rename and hide while the original name and image URL are retained', async () => {
  let metadata;
  const sha = 'a'.repeat(40);
  const writes = [];
  const handle = createGalleryUpload({
    adminUid: 'owner', credential: 'fixture-secret', decode: async bytes => bytes,
    auth: {verifyIdToken: async uid => ({uid, email_verified:true, firebase:{sign_in_provider:'google.com'}})},
    fetcher: async (url, options) => {
      if (!url.includes('/gallery-metadata.json')) {
        writes.push(options.method);
        assert.equal(options.method, 'PUT');
        return new Response(null,{status:201});
      }
      if (!options.method) {
        if (!metadata) return new Response(null,{status:404});
        const data = Buffer.from(JSON.stringify(metadata));
        return Response.json({sha, size:data.length, encoding:'base64', content:data.toString('base64')});
      }
      assert.equal(options.method,'PUT');
      const body = JSON.parse(options.body);
      if (metadata) assert.equal(body.sha,sha);
      metadata = JSON.parse(Buffer.from(body.content,'base64'));
      return new Response(null,{status:200});
    },
  });
  const image = new Request(origin+'/gallery-upload',{method:'POST',
    headers:{origin,authorization:'Bearer owner','x-nediq-photo-name':encodeURIComponent('Хладилник.jpg')},body:fixture});
  const result = await handle(image,origin);
  assert.equal(result.status,201);
  const {url,entry} = await result.json();
  assert.equal(entry.originalName,'Хладилник.jpg');
  const endpoint = origin+'/gallery-metadata';
  const edit = (uid, action, name, address = url) => handle(new Request(endpoint,{method:'POST',
    headers:{origin,authorization:'Bearer '+uid},body:JSON.stringify({action,name,url:address})}),origin);
  assert.equal((await edit('other','hide')).status,403);
  assert.equal((await edit('owner','hide',undefined,'https://other.invalid/img.jpg')).status,400);
  assert.equal((await edit('owner','rename','Хладилник Gorenje')).status,200);
  assert.equal((await edit('owner','hide')).status,200);
  const manifest = await handle(new Request(endpoint),origin);
  assert.deepEqual(await manifest.json(),{[url]:{originalName:'Хладилник.jpg',name:'Хладилник Gorenje',hidden:true}});
  assert.deepEqual(writes,['PUT'],'No mutation deletes or rewrites the image file');
});
