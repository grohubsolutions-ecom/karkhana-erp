"use client";
/* SEND TO SHOP — Head Office dispatches stock.
 *
 * Pick the shop, scan what goes in the box, type how many. Sending takes the
 * pieces out of Head Office stock at once, but they are NOT in the shop's
 * stock yet — they are "on the way" until the shop presses Receive. A piece
 * is therefore always in exactly one place, and a box that never arrives
 * shows up as a transfer nobody received. */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Truck, Camera, Trash2, Search, Printer, CheckCircle2, Store } from "lucide-react";
import { PosPage, Big, Card, ErrorBar, Field, CameraScanner, PrintLabels, inputCls } from "@/components/pos/ui";
import { beep, bumpStock, findByBarcode, n0, pos, rs, smartFind, useCatalog, useShop, useShops, type Item } from "@/lib/pos";

type Line = { item: Item; qty: string };
export type Transfer = {
  id: number; transfer_no: string; from_branch: number; to_branch: number; from_name: string; to_name: string;
  status: "sent" | "received"; total_sent: number; total_received: number | null; note: string | null;
  sent_name: string | null; sent_at: string; received_name: string | null; received_at: string | null; receive_note: string | null;
  lines: { id: number; product_id: number; barcode: string; name: string; price: number; qty_sent: number; qty_received: number | null }[];
};

