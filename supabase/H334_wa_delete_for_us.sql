-- H334 (30 Nov 2026; applied as migration h332_wa_delete_for_us) — WhatsApp: delete a message / clear a chat, "for us".
--
-- Meta's WhatsApp Cloud API has no "delete for everyone": once a message is
-- on the customer's phone it stays there. So delete here means the message
-- is hidden from the Hub inbox for every staff member. The row is kept
-- (hidden_at / hidden_by) — a customer dispute can still be checked in SQL.
--
-- hub_wa_hide_message(id)  — one message (needs hub.whatsapp.reply)
-- hub_wa_clear_chat(phone) — every message up to now in that chat
-- Hub tables only. Reversible: update online_wa_messages set hidden_at = null.

alter table public.online_wa_messages
  add column if not exists hidden_at timestamptz,
  add column if not exists hidden_by uuid;

create index if not exists online_wa_messages_phone_visible_idx
  on public.online_wa_messages (phone, at desc) where hidden_at is null;

create or replace function public.hub_wa_hide_message(p_id bigint)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if not has_permission('hub.whatsapp.reply') then raise exception 'not allowed'; end if;
  update online_wa_messages set hidden_at = now(), hidden_by = auth.uid()
   where id = p_id and hidden_at is null;
end $function$;

create or replace function public.hub_wa_clear_chat(p_phone text)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare n integer;
begin
  if not has_permission('hub.whatsapp.reply') then raise exception 'not allowed'; end if;
  update online_wa_messages set hidden_at = now(), hidden_by = auth.uid()
   where phone = p_phone and hidden_at is null;
  get diagnostics n = row_count;
  update online_wa_chats set unread = 0, last_text = null where phone = p_phone;
  return n;
end $function$;

revoke all on function public.hub_wa_hide_message(bigint) from public, anon;
revoke all on function public.hub_wa_clear_chat(text) from public, anon;
grant execute on function public.hub_wa_hide_message(bigint) to authenticated;
grant execute on function public.hub_wa_clear_chat(text) to authenticated;
