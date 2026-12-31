// Local stand-in for Vercel's functions, so the app runs on this machine without linking to Vercel.
// Loads .env.local into the process (never prints it), serves /api/<name> from api/<name>.ts on port 3001.
// Vite (port 3000) forwards /api to it. Production uses Vercel itself; this file is never deployed.
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { appLog } from '../lib/applog.js';

// Supabase's library fails on Node 20 ("no native WebSocket"), which would show every request as
// "the sign-in service could not be reached". Stop at the start with the real reason instead.
const nodeMajor = Number(process.versions.node.split('.')[0]);
if (nodeMajor < 22) {
  console.error(`Node 22 or newer is needed (you have ${process.versions.node}). Run \`nvm use\` (or \`nvm install\`), then start again.`);
  process.exit(1);
}

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
  if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
}

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const name = url.pathname.replace(/^\/api\//, '').replace(/\/$/, '');
  const file = resolve('api', `${name}.ts`);
  if (!/^[a-z-]+$/.test(name) || !existsSync(file)) { res.statusCode = 404; res.end('{"error":{"message":"Not found"}}'); return; }
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks).toString('utf8');
  let body: unknown = undefined;
  if (raw) { try { body = JSON.parse(raw); } catch { body = raw; } }
  const vreq = Object.assign(req, { body, query: Object.fromEntries(url.searchParams) });
  const vres = Object.assign(res, {
    status(code: number) { res.statusCode = code; return vres; },
    json(data: unknown) { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)); return vres; },
    send(data: unknown) { res.end(typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data)); return vres; },
  });
  const started = Date.now();
  try {
    const mod = await import(pathToFileURL(file).href);
    await mod.default(vreq, vres);
  } catch (e) {
    console.error(`[api/${name}] crashed:`, e);
    appLog('error', 'crash', { route: `/api/${name}`, reason: String(e).slice(0, 300) });
    if (!res.headersSent) { res.statusCode = 500; res.end('{"error":{"message":"Server crashed"}}'); }
  }
  console.log(`${req.method} /api/${name} -> ${res.statusCode} (${Date.now() - started} ms)`);
  appLog(res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info', 'request', { method: req.method, route: `/api/${name}`, status: res.statusCode, ms: Date.now() - started });
}).listen(3001, () => { console.log('API on http://localhost:3001 (log file: logs/app.log)'); appLog('info', 'start', { api: 'http://localhost:3001' }); });
