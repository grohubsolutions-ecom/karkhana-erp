# H336 — Payment Approvals

Added 6–7 Dec 2026.

## Why

`#TS7517` was sitting in Shopify as **Paid** when no money had been received.
Nothing had checked for a payment. The WhatsApp bot books an order with
`draftOrderCreate` + `draftOrderComplete`, and Shopify's default for
`draftOrderComplete` is "mark as paid", so every bot-booked COD order came out
Paid. Four were already wrong: `#TS7402`, `#LM20687`, `#TS7517`, `#LM20818`.

## The rule

An order becomes Paid automatically only when **PayFast** confirms a card
payment. Money that lands in a bank account or a wallet is the owner's to
confirm — no system marks it paid on a customer's word.

## What is in this change

| File | What |
| --- | --- |
| `app/online/payments/page.tsx` | the Payment Approvals page |
| `components/hubNav.ts` | the menu entry, under Finance |
| `lib/access.ts` | `/online/payments` needs `hub.payments.approve` |
| `supabase/H336_payment_approvals.sql` | table, triggers, permission |
| `supabase/H336_rollback.sql` | undo, keeping the claims history |
| `supabase/functions/payment-approve/index.ts` | the approve / reject function |

The SQL and the edge function are **already live** on the project. They are
here as the record. The SQL is safe to re-run.

## How it runs

1. Customer on WhatsApp: "payment kar di hai jazzcash se".
2. A claim is filed in `online_payment_claims`. Shopify is untouched and the
   order stays Cash on Delivery.
3. The owner gets the Hub bell and a phone push: "Payment to confirm — #TS7511".
4. Hub → Finance → Payment Approvals shows the claim with the screenshot.
5. **Approve** → `orderMarkAsPaid` in Shopify, order tagged `💰 Payment Approved`,
   customer told on WhatsApp. **Not received** → stays COD, customer told
   politely, so a payment that lands later can still be approved.

Every decision is stored with who made it and when.

`payment-approve` is the only code in the system that calls `orderMarkAsPaid`.
It takes either the signed-in Hub user holding `hub.payments.approve` (only
Super Administrator has it), or the `SYNC_KEY` used by the standalone page.

## Permission

`hub.payments.approve` is new, and deliberately not `hub.finance.manage`:
reading settlements is accounting, saying the money arrived is the owner's own
act. Without it the page is invisible and the address bar leads nowhere.

## Known gap

A customer who sends **only a screenshot with no words** is not caught by the
database trigger — matching a bare image to "payment" would create noise. The
bot's own `report_payment_claim` tool handles that with vision, and it is in
the separate `wa-meta` patch that still needs deploying. The copy of `wa-meta`
in this repo is older than what is live; it was not touched by this change.

## Still open

Bot-booked orders are still created as Paid, because `draftOrderComplete` has
not been changed yet. Until that is done, wrongly-Paid orders keep arriving.
