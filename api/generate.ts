// POST /api/generate  { id, version } -> Claude drafts the four written sections; code copies timeline and pricing
import { handler, int, str } from '../lib/http.js';
import { generateDraft } from '../lib/workflow.js';

export default handler(['POST'], (ctx) => generateDraft(ctx, str(ctx.body, 'id', 64), int(ctx.body, 'version')));
