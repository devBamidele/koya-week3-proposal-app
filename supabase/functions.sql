-- All-or-nothing saves. Run after schema.sql.
-- Only the server (service_role) can execute these; the browser cannot.

-- Create a proposal and log it, in one transaction.
create or replace function public.create_proposal(p_owner uuid, p_intake jsonb, p_supporting jsonb, p_event jsonb)
returns table (id uuid, ref text, version integer)
language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_ref text;
begin
  insert into proposals (owner_id, intake, supporting)
  values (p_owner, p_intake, coalesce(p_supporting, '[]'::jsonb))
  returning proposals.id, proposals.ref into v_id, v_ref;

  insert into events (proposal_id, actor_id, step, outcome, message, action, detail)
  values (v_id, p_owner, 'create', 'ok', replace(p_event->>'message', '{ref}', v_ref), p_event->>'action', coalesce(p_event->'detail', '{}'::jsonb));

  return query select v_id, v_ref, 1;
end $$;

-- Save changes to a proposal (fields, sections, and one log row) only if nobody else saved in between.
-- p_expected_version must equal the version the caller read; otherwise nothing is written ('version_conflict').
-- p_sections: [{key, position, body, origin, flags, sources_used, replaced_by}] - only the sections being changed.
create or replace function public.save_proposal(p_id uuid, p_expected_version integer, p_patch jsonb, p_sections jsonb, p_event jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare v_new integer; s jsonb; v_old record;
begin
  update proposals set
    status              = case when p_patch ? 'status'              then p_patch->>'status'                    else status end,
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

revoke all on function public.create_proposal(uuid, jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.save_proposal(uuid, integer, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.create_proposal(uuid, jsonb, jsonb, jsonb) to service_role;
grant execute on function public.save_proposal(uuid, integer, jsonb, jsonb, jsonb) to service_role;
