"use client";

/* ---------------------------------------------------------------------------
   PAYMENT APPROVALS — the only door between "the customer says they paid" and
   "Shopify says the order is paid".

   The rule the owner set on 6 Dec 2026: the WhatsApp bot may never mark an
   order paid. A customer saying they have sent money, with or without a
   screenshot, files a claim and nothing else. The order stays Cash on Delivery
   until someone opens the claim here, checks the amount against the real bank
   or wallet account, and approves it. Approving is the only path in the whole
   system that calls Shopify's orderMarkAsPaid.

   Orders paid on the website by card (PayFast) never appear here: PayFast
   tells Shopify itself, so those arrive already paid and need no judgement.

   Rejecting is not a dead end — it leaves the order COD and tells the
   customer politely, so a payment that lands later can still be approved.
--------------------------------------------------------------------------- */

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, RefreshCw, Loader2, Check, X, ShieldAlert, Image as ImageIcon } from "lucide-react";
import { supabase, isSupabaseConfigured } from "@/lib/supabase";
import { useConfirm } from "@/components/ConfirmDialog";
import { PageActions, Segmented } from "@/components/HubUI";

type Claim = {
  id: number;
  store_code: string | null;
  store_name?: string | null;
  order_number: string | null;
  shopify_order_id: number | null;
  phone: string;
  customer_name: string | null;
  amount: number | null;
  method: string | null;
  claimed_ref: string | null;
  customer_note: string | null;
  proof_url?: string | null;
  status: string;
  decided_by?: string | null;
  decided_at?: string | null;
  decided_note?: string | null;
  marked_paid?: boolean;
  created_at: string;
};

