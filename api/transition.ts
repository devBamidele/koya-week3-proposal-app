// POST /api/transition  { id, version, action: 'submit' | 'approve' | 'request_changes' | 'revoke_link' | 'take_over', note?, seenHash? }
import { AppError } from '../lib/errors.js';
import { handler, int, str } from '../lib/http.js';
import { approve, requestChanges, revokeLink, submit, takeOver } from '../lib/workflow.js';

export default handler(['POST'], (ctx) => {
  const id = str(ctx.body, 'id', 64);
  const version = int(ctx.body, 'version');
  switch (str(ctx.body, 'action', 30)) {
    case 'submit':
      return submit(ctx, id, version);
    case 'approve':
      return approve(ctx, id, version, str(ctx.body, 'seenHash', 64));
    case 'request_changes':
      return requestChanges(ctx, id, version, str(ctx.body, 'note', 1000));
    case 'revoke_link':
      return revokeLink(ctx, id, version);
    case 'take_over':
      return takeOver(ctx, id, version);
    default:
      throw new AppError(400, 'input', 'Unknown action.', 'Reload the page.');
  }
});
