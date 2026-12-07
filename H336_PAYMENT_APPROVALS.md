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

---

# H337 — Bot orders are COD again, and screenshots are caught

Added 7 Dec 2026, in `supabase/functions/wa-meta/index.ts`.

## 1. Orders are no longer created as Paid

`draftOrderComplete` marks an order paid. That is its default, and the
`paymentPending` argument it used to take no longer exists in the Admin API.
So every order the bot booked arrived Paid by "manual" payment with no money
received.

The bot now uses `orderCreate` with `financialStatus: PENDING` and a pending
Cash on Delivery transaction — exactly the shape an order from the website
has (`gateway: "Cash on Delivery (COD)"`, transaction `SALE` / `PENDING`).

The old draft path is kept for one case only: an app that cannot create orders
at all, because it lacks `write_orders` on an offline token. Only a refusal of
the mutation falls through to it — any other failure returns an error instead,
because a failure after the order was created would otherwise book a second
one. An order made that way is tagged **`⚠️ Paid in error - COD`** and the
event row says so, so a wrong one is easy to find.

Side effect, and it is the correct behaviour: bot orders now get the normal
WhatsApp confirmation template. They were being skipped as "prepaid" only
because they were wrongly Paid.

## 2. A screenshot with no words now files a claim

New bot tool `report_payment_claim`, plus a PAYMENTS rule in the bot's
instructions: it may never say "payment received", "payment confirmed" or
"order paid". It files the claim and tells the customer it is being confirmed.

This covers what the database trigger cannot — a customer who sends only a
receipt image and types nothing.

## Deploying it

`.github/workflows/deploy-function.yml` — Actions tab → **Deploy an edge
function** → Run workflow → pick `wa-meta`.

Needs one repository secret, once:
`SUPABASE_ACCESS_TOKEN`, from https://supabase.com/dashboard/account/tokens

It deploys one named function at a time on purpose. Several other functions in
`supabase/functions/` are **older in this repo than what is running live**, so
a deploy-everything job would roll them back. Only `wa-meta` and
`payment-approve` are known to match.

`supabase/functions/wa-meta/CHANGES.diff` is the full diff against what was
running before, if you want to read it before deploying.

## Checked before shipping

- Syntax parse: clean.
- Type check with Deno globals stubbed: no new errors. The one error it
  reports (`Uint8Array` → `BlobPart`, in the voice-note upload) is identical
  in the original file and is a Deno/DOM library artifact, not a fault.
- Not tested against live Shopify. The first bot order after deploying is the
  real test: it should show **Payment pending**, not Paid. If the app turns
  out to lack `write_orders`, the order still books and carries the
  `⚠️ Paid in error - COD` tag.
