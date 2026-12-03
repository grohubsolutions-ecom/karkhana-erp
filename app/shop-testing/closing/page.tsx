"use client";
/* CLOSING — count the drawer, press close.
 *
 * The screen does the arithmetic and shows it as a short sum:
 *   cash from yesterday + cash sales − refunds − expenses = cash that should be here
 * The cashier types what is actually in the drawer. If it is not the same, the
 * difference is shown in red or green and a reason is required. After closing,
 * the shop cannot bill for that day until the office reopens it. */
import { useCallback, useEffect, useState } from "react";
import { Lock, LockOpen, Banknote, CreditCard, Smartphone, NotebookPen, CheckCircle2 } from "lucide-react";
import { PosPage, Big, Card, ErrorBar, Field, inputCls } from "@/components/pos/ui";
import { n0, pos, rs, useShop } from "@/lib/pos";
import { usePermissions } from "@/lib/usePermissions";

type Day = {
  date: string; bills: number; returns: number; items: number; gross: number; discount: number; net_sales: number;
  cash_sales: number; card_sales: number; jazz_sales: number; credit_sales: number; cash_refunds: number;
  opening_cash: number; expenses: number; expected_cash: number; commission: number;
  closed: { counted_cash: number; difference: number; note: string | null; closed_name: string | null; closed_at: string } | null;
};

