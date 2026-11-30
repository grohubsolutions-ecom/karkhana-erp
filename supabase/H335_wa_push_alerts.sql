-- H335 (30 Nov 2026) — phone and desktop alerts for WhatsApp, and the bell.
--
-- The owner: "whenever a chat comes, a pop-up notification like WhatsApp
-- gives, with the name and the number — on the phone app and the desktop".
--
-- H290 (5 Oct) built most of web push — the subscriptions table, the service
-- worker, the "Ring my phone" button — but it was never switched on: no VAPID
-- keys, no send-push deployed, no trigger. This finishes it without anyone
-- handling keys by hand:
--
--   hub_push_config      one private row: the VAPID keys (send-push makes them
--                        on its first run and stores them here), a random
--                        shared secret, and send-push's address. RLS on, no
--                        policies, no grants — only the service role reads it.
--   hub_push_public_key  the PUBLIC key, for the browser to subscribe with.
--   hub_wa_push_targets  who should hear about a WhatsApp message: everyone
--                        holding hub.whatsapp.view (or super admin) who has
--                        turned alerts on, and whether they are portal-only.
--   trg_wa_push          every incoming customer message (not reactions, not
--                        the bot's Confirm Order taps) → send-push.
--   trg_hub_push_on_notify  the bell's notifications → send-push (what H290
--                        meant to attach).
--
-- Both triggers call send-push through pg_net, which is fire-and-forget: a
-- message is saved whether or not the push goes out, and any error inside the
-- trigger is swallowed so it can never stop a message from being stored.
--
-- Hub tables only. Rollback at the bottom.

create table if not exists public.hub_push_config (
  id          int primary key default 1 check (id = 1),
  public_key  text,
  private_key text,
  secret      text not null default replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
  fn_url      text not null default 'https://ozkhkhlwjblzgwmjbdde.supabase.co/functions/v1/send-push',
  updated_at  timestamptz not null default now()
);
alter table public.hub_push_config enable row level security;
revoke all on public.hub_push_config from anon, authenticated;
insert into public.hub_push_config (id) values (1) on conflict (id) do nothing;

create or replace function public.hub_push_public_key()
 returns text language sql stable security definer set search_path to 'public'
as $$ select public_key from hub_push_config where id = 1 $$;
revoke all on function public.hub_push_public_key() from public, anon;
grant execute on function public.hub_push_public_key() to authenticated;

/* Is the caller send-push? It proves itself with the shared secret. */
create or replace function public.hub_push_secret_ok(p text)
 returns boolean language sql stable security definer set search_path to 'public'
as $$ select coalesce(p, '') <> '' and p = (select secret from hub_push_config where id = 1) $$;
revoke all on function public.hub_push_secret_ok(text) from public, anon, authenticated;

create or replace function public.hub_wa_push_targets()
 returns table (user_id uuid, portal boolean)
 language sql stable security definer set search_path to 'public'
as $$
  with perms as (
    select u.id, coalesce(u.is_super_admin, false) sa, array_remove(array_agg(distinct p.code), null) codes
      from app_users u
      left join user_roles ur on ur.user_id = u.id
      left join role_permissions rp on rp.role_id = ur.role_id
      left join permissions p on p.id = rp.permission_id
     group by u.id, u.is_super_admin
  )
  select distinct s.user_id,
         (not pr.sa and not pr.codes && array[
           'hub.dashboard.view','hub.orders.view','hub.orders.manage','hub.logistics.view','hub.logistics.manage',
           'hub.finance.view','hub.finance.manage','hub.attendance.view','hub.attendance.manage',
           'hub.articles.view','hub.articles.manage','hub.calling.work','hub.calling.manage',
           'hub.daraz.view','hub.daraz.manage','hub.whatsapp.admin']) as portal
    from hub_push_subscriptions s
    join perms pr on pr.id = s.user_id
   where pr.sa or pr.codes && array['hub.whatsapp.view','hub.whatsapp.reply']
$$;
revoke all on function public.hub_wa_push_targets() from public, anon, authenticated;

/* Unread WhatsApp chats right now — for the number on the app icon. */
create or replace function public.hub_wa_unread_count()
 returns integer language sql stable security definer set search_path to 'public'
as $$ select count(*)::int from online_wa_chats where unread > 0 and not archived $$;
revoke all on function public.hub_wa_unread_count() from public, anon;
grant execute on function public.hub_wa_unread_count() to authenticated;

create or replace function public.hub_wa_push_on_message()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare c hub_push_config; v_name text;
begin
  if new.dir <> 'in' or new.kind = 'reaction' or (new.kind = 'button' and new.body = 'Confirm Order') then
    return new;
  end if;
  select * into c from hub_push_config where id = 1;
  if c.fn_url is null then return new; end if;
  select name into v_name from online_wa_chats where phone = new.phone;
  perform net.http_post(
    url := c.fn_url,
    body := jsonb_build_object('wa', jsonb_build_object(
      'phone', new.phone, 'name', v_name, 'store', new.store_code, 'kind', new.kind, 'body', new.body,
      'order', new.order_name)),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', c.secret),
    timeout_milliseconds := 8000);
  return new;
exception when others then
  return new;   -- an alert must never stop a message being saved
end $$;

drop trigger if exists trg_wa_push on public.online_wa_messages;
create trigger trg_wa_push after insert on public.online_wa_messages
  for each row execute function public.hub_wa_push_on_message();

create or replace function public.hub_push_on_notify()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare c hub_push_config;
begin
  select * into c from hub_push_config where id = 1;
  if c.fn_url is null then return new; end if;
  perform net.http_post(
    url := c.fn_url,
    body := jsonb_build_object('record', to_jsonb(new)),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', c.secret),
    timeout_milliseconds := 8000);
  return new;
exception when others then
  return new;
end $$;

drop trigger if exists trg_hub_push_on_notify on public.hub_notifications;
create trigger trg_hub_push_on_notify after insert on public.hub_notifications
  for each row execute function public.hub_push_on_notify();

/* ROLLBACK
drop trigger if exists trg_wa_push on public.online_wa_messages;
drop trigger if exists trg_hub_push_on_notify on public.hub_notifications;
drop function if exists public.hub_wa_push_on_message(), public.hub_push_on_notify(),
  public.hub_wa_push_targets(), public.hub_push_secret_ok(text), public.hub_push_public_key(), public.hub_wa_unread_count();
drop table if exists public.hub_push_config;
*/
