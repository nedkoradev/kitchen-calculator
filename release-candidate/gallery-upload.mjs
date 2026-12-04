import {createHash} from 'node:crypto';

import {galleryRepository, galleryImages as raw, validGalleryUrl, galleryPhotoName} from './gallery-metadata.mjs';

export {galleryRepository};
const github = 'https://api.github.com/repos/' + galleryRepository + '/contents/photos/';
const metadataUrl = 'https://api.github.com/repos/' + galleryRepository + '/contents/gallery-metadata.json';
const maxMetadataBytes = 512 * 1024;

async function readBody(request, limit) {
  if (!request.body) return null;
  const reader = request.body.getReader(), chunks = [];
  let size = 0;
  while (true) {
    const {done, value} = await reader.read();
    if (done) return Buffer.concat(chunks, size);
    size += value.byteLength;
    if (size > limit) { await reader.cancel(); return null; }
    chunks.push(value);
  }
}
const maxBytes = 10 * 1024 * 1024;

function reportFailure(result) {
  console.warn(JSON.stringify({event: 'nediq-gallery-upload-failed', ...result}));
}

export function createGalleryUpload({adminUid, credential, auth, decode, fetcher = fetch, report = reportFailure}) {
  const token = credential?.trim();
  if (!adminUid || !token) return null;
  const headers = {authorization: 'Bearer ' + token, accept: 'application/vnd.github+json',
    'content-type': 'application/json'};
  const githubRequest = (url, options = {}) => fetcher(url, {headers, redirect: 'error',
    signal: AbortSignal.timeout(15000), ...options});

  async function loadMetadata() {
    const response = await githubRequest(metadataUrl + '?ref=main');
    if (response.status === 404) return {entries: {}};
    if (!response.ok) throw new Error('metadata-unavailable');
    const {sha, content, encoding, size} = await response.json();
    if (!/^[a-f0-9]{40}$/.test(sha) || encoding !== 'base64' || !Number.isInteger(size) ||
      size > maxMetadataBytes || typeof content !== 'string') throw new Error('metadata-unavailable');
    const entries = JSON.parse(Buffer.from(content, 'base64').toString('utf8'));
    if (!entries || Array.isArray(entries) || typeof entries !== 'object' ||
      Object.entries(entries).some(([url, row]) => !validGalleryUrl(url) || !row ||
        (row.originalName !== undefined && !galleryPhotoName(row.originalName)) ||
        (row.name !== undefined && !galleryPhotoName(row.name)) ||
        (row.hidden !== undefined && typeof row.hidden !== 'boolean'))) throw new Error('metadata-unavailable');
    return {sha, entries};
  }

  async function updateMetadata(url, fields, firstUpload = false) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const {entries, sha} = await loadMetadata();
      const previous = entries[url] ?? {};
      if (firstUpload && previous.originalName) return previous;
      entries[url] = {...previous, ...fields};
      const data = Buffer.from(JSON.stringify(entries, null, 2) + '\n');
      if (data.length > maxMetadataBytes) throw new Error('metadata-unavailable');
      const response = await githubRequest(metadataUrl, {method: 'PUT',
        body: JSON.stringify({branch: 'main', message: 'Update NED-IQ gallery metadata',
          content: data.toString('base64'), ...(sha && {sha})})});
      if (response.ok) return entries[url];
      if (response.status !== 409 && response.status !== 422) break;
    }
    throw new Error('metadata-unavailable');
  }

  let busy = false;
  return async (request, origin) => {
    const reply = (status, data) => Response.json(data, {status, headers: {'cache-control': 'no-store'}});
    if (request.method === 'GET') {
      if (new URL(request.url).pathname !== '/gallery-metadata') return reply(200, {enabled: true});
      try { return reply(200, (await loadMetadata()).entries); }
      catch { return reply(502, {error: 'metadata-unavailable'}); }
    }
    if (request.headers.get('origin') !== origin || request.method !== 'POST') return reply(403, {});
    try {
      const match = /^Bearer (\S+)$/.exec(request.headers.get('authorization') ?? '');
      if (!match) return reply(401, {});
      const user = await auth.verifyIdToken(match[1], true);
      if (user.uid !== adminUid || user.email_verified !== true || user.firebase?.sign_in_provider !== 'google.com') {
        return reply(403, {});
      }
    } catch { return reply(403, {}); }
    if (request.headers.get('x-nediq-gallery') === 'check') return reply(200, {});
    if (new URL(request.url).pathname === '/gallery-metadata') {
      let change;
      try {
        const bytes = await readBody(request, 4096);
        if (!bytes) return reply(400, {error: 'invalid-metadata'});
        change = JSON.parse(bytes.toString('utf8'));
      } catch { return reply(400, {error: 'invalid-metadata'}); }
      const name = galleryPhotoName(change?.name);
      if (!validGalleryUrl(change?.url) || !(change.action === 'hide' || change.action === 'rename' && name)) {
        return reply(400, {error: 'invalid-metadata'});
      }
      try {
        await updateMetadata(change.url, change.action === 'hide' ? {hidden: true} : {name});
        return reply(200, {});
      } catch { return reply(502, {error: 'metadata-unavailable'}); }
    }
    if (busy) return reply(429, {error: 'busy'});
    const upstreamFailure = (error, upstreamStatus) => {
      report({reason: error, ...(upstreamStatus !== undefined && {upstreamStatus})});
      return reply(502, {error});
    };
    busy = true;
    let writing = false;
    try {
      if (!request.body) return reply(400, {error: 'invalid-image'});
      let originalName;
      try { originalName = galleryPhotoName(decodeURIComponent(request.headers.get('x-nediq-photo-name') ?? '')); }
      catch { return reply(400, {error: 'invalid-metadata'}); }
      if (request.headers.has('x-nediq-photo-name') && !originalName) return reply(400, {error: 'invalid-metadata'});
      const bytes = await readBody(request, maxBytes);
      if (!bytes) return reply(413, {error: 'too-large'});
      let image;
      try { image = await decode(bytes); }
      catch { return reply(400, {error: 'invalid-image'}); }
      if (!image?.length || image.length > maxBytes) return reply(400, {error: 'invalid-image'});
      const hash = createHash('sha256').update(image).digest('hex');
      const name = hash + '.webp';
      const url = raw + name;
      async function complete(status) {
        try {
          const entry = originalName ? await updateMetadata(url, {originalName}, true) : undefined;
          return reply(status, {url, ...(entry && {entry})});
        } catch { return reply(502, {error: 'metadata-unavailable'}); }
      }
      writing = true;
      const response = await fetcher(github + name, {method: 'PUT', headers, redirect: 'error',
        signal: AbortSignal.timeout(20000), body: JSON.stringify({message: 'Add shared NED-IQ photo',
          branch: 'main', content: image.toString('base64')})});
      if (response.status === 201) return await complete(201);
      if (response.status === 409 || response.status === 422) {
        const existing = await fetcher(github + name + '?ref=main',
          {headers, redirect: 'error', signal: AbortSignal.timeout(5000)});
        if (existing.ok) {
          const info = await existing.json();
          const sha = createHash('sha1').update('blob ' + image.length + '\0').update(image).digest('hex');
          if (info.sha === sha) return await complete(200);
        }
      }
      const reasons = {401: 'github-credential', 403: 'github-forbidden', 404: 'github-repository',
        409: 'github-conflict', 422: 'github-rejected', 429: 'github-rate-limit'};
      const limited = response.status === 403 &&
        (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after'));
      return upstreamFailure(limited ? 'github-rate-limit' : reasons[response.status] || 'github-unavailable', response.status);
    } catch (error) {
      if (!writing) return reply(400, {error: 'invalid-image'});
      return upstreamFailure(error?.name === 'TimeoutError' ? 'github-timeout' : 'github-network');
    } finally { busy = false; }
  };
}

export async function decodeGalleryImage(input) {
  const {default: sharp} = await import('sharp');
  const image = sharp(input, {limitInputPixels: 40_000_000, failOn: 'warning'});
  const {format, pages = 1} = await image.metadata();
  if (!['jpeg', 'png', 'webp'].includes(format) || pages !== 1) throw new Error('Unsupported image');
  return image.rotate().resize({width: 1600, height: 1600, fit: "inside", withoutEnlargement: true}).webp({quality: 90}).toBuffer();
}
