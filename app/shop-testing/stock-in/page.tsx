"use client";
/* STOCK IN (GRN) — new stock arrived at the shop.
 *
 * Scan each kind of piece once and type how many came. Saving gives the
 * delivery a GRN number, adds the pieces to this shop's stock and keeps the
 * supplier, their bill number and who received it. Cost and sale price can be
 * corrected on the line if the supplier's bill says something different. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PackagePlus, Camera, Trash2, Search, Printer, CheckCircle2 } from "lucide-react";
import { PosPage, Big, Card, ErrorBar, Field, CameraScanner, PrintLabels, inputCls } from "@/components/pos/ui";
import { beep, bumpStock, findByBarcode, n0, pos, rs, smartFind, useCatalog, useShop, type Item } from "@/lib/pos";
import { supabase } from "@/lib/supabase";

type Line = { item: Item; qty: string; price: string; cost: string };
type Grn = { id: number; grn_no: string; supplier: string | null; invoice_ref: string | null; received_date: string; total_qty: number; total_cost: number; created_name: string | null };

export default function StockInPage() {
  const shop = useShop();
  const { items, loading } = useCatalog();
  const [lines, setLines] = useState<Line[]>([]);
  const [text, setText] = useState("");
  const [supplier, setSupplier] = useState("");
  const [ref, setRef] = useState("");
  const [cam, setCam] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [saved, setSaved] = useState<{ grn_no: string; total_qty: number; labels: { barcode: string; name: string; price: number; copies: number }[] } | null>(null);
  const [past, setPast] = useState<Grn[]>([]);
  const box = useRef<HTMLInputElement>(null);

  const loadPast = useCallback(async () => {
    if (!shop || !supabase) return;
    const { data } = await supabase.from("pos_grns").select("id,grn_no,supplier,invoice_ref,received_date,total_qty,total_cost,created_name")
      .eq("branch_id", shop.branch_id).order("id", { ascending: false }).limit(20);
    setPast((data as Grn[]) ?? []);
  }, [shop]);
  useEffect(() => { loadPast(); }, [loadPast]);

  const add = useCallback((it: Item) => {
    setLines((l) => l.some((x) => x.item.id === it.id) ? l : [{ item: it, qty: "", price: String(it.p), cost: "" }, ...l]);
    beep(true); setText(""); setErr("");
  }, []);
  const hits = useMemo(() => (text.trim().length >= 2 && !/^\d{5,}$/.test(text.trim()) ? smartFind(items, text, 8).hits : []), [text, items]);
  function submit(e: React.FormEvent) {
    e.preventDefault();
    const it = findByBarcode(text);
    if (it) add(it); else if (hits.length === 1) add(hits[0]);
    else if (!hits.length) { beep(false); setErr(`${text} is not in the product list. Add it in Products first.`); }
  }
  const upd = (id: number, k: "qty" | "price" | "cost", v: string) => setLines((l) => l.map((x) => x.item.id === id ? { ...x, [k]: v } : x));
  const totalQty = lines.reduce((t, l) => t + n0(l.qty), 0);
  const ready = lines.length > 0 && lines.every((l) => n0(l.qty) > 0 && n0(l.price) > 0);

  async function save() {
    if (!shop) return;
    setBusy(true); setErr("");
    try {
      const r = await pos<{ grn_no: string; total_qty: number }>("pos_post_grn", { p: {
        branch_id: shop.branch_id, supplier, invoice_ref: ref,
        lines: lines.map((l) => ({ product_id: l.item.id, qty: n0(l.qty), retail_price: n0(l.price), ...(l.cost !== "" ? { cost_price: n0(l.cost) } : {}) })),
      } });
      lines.forEach((l) => { bumpStock(l.item.id, n0(l.qty)); l.item.p = n0(l.price); });
      setSaved({ ...r, labels: lines.map((l) => ({ barcode: l.item.b, name: l.item.n, price: n0(l.price), copies: n0(l.qty) })) });
      setLines([]); setSupplier(""); setRef(""); loadPast();
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }

  return (
    <PosPage title="Stock in (GRN)" Icon={PackagePlus} tone="bg-[#0f766e]">
      <ErrorBar msg={err} onClose={() => setErr("")} />
      {saved && (
        <Card className="mb-4 border-2 !border-[#15803d] text-center">
          <PrintLabels labels={saved.labels} />
          <CheckCircle2 size={48} className="mx-auto text-[#15803d]" />
          <div className="mt-1 text-[20px] font-extrabold text-ink dark:text-white">{saved.grn_no} saved · {saved.total_qty} pieces added</div>
          <div className="mt-3 flex flex-wrap justify-center gap-2">
            <Big Icon={Printer} tone="bg-ink text-white" onClick={() => window.print()}>Print {saved.total_qty} barcode labels</Big>
            <Big tone="bg-panel text-ink" onClick={() => setSaved(null)}>Done</Big>
          </div>
        </Card>
      )}
      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div>
          <form onSubmit={submit} className="relative flex gap-2">
            <div className="relative flex-1">
              <Search size={22} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
              <input ref={box} value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" placeholder={loading ? "Loading products…" : "Scan barcode, or type name"} className={`${inputCls} h-16 pl-12`} />
            </div>
            <button type="button" onClick={() => setCam(true)} aria-label="Scan with camera" className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-ink text-white lg:hidden"><Camera size={28} /></button>
            {hits.length > 0 && (
              <div className="absolute left-0 right-0 top-[72px] z-20 max-h-[50dvh] overflow-y-auto rounded-2xl border-2 border-line bg-surface shadow-card dark:border-white/10 dark:bg-[#201c17]">
                {hits.map((it) => (
                  <button type="button" key={it.id} onClick={() => add(it)} className="flex w-full items-center justify-between gap-3 border-b border-line px-4 py-3 text-left last:border-0 dark:border-white/10">
                    <span className="min-w-0"><span className="block truncate text-[15px] font-bold text-ink dark:text-white">{it.n}</span><span className="block text-[12px] font-semibold text-muted">{it.b} · stock {it.q}</span></span>
                    <span className="text-[15px] font-extrabold tabular-nums text-ink dark:text-white">{rs(it.p)}</span>
                  </button>
                ))}
              </div>
            )}
          </form>
          <div className="mt-3 space-y-2">
            {lines.length === 0 && <Card className="py-12 text-center"><PackagePlus size={52} className="mx-auto text-hint" /><p className="mt-2 text-[17px] font-extrabold text-muted">Scan what arrived</p><p className="text-[13px] font-semibold text-hint">Jo maal aaya hai woh scan karein</p></Card>}
            {lines.map((l) => (
              <Card key={l.item.id} className="!p-3">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1"><div className="truncate text-[16px] font-extrabold text-ink dark:text-white">{l.item.n}</div><div className="text-[12px] font-semibold text-muted">{l.item.b} · in shop now {l.item.q}</div></div>
                  <button onClick={() => setLines((x) => x.filter((y) => y.item.id !== l.item.id))} aria-label="Remove" className="flex h-10 w-10 items-center justify-center rounded-full bg-danger-soft text-danger"><Trash2 size={18} /></button>
                </div>
                <div className="mt-2 grid grid-cols-3 gap-2">
                  <Field label="How many came"><input value={l.qty} onChange={(e) => upd(l.item.id, "qty", e.target.value)} inputMode="numeric" placeholder="0" className={`${inputCls} !border-[#0f766e] text-center`} /></Field>
                  <Field label="Sale price"><input value={l.price} onChange={(e) => upd(l.item.id, "price", e.target.value)} inputMode="numeric" className={`${inputCls} text-center`} /></Field>
                  <Field label="Cost (optional)"><input value={l.cost} onChange={(e) => upd(l.item.id, "cost", e.target.value)} inputMode="numeric" placeholder="same" className={`${inputCls} text-center`} /></Field>
                </div>
              </Card>
            ))}
          </div>
        </div>
        <div className="space-y-4">
          <Card>
            <Field label="Supplier / from where"><input value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="e.g. Karkhana, Head Office" className={inputCls} /></Field>
            <div className="mt-3"><Field label="Supplier bill no. (optional)"><input value={ref} onChange={(e) => setRef(e.target.value)} className={inputCls} /></Field></div>
            <div className="mt-4 flex items-end justify-between"><span className="text-[13px] font-extrabold uppercase text-muted">Pieces</span><span className="text-[34px] font-extrabold leading-none tabular-nums text-ink dark:text-white">{totalQty}</span></div>
            <Big className="mt-3 w-full !min-h-[64px] !text-[20px]" tone="bg-[#0f766e] text-white" disabled={!ready} busy={busy} onClick={save}>SAVE STOCK IN</Big>
          </Card>
          <Card>
            <h2 className="text-[15px] font-extrabold text-ink dark:text-white">Last deliveries</h2>
            <div className="mt-1 divide-y divide-line dark:divide-white/10">
              {past.length === 0 && <p className="py-4 text-center text-[13px] font-semibold text-muted">None yet</p>}
              {past.map((g) => (
                <div key={g.id} className="py-2"><div className="flex justify-between text-[14px] font-bold text-ink dark:text-white"><span>{g.grn_no}</span><span className="tabular-nums">{g.total_qty} pcs</span></div>
                  <div className="text-[12px] font-semibold text-muted">{g.received_date} · {g.supplier ?? "—"}{g.invoice_ref ? " · bill " + g.invoice_ref : ""} · {g.created_name ?? ""}</div></div>
              ))}
            </div>
          </Card>
        </div>
      </div>
      {cam && <CameraScanner onClose={() => setCam(false)} onCode={(c) => { const it = findByBarcode(c); if (it) add(it); else { beep(false); setErr(`Barcode ${c} is not in the product list`); } }} />}
    </PosPage>
  );
}
