#!/usr/bin/env node
// Kleiner Webserver für docs/: zum Ausprobieren und Testen am eigenen Rechner und im WLAN (Handy).
// Die App besteht aus ES-Modulen und läuft deshalb nicht per Doppelklick auf index.html (file://), sondern nur über http.
//
// Aufruf:  node tools/server.mjs [--port 8080] [--open]
//   --port <n>   gewünschter Port (ist er belegt, wird der nächste freie genommen)
//   --open       App im Standardbrowser öffnen
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const DOCS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.webp': 'image/webp', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8' };

const args = process.argv.slice(2);
const portAt = args.indexOf('--port');
const wanted = portAt >= 0 ? Number(args[portAt + 1]) || 8080 : 8080;
const open = args.includes('--open');

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
  let p;
  try { p = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { res.writeHead(400).end(); return; }
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(DOCS, p);
  if (file !== DOCS && !file.startsWith(DOCS + path.sep)) { res.writeHead(403).end(); return; } // nichts außerhalb von docs/ ausliefern
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('404 – nicht gefunden'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
});

let port = wanted;
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE' && port < wanted + 20) { port++; server.listen(port, '0.0.0.0'); return; }
  console.error('Der Webserver konnte nicht starten: ' + e.message);
  process.exit(1);
});
server.on('listening', () => {
  const url = `http://localhost:${port}/`;
  console.log('Sternkompass läuft.');
  console.log('  Am Rechner:  ' + url);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) console.log(`  Im WLAN:     http://${a.address}:${port}/   (Handy im selben Netz)`);
  }
  console.log('Beenden mit Strg+C.');
  if (open) {
    const cmd = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
    try { spawn(cmd[0], cmd[1], { stdio: 'ignore', detached: true }).unref(); } catch { /* dann eben von Hand öffnen */ }
  }
});
server.listen(port, '0.0.0.0');
