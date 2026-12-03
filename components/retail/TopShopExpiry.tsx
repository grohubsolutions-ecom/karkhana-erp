"use client";
/* TOPSHOP COMMISSION EXPIRY — the 45-day rule, asked in the app.
 *
 * THE RULE
 *   A TopShop barcode on the commission master expires when
 *     latest of (last TopShop sale, date added, date somebody chose Keep) + 45 days
 *   is in the past. The database works that out (retail_ts_comm_expiry) so the
 *   screen and any report can never disagree about which barcodes are expired.
 *
 * WHY IT ASKS INSTEAD OF DELETING
 *   The owner's standing instruction is "ask me first before deleting any".
 *   So nothing here removes a rate by itself. The list opens once per session
 *   for somebody who can manage commissions, and each barcode gets one of two
 *   answers:
 *     Remove — retail_ts_comm_remove archives the rate, then deletes it.
 *     Keep   — retail_ts_comm_keep gives it another 45 days.
 *
 * WHY THE DELETE IS A FUNCTION AND NOT A TABLE DELETE
 *   The Fashion Collection sheet was once emptied by a "delete all stale"
 *   button pointed at the wrong shop. retail_ts_comm_remove only removes
 *   barcodes the formula itself calls expired, and keeps a copy of each in
 *   retail_commission_master_removed, so a wrong list cannot empty the master
 *   and a wrong answer can be put back.
 */
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Trash2, Check } from "lucide-react";
import { supabase, isSupabaseConfigured } from "@/lib/supabase";
import Modal, { btnGhost } from "@/components/Modal";

type ExpiryRow = {
  item_code: string;
  item_name: string | null;
  commission: number | null;
  percentage: number | null;
  added_on: string | null;
  last_sold: string | null;
  expires_on: string;
  days_left: number;
  status: string;
};

const DAYS = 45;
const SEEN = "tsCommExpirySeen";

/* sessionStorage throws in a private window; a reminder is not worth a crash. */
const seen = (): boolean => {
  try { return window.sessionStorage.getItem(SEEN) === "1"; } catch { return false; }
};
const markSeen = () => {
  try { window.sessionStorage.setItem(SEEN, "1"); } catch { /* storage blocked */ }
};

const dmy = (ds: string | null) => (ds ? `${ds.slice(8, 10)}/${ds.slice(5, 7)}/${ds.slice(0, 4)}` : "never");

const dangerBtn = "flex items-center justify-center gap-2 rounded-full border border-danger/30 bg-danger-soft px-4 py-2.5 text-[13px] font-semibold text-danger transition hover:opacity-90 disabled:opacity-40 dark:border-danger/30 dark:bg-danger/10";

