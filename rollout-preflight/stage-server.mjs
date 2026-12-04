import {probeHost} from '../release-candidate/release.mjs';
import {fallbackUrl} from '../pilot/config.mjs';
import {createServer} from 'node:http';
import {readFile, realpath} from 'node:fs/promises';
import {extname, resolve, sep} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {Readable} from 'node:stream';
import {initializeApp, deleteApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {getFirestore} from 'firebase-admin/firestore';
import {buildLocalPreview, buildPilotPreview, sheetJsPath} from './staging-html.mjs';
import {createWorkspaceService} from '../release-candidate/service.mjs';
import {createWorkspaceHttpHandler} from '../release-candidate/http.mjs';

const projectId = 'demo-nediq-v3-release';
const root = fileURLToPath(new URL('..', import.meta.url));
const isLoopback = host => /^127\.0\.0\.1:\d{1,5}$/.test(host ?? '');
const pilotServiceHost = 'nediq-v3-pilot-inu5wh5ola-ew.a.run.app';
const pilotCandidateHost = 'candidate---' + pilotServiceHost;
const assets = new Set(['.js', '.mjs', '.css', '.svg', '.png', '.jpg', '.jpeg', '.webp', '.woff2']);
const types = {'.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.woff2': 'font/woff2', '.json': 'application/json'};
const moduleDirectories = new Set(['document-format', 'workspace-context', 'workspace-persistence',
  'workspace-ui', 'release-candidate', 'assets', 'materials']);
const sdkPaths = {'/staging-sdk/app.js': 'node_modules/firebase/firebase-app-compat.js',
  '/staging-sdk/firestore.js': 'node_modules/firebase/firebase-firestore-compat.js',
  '/staging-sdk/auth.js': 'node_modules/firebase/firebase-auth-compat.js',
  [sheetJsPath]: 'rollout-preflight/vendor/sheetjs/xlsx-0.20.3.min.js'};
const blocked = new Set(['/cloud.js', '/local-reset.js', '/sw.js', '/app-release.js']);

function assetPath(path) {
  // The editor needs the bundled material catalog. Other JSON is private.
  if (path === '/materials/default.json') return path.slice(1);
  if (Object.hasOwn(sdkPaths, path)) return sdkPaths[path];
  if (path === '/rollout-preflight/staging-auth.mjs' || path === '/pilot/config.mjs') return path.slice(1);
  if (!assets.has(extname(path)) || blocked.has(path) || path.includes('\\')) return null;
  const parts = path.slice(1).split('/');
  if (parts.some(part => !part || part.startsWith('.'))) return null;
  if (parts.length > 1 && !moduleDirectories.has(parts[0])) return null;
  return parts.join('/');
}

export function startLocalStaging({enabled = false, port = 0} = {}) {
  return startWorkspaceHost({enabled, port});
}

export async function startWorkspaceHost({enabled = false, port = 0, pilot = null, createPilotDispatch, galleryUpload} = {}) {
  if (pilot?.localGoogle && (pilot.origin !== 'http://localhost:8053' || port !== 8053 || enabled ||
      process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8090' || process.env.FIREBASE_AUTH_EMULATOR_HOST)) {
    throw new Error('Local Google acceptance must use localhost and the loopback Firestore Emulator');
  }
  const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  if (enabled && (!isLoopback(authHost) || !isLoopback(process.env.FIRESTORE_EMULATOR_HOST))) {
    throw new Error('Enable staged Auth only inside the two local emulators');
  }
  if (!pilot) process.env.METADATA_SERVER_DETECTION = 'none';
  const source = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const fallback = buildLocalPreview(source);
  const preview = pilot ? buildPilotPreview(source, pilot) : enabled ? buildLocalPreview(source, {enabled, authOrigin: 'http://' + authHost}) : fallback;
  const app = enabled ? initializeApp({projectId}, 'local-staging-' + crypto.randomUUID()) : null;
  const alternateHosts = new Map((pilot?.alternateOrigins ?? []).map(origin => [new URL(origin).host, {
    origin, preview: buildPilotPreview(source, {...pilot, origin}),
  }]));
  let endpoint;
  let origin = pilot?.origin;

  const listener = createServer(async (incoming, outgoing) => {
    const send = (status, content, mime = 'text/plain') => {
      outgoing.writeHead(status, {'content-type': mime, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff'});
      outgoing.end(content);
    };
    try {
      const host = incoming.headers.host;
      const alternate = alternateHosts.get(host);
      const requestOrigin = alternate?.origin ?? origin;
      const path = decodeURIComponent(new URL(incoming.url, requestOrigin).pathname);
      const probe = pilot?.release && host === probeHost;
      if (probe) {
        if (incoming.method !== 'GET' || !['/release.json', '/app-shell.css',
          '/rollout-preflight/staging-auth.mjs', '/staging-sdk/auth.js'].includes(path)) return send(403, 'Probe only');
      } else if (host !== new URL(requestOrigin).host) {
        // Cloud Run probes its tagged and canonical URLs. Only the configured
        // origin serves the workspace and its authenticated API.
        if (!pilot || pilot.public || incoming.method !== 'GET') return send(403, 'Unexpected host');
        let location;
        if (path === '/fallback' && (host === pilotServiceHost || host === pilotCandidateHost)) location = fallbackUrl;
        else if (path === '/' && host === pilotServiceHost) location = origin + '/';
        else return send(403, 'Unexpected host');
        outgoing.writeHead(302, {location, 'cache-control': 'no-store'});
        return outgoing.end();
      }
      if (path === '/staging-api' || path === '/gallery-upload' || path === '/gallery-metadata') {
        const handle = path === '/staging-api' ? alternate?.endpoint ?? endpoint : galleryUpload;
        if (!handle) return send(404, 'Disabled');
        const request = new Request(requestOrigin + path, {method: incoming.method, headers: incoming.headers,
          ...(['GET', 'HEAD'].includes(incoming.method) ? {} : {body: Readable.toWeb(incoming), duplex: 'half'})});
        const response = await handle(request, requestOrigin);
        outgoing.writeHead(response.status, Object.fromEntries(response.headers));
        return outgoing.end(Buffer.from(await response.arrayBuffer()));
      }
      if (incoming.method !== 'GET') return send(405, 'Read-only preview');
      if (path === '/repository-space.json' && pilot?.public) {
        outgoing.writeHead(302, {location: new URL('repository-space.json', fallbackUrl).href,
          'cache-control': 'no-store'});
        return outgoing.end();
      }
      if (path === '/release.json' && pilot?.release) {
        return send(200, JSON.stringify(pilot.release), 'application/json');
      }
      if (pilot && path === '/fallback') {
        outgoing.writeHead(302, {location: fallbackUrl, 'cache-control': 'no-store'});
        return outgoing.end();
      }
      if (path === '/' || path === '/fallback') return send(200, path === '/' ? alternate?.preview ?? preview : fallback, 'text/html; charset=utf-8');
      const file = assetPath(path);
      if (!file) return send(404, 'Not found');
      const resolved = await realpath(resolve(root, file));
      if (!resolved.startsWith(resolve(root) + sep)) return send(404, 'Not found');
      return send(200, await readFile(resolved), types[extname(file)]);
    } catch {
      if (!outgoing.headersSent) send(404, 'Unavailable');
      else outgoing.end();
    }
  });
  await new Promise((done, reject) => {
    listener.once('error', reject);
    listener.listen(port, pilot && !pilot.localGoogle ? '0.0.0.0' : '127.0.0.1', done);
  });
  origin ??= 'http://127.0.0.1:' + listener.address().port;
  if (app) {
    const dispatch = createWorkspaceService({db: getFirestore(app), verifyToken: token => getAuth(app).verifyIdToken(token, true)});
    endpoint = createWorkspaceHttpHandler({dispatch, allowedOrigins: [origin]});
  }
  if (pilot) {
    const dispatch = createPilotDispatch();
    endpoint = createWorkspaceHttpHandler({dispatch, allowedOrigins: [origin]});
    for (const alternate of alternateHosts.values()) {
      alternate.endpoint = createWorkspaceHttpHandler({dispatch, allowedOrigins: [alternate.origin]});
    }
  }
  return {origin, port: listener.address().port, address: listener.address().address, async close() {
    await new Promise((done, reject) => listener.close(error => error ? reject(error) : done()));
    if (app) await deleteApp(app);
  }};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const stage = await startLocalStaging({enabled: process.argv[2] === '--enabled', port: 8053});
  console.log('Local preview: ' + stage.origin);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => { await stage.close(); });
}
