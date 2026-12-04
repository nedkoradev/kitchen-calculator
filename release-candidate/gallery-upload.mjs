import {createHash} from 'node:crypto';

export const galleryRepository = 'nedkoradev/nediq-gallery';
const github = 'https://api.github.com/repos/' + galleryRepository + '/contents/photos/';
const raw = 'https://raw.githubusercontent.com/' + galleryRepository + '/main/photos/';
const maxBytes = 10 * 1024 * 1024;

function reportFailure(result) {
  console.warn(JSON.stringify({event: 'nediq-gallery-upload-failed', ...result}));
}

export function createGalleryUpload({adminUid, credential, auth, decode, fetcher = fetch, report = reportFailure}) {
  const token = credential?.trim();
  if (!adminUid || !token) return null;
  let busy = false;
  return async (request, origin) => {
    const reply = (status, data) => Response.json(data, {status, headers: {'cache-control': 'no-store'}});
    if (request.method === 'GET') return reply(200, {enabled: true});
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
    if (busy) return reply(429, {error: 'busy'});
    const upstreamFailure = (error, upstreamStatus) => {
      report({reason: error, ...(upstreamStatus !== undefined && {upstreamStatus})});
      return reply(502, {error});
    };
    busy = true;
    let writing = false;
    try {
      const chunks = [];
      let size = 0;
      if (!request.body) return reply(400, {error: 'invalid-image'});
      const reader = request.body.getReader();
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel();
          return reply(413, {error: 'too-large'});
        }
        chunks.push(value);
      }
      let image;
      try { image = await decode(Buffer.concat(chunks, size)); }
      catch { return reply(400, {error: 'invalid-image'}); }
      if (!image?.length || image.length > maxBytes) return reply(400, {error: 'invalid-image'});
      const hash = createHash('sha256').update(image).digest('hex');
      const name = hash + '.webp';
      const url = raw + name;
      const headers = {authorization: 'Bearer ' + token, accept: 'application/vnd.github+json',
        'content-type': 'application/json'};
      writing = true;
      const response = await fetcher(github + name, {method: 'PUT', headers, redirect: 'error',
        signal: AbortSignal.timeout(20000), body: JSON.stringify({message: 'Add shared NED-IQ photo',
          branch: 'main', content: image.toString('base64')})});
      if (response.status === 201) return reply(201, {url});
      if (response.status === 409 || response.status === 422) {
        const existing = await fetcher(github + name + '?ref=main',
          {headers, redirect: 'error', signal: AbortSignal.timeout(5000)});
        if (existing.ok) {
          const info = await existing.json();
          const sha = createHash('sha1').update('blob ' + image.length + '\0').update(image).digest('hex');
          if (info.sha === sha) return reply(200, {url});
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
