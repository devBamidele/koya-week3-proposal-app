// GET /api/client?t=TOKEN -> the approved proposal for the client. No sign-in: the long random token is the key.
// GET /api/client?id=ID   -> the same page as a preview for a signed-in team member (no token needed).
import { handler, requireUser } from '../lib/http.js';
import { clientPreview, clientView } from '../lib/workflow.js';

export default handler(['GET'], async (ctx) => {
  const id = String(ctx.req.query.id ?? '');
  if (id) {
    ctx.user = await requireUser(ctx.req);
    return clientPreview(ctx, id.slice(0, 64));
  }
  return clientView(String(ctx.req.query.t ?? ''));
}, { auth: false });