export default function TransferPage() {
  const shop = useShop();
  const { shops } = useShops();
  const { items, loading } = useCatalog();
  const [to, setTo] = useState<number | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [cam, setCam] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState<{ transfer_no: string; total_sent: number; to: string; labels: { barcode: string; name: string; price: number; copies: number }[] } | null>(null);
  const [past, setPast] = useState<Transfer[]>([]);

  const targets = shops.filter((s) => shop && s.catalog === shop.catalog && s.branch_id !== shop.branch_id);
  const loadPast = useCallback(async () => {
    if (!shop) return;
    try { setPast(await pos<Transfer[]>("pos_transfers_for", { p_branch: shop.branch_id })); } catch { /* shown elsewhere */ }
  }, [shop]);
  useEffect(() => { loadPast(); }, [loadPast]);

  const add = useCallback((it: Item) => {
    if (it.q <= 0) { beep(false); setErr(`${it.n} — none in stock here. Receive it in Stock In first.`); setText(""); return; }
    setLines((l) => l.some((x) => x.item.id === it.id) ? l : [{ item: it, qty: "" }, ...l]);
    beep(true); setText(""); setErr("");
  }, []);
  const hits = useMemo(() => (text.trim().length >= 2 && !/^\d{5,}$/.test(text.trim()) ? smartFind(items, text, 8).hits : []), [text, items]);
  function submit(e: React.FormEvent) {
    e.preventDefault();
    const it = findByBarcode(text);
    if (it) add(it); else if (hits.length === 1) add(hits[0]);
    else if (!hits.length) { beep(false); setErr(`${text} is not in the product list`); }
  }
  const total = lines.reduce((t, l) => t + n0(l.qty), 0);
  const ready = !!to && lines.length > 0 && lines.every((l) => n0(l.qty) > 0 && n0(l.qty) <= l.item.q);

  async function send() {
    if (!shop || !to) return;
    setBusy(true); setErr("");
    try {
      const r = await pos<{ transfer_no: string; total_sent: number }>("pos_send_transfer", { p: {
        from_branch: shop.branch_id, to_branch: to, note, lines: lines.map((l) => ({ product_id: l.item.id, qty: n0(l.qty) })) } });
      lines.forEach((l) => bumpStock(l.item.id, -n0(l.qty)));
      setSaved({ ...r, to: targets.find((s) => s.branch_id === to)?.name ?? "", labels: lines.map((l) => ({ barcode: l.item.b, name: l.item.n, price: l.item.p, copies: n0(l.qty) })) });
      setLines([]); setNote(""); loadPast();
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }

  return (
    <PosPage title="Send to shop" Icon={Truck} tone="bg-[#0369a1]">
      <ErrorBar msg={err} onClose={() => setErr("")} />
      {saved && (
        <Card className="mb-4 border-2 !border-[#15803d] text-center">
          <PrintLabels labels={saved.labels} />
          <CheckCircle2 size={48} className="mx-auto text-[#15803d]" />
          <div className="mt-1 text-[20px] font-extrabold text-ink dark:text-white">{saved.transfer_no} · {saved.total_sent} pieces on the way to {saved.to}</div>
          <p className="text-[13px] font-semibold text-muted">Write {saved.transfer_no} on the box. The shop receives against this number.</p>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <Big Icon={Printer} tone="bg-ink text-white" onClick={() => window.print()}>Print {saved.total_sent} barcode labels</Big>
            <Big tone="bg-panel text-ink" onClick={() => setSaved(null)}>Done</Big>
          </div>
        </Card>
      )}
      <p className="mb-2 text-[15px] font-extrabold text-ink dark:text-white">1. Which shop? <span className="font-semibold text-muted">Kis dukaan ko?</span></p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {targets.map((s) => (
          <button key={s.branch_id} onClick={() => setTo(s.branch_id)}
            className={`flex min-h-[68px] items-center justify-center gap-2 rounded-2xl border-2 px-2 text-[14px] font-extrabold ${to === s.branch_id ? "border-[#0369a1] bg-[#0369a1] text-white" : "border-line bg-surface text-ink dark:border-white/15 dark:bg-[#201c17] dark:text-white"}`}>
            <Store size={18} className="shrink-0" /> {s.name.replace("Top Shop ", "")}
          </button>
        ))}
        {targets.length === 0 && <p className="col-span-full text-[14px] font-bold text-muted">No other shop shares this product list.</p>}
      </div>

      <p className="mb-2 mt-5 text-[15px] font-extrabold text-ink dark:text-white">2. What is going? <span className="font-semibold text-muted">Kya bhej rahe hain?</span></p>
      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div>
          <form onSubmit={submit} className="relative flex gap-2">
            <div className="relative flex-1">
              <Search size={22} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
              <input value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" placeholder={loading ? "Loading products…" : "Scan barcode, or type name"} className={`${inputCls} h-16 pl-12`} />
            </div>
            <button type="button" onClick={() => setCam(true)} aria-label="Scan with camera" className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-ink text-white lg:hidden"><Camera size={28} /></button>
            {hits.length > 0 && (
              <div className="absolute left-0 right-0 top-[72px] z-20 max-h-[50dvh] overflow-y-auto rounded-2xl border-2 border-line bg-surface shadow-card dark:border-white/10 dark:bg-[#201c17]">
                {hits.map((it) => (
                  <button type="button" key={it.id} onClick={() => add(it)} className="flex w-full items-center justify-between gap-3 border-b border-line px-4 py-3 text-left last:border-0 dark:border-white/10">
                    <span className="min-w-0"><span className="block truncate text-[15px] font-bold text-ink dark:text-white">{it.n}</span><span className="block text-[12px] font-semibold text-muted">{it.b} · {rs(it.p)}</span></span>
                    <span className={`text-[14px] font-extrabold tabular-nums ${it.q > 0 ? "text-[#15803d]" : "text-danger"}`}>here {it.q}</span>
                  </button>
                ))}
              </div>
            )}
          </form>
          <div className="mt-3 space-y-2">
            {lines.map((l) => {
              const over = n0(l.qty) > l.item.q;
              return (
                <Card key={l.item.id} className="flex items-center gap-3 !p-3">
                  <div className="min-w-0 flex-1"><div className="truncate text-[16px] font-extrabold text-ink dark:text-white">{l.item.n}</div><div className={`text-[12px] font-semibold ${over ? "text-danger" : "text-muted"}`}>{l.item.b} · Head Office has {l.item.q}{over ? " — cannot send more than that" : ""}</div></div>
                  <input value={l.qty} onChange={(e) => setLines((x) => x.map((y) => y.item.id === l.item.id ? { ...y, qty: e.target.value } : y))} inputMode="numeric" placeholder="0" aria-label="Pieces"
                    className={`${inputCls} !w-24 text-center ${over ? "!border-danger" : "!border-[#0369a1]"}`} />
                  <button onClick={() => setLines((x) => x.filter((y) => y.item.id !== l.item.id))} aria-label="Remove" className="flex h-11 w-11 items-center justify-center rounded-full bg-danger-soft text-danger"><Trash2 size={18} /></button>
                </Card>
              );
            })}
          </div>
        </div>
        <div className="space-y-4">
          <Card>
            <Field label="Note (optional)"><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. winter stock, box 2 of 3" className={inputCls} /></Field>
            <div className="mt-4 flex items-end justify-between"><span className="text-[13px] font-extrabold uppercase text-muted">Pieces</span><span className="text-[34px] font-extrabold leading-none tabular-nums text-ink dark:text-white">{total}</span></div>
            <Big className="mt-3 w-full !min-h-[64px] !text-[20px]" Icon={Truck} tone="bg-[#0369a1] text-white" disabled={!ready} busy={busy} onClick={send}>SEND</Big>
          </Card>
          <Card>
            <h2 className="text-[15px] font-extrabold text-ink dark:text-white">Sent from here</h2>
            <div className="mt-1 divide-y divide-line dark:divide-white/10">
              {past.filter((t) => t.from_branch === shop?.branch_id).length === 0 && <p className="py-4 text-center text-[13px] font-semibold text-muted">Nothing sent yet</p>}
              {past.filter((t) => t.from_branch === shop?.branch_id).map((t) => {
                const short = t.status === "received" && n0(t.total_received) !== t.total_sent;
                return (
                  <div key={t.id} className="py-2">
                    <div className="flex items-center justify-between gap-2 text-[14px] font-bold text-ink dark:text-white"><span>{t.transfer_no} → {t.to_name.replace("Top Shop ", "")}</span>
                      <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${t.status === "sent" ? "bg-amber-soft text-[#92400e]" : short ? "bg-danger-soft text-[#8a2d22]" : "bg-success-soft text-[#15803d]"}`}>{t.status === "sent" ? "ON THE WAY" : short ? `GOT ${t.total_received} OF ${t.total_sent}` : "RECEIVED"}</span></div>
                    <div className="text-[12px] font-semibold text-muted">{t.total_sent} pcs · {new Date(t.sent_at).toLocaleDateString("en-PK", { day: "numeric", month: "short" })} · {t.sent_name}{t.receive_note ? " · " + t.receive_note : ""}</div>
                  </div>
                );
              })}
            </div>
          </Card>
        </div>
      </div>
      {cam && <CameraScanner onClose={() => setCam(false)} onCode={(c) => { const it = findByBarcode(c); if (it) add(it); else { beep(false); setErr(`Barcode ${c} is not in the product list`); } }} />}
    </PosPage>
  );
}
