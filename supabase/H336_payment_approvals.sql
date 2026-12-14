/* ===========================================================================
   H336 — PAYMENT APPROVALS                                    6–7 Dec 2026
   ---------------------------------------------------------------------------
   Already applied to the live project. Kept here as the record. Safe to re-run.

   WHY. On 6 Dec the owner found #TS7517 sitting in Shopify as Paid when no
   money had been received. Nothing had checked for a payment: the WhatsApp
   bot books an order with draftOrderCreate + draftOrderComplete, and Shopify's
   default for draftOrderComplete is "mark as paid". Four bot orders were
   already wrong (#TS7402, #LM20687, #TS7517, #LM20818).

   THE RULE THE OWNER SET. An order becomes Paid automatically only when
   PayFast confirms a card payment. Money that lands in a bank account or a
   wallet is his to confirm — no system may mark it paid on a customer's word.

   WHAT THIS BUILDS.
     online_payment_claims   a customer's claim that they already paid
     ..._catch               files a claim when a customer says so on WhatsApp
     ..._notify              raises the Hub bell + phone push for the owner
     hub.payments.approve    the permission that opens the approvals page
   The approval itself lives in the payment-approve edge function, which is
   the only code in the system that calls Shopify's orderMarkAsPaid.
=========================================================================== */

/* ── the claims ─────────────────────────────────────────────────────────── */
create table if not exists public.online_payment_claims (
  id bigserial primary key,
  store_code text not null,
  order_number text,
  shopify_order_id bigint,
  phone text not null,
  customer_name text,
  amount numeric(12,2),
  method text,
  claimed_ref text,
  customer_note text,
  proof_path text,
  proof_wamid text,
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  decided_by text,
  decided_at timestamptz,
  decided_note text,
  marked_paid boolean not null default false,
  shopify_error text,
  created_at timestamptz not null default now()
);

/* one open claim per order: a customer repeating himself does not become a
   second thing for the owner to decide */
create unique index if not exists online_payment_claims_one_pending
  on public.online_payment_claims (shopify_order_id)
  where status = 'pending' and shopify_order_id is not null;

create index if not exists online_payment_claims_status_idx
  on public.online_payment_claims (status, created_at desc);
create index if not exists online_payment_claims_phone_idx
  on public.online_payment_claims (phone, created_at desc);

alter table public.online_payment_claims enable row level security;
drop policy if exists payment_claims_read on public.online_payment_claims;
create policy payment_claims_read on public.online_payment_claims
  for select to authenticated using (true);

comment on table public.online_payment_claims is
  'Customer payment claims raised from WhatsApp. The bot NEVER marks an order paid in Shopify; it only files a claim here. Only an explicit approval (payment-approve edge function) marks the order paid.';

/* ── who may say "this money arrived" ───────────────────────────────────── */
insert into permissions (code, module, description)
values ('hub.payments.approve', 'hub', 'Confirm a customer payment and mark the order paid in Shopify')
on conflict (code) do nothing;

/* Its own permission, not hub.finance.manage: reading settlements is
   accounting, saying the money arrived is the owner's own act. */
insert into role_permissions (role_id, permission_id)
select r.id, p.id from roles r, permissions p
 where r.name = 'Super Administrator' and p.code = 'hub.payments.approve'
on conflict do nothing;

/* ── the bell and the phone push ────────────────────────────────────────── */
create or replace function public.online_payment_claim_notify()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  insert into hub_notifications (user_id, kind, title, body)
  select ur.user_id,
         'payment_claim',
         'Payment to confirm — ' || coalesce(new.order_number, new.store_code),
         coalesce(nullif(new.customer_name, ''), new.phone)
           || ' says they paid Rs ' || coalesce(to_char(new.amount, 'FM999999999'), '?')
           || case when new.proof_path is not null then ' (screenshot attached)' else '' end
           || case when nullif(new.claimed_ref, '') is not null then ', ref ' || new.claimed_ref else '' end
           || '. Nothing is marked paid until you approve it.'
    from user_roles ur
    join roles r on r.id = ur.role_id
   where r.name in ('Super Administrator', 'Administrator');
  return new;
end;
$$;

