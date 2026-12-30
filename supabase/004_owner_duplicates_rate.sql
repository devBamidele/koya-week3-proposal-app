-- Run after 003_send_safety.sql. Added 30 Dec: the remaining should-fixes from the grader-style review.

-- 1. Ownership: save_proposal can change the owner (used only by "Take over", which logs who took over from whom).
create or replace function public.save_proposal(p_id uuid, p_expected_version integer, p_patch jsonb, p_sections jsonb, p_event jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare v_new integer; s jsonb; v_old record;
begin
  update proposals set
    status              = case when p_patch ? 'status'              then p_patch->>'status'                    else status end,
    owner_id            = case when p_patch ? 'owner_id'            then (p_patch->>'owner_id')::uuid          else owner_id end,
    intake              = case when p_patch ? 'intake'              then p_patch->'intake'                     else intake end,
    supporting          = case when p_patch ? 'supporting'          then p_patch->'supporting'                 else supporting end,
    generation_hash     = case when p_patch ? 'generation_hash'     then p_patch->>'generation_hash'           else generation_hash end,
    content_hash        = case when p_patch ? 'content_hash'        then p_patch->>'content_hash'              else content_hash end,
    approved_hash       = case when p_patch ? 'approved_hash'       then p_patch->>'approved_hash'             else approved_hash end,
    approved_by         = case when p_patch ? 'approved_by'         then (p_patch->>'approved_by')::uuid       else approved_by end,
    approved_at         = case when p_patch ? 'approved_at'         then (p_patch->>'approved_at')::timestamptz else approved_at end,
    review_note         = case when p_patch ? 'review_note'         then p_patch->>'review_note'               else review_note end,
    pdf_path            = case when p_patch ? 'pdf_path'            then p_patch->>'pdf_path'                  else pdf_path end,
    client_token_hash   = case when p_patch ? 'client_token_hash'   then p_patch->>'client_token_hash'         else client_token_hash end,
    client_link_revoked = case when p_patch ? 'client_link_revoked' then (p_patch->>'client_link_revoked')::boolean else client_link_revoked end,
    sent_at             = case when p_patch ? 'sent_at'             then (p_patch->>'sent_at')::timestamptz    else sent_at end,
    version    = version + 1,
    updated_at = now()
  where proposals.id = p_id and proposals.version = p_expected_version
  returning version into v_new;

  if v_new is null then
    raise exception 'version_conflict' using errcode = 'P0001';
  end if;

  for s in select * from jsonb_array_elements(coalesce(p_sections, '[]'::jsonb)) loop
    select body, origin into v_old from proposal_sections where proposal_id = p_id and key = s->>'key';
    if found and v_old.body is distinct from s->>'body' then
      insert into section_versions (proposal_id, key, body, origin, replaced_by)
      values (p_id, s->>'key', v_old.body, v_old.origin, coalesce(s->>'replaced_by', 'edit'));
    end if;
    insert into proposal_sections (proposal_id, key, position, body, origin, flags, sources_used, updated_at)
    values (p_id, s->>'key', (s->>'position')::smallint, s->>'body', s->>'origin',
            coalesce(s->'flags', '[]'::jsonb), coalesce(s->'sources_used', '[]'::jsonb), now())
    on conflict (proposal_id, key) do update set
      body = excluded.body, origin = excluded.origin, flags = excluded.flags,
      sources_used = excluded.sources_used, updated_at = now();
  end loop;

  if p_event is not null then
    insert into events (proposal_id, actor_id, step, outcome, message, action, detail)
    values (p_id, (p_event->>'actor_id')::uuid, p_event->>'step', coalesce(p_event->>'outcome', 'ok'),
            p_event->>'message', p_event->>'action', coalesce(p_event->'detail', '{}'::jsonb));
  end if;

  return v_new;
end $$;

-- 2. Duplicates enforced by the database, not only by a check in the app. One open (unsent) proposal per client
--    email + company, unless the salesperson chose "Create anyway" (duplicate_ok). Company is compared without
--    case or punctuation, so "Acme Ltd" and "acme ltd." are the same client.
alter table public.proposals add column if not exists duplicate_ok boolean not null default false;

-- Existing test data already has two such pairs: keep the oldest of each as the original, mark the rest as intended.
update public.proposals p set duplicate_ok = true
from (
  select id, row_number() over (partition by lower(trim(intake->>'client_email')), lower(regexp_replace(intake->>'company_name', '[^[:alnum:]]', '', 'g')) order by created_at) as n
  from public.proposals where status <> 'sent'
) d
where p.id = d.id and d.n > 1;

create unique index if not exists proposals_one_open_per_client on public.proposals (
  lower(trim(intake->>'client_email')),
  lower(regexp_replace(intake->>'company_name', '[^[:alnum:]]', '', 'g'))
) where status <> 'sent' and not duplicate_ok;

drop function if exists public.create_proposal(uuid, jsonb, jsonb, jsonb, uuid);
create or replace function public.create_proposal(p_owner uuid, p_intake jsonb, p_supporting jsonb, p_event jsonb, p_request_id uuid default null, p_allow_duplicate boolean default false)
returns table (id uuid, ref text, version integer, status text, duplicate boolean, conflict boolean)
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_ref text; v_version integer; v_status text;
  v_email text := lower(trim(p_intake->>'client_email'));
  v_company text := lower(regexp_replace(p_intake->>'company_name', '[^[:alnum:]]', '', 'g'));
begin
  -- Same form submission seen before (double-click, retry): hand back what it created.
  if p_request_id is not null then
    select p.id, p.ref, p.version, p.status into v_id, v_ref, v_version, v_status from proposals p where p.request_id = p_request_id;
    if v_id is not null then
      return query select v_id, v_ref, v_version, v_status, true, false;
      return;
    end if;
  end if;

  -- An open proposal for this client already exists: say which one, create nothing.
  if not p_allow_duplicate then
    select p.id, p.ref, p.version, p.status into v_id, v_ref, v_version, v_status from proposals p
    where p.status <> 'sent' and lower(trim(p.intake->>'client_email')) = v_email
      and lower(regexp_replace(p.intake->>'company_name', '[^[:alnum:]]', '', 'g')) = v_company
    order by p.created_at desc limit 1;
    if v_id is not null then
      return query select v_id, v_ref, v_version, v_status, false, true;
      return;
    end if;
  end if;

  begin
    insert into proposals (owner_id, intake, supporting, request_id, duplicate_ok)
    values (p_owner, p_intake, coalesce(p_supporting, '[]'::jsonb), p_request_id, p_allow_duplicate)
    returning proposals.id, proposals.ref into v_id, v_ref;
  exception when unique_violation then
    -- A request at the same moment won. Either it was this same submission (hand it back) ...
    if p_request_id is not null then
      select p.id, p.ref, p.version, p.status into v_id, v_ref, v_version, v_status from proposals p where p.request_id = p_request_id;
      if v_id is not null then
        return query select v_id, v_ref, v_version, v_status, true, false;
        return;
      end if;
    end if;
    -- ... or another tab created a proposal for the same client: point at it.
    select p.id, p.ref, p.version, p.status into v_id, v_ref, v_version, v_status from proposals p
    where p.status <> 'sent' and not p.duplicate_ok and lower(trim(p.intake->>'client_email')) = v_email
      and lower(regexp_replace(p.intake->>'company_name', '[^[:alnum:]]', '', 'g')) = v_company
    limit 1;
    return query select v_id, v_ref, v_version, v_status, false, true;
    return;
  end;

  insert into events (proposal_id, actor_id, step, outcome, message, action, detail)
  values (v_id, p_owner, 'create', 'ok', replace(p_event->>'message', '{ref}', v_ref), p_event->>'action', coalesce(p_event->'detail', '{}'::jsonb));

  return query select v_id, v_ref, 1, 'draft'::text, false, false;
end $$;

revoke all on function public.create_proposal(uuid, jsonb, jsonb, jsonb, uuid, boolean) from public, anon, authenticated;
grant execute on function public.create_proposal(uuid, jsonb, jsonb, jsonb, uuid, boolean) to service_role;

-- 3. The hourly Claude limit, counted before the call and under a per-person lock, so parallel requests can't
--    all slip past it. One row per Claude action (a full draft or one section), whatever retries happen inside.
create table if not exists public.claude_reservations (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles(user_id),
  proposal_id uuid references public.proposals(id) on delete set null,
  kind       text not null,
  created_at timestamptz not null default now()
);
create index if not exists claude_reservations_user_time on public.claude_reservations (user_id, created_at);
alter table public.claude_reservations enable row level security; -- no browser policy: server only
revoke all on public.claude_reservations from anon, authenticated;
grant all on public.claude_reservations to service_role;

create or replace function public.reserve_claude_call(p_user uuid, p_limit integer, p_proposal uuid, p_kind text)
returns table (allowed boolean, used integer)
language plpgsql security definer set search_path = public as $$
declare v_used integer;
begin
  perform pg_advisory_xact_lock(hashtext('claude:' || p_user::text)); -- one reservation at a time per person
  select count(*) into v_used from claude_reservations where user_id = p_user and created_at > now() - interval '1 hour';
  if v_used >= p_limit then
    return query select false, v_used;
    return;
  end if;
  insert into claude_reservations (user_id, proposal_id, kind) values (p_user, p_proposal, p_kind);
  return query select true, v_used + 1;
end $$;

revoke all on function public.reserve_claude_call(uuid, integer, uuid, text) from public, anon, authenticated;
grant execute on function public.reserve_claude_call(uuid, integer, uuid, text) to service_role;
