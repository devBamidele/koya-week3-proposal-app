# Koya Talent proposal app

Turns a salesperson's call notes into a checked, approved proposal, then emails the client one private link to it.

- **Live app:** https://koya-week3-proposal-app.vercel.app (sign-ins for a salesperson and an approver are shared privately)
- **Health check:** https://koya-week3-proposal-app.vercel.app/api/health
- **Stack:** React + Vite (`src/`), serverless functions (`api/`, shared logic in `lib/`), Supabase (database, sign-in, file storage), Claude Sonnet 5.6, Resend for email.

## Run it locally

### 1. Requirements

- Node 22 or newer (`node -v`). Node 20 fails with "no native WebSocket".
- A free [Supabase](https://supabase.com) project, an [Anthropic API key](https://console.anthropic.com), and a [Resend](https://resend.com) API key.

### 2. Install

```bash
npm install
cp .env.example .env.local
```

### 3. Fill in `.env.local`

| Setting | Where to find it |
| --- | --- |
| `VITE_SUPABASE_URL`, `SUPABASE_URL` | Supabase → Project Settings → API → Project URL (the same value twice) |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase → API keys → publishable key (safe in the browser) |
| `SUPABASE_SECRET_KEY` | Supabase → API keys → secret key (server only) |
| `ANTHROPIC_API_KEY` | Anthropic Console → API keys |
| `RESEND_API_KEY` | Resend → API keys. Without a verified domain, Resend only delivers to `delivered@resend.dev` and your own address |
| `APP_URL` | `http://localhost:3000` (used in the client link inside the email) |
| `CRON_SECRET` | Any long random text (32+ characters), e.g. `openssl rand -hex 32` |

Optional: `EMAIL_FROM` (defaults to Resend's test sender), `CLAUDE_MODEL` (defaults to `claude-sonnet-5-6`), `CLAUDE_EFFORT` (defaults to `medium`), `ALLOW_FAULTS=1` (failure drills only; leave unset).

`.env.local` is ignored by git. Never commit it.

### 4. Set up the database

In Supabase → SQL Editor, run these files from `supabase/` **in this order**:

1. `schema.sql` (tables, row-level security, the private `proposals` file bucket)
2. `functions.sql`
3. `002_duplicates.sql`, `003_send_safety.sql`, `004_owner_duplicates_rate.sql`, `005_revisions.sql`, `006_live_updates.sql`

### 5. Create the two test users

1. Supabase → Authentication → Users → **Add user**: create one salesperson and one approver, each with an email and a password you choose. Tick "Auto confirm".
2. In the SQL Editor, give them their roles (use the emails you just chose):

```sql
insert into public.profiles (user_id, full_name, email, role)
select id, 'Sam Okafor', email, 'sales' from auth.users where email = 'sam@example.com';
insert into public.profiles (user_id, full_name, email, role)
select id, 'Jo Adeyemi', email, 'approver' from auth.users where email = 'jo@example.com';
```

A signed-in user without a profile row can't do anything, so there is no public sign-up.

### 6. Start it

Two terminals:

```bash
npm run dev:api   # the server functions on http://localhost:3001; writes logs/app.log
npm run dev       # the app on http://localhost:3000
```

Open http://localhost:3000. Sign in as the salesperson in one window and the approver in a private window.

If `npm run dev:api` stops with "Node 22 or newer is needed", run `nvm use` in that terminal (it reads `.nvmrc`) and start it again.

**A normal run:** New proposal → fill the form (or paste `docs/submission/sample-input/brightwater-intake.txt` and attach `brightwater-call-notes.txt`) → Draft with Claude → confirm or fix any open items → Send for approval. As the approver: open the PDF → Approve. As the salesperson: Send to client, using `delivered@resend.dev` as the client email.

**A failed run:** use a client email such as `someone@example.com`. Resend refuses it, and the app says "The client has not been emailed" with the next step.

### 7. Tests

```bash
npm test          # 109 unit tests, no keys needed
npm run typecheck
```

## Logs

| Where | What |
| --- | --- |
| `logs/app.log` (local runs) | One line per request, per activity-log entry and per failure: time, level (INFO / WARN / ERROR), what happened, and the next step for failures. Email addresses are hidden; keys, form text and Claude's drafts are never written. |
| Each proposal's **Activity** panel (in the app) | The same entries, with who did what and when. Stored in the `events` table. |
| `docs/sample-logs/` | `normal-run.log` (create → draft → approve → send; a second send is a no-op) and `failed-run.log` (approval blocked until open items are confirmed; then Resend refuses an `example.com` address). Both are from real local runs on 31 December 2026. |

Set `APP_LOG=off` to stop the file, or `APP_LOG_FILE=path` to write elsewhere. The file is not written on Vercel, where production logs are the Activity panel and Vercel's own logs.

## Deploying

Pushing to `main` deploys to Vercel. The same settings as `.env.local` go in Vercel → Settings → Environment Variables. `vercel.json` runs the daily check (`/api/sweep`) at 06:00 UTC. `.github/workflows/uptime.yml` checks `/api/health` from outside and emails an alert if it fails.

## More

- `docs/submission/one-pager.pdf`: what it does, thresholds and why, and what to do when something goes wrong.
- `NOTES.md`: build decisions, live test results and lessons.
- `docs/model-trial/`: how the Claude model and effort level were chosen.