drop trigger if exists online_payment_claims_notify on public.online_payment_claims;
create trigger online_payment_claims_notify
after insert on public.online_payment_claims
for each row when (new.status = 'pending')
execute function public.online_payment_claim_notify();

/* ── catching the claim on WhatsApp ─────────────────────────────────────── */
/* The first version matched the word "payment" on its own, so a question
   ("you offer open parcel before payment?") became a claim. A claim now needs
   a money word AND a done signal, and any question is ignored.

   Known gap: a screenshot with no words is not caught, because matching a bare
   image to "payment" would create noise. The bot's own report_payment_claim
   tool handles that case with vision. */
create or replace function public.online_payment_claim_catch()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  txt   text;
  ord   record;
  shot  record;
begin
  if new.dir <> 'in' then return new; end if;
  txt := lower(coalesce(new.body, ''));
  if txt = '' then return new; end if;

  -- a question is never a claim
  if txt like '%?%' then return new; end if;
  if txt ~ '(kya|kia|kaise|kese|kaisy|kahan|kidhar|kab |kyun|kyu |how |what |where |when |which |do you|does (it|he)|can i|could i|should i|offer|account (no|number|detail)|number (bhej|send|de)|bata(o|ye|yen)|pooch)' then
    return new;
  end if;
  -- plans, not payments
  if txt ~ '(cash on delivery|cod hi|cod rakh|cod kar|karunga|karun ga|kar dun ga|kardunga|karoon|will pay|pay on delivery|delivery pe|delivery par)' then
    return new;
  end if;
  -- must mention money or a payment rail
  if not txt ~ '(paid|payment|payed|jazz ?cash|easy ?paisa|sadapay|nayapay|raast|ibft|transfer|transaction|trx|receipt|slip|screen ?shot|paisay|paise|paisa|rakam)' then
    return new;
  end if;
  -- and must say it is already done
  if not txt ~ '(paid|payed|kar d(i|ee|iya)|kr d(i|ee|iya)|bhej d(i|ee|iya)|bhej di|bheji|bhej raha|bhej rha|ho ga(yi|ya|i)|hogai|hogaya|sent|send kar|done|transfer ho|transfer kar d|kardi|kardiya)' then
    return new;
  end if;

  -- the customer's newest order that is not cancelled and not already paid
  select o.store_code, o.order_number, o.shopify_order_id, o.customer_name, o.amount
    into ord
    from online_orders o
   where right(regexp_replace(coalesce(o.phone_e164, o.phone, ''), '\D', '', 'g'), 10)
       = right(regexp_replace(new.phone, '\D', '', 'g'), 10)
     and o.cancelled_at is null
     and coalesce(upper(o.financial_status), 'PENDING') <> 'PAID'
   order by o.shopify_created_at desc nulls last
   limit 1;
  if ord.shopify_order_id is null then return new; end if;

  -- a screenshot or receipt from the last 6 hours, if there is one
  select m.media_path, m.wa_id into shot
    from online_wa_messages m
   where m.phone = new.phone and m.dir = 'in'
     and m.kind in ('image', 'document') and m.media_path is not null
     and m.at >= now() - interval '6 hours'
   order by m.at desc limit 1;

  insert into online_payment_claims (
    store_code, order_number, shopify_order_id, phone, customer_name, amount,
    method, customer_note, proof_path, proof_wamid)
  values (
    coalesce(new.store_code, ord.store_code), ord.order_number, ord.shopify_order_id,
    new.phone, ord.customer_name, ord.amount,
    case
      when txt ~ 'jazz ?cash'  then 'JazzCash'
      when txt ~ 'easy ?paisa' then 'Easypaisa'
      when txt ~ 'sadapay'     then 'SadaPay'
      when txt ~ 'nayapay'     then 'NayaPay'
      when txt ~ '(raast|ibft|bank|transfer)' then 'bank transfer'
      else 'unknown'
    end,
    left(new.body, 500), shot.media_path, shot.wa_id)
  on conflict do nothing;

  return new;
exception when others then
  return new;   -- a claim must never break the WhatsApp inbox
end;
$$;

drop trigger if exists online_wa_payment_claim on public.online_wa_messages;
create trigger online_wa_payment_claim
after insert on public.online_wa_messages
for each row execute function public.online_payment_claim_catch();