const rs = (v: unknown) => "Rs " + Math.round(Number(v ?? 0)).toLocaleString("en-PK");
const when = (t: string | null | undefined) =>
  t ? new Date(t).toLocaleString("en-GB", { timeZone: "Asia/Karachi", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";
/* 923001234567 → 0300-1234567, the way a customer writes their own number. */
const localPhone = (p: string) => {
  const d = String(p ?? "").replace(/\D/g, "");
  return d.length === 12 && d.startsWith("92") ? `0${d.slice(2, 5)}-${d.slice(5)}` : d;
};

export default function PaymentApprovalsPage() {
  const confirm = useConfirm();
  const [tab, setTab] = useState<"pending" | "history">("pending");
  const [rows, setRows] = useState<Claim[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<number | null>(null);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [notes, setNotes] = useState<Record<number, string>>({});

  const load = useCallback(async () => {
    if (!isSupabaseConfigured || !supabase) { setLoading(false); return; }
    setLoading(true); setErr("");
    const { data, error } = await supabase.functions.invoke("payment-approve", {
      body: { action: tab === "pending" ? "list" : "history" },
    });
    setLoading(false);
    if (error) { setErr(error.message); return; }
    if (data && data.ok === false) { setErr(String(data.error ?? "Could not load")); return; }
    setRows((data?.claims as Claim[]) ?? []);
  }, [tab]);

  useEffect(() => { load(); }, [load]);

  /* A claim left open is money nobody has decided on, so the list refreshes
     itself while the page is in front of someone. */
  useEffect(() => {
    if (tab !== "pending") return;
    const t = setInterval(() => load(), 60_000);
    return () => clearInterval(t);
  }, [tab, load]);

  async function decide(c: Claim, decision: "approve" | "reject") {
    if (!supabase) return;
    if (decision === "approve") {
      const ok = await confirm({
        title: `Mark ${c.order_number ?? "this order"} paid?`,
        body: `Only do this if ${rs(c.amount)} is really in the account. Shopify has no way to undo a payment — the only reversal is a refund, which is not the same thing.`,
        confirmLabel: "Yes, it is received",
      });
      if (!ok) return;
    }
    setBusy(c.id); setErr(""); setMsg("");
    const { data, error } = await supabase.functions.invoke("payment-approve", {
      body: { action: "decide", id: c.id, decision, note: notes[c.id] ?? "" },
    });
    setBusy(null);
    if (error) { setErr(error.message); return; }
    if (data && data.ok === false) { setErr(String(data.error ?? "Could not do it")); return; }
    setMsg(decision === "approve"
      ? `${c.order_number ?? "Order"} marked paid in Shopify. The customer has been told.`
      : `${c.order_number ?? "Order"} left as Cash on Delivery. The customer has been told.`);
    load();
  }

  return (
    <div className="px-4 py-5 sm:px-6 lg:px-8">
      <Link href="/online/finance"
        className="mb-3 inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-muted transition hover:text-ink md:hidden dark:text-[#a89f93] dark:hover:text-white">
        <ArrowLeft size={14} /> Finance
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="hidden text-[24px] font-extrabold tracking-tight text-ink md:block dark:text-[#f4f1ea]">
            Payment Approvals
          </h1>
          <p className="mt-0.5 max-w-2xl text-[12.5px] text-muted sm:text-[13px] dark:text-[#a89f93]">
            Customers who say they have already paid. Nothing is marked paid in Shopify
            until you confirm the money is in the account.
          </p>
        </div>
        <PageActions>
          <button onClick={() => load()}
            className="inline-flex items-center justify-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-[12.5px] font-semibold text-muted transition hover:bg-panel dark:border-white/10 dark:text-[#a89f93] dark:hover:bg-white/10">
            <RefreshCw size={13} /> Refresh
          </button>
        </PageActions>
      </div>

      <div className="mt-4">
        <Segmented value={tab} onChange={setTab}
          options={[
            { key: "pending", label: "To confirm", badge: tab === "pending" && rows.length
              ? <span className="ml-1 rounded-full bg-amber-soft px-1.5 text-[11px] font-bold text-amber-900">{rows.length}</span> : undefined },
            { key: "history", label: "History" },
          ]} />
      </div>

      {err && (
        <p className="mt-4 rounded-card border border-rose-300 bg-rose-50 px-4 py-2.5 text-[12.5px] font-semibold text-rose-900">
          {err}
        </p>
      )}
      {msg && (
        <p className="mt-4 rounded-card border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-[12.5px] font-semibold text-emerald-900">
          {msg}
        </p>
      )}

      {tab === "pending" && (
        <p className="mt-4 flex items-start gap-2 rounded-card border border-amber-300 bg-amber-soft px-4 py-2.5 text-[12.5px] font-semibold text-amber-900">
          <ShieldAlert size={15} className="mt-[1px] shrink-0" />
          Approve only after you have seen the money in the bank or wallet account.
          Approving records the payment in Shopify and tells the customer.
        </p>
      )}

      {loading && (
        <div className="mt-8 flex items-center justify-center gap-2 text-[13px] text-muted dark:text-[#a89f93]">
          <Loader2 size={16} className="animate-spin" /> Loading…
        </div>
      )}

      {!loading && !rows.length && (
        <div className="mt-10 text-center text-[13.5px] text-muted dark:text-[#a89f93]">
          {tab === "pending"
            ? <>Nothing waiting.<br />Every order stays Cash on Delivery until a payment is approved here.</>
            : <>No decisions yet.</>}
        </div>
      )}

      {/* ── claims waiting ─────────────────────────────────────────────── */}
      {!loading && tab === "pending" && rows.map((c) => (
        <div key={c.id}
          className="mt-3 rounded-card border border-line bg-surface p-4 dark:border-white/10 dark:bg-[#201c17]">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[17px] font-extrabold tracking-tight text-ink dark:text-[#f4f1ea]">
                {c.order_number ?? "No order linked"}
              </div>
              <div className="mt-0.5 text-[12.5px] text-muted dark:text-[#a89f93]">
                {c.customer_name ?? "Customer"} · {localPhone(c.phone)}
              </div>
            </div>
            <div className="text-[20px] font-extrabold tabular-nums text-ink dark:text-[#f4f1ea]">{rs(c.amount)}</div>
          </div>

          <div className="mt-2.5 flex flex-wrap gap-1.5">
            <span className="rounded-full bg-panel px-2.5 py-0.5 text-[11.5px] font-semibold text-ink dark:bg-white/[0.07] dark:text-[#f4f1ea]">
              {c.store_name ?? c.store_code}
            </span>
            <span className="rounded-full border border-line px-2.5 py-0.5 text-[11.5px] text-muted dark:border-white/10 dark:text-[#a89f93]">
              {c.method ?? "unknown"}
            </span>
            {c.claimed_ref && (
              <span className="rounded-full border border-line px-2.5 py-0.5 text-[11.5px] text-muted dark:border-white/10 dark:text-[#a89f93]">
                ref {c.claimed_ref}
              </span>
            )}
            <span className="rounded-full border border-line px-2.5 py-0.5 text-[11.5px] text-muted dark:border-white/10 dark:text-[#a89f93]">
              {when(c.created_at)}
            </span>
          </div>

          {c.customer_note && (
            <p className="mt-3 whitespace-pre-wrap break-words rounded-xl2 bg-panel px-3.5 py-2.5 text-[13px] text-ink dark:bg-white/[0.05] dark:text-[#e8e2d8]">
              {c.customer_note}
            </p>
          )}

          {/* The proof. A signed link that expires, so it is not a public
              copy of a customer's bank screenshot. */}
          {c.proof_url ? (
            <a href={c.proof_url} target="_blank" rel="noopener noreferrer" className="mt-3 block">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={c.proof_url} alt="payment proof"
                className="max-h-[340px] w-full rounded-xl2 border border-line object-contain dark:border-white/10" />
            </a>
          ) : (
            <p className="mt-3 flex items-center gap-1.5 text-[12.5px] font-semibold text-amber-800">
              <ImageIcon size={14} /> No screenshot — check the account against the amount and the time before approving.
            </p>
          )}

          <input value={notes[c.id] ?? ""} onChange={(e) => setNotes((n) => ({ ...n, [c.id]: e.target.value }))}
            placeholder="Bank reference / note (optional)"
            className="mt-3 h-11 w-full rounded-full border border-line bg-surface px-4 text-[13.5px] text-ink outline-none dark:border-white/10 dark:bg-white/[0.05] dark:text-white" />

          <div className="mt-3 grid grid-cols-2 gap-2">
            <button disabled={busy === c.id} onClick={() => decide(c, "reject")}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full border border-line px-3 text-[13px] font-semibold text-ink transition hover:bg-panel disabled:opacity-50 dark:border-white/10 dark:text-[#f4f1ea] dark:hover:bg-white/10">
              <X size={15} /> Not received
            </button>
            <button disabled={busy === c.id} onClick={() => decide(c, "approve")}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full bg-emerald-600 px-3 text-[13px] font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50">
              {busy === c.id ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />} Approve &amp; mark paid
            </button>
          </div>
        </div>
      ))}

      {/* ── what was decided ───────────────────────────────────────────── */}
      {!loading && tab === "history" && !!rows.length && (
        <div className="mt-3 rounded-card border border-line bg-surface px-4 dark:border-white/10 dark:bg-[#201c17]">
          {rows.map((c) => (
            <div key={c.id}
              className="flex items-start justify-between gap-4 border-b border-line py-3 last:border-0 dark:border-white/[0.06]">
              <div className="min-w-0">
                <div className="text-[14px] font-bold text-ink dark:text-[#f4f1ea]">{c.order_number ?? "—"}</div>
                <div className="mt-0.5 text-[12px] text-muted dark:text-[#a89f93]">
                  {c.customer_name ?? localPhone(c.phone)} · {when(c.decided_at)}
                </div>
                {c.decided_note && (
                  <div className="mt-0.5 text-[12px] text-muted dark:text-[#a89f93]">{c.decided_note}</div>
                )}
              </div>
              <div className="shrink-0 text-right">
                <div className={`text-[13px] font-bold ${c.status === "approved" ? "text-emerald-700" : "text-rose-700"}`}>
                  {c.status === "approved" ? "Approved" : c.status === "rejected" ? "Rejected" : "Cancelled"}
                </div>
                <div className="text-[12px] tabular-nums text-muted dark:text-[#a89f93]">
                  {rs(c.amount)}{c.decided_by ? ` · ${c.decided_by}` : ""}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
