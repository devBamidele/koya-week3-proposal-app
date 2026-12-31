// GET /api/pdf?id=[&revision=]  -> short-lived download link for the team   |   POST /api/pdf { id } -> rebuild a failed PDF
import { handler, str } from '../lib/http.js';
import { pdfLink, retryPdf } from '../lib/workflow.js';

export default handler(['GET', 'POST'], (ctx) =>
  ctx.req.method === 'GET' ? pdfLink(ctx, String(ctx.req.query.id ?? ''), ctx.req.query.revision ? Math.max(1, Math.min(999, Number.parseInt(String(ctx.req.query.revision), 10) || 1)) : undefined) : retryPdf(ctx, str(ctx.body, 'id', 64)),
);
