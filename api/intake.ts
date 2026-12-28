// POST /api/intake  { id, version, intake: {field: value} } -> updates fields, refreshes copied sections, re-checks the rest
import { handler, int, str } from '../lib/http.js';
import { updateIntake } from '../lib/workflow.js';

export default handler(['POST'], (ctx) => updateIntake(ctx, str(ctx.body, 'id', 64), int(ctx.body, 'version')));
