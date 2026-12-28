// POST /api/section  { id, version, key, action: 'regenerate' | 'edit' | 'confirm', instruction?, body?, token? }
import { AppError } from '../lib/errors.js';
import { handler, int, str } from '../lib/http.js';
import { SECTION_KEYS, type SectionKey } from '../lib/types.js';
import { confirmFigure, editSection, regenerateSection } from '../lib/workflow.js';

export default handler(['POST'], (ctx) => {
  const id = str(ctx.body, 'id', 64);
  const version = int(ctx.body, 'version');
  const key = str(ctx.body, 'key', 40) as SectionKey;
  if (!SECTION_KEYS.includes(key)) throw new AppError(400, 'input', 'Unknown section.', 'Reload the page.');
  switch (str(ctx.body, 'action', 20)) {
    case 'regenerate':
      return regenerateSection(ctx, id, version, key, str(ctx.body, 'instruction', 500));
    case 'edit':
      return editSection(ctx, id, version, key, str(ctx.body, 'body', 8000));
    case 'confirm':
      return confirmFigure(ctx, id, version, key, str(ctx.body, 'token', 100));
    default:
      throw new AppError(400, 'input', 'Unknown action.', 'Reload the page.');
  }
});
