// POST /api/intake  { id, version, intake: {field: value} } -> updates fields, refreshes copied sections, re-checks the rest
// POST /api/intake  { id, version, supporting: { action: 'add', file: { name, dataBase64 } } | { action: 'remove', name } }
//   -> adds or removes one supporting document and re-checks every section (no Claude call)
import { AppError } from '../lib/errors.js';
import { handler, int, str } from '../lib/http.js';
import { changeSupporting, updateIntake } from '../lib/workflow.js';

export default handler(['POST'], (ctx) => {
  const id = str(ctx.body, 'id', 64);
  const version = int(ctx.body, 'version');
  const change = ctx.body.supporting as Record<string, unknown> | undefined;
  if (!change) return updateIntake(ctx, id, version);
  if (change.action === 'remove') return changeSupporting(ctx, id, version, { action: 'remove', name: str(change, 'name', 200) });
  if (change.action === 'add') {
    const file = (change.file ?? {}) as Record<string, unknown>;
    // ~4.4 MB of base64 is the most Vercel will accept in one request; the 3 MB file check runs after decoding.
    return changeSupporting(ctx, id, version, { action: 'add', file: { name: str(file, 'name', 200), dataBase64: str(file, 'dataBase64', 6_000_000) } });
  }
  throw new AppError(400, 'supporting', 'Unknown change to the supporting material.', 'Reload the page and try again.');
});
