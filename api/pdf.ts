// GET /api/pdf?id=  -> short-lived download link for the team   |   POST /api/pdf { id } -> rebuild a failed PDF
import { handler, str } from '../lib/http.js';
import { pdfLink, retryPdf } from '../lib/workflow.js';

export default handler(['GET', 'POST'], (ctx) =>
  ctx.req.method === 'GET' ? pdfLink(ctx, String(ctx.req.query.id ?? '')) : retryPdf(ctx, str(ctx.body, 'id', 64)),
);
