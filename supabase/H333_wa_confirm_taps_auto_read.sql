-- H333 (30 Nov 2026; applied as migration h331_wa_confirm_taps_auto_read) — WhatsApp: a "Confirm Order" tap is read on arrival.
--
-- The owner: "jo confirm wo auto read ho jaye". A customer pressing the bot's
-- Confirm Order button needs nobody to answer it — the order is confirmed by
-- the bot — so it must not turn the chat green and sit in Unread.
--
-- What changes: online_wa_chat_touch() still moves the chat to the top and
-- shows "Confirm Order" as its last message, but does not add 1 to unread for
-- that tap. "Cancel Order" and every typed message, photo or voice note still
-- count — those want a person.
--
-- Backfill: chats already unread lose the confirm taps from their count. A chat
-- whose only unread messages were confirm taps goes to 0.
--
-- Hub tables only (online_wa_*). Reversible: re-run H330's definition of
-- online_wa_chat_touch().

create or replace function public.online_wa_chat_touch()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  preview text := coalesce(nullif(new.body, ''),
    case new.kind when 'image' then '📷 Photo' when 'audio' then '🎤 Voice message' when 'video' then '🎥 Video'
                  when 'document' then '📄 ' || coalesce(new.media_name, 'Document') when 'sticker' then 'Sticker'
                  when 'location' then '📍 Location' else '[' || new.kind || ']' end);
  -- H331: a confirm tap is read on arrival
  counts boolean := new.dir = 'in' and not (new.kind = 'button' and new.body = 'Confirm Order');
begin
  if new.kind = 'reaction' then return new; end if;
  insert into online_wa_chats as c (phone, store_code, last_text, last_dir, last_status, last_at, last_in_at, unread, order_id, order_name)
  values (new.phone, new.store_code, left(preview, 200), new.dir, new.status, new.at,
          case when new.dir = 'in' then new.at end,
          case when counts then 1 else 0 end, new.order_id, new.order_name)
  on conflict (phone) do update set
    -- A late-arriving older message must not replace the preview of a newer one.
    store_code  = case when new.at >= coalesce(c.last_at, '-infinity') then coalesce(excluded.store_code, c.store_code) else c.store_code end,
    last_text   = case when new.at >= coalesce(c.last_at, '-infinity') then excluded.last_text   else c.last_text end,
    last_dir    = case when new.at >= coalesce(c.last_at, '-infinity') then excluded.last_dir    else c.last_dir end,
    last_status = case when new.at >= coalesce(c.last_at, '-infinity') then excluded.last_status else c.last_status end,
    last_at     = greatest(new.at, coalesce(c.last_at, new.at)),
    last_in_at  = case when new.dir = 'in' then greatest(new.at, coalesce(c.last_in_at, new.at)) else c.last_in_at end,
    unread      = case when counts then c.unread + 1 else c.unread end,
    archived    = case when new.dir = 'in' then false else c.archived end,
    order_id    = case when new.at >= coalesce(c.last_at, '-infinity') then coalesce(excluded.order_id, c.order_id) else coalesce(c.order_id, excluded.order_id) end,
    order_name  = case when new.at >= coalesce(c.last_at, '-infinity') then coalesce(excluded.order_name, c.order_name) else coalesce(c.order_name, excluded.order_name) end;
  return new;
end $function$;

-- Backfill: take the confirm taps out of the counts already standing.
with ranked as (
  select c.phone, c.unread, m.kind, m.body,
         row_number() over (partition by c.phone order by m.at desc) rn
    from online_wa_chats c
    join online_wa_messages m on m.phone = c.phone and m.dir = 'in' and m.kind <> 'reaction'
   where c.unread > 0
), taps as (
  select phone, count(*) filter (where rn <= unread and kind = 'button' and body = 'Confirm Order') n
    from ranked group by phone
)
update online_wa_chats c set unread = greatest(c.unread - t.n, 0)
  from taps t where t.phone = c.phone and t.n > 0;
