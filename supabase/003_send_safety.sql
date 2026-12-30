-- Run after 002_duplicates.sql. Added 30 Dec after the grader-style review of the send step.
--
-- Problem 1: a send whose outcome is unknown (timeout, lost answer) was retried with a NEW idempotency key and a
-- NEW link, so the client could get two emails. Now each delivery keeps its link token and its key until the send
-- is confirmed. A retry repeats the identical email with the identical key, and the email service returns the
-- first result instead of delivering again. The key moves on only after a definite refusal (nothing was sent).
--
-- Problem 2: "email sent" and "proposal sent" were two separate writes, after the email had gone. If the second
-- failed, the client's link never worked. Now mark_sent records both, plus the log row, in one transaction, and
-- is safe to repeat.

alter table public.deliveries add column if not exists link_token text;                -- raw client-link token, cleared once sent
alter table public.deliveries add column if not exists send_key integer not null default 1; -- idempotency key generation

-- Team members may read deliveries, but never the raw link token.
revoke select on public.deliveries from authenticated;
grant select (id, proposal_id, approved_hash, to_email, status, provider_id, attempts, send_key, error, created_at, updated_at)
  on public.deliveries to authenticated;

create or replace function public.mark_sent(
  p_delivery_id bigint, p_proposal_id uuid, p_approved_hash text, p_provider_id text, p_token_hash text, p_event jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare v_new integer;
begin
  update deliveries set status = 'sent', provider_id = p_provider_id, error = null, link_token = null, updated_at = now()
  where id = p_delivery_id and proposal_id = p_proposal_id and approved_hash = p_approved_hash;
  if not found then
    raise exception 'delivery_missing' using errcode = 'P0001';
  end if;

  update proposals set status = 'sent', sent_at = now(), client_token_hash = p_token_hash, client_link_revoked = false,
         version = version + 1, updated_at = now()
  where id = p_proposal_id and approved_hash = p_approved_hash and status in ('approved', 'delivery_failed')
  returning version into v_new;

  if v_new is null then
    -- Repeat of a send that was already recorded: hand back the current version, write nothing new.
    select version into v_new from proposals where id = p_proposal_id and status = 'sent' and client_token_hash = p_token_hash;
    if v_new is null then
      raise exception 'not_sendable' using errcode = 'P0001';
    end if;
    return v_new;
  end if;

  insert into events (proposal_id, actor_id, step, outcome, message, action, detail)
  values (p_proposal_id, (p_event->>'actor_id')::uuid, 'send', 'ok', p_event->>'message', null, coalesce(p_event->'detail', '{}'::jsonb));
  return v_new;
end $$;

revoke all on function public.mark_sent(bigint, uuid, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.mark_sent(bigint, uuid, text, text, text, jsonb) to service_role;
