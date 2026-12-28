// POST /api/proposals  { intake, notes, files: [{name, dataBase64}] } -> creates a draft (no Claude call yet)
import { handler } from '../lib/http.js';
import { createProposal } from '../lib/workflow.js';

export default handler(['POST'], (ctx) => createProposal(ctx));
