import http from 'node:http';
import https from 'node:https';
import { readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { RoomManager } from './rooms.js';
import { serveStatic } from './static.js';
import { attachWs } from './ws.js';

export async function createServer({ port = 8081, sslCert, sslKey, distDir }) {
  const handler = (req, res) => serveStatic(req, res, distDir);
  const server = sslCert
    ? https.createServer({ cert: readFileSync(sslCert), key: readFileSync(sslKey) }, handler)
    : http.createServer(handler);
  const manager = new RoomManager();
  const ws = attachWs(server, manager);
  const sweeper = setInterval(() => manager.sweep(), 10 * 60 * 1000);
  sweeper.unref();
  await new Promise((r) => server.listen(port, r));
  return {
    server,
    manager,
    port: server.address().port,
    close: () =>
      new Promise((r) => {
        clearInterval(sweeper);
        ws.close();
        server.close(r);
        server.closeAllConnections?.();
      }),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const here = dirname(fileURLToPath(import.meta.url));
  const { port } = await createServer({
    port: Number(process.env.PORT ?? 8081),
    sslCert: process.env.SSL_CERT,
    sslKey: process.env.SSL_KEY,
    distDir: process.env.DIST_DIR ?? join(here, '..', 'dist'),
  });
  console.log(`crazy-split-drive listening on ${process.env.SSL_CERT ? 'https' : 'http'}://0.0.0.0:${port}`);
}
