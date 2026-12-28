-- Run after schema.sql and functions.sql. Applied 28 Dec after the Week 2 retro ("add duplicate checks on the data too").
-- Duplicate guard: one proposal per form submission. A double-click, a retried request or two tabs
-- sending the same form carry the same request_id, and get the first proposal back instead of a second one.
alter table public.proposals add column if not exists request_id uuid;
create unique index if not exists proposals_request_id_key on public.proposals (request_id) where request_id is not null;
-- Fast lookup for "an open proposal for this client already exists".
create index if not exists proposals_client_open_idx on public.proposals (lower(intake->>'client_email'), lower(intake->>'company_name')) where status <> 'sent';

drop function if exists public.create_proposal(uuid, jsonb, jsonb, jsonb);
create or replace function public.create_proposal(p_owner uuid, p_intake jsonb, p_supporting jsonb, p_event jsonb, p_request_id uuid default null)
returns table (id uuid, ref text, version integer, duplicate boolean)
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_ref text; v_version integer;
begin
  insert into proposals (owner_id, intake, supporting, request_id)
  values (p_owner, p_intake, coalesce(p_supporting, '[]'::jsonb), p_request_id)
  on conflict (request_id) where request_id is not null do nothing
  returning proposals.id, proposals.ref into v_id, v_ref;

  if v_id is null then
    -- Same request seen before: hand back the proposal it created, write nothing new.
    select p.id, p.ref, p.version into v_id, v_ref, v_version from proposals p where p.request_id = p_request_id;
    return query select v_id, v_ref, v_version, true;
    return;
  end if;

  insert into events (proposal_id, actor_id, step, outcome, message, action, detail)
  values (v_id, p_owner, 'create', 'ok', replace(p_event->>'message', '{ref}', v_ref), p_event->>'action', coalesce(p_event->'detail', '{}'::jsonb));

  return query select v_id, v_ref, 1, false;
end $$;

revoke all on function public.create_proposal(uuid, jsonb, jsonb, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.create_proposal(uuid, jsonb, jsonb, jsonb, uuid) to service_role;
