// POST /api/send  { id, version } -> emails the approved proposal to the client, once
import { handler, int, str } from '../lib/http.js';
import { send } from '../lib/workflow.js';

export default handler(['POST'], (ctx) => {
  // The client link must point at this app. APP_URL is set in Vercel; locally it falls back to the request's host.
  const host = String(ctx.req.headers['x-forwarded-host'] ?? ctx.req.headers.host ?? 'localhost:3000');
  const appUrl = process.env.APP_URL || `${host.startsWith('localhost') ? 'http' : 'https'}://${host}`;
  return send(ctx, str(ctx.body, 'id', 64), int(ctx.body, 'version'), appUrl);
});
