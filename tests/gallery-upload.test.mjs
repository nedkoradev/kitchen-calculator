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
  assert.equal((await sharp(normalized).metadata()).format, 'webp');
  await assert.rejects(decodeGalleryImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>')));
  await assert.rejects(decodeGalleryImage(Buffer.from('not an image')));
});
