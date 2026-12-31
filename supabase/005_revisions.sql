-- Run after 004_owner_duplicates_rate.sql. Added 31 Dec: revising a proposal after it has been sent.
--
-- In real use a sent proposal often changes: the client negotiates the price, a typo is spotted, or it went to the
-- wrong address. A sent proposal is still never edited in place. "Revise" starts the next version of the same
-- proposal (same KT number), which goes through the checks and approval again. Meanwhile:
--   * every sent version is kept as a frozen copy (sent_versions), so the client keeps seeing exactly what was sent
--     until the next version is sent, and the team keeps a record of what each client was sent and when;
--   * every emailed link is kept (client_links, scrambled only), and every link that has not been withdrawn shows the
--     latest sent version, so a client never has two live versions with two prices;
--   * if the client email changes in a revision, sending it withdraws every earlier link (wrong-recipient case).

-- 1. The version being worked on (1 until the first revision).
alter table public.proposals add column if not exists revision integer not null default 1;

-- 2. Frozen copy of each sent version.
create table if not exists public.sent_versions (
  id              bigint generated always as identity primary key,
  proposal_id     uuid not null references public.proposals(id) on delete cascade,
  revision        integer not null,
  approved_hash   text not null,
  approved_by     uuid references public.profiles(user_id),
  approved_at     timestamptz,
  intake          jsonb not null,
  supporting      jsonb not null default '[]',
  generation_hash text,
  sections        jsonb not null,                 -- the six sections as sent: key, position, body, origin, flags, sources_used
  pdf_path        text,
  to_email        text not null,
  delivery_id     bigint references public.deliveries(id),
  sent_by         uuid references public.profiles(user_id),
  sent_at         timestamptz not null default now(),
  unique (proposal_id, revision)
);

-- 3. Every client link ever emailed. Only the sha256 of the token is stored, never the token.
create table if not exists public.client_links (
  id             bigint generated always as identity primary key,
  proposal_id    uuid not null references public.proposals(id) on delete cascade,
  token_hash     text not null unique,
  revision       integer not null,               -- the version this link was first emailed with
  to_email       text not null,
  created_at     timestamptz not null default now(),
  revoked_at     timestamptz,
  revoked_reason text check (revoked_reason in ('withdrawn', 'recipient_changed'))
);
create index if not exists client_links_proposal on public.client_links (proposal_id);

alter table public.sent_versions enable row level security;
alter table public.client_links  enable row level security;
drop policy if exists team_read on public.sent_versions;
create policy team_read on public.sent_versions for select to authenticated using (public.is_team_member());
drop policy if exists team_read on public.client_links;
create policy team_read on public.client_links  for select to authenticated using (public.is_team_member());
revoke all on public.sent_versions, public.client_links from anon, authenticated;
grant select on public.sent_versions to authenticated;
-- The team sees each link's status, never its scrambled token.
grant select (id, proposal_id, revision, to_email, created_at, revoked_at, revoked_reason) on public.client_links to authenticated;
grant all on public.sent_versions, public.client_links to service_role;

-- 4. Deliveries: one per (proposal, version, approved text). Version 3 may repeat version 1's text word for word
--    (for example a resend after a mistaken withdrawal), and must still be sent.
alter table public.deliveries add column if not exists revision integer not null default 1;
alter table public.deliveries drop constraint if exists deliveries_proposal_id_approved_hash_key;
alter table public.deliveries drop constraint if exists deliveries_proposal_revision_hash_key;
alter table public.deliveries add constraint deliveries_proposal_revision_hash_key unique (proposal_id, revision, approved_hash);
grant select (revision) on public.deliveries to authenticated;

-- 5. Discarding a revision restores the sent sections; the replaced text is kept in the section history.
alter table public.section_versions drop constraint if exists section_versions_replaced_by_check;
alter table public.section_versions add constraint section_versions_replaced_by_check
  check (replaced_by in ('regenerate', 'edit', 'intake_change', 'discard'));

-- 6. save_proposal also writes the version number.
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
    revision            = case when p_patch ? 'revision'            then (p_patch->>'revision')::integer       else revision end,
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

