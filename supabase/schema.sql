-- Koya Talent proposal app: database schema
-- Run once in the Supabase SQL editor (or via the Supabase MCP) on a new project.
--
-- Design rules
--   * The browser only READS, and only when signed in with a profile row (team member).
--   * Every WRITE goes through the server functions in /api using the secret key,
--     so the proposal lifecycle (draft -> in_review -> approved -> sent) is enforced in one place.
--   * Every action and every failure is a row in `events` (the audit log).

-- 1. Team members and roles --------------------------------------------------
-- Accounts are created by the admin in Supabase Auth (public sign-ups switched off).
-- A login without a profile row sees nothing.
create table if not exists public.profiles (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  full_name  text not null,
  email      text not null,
  role       text not null check (role in ('sales', 'approver')),
  created_at timestamptz not null default now()
);

-- 2. Proposals ----------------------------------------------------------------
create sequence if not exists public.proposal_ref_seq start 1;

create table if not exists public.proposals (
  id               uuid primary key default gen_random_uuid(),
  ref              text not null unique
                     default ('KT-' || lpad(nextval('public.proposal_ref_seq')::text, 4, '0')),
  status           text not null default 'draft'
                     check (status in ('draft', 'in_review', 'changes_requested', 'approved', 'sent', 'delivery_failed')),
  owner_id         uuid not null references public.profiles(user_id),
  intake           jsonb not null,               -- the form fields, exactly as entered
  supporting       jsonb not null default '[]',  -- [{name, kind, chars, words, truncated, text}], text capped in code
  generation_hash  text,                         -- fingerprint of what Claude last received (reuse unchanged input)
  content_hash     text,                         -- fingerprint of the current proposal text
  approved_hash    text,                         -- content_hash at the moment of approval
  approved_by      uuid references public.profiles(user_id),
  approved_at      timestamptz,
  review_note      text,                         -- approver's note when changes are requested
  pdf_path         text,                         -- storage path of the approved PDF
  client_token_hash text,                        -- sha256 of the client link token (the token itself is never stored)
  client_link_revoked boolean not null default false,
  sent_at          timestamptz,
  version          integer not null default 1,   -- optimistic lock: every write must name the version it read
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- 3. Sections (six per proposal) ---------------------------------------------
create table if not exists public.proposal_sections (
  proposal_id  uuid not null references public.proposals(id) on delete cascade,
  key          text not null check (key in ('introduction', 'proposed_solution', 'deliverables', 'timeline', 'pricing', 'next_steps')),
  position     smallint not null,
  body         text not null,
  origin       text not null check (origin in ('claude', 'copied', 'edited')),
  flags        jsonb not null default '[]',      -- [{kind, text, blocking, confirmed}] from the code checks
  sources_used jsonb not null default '[]',      -- supporting files Claude says it drew on (checked in code)
  updated_at   timestamptz not null default now(),
  primary key (proposal_id, key)
);

-- Earlier versions of a section, kept whenever it is regenerated or edited.
create table if not exists public.section_versions (
  id          bigint generated always as identity primary key,
  proposal_id uuid not null references public.proposals(id) on delete cascade,
  key         text not null,
  body        text not null,
  origin      text not null,
  replaced_by text not null check (replaced_by in ('regenerate', 'edit', 'intake_change')),
  created_at  timestamptz not null default now()
);

-- 4. The log ------------------------------------------------------------------
create table if not exists public.events (
  id          bigint generated always as identity primary key,
  proposal_id uuid references public.proposals(id) on delete cascade,
  actor_id    uuid references public.profiles(user_id),
  step        text not null,   -- create, generate, regenerate, edit, submit, approve, request_changes, pdf, send, revoke_link, client_view
  outcome     text not null check (outcome in ('ok', 'failed', 'blocked', 'reused')),
  message     text not null,   -- plain English: what happened
  action      text,            -- plain English: what to do next (failures and blocks)
  detail      jsonb not null default '{}',
  created_at  timestamptz not null default now()
);
create index if not exists events_proposal_idx on public.events (proposal_id, created_at desc);

-- 5. Claude calls (cost, rate limit, model trial evidence) -------------------
create table if not exists public.generations (
  id            bigint generated always as identity primary key,
  proposal_id   uuid references public.proposals(id) on delete set null,
  user_id       uuid references public.profiles(user_id),
  kind          text not null check (kind in ('full', 'section', 'trial')),
  section_key   text,
  model         text not null,
  effort        text not null,
  prompt_version text not null,
  ok            boolean not null,
  stop_reason   text,
  error         text,
  input_tokens  integer,
  output_tokens integer,
  ms            integer,
  created_at    timestamptz not null default now()
);
create index if not exists generations_user_idx on public.generations (user_id, created_at desc);

-- 6. Deliveries: one row per approved version, so a client is never emailed twice --
create table if not exists public.deliveries (
  id            bigint generated always as identity primary key,
  proposal_id   uuid not null references public.proposals(id) on delete cascade,
  approved_hash text not null,
  to_email      text not null,
  status        text not null check (status in ('sending', 'sent', 'failed')),
  provider_id   text,
  attempts      integer not null default 1,
  error         text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (proposal_id, approved_hash)
);

-- 7. Read access for signed-in team members only -----------------------------
create or replace function public.is_team_member()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where user_id = auth.uid());
$$;
revoke all on function public.is_team_member() from public;
grant execute on function public.is_team_member() to authenticated;

alter table public.profiles          enable row level security;
alter table public.proposals         enable row level security;
alter table public.proposal_sections enable row level security;
alter table public.section_versions  enable row level security;
alter table public.events            enable row level security;
alter table public.generations       enable row level security;
alter table public.deliveries        enable row level security;

drop policy if exists team_read on public.profiles;
create policy team_read on public.profiles          for select to authenticated using (public.is_team_member());
drop policy if exists team_read on public.proposals;
create policy team_read on public.proposals         for select to authenticated using (public.is_team_member());
drop policy if exists team_read on public.proposal_sections;
create policy team_read on public.proposal_sections for select to authenticated using (public.is_team_member());
drop policy if exists team_read on public.section_versions;
create policy team_read on public.section_versions  for select to authenticated using (public.is_team_member());
drop policy if exists team_read on public.events;
create policy team_read on public.events            for select to authenticated using (public.is_team_member());
drop policy if exists team_read on public.deliveries;
create policy team_read on public.deliveries        for select to authenticated using (public.is_team_member());
-- generations: no browser policy (server only).

-- Grants. Browser roles get SELECT only; anon gets nothing.
-- Newer Supabase projects do not grant service_role on new tables automatically (Week 2 lesson).
revoke all on all tables in schema public from anon, authenticated;
grant select on public.profiles, public.proposals, public.proposal_sections,
               public.section_versions, public.events, public.deliveries to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;

-- 8. Private storage for approved PDFs (served only through short-lived signed links)
insert into storage.buckets (id, name, public)
values ('proposals', 'proposals', false)
on conflict (id) do nothing;
