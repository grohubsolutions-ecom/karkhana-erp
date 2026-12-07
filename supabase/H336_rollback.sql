/* H336 rollback — removes the payment approval flow.
   The claims table is kept: it is the record of who approved what money.
   Drop it by hand only if you are sure you want that history gone. */

drop trigger if exists online_wa_payment_claim on public.online_wa_messages;
drop function if exists public.online_payment_claim_catch();

drop trigger if exists online_payment_claims_notify on public.online_payment_claims;
drop function if exists public.online_payment_claim_notify();

delete from role_permissions
 where permission_id = (select id from permissions where code = 'hub.payments.approve');
delete from permissions where code = 'hub.payments.approve';

-- drop table public.online_payment_claims;   -- deliberately left commented
