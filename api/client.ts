// GET /api/client?t=TOKEN -> the approved proposal for the client. No sign-in: the long random token is the key.
import { handler } from '../lib/http.js';
import { clientView } from '../lib/workflow.js';

export default handler(['GET'], (ctx) => clientView(String(ctx.req.query.t ?? '')), { auth: false });
