"use client";
/* RECEIVE — the shop confirms a box from Head Office.
 *
 * Each box has a TR number. Open it, check the pieces. If everything is there,
 * one green button. If something is short or extra, change that line's number
 * and say what happened — the stock is added as actually found and Head Office
 * sees the difference. Nothing reaches the shop's stock before this screen. */
import { useCallback, useEffect, useState } from "react";
import { PackageCheck, Minus, Plus, CheckCircle2 } from "lucide-react";
import { PosPage, Big, Card, ErrorBar, Field, inputCls } from "@/components/pos/ui";
import { bumpStock, n0, pos, useShop } from "@/lib/pos";
import type { Transfer } from "../transfer/page";

export default function ReceivePage() {
  const shop = useShop();
  const [list, setList] = useState<Transfer[] | null>(null);
  const [open, setOpen] = useState<Transfer | null>(null);
  const [qty, setQty] = useState<Record<number, number>>({});
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    if (!shop) return;
    try { setList((await pos<Transfer[]>("pos_transfers_for", { p_branch: shop.branch_id })).filter((t) => t.to_branch === shop.branch_id)); }
    catch (e) { setErr((e as Error).message); }
  }, [shop]);
  useEffect(() => { load(); }, [load]);

  function start(t: Transfer) { setOpen(t); setQty(Object.fromEntries(t.lines.map((l) => [l.id, l.qty_sent]))); setNote(""); setErr(""); setMsg(""); }
  const diff = open ? open.lines.some((l) => qty[l.id] !== l.qty_sent) : false;
  const got = open ? open.lines.reduce((s, l) => s + n0(qty[l.id]), 0) : 0;

  async function receive() {
    if (!open) return;
    setBusy(true); setErr("");
    try {
      await pos("pos_receive_transfer", { p_transfer: open.id, p_lines: open.lines.map((l) => ({ line_id: l.id, qty: n0(qty[l.id]) })), p_note: note || null });
      open.lines.forEach((l) => bumpStock(l.product_id, n0(qty[l.id])));
      setMsg(`${open.transfer_no} received · ${got} pieces added to this shop`);
      setOpen(null); await load();
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }
  const waiting = (list ?? []).filter((t) => t.status === "sent");
  const done = (list ?? []).filter((t) => t.status === "received").slice(0, 10);

  return (
    <PosPage title="Receive stock" Icon={PackageCheck} tone="bg-[#0369a1]">
      <ErrorBar msg={err} onClose={() => setErr("")} />
      {msg && <div className="mb-3 flex items-center gap-2 rounded-2xl border-2 border-[#15803d] bg-success-soft px-4 py-3 text-[15px] font-bold text-[#15803d]"><CheckCircle2 size={20} /> {msg}</div>}
      {open ? (
        <div className="mx-auto max-w-2xl">
          <Card>
            <div className="text-[22px] font-extrabold text-ink dark:text-white">{open.transfer_no}</div>
            <div className="text-[13px] font-semibold text-muted">From {open.from_name} · {open.total_sent} pieces sent{open.note ? " · " + open.note : ""}</div>
            <p className="mt-3 text-[14px] font-bold text-ink dark:text-white">Check each item. Change the number only if it is different. <span className="font-semibold text-muted">Har item gin lein.</span></p>
            <div className="mt-2 space-y-2">
              {open.lines.map((l) => {
                const off = qty[l.id] !== l.qty_sent;
                return (
                  <div key={l.id} className={`flex items-center gap-2 rounded-2xl border-2 p-3 ${off ? "border-danger bg-danger-soft" : "border-line dark:border-white/10"}`}>
                    <div className="min-w-0 flex-1"><div className={`truncate text-[16px] font-bold ${off ? "text-[#8a2d22]" : "text-ink dark:text-white"}`}>{l.name}</div><div className="text-[12px] font-semibold text-muted">{l.barcode} · sent {l.qty_sent}</div></div>
                    <button onClick={() => setQty({ ...qty, [l.id]: Math.max(0, n0(qty[l.id]) - 1) })} aria-label="Less" className="flex h-12 w-12 items-center justify-center rounded-full bg-panel text-ink"><Minus size={22} /></button>
                    <span className={`w-10 text-center text-[22px] font-extrabold tabular-nums ${off ? "text-[#8a2d22]" : "text-ink dark:text-white"}`}>{qty[l.id]}</span>
                    <button onClick={() => setQty({ ...qty, [l.id]: n0(qty[l.id]) + 1 })} aria-label="More" className="flex h-12 w-12 items-center justify-center rounded-full bg-panel text-ink"><Plus size={22} /></button>
                  </div>
                );
              })}
            </div>
            {diff && <div className="mt-3"><Field label="What is short or extra? (must write)"><input value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} placeholder="e.g. 1 piece missing from the box" /></Field></div>}
            <Big className="mt-4 w-full !min-h-[68px] !text-[20px]" Icon={PackageCheck} tone={diff ? "bg-[#c2410c] text-white" : "bg-[#15803d] text-white"} busy={busy} disabled={diff && !note.trim()} onClick={receive}>
              {diff ? `RECEIVE ${got} (different)` : `ALL ${got} RECEIVED`}
            </Big>
            <Big className="mt-2 w-full" tone="bg-panel text-ink" onClick={() => setOpen(null)}>Back</Big>
          </Card>
        </div>
      ) : (
        <div className="mx-auto max-w-2xl space-y-3">
          {list === null && <p className="py-10 text-center font-bold text-muted">Loading…</p>}
          {list !== null && waiting.length === 0 && (
            <Card className="py-12 text-center"><PackageCheck size={52} className="mx-auto text-hint" /><p className="mt-2 text-[17px] font-extrabold text-muted">No box is on the way</p><p className="text-[13px] font-semibold text-hint">Koi maal raaste mein nahi</p></Card>
          )}
          {waiting.map((t) => (
            <button key={t.id} onClick={() => start(t)} className="flex w-full items-center gap-4 rounded-3xl bg-[#0369a1] p-5 text-left text-white shadow-card active:scale-[0.99]">
              <PackageCheck size={40} className="shrink-0" />
              <span className="flex-1"><span className="block text-[22px] font-extrabold">{t.transfer_no}</span><span className="block text-[13px] font-semibold opacity-90">{t.total_sent} pieces · sent {new Date(t.sent_at).toLocaleDateString("en-PK", { day: "numeric", month: "short" })} by {t.sent_name}</span></span>
              <span className="rounded-full bg-white px-4 py-2 text-[14px] font-extrabold text-[#0369a1]">OPEN</span>
            </button>
          ))}
          {done.length > 0 && (
            <Card>
              <h2 className="text-[15px] font-extrabold text-ink dark:text-white">Already received</h2>
              <div className="mt-1 divide-y divide-line dark:divide-white/10">
                {done.map((t) => <div key={t.id} className="flex justify-between py-2 text-[14px] font-bold text-ink dark:text-white"><span>{t.transfer_no} <span className="font-semibold text-muted">· {t.received_at ? new Date(t.received_at).toLocaleDateString("en-PK", { day: "numeric", month: "short" }) : ""} · {t.received_name}</span></span><span className="tabular-nums">{t.total_received} of {t.total_sent}</span></div>)}
              </div>
            </Card>
          )}
        </div>
      )}
    </PosPage>
  );
}