-- 7. mark_sent records, in one transaction: the delivery, the proposal, the frozen copy, the new link, any links
--    cut because the recipient changed, and the log row. Safe to repeat (a repeat writes nothing new).
drop function if exists public.mark_sent(bigint, uuid, text, text, text, jsonb);
create or replace function public.mark_sent(
  p_delivery_id bigint, p_proposal_id uuid, p_approved_hash text, p_provider_id text, p_token_hash text, p_event jsonb,
  p_revision integer, p_snapshot jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare v_new integer; v_prev_email text; v_cut integer := 0; v_msg text;
begin
  update deliveries set status = 'sent', provider_id = p_provider_id, error = null, link_token = null, updated_at = now()
  where id = p_delivery_id and proposal_id = p_proposal_id and approved_hash = p_approved_hash and revision = p_revision;
  if not found then
    raise exception 'delivery_missing' using errcode = 'P0001';
  end if;

  update proposals set status = 'sent', sent_at = now(), client_token_hash = p_token_hash, client_link_revoked = false,
         version = version + 1, updated_at = now()
  where id = p_proposal_id and approved_hash = p_approved_hash and revision = p_revision and status in ('approved', 'delivery_failed')
  returning version into v_new;

  if v_new is null then
    -- Repeat of a send that was already recorded: hand back the current version, write nothing new.
    select version into v_new from proposals
    where id = p_proposal_id and status = 'sent' and revision = p_revision and client_token_hash = p_token_hash;
    if v_new is null then
      raise exception 'not_sendable' using errcode = 'P0001';
    end if;
    return v_new;
  end if;

  -- A new recipient: every earlier link is cut, so the wrong person can no longer open the proposal.
  select to_email into v_prev_email from sent_versions
  where proposal_id = p_proposal_id and revision < p_revision order by revision desc limit 1;
  if v_prev_email is not null and lower(trim(v_prev_email)) <> lower(trim(p_snapshot->'intake'->>'client_email')) then
    update client_links set revoked_at = now(), revoked_reason = 'recipient_changed'
    where proposal_id = p_proposal_id and revoked_at is null;
    get diagnostics v_cut = row_count;
  end if;

  insert into sent_versions (proposal_id, revision, approved_hash, approved_by, approved_at, intake, supporting,
                             generation_hash, sections, pdf_path, to_email, delivery_id, sent_by, sent_at)
  values (p_proposal_id, p_revision, p_approved_hash, (p_snapshot->>'approved_by')::uuid, (p_snapshot->>'approved_at')::timestamptz,
          p_snapshot->'intake', coalesce(p_snapshot->'supporting', '[]'::jsonb), p_snapshot->>'generation_hash',
          p_snapshot->'sections', p_snapshot->>'pdf_path', p_snapshot->'intake'->>'client_email', p_delivery_id,
          (p_event->>'actor_id')::uuid, now());

  insert into client_links (proposal_id, token_hash, revision, to_email)
  values (p_proposal_id, p_token_hash, p_revision, p_snapshot->'intake'->>'client_email')
  on conflict (token_hash) do nothing;

  v_msg := p_event->>'message';
  if v_cut > 0 then
    v_msg := v_msg || ' The client email changed, so ' || v_cut || ' earlier link' || case when v_cut = 1 then ' was' else 's were' end || ' withdrawn.';
  elsif p_revision > 1 then
    v_msg := v_msg || ' Every link the client already has now shows it.';
  end if;
  insert into events (proposal_id, actor_id, step, outcome, message, action, detail)
  values (p_proposal_id, (p_event->>'actor_id')::uuid, 'send', 'ok', v_msg, null,
          coalesce(p_event->'detail', '{}'::jsonb) || jsonb_build_object('revision', p_revision, 'links_cut', v_cut));
  return v_new;
end $$;

revoke all on function public.mark_sent(bigint, uuid, text, text, text, jsonb, integer, jsonb) from public, anon, authenticated;
grant execute on function public.mark_sent(bigint, uuid, text, text, text, jsonb, integer, jsonb) to service_role;

-- 8. Withdraw: cut every live link and set the flag, in one step.
create or replace function public.revoke_links(p_id uuid, p_expected_version integer, p_event jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare v_new integer; v_cut integer;
begin
  update proposals set client_link_revoked = true, version = version + 1, updated_at = now()
  where id = p_id and version = p_expected_version
  returning version into v_new;
  if v_new is null then
    raise exception 'version_conflict' using errcode = 'P0001';
  end if;
  update client_links set revoked_at = now(), revoked_reason = 'withdrawn' where proposal_id = p_id and revoked_at is null;
  get diagnostics v_cut = row_count;
  insert into events (proposal_id, actor_id, step, outcome, message, action, detail)
  values (p_id, (p_event->>'actor_id')::uuid, 'revoke_link', 'ok', p_event->>'message', null, jsonb_build_object('links_cut', v_cut));
  return v_new;
end $$;
revoke all on function public.revoke_links(uuid, integer, jsonb) from public, anon, authenticated;
grant execute on function public.revoke_links(uuid, integer, jsonb) to service_role;

-- 9. Existing sent proposals become version 1, so their links keep working. A frozen copy is made only where the
--    current text still matches the approved text (content_hash = approved_hash); the others keep showing
--    "being updated", as they do today.
insert into public.sent_versions (proposal_id, revision, approved_hash, approved_by, approved_at, intake, supporting,
                                  generation_hash, sections, pdf_path, to_email, delivery_id, sent_by, sent_at)
select p.id, 1, p.approved_hash, p.approved_by, p.approved_at, p.intake, p.supporting, p.generation_hash,
       (select jsonb_agg(jsonb_build_object('key', s.key, 'position', s.position, 'body', s.body, 'origin', s.origin,
                                            'flags', s.flags, 'sources_used', s.sources_used) order by s.position)
        from public.proposal_sections s where s.proposal_id = p.id),
       p.pdf_path, p.intake->>'client_email',
       (select d.id from public.deliveries d where d.proposal_id = p.id and d.status = 'sent' order by d.updated_at desc limit 1),
       p.owner_id, p.sent_at
from public.proposals p
where p.status = 'sent' and p.sent_at is not null and p.approved_hash is not null and p.content_hash = p.approved_hash
on conflict (proposal_id, revision) do nothing;

insert into public.client_links (proposal_id, token_hash, revision, to_email, created_at, revoked_at, revoked_reason)
select p.id, p.client_token_hash, 1, p.intake->>'client_email', coalesce(p.sent_at, now()),
       case when p.client_link_revoked then now() end, case when p.client_link_revoked then 'withdrawn' end
from public.proposals p
where p.client_token_hash is not null
on conflict (token_hash) do nothing;