export default function ClosingPage() {
  const shop = useShop();
  const { can } = usePermissions();
  const [day, setDay] = useState<Day | null>(null);
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    if (!shop) return;
    try { setDay(await pos<Day>("pos_day", { p_branch: shop.branch_id })); } catch (e) { setErr((e as Error).message); }
  }, [shop]);
  useEffect(() => { load(); }, [load]);

  async function close() {
    if (!shop) return;
    setBusy(true); setErr("");
    try { setDay(await pos<Day>("pos_close_day", { p_branch: shop.branch_id, p_counted: n0(counted), p_note: note || null })); }
    catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }
  async function reopen() {
    if (!shop || !day) return;
    setBusy(true); setErr("");
    try { await pos("pos_reopen_day", { p_branch: shop.branch_id, p_date: day.date }); setCounted(""); setNote(""); await load(); }
    catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }

  const diff = day && counted !== "" ? n0(counted) - day.expected_cash : null;
  const Row = ({ label, sub, value, sign }: { label: string; sub?: string; value: number; sign?: "+" | "−" | "=" }) => (
    <div className={`flex items-center justify-between gap-3 py-2.5 ${sign === "=" ? "border-t-2 border-ink dark:border-white" : ""}`}>
      <span className="w-6 text-center text-[20px] font-extrabold text-muted">{sign === "=" ? "=" : sign ?? ""}</span>
      <span className="flex-1"><span className={`block font-semibold text-ink dark:text-[#e7e2d8] ${sign === "=" ? "text-[17px] font-extrabold" : "text-[15px]"}`}>{label}</span>{sub && <span className="block text-[12px] text-muted dark:text-[#a89f93]">{sub}</span>}</span>
      <span className={`tabular-nums text-ink dark:text-white ${sign === "=" ? "text-[26px] font-extrabold" : "text-[18px] font-bold"}`}>{rs(value)}</span>
    </div>
  );

  return (
    <PosPage title="Closing" subtitle="Count the cash in the drawer and close the day. A difference needs a reason.">
      <ErrorBar msg={err} onClose={() => setErr("")} />
      {!day ? <p className="py-10 text-center font-medium text-muted dark:text-[#a89f93]">Loading…</p> : (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-4">
            <Card>
              <h2 className="text-[15px] font-extrabold tracking-tight text-ink dark:text-[#f4f1ea]">Today&apos;s sale · {day.bills} bills{day.returns ? ` · ${day.returns} returns` : ""}</h2>
              <div className="mt-1 text-[34px] font-extrabold tabular-nums text-ink dark:text-white">{rs(day.net_sales)}</div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {[{ l: "Cash", v: day.cash_sales - day.cash_refunds, I: Banknote, t: "bg-success-soft" }, { l: "Card", v: day.card_sales, I: CreditCard, t: "bg-periwinkle-soft" },
                  { l: "JazzCash", v: day.jazz_sales, I: Smartphone, t: "bg-danger-soft" }, { l: "Udhaar", v: day.credit_sales, I: NotebookPen, t: "bg-amber-soft" }].map(({ l, v, I, t }) => (
                  <div key={l} className={`rounded-xl2 p-3 ${t}`}><div className="flex items-center gap-1.5 text-[12px] font-extrabold text-ink"><I size={15} /> {l}</div><div className="text-[18px] font-extrabold tabular-nums text-ink">{rs(v)}</div></div>
                ))}
              </div>
            </Card>
            <Card>
              <h2 className="text-[15px] font-extrabold tracking-tight text-ink dark:text-[#f4f1ea]">Cash that should be in the drawer</h2>
              <Row label="Cash from yesterday" sub="Kal ka cash" value={day.opening_cash} />
              <Row sign="+" label="Cash sales" sub="Naqad bikri" value={day.cash_sales} />
              <Row sign="−" label="Refunds given" sub="Wapsi" value={day.cash_refunds} />
              <Row sign="−" label="Expenses" sub="Kharcha" value={day.expenses} />
              <Row sign="=" label="Should be here" value={day.expected_cash} />
            </Card>
          </div>

          {day.closed ? (
            <Card className="self-start text-center">
              <CheckCircle2 size={64} className="mx-auto text-[#15803d]" />
              <h2 className="mt-2 text-[17px] font-extrabold tracking-tight text-ink dark:text-[#f4f1ea]">Day is closed</h2>
              <p className="text-[14px] text-muted dark:text-[#a89f93]">by {day.closed.closed_name ?? "staff"} · {new Date(day.closed.closed_at).toLocaleTimeString("en-PK", { timeStyle: "short" })}</p>
              <div className="mt-4 grid grid-cols-2 gap-2 text-left">
                <div className="rounded-xl2 bg-panel p-3 dark:bg-white/10"><div className="text-[12px] font-medium text-muted dark:text-[#a89f93]">Counted</div><div className="text-[20px] font-extrabold tabular-nums text-ink dark:text-white">{rs(day.closed.counted_cash)}</div></div>
                <div className={`rounded-xl2 p-3 ${Math.abs(day.closed.difference) < 1 ? "bg-success-soft" : "bg-danger-soft"}`}><div className="text-[12px] font-bold text-ink">Difference</div><div className="text-[20px] font-extrabold tabular-nums text-ink">{day.closed.difference > 0 ? "+" : ""}{rs(day.closed.difference)}</div></div>
              </div>
              {day.closed.note && <p className="mt-3 rounded-xl2 bg-amber-soft p-3 text-left text-[14px] font-semibold text-ink">{day.closed.note}</p>}
              {can(["pos.manage"]) && <Big className="mt-4 w-full" Icon={LockOpen} tone="soft" busy={busy} onClick={reopen}>Reopen this day</Big>}
            </Card>
          ) : (
            <Card className="self-start">
              <h2 className="text-[15px] font-extrabold tracking-tight text-ink dark:text-[#f4f1ea]">Count the cash in the drawer</h2>
              <p className="text-[14px] text-muted dark:text-[#a89f93]">Galley ka cash gin kar likhein</p>
              <input value={counted} onChange={(e) => setCounted(e.target.value)} inputMode="numeric" placeholder="0" className={`${inputCls} mt-3 h-20 text-center text-[38px]`} />
              {diff !== null && (
                <div className={`mt-3 rounded-xl2 p-4 text-center ${Math.abs(diff) < 1 ? "bg-success-soft text-[#15803d]" : diff < 0 ? "bg-danger-soft text-[#8a2d22]" : "bg-amber-soft text-[#92400e]"}`}>
                  <div className="text-[14px] font-extrabold">{Math.abs(diff) < 1 ? "Cash is correct · Cash theek hai" : diff < 0 ? "Cash is SHORT · Cash kam hai" : "Cash is OVER · Cash zyada hai"}</div>
                  {Math.abs(diff) >= 1 && <div className="text-[34px] font-extrabold leading-none tabular-nums">{rs(Math.abs(diff))}</div>}
                </div>
              )}
              {diff !== null && Math.abs(diff) >= 1 && (
                <div className="mt-3"><Field label="Reason (must write)"><input value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} /></Field></div>
              )}
              <Big className="mt-4 w-full !min-h-[54px] !text-[15px]" Icon={Lock} tone="primary" busy={busy}
                disabled={counted === "" || (diff !== null && Math.abs(diff) >= 1 && !note.trim())} onClick={close}>CLOSE THE DAY</Big>
              <p className="mt-2 text-center text-[12px] text-muted dark:text-[#a89f93]">After closing, no more bills today.</p>
            </Card>
          )}
        </div>
      )}
    </PosPage>
  );
}