export default function TopShopExpiry() {
  const [rows, setRows] = useState<ExpiryRow[]>([]);
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  const load = useCallback(async (): Promise<ExpiryRow[]> => {
    if (!isSupabaseConfigured || !supabase) return [];
    /* Only somebody who can change the rates is asked; shop staff see nothing. */
    const { data: can } = await supabase.rpc("retail_can", { p_code: "retail.commissions.manage" });
    if (can !== true) { setRows([]); return []; }
    const { data, error } = await supabase.rpc("retail_ts_comm_expiry", { p_days: DAYS });
    /* A permission error is not "nothing expired" — show nothing rather than a
       confident all-clear. */
    const list = error ? [] : ((data as ExpiryRow[] | null) ?? []).filter((r) => r.status !== "active");
    setRows(list);
    return list;
  }, []);

  useEffect(() => {
    let alive = true;
    load().then((list) => {
      if (!alive) return;
      if (list.some((r) => r.status === "expired") && !seen()) { setOpen(true); markSeen(); }
    });
    return () => { alive = false; };
  }, [load]);

  const expired = rows.filter((r) => r.status === "expired");
  const expiring = rows.filter((r) => r.status === "expiring");

  const answer = async (fn: "retail_ts_comm_remove" | "retail_ts_comm_keep", codes: string[]) => {
    if (!supabase || !codes.length) return;
    setBusy(true);
    setMsg("");
    const { data, error } = await supabase.rpc(fn, { p_codes: codes });
    if (error) setMsg(error.message);
    else setMsg(fn === "retail_ts_comm_remove"
      ? `${Number(data ?? 0)} barcode(s) removed from commission.`
      : `${Number(data ?? 0)} barcode(s) kept for another ${DAYS} days.`);
    setSel([]);
    await load();
    setBusy(false);
  };

  if (!expired.length && !expiring.length) return null;

  return (
    <>
      <div className="mt-4 flex flex-wrap items-center gap-3 rounded-card border border-amber-300 bg-amber-50 p-4 text-amber-900 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-200">
        <AlertTriangle size={18} className="flex-none" />
        <div className="min-w-0 flex-1 text-[13px] font-semibold">
          {expired.length > 0
            ? `${expired.length} TopShop commission barcode(s) have not sold in ${DAYS} days. Remove them or keep them?`
            : `${expiring.length} TopShop commission barcode(s) will expire in the next 7 days.`}
        </div>
        <button onClick={() => setOpen(true)} className={`${btnGhost} max-md:w-full`}>Review</button>
      </div>

      <Modal open={open} onClose={() => setOpen(false)} wide
        title={`TopShop commission expiry — ${expired.length} expired`}
        subtitle={`Not sold at any TopShop branch for ${DAYS} days. Nothing is removed until you choose.`}>
        {expired.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-[12.5px] font-semibold text-ink dark:text-[#e7e2d8]">
              <input type="checkbox"
                checked={sel.length === expired.length}
                onChange={(e) => setSel(e.target.checked ? expired.map((r) => r.item_code) : [])}
                className="h-4 w-4 accent-current" />
              Select all
            </label>
            <span className="text-[12.5px] text-muted dark:text-[#a89f93]">{sel.length} selected</span>
            <div className="ml-auto flex gap-2 max-md:ml-0 max-md:w-full max-md:[&>*]:flex-1">
              <button disabled={busy || !sel.length} onClick={() => answer("retail_ts_comm_keep", sel)} className={btnGhost}>
                <Check size={14} /> Keep {DAYS} more days
              </button>
              <button disabled={busy || !sel.length}
                onClick={() => { if (window.confirm(`Remove ${sel.length} barcode(s) from TopShop commission?`)) answer("retail_ts_comm_remove", sel); }}
                className={dangerBtn}>
                <Trash2 size={14} /> Remove
              </button>
            </div>
          </div>
        )}

        {msg && <p className="mt-3 text-[12.5px] font-semibold text-ink dark:text-[#e7e2d8]">{msg}</p>}

        <div className="mt-3 space-y-2">
          {expired.map((r) => {
            const on = sel.includes(r.item_code);
            return (
              <label key={r.item_code}
                className={`flex items-center gap-3 rounded-card border bg-surface p-3.5 dark:bg-[#201c17] ${on ? "border-ink dark:border-white/40" : "border-line dark:border-white/[0.06]"}`}>
                <input type="checkbox" checked={on}
                  onChange={(e) => setSel((s) => (e.target.checked ? [...s, r.item_code] : s.filter((x) => x !== r.item_code)))}
                  className="h-5 w-5 flex-none accent-current" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14.5px] font-bold text-ink dark:text-[#f4f1ea]">
                    {r.item_code}{r.item_name ? ` · ${r.item_name}` : ""}
                  </span>
                  <span className="block truncate text-[12.5px] text-muted dark:text-[#a89f93]">
                    Last sold {dmy(r.last_sold)} · added {dmy(r.added_on)} · expired {dmy(r.expires_on)}
                  </span>
                </span>
              </label>
            );
          })}
          {!expired.length && (
            <p className="text-[13px] text-muted dark:text-[#a89f93]">Nothing expired right now.</p>
          )}
        </div>

        {expiring.length > 0 && (
          <div className="mt-5">
            <p className="text-[12.5px] font-semibold text-ink dark:text-[#e7e2d8]">Expiring in the next 7 days — {expiring.length}</p>
            <div className="mt-2 space-y-1.5">
              {expiring.map((r) => (
                <div key={r.item_code} className="flex items-center justify-between gap-3 rounded-card border border-line px-3.5 py-2 text-[12.5px] dark:border-white/[0.06]">
                  <span className="min-w-0 truncate font-semibold text-ink dark:text-[#f4f1ea]">
                    {r.item_code}{r.item_name ? ` · ${r.item_name}` : ""}
                  </span>
                  <span className="flex-none text-muted dark:text-[#a89f93]">
                    {r.days_left <= 0 ? "today" : `in ${r.days_left} day(s)`} · last sold {dmy(r.last_sold)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <p className="mt-4 text-[12px] leading-relaxed text-muted dark:text-[#a89f93]">
          Removing a barcode only removes its commission rate; the sales history stays and a copy of the rate is kept,
          so it can be put back. A barcode that sells again, or is kept, gets a fresh {DAYS} days.
        </p>
        <div className="mt-4 flex justify-end">
          <button onClick={() => setOpen(false)} className={`${btnGhost} max-md:w-full`}>Close</button>
        </div>
      </Modal>
    </>
  );
}
