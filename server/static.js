import { createReadStream, statSync } from 'node:fs';
import { extname, resolve, sep } from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function sendFile(res, file) {
  let st;
  try {
    st = statSync(file);
  } catch {
    st = null;
  }
  if (!st || !st.isFile()) return notFound(res);
  const ext = extname(file);
  res.writeHead(200, {
    'content-type': MIME[ext] ?? 'application/octet-stream',
    'content-length': st.size,
    'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
  });
  createReadStream(file).pipe(res);
}

function notFound(res) {
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('Not found');
}

export function serveStatic(req, res, distDir) {
  const root = resolve(distDir);
  let path;
  try {
    path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  } catch {
    return notFound(res);
  }
  if (path === '/') {
    res.writeHead(302, { location: '/host' });
    return res.end();
  }
  if (path === '/host' || path === '/host/') return sendFile(res, resolve(root, 'host.html'));
  if (/^\/r\/[A-Za-z0-9]{1,8}\/?$/.test(path)) return sendFile(res, resolve(root, 'play.html'));
  const file = resolve(root, '.' + path);
  if (!file.startsWith(root + sep)) return notFound(res);
  return sendFile(res, file);
}
