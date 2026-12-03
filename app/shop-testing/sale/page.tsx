"use client";
/* SALE — the counter.
 *
 * Scan, scan, scan, press the green button. That is the whole screen.
 *
 *   · The box at the top always has the cursor, so a USB scanner just works:
 *     it types the number and presses Enter. On a phone the camera button
 *     does the same job.
 *   · Typing letters instead searches by name, price or department.
 *   · Prices are never typed. They come from the product list; the database
 *     prices the bill again when it is saved, so the screen cannot be wrong
 *     in the customer's favour or against them.
 *   · RETURN is the same screen turned orange: give the bill number, tick
 *     what came back, and it says how much to hand over.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ShoppingCart, Camera, Minus, Plus, Trash2, Percent, Banknote, CreditCard, Smartphone, NotebookPen, Undo2, Split, Search } from "lucide-react";
import { PosPage, Big, Card, ErrorBar, Sheet, Field, Choices, CameraScanner, BillDone, PickTile, inputCls } from "@/components/pos/ui";
import { beep, bumpStock, findByBarcode, n0, pos, rs, smartFind, useCatalog, useShop, uuid, type Item, type Receipt } from "@/lib/pos";

type Line = { item: Item; qty: number };
type Method = "cash" | "card" | "jazzcash" | "credit" | "split";

const DISCOUNT_REASONS = ["Regular customer", "Bulk purchase", "Damaged piece", "Manager said", "Other"];
const RETURN_REASONS = ["Size issue", "Colour issue", "Defect", "Changed mind", "Other"];
const finePointer = () => typeof window !== "undefined" && window.matchMedia("(pointer: fine)").matches;

export default function SalePage() {
  const shop = useShop();
  const { items, loading, err: catErr } = useCatalog();
  const [cart, setCart] = useState<Line[]>([]);
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  const [flash, setFlash] = useState<"" | "ok" | "bad">("");
  const [cam, setCam] = useState(false);
  const [discount, setDiscount] = useState(0);
  const [reason, setReason] = useState("");
  const [discOpen, setDiscOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const [retOpen, setRetOpen] = useState(false);
  const [done, setDone] = useState<Receipt | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const clientId = useRef(uuid());

  const anySheet = discOpen || payOpen || retOpen || cam || !!done;
  const refocus = useCallback(() => { if (finePointer()) box.current?.focus(); }, []);
  useEffect(() => { if (!anySheet) refocus(); }, [anySheet, refocus]);

  const gross = useMemo(() => cart.reduce((t, l) => t + l.item.p * l.qty, 0), [cart]);
  const pieces = useMemo(() => cart.reduce((t, l) => t + l.qty, 0), [cart]);
  const disc = Math.min(discount, gross);
  const total = gross - disc;
  const maxDisc = Math.floor(gross * n0(shop?.max_discount_pct) / 100);

  const add = useCallback((it: Item) => {
    setCart((c) => {
      const i = c.findIndex((l) => l.item.id === it.id);
      if (i < 0) return [{ item: it, qty: 1 }, ...c];
      const n = [...c]; n[i] = { ...n[i], qty: n[i].qty + 1 };
      /* The line just scanned moves to the top, where the cashier is looking. */
      n.unshift(n.splice(i, 1)[0]);
      return n;
    });
    beep(true); setFlash("ok"); setErr(""); setText("");
    window.setTimeout(() => setFlash(""), 250);
  }, []);

  const scan = useCallback((code: string) => {
    const it = findByBarcode(code);
    if (it) { add(it); return true; }
    beep(false); setFlash("bad"); window.setTimeout(() => setFlash(""), 600);
    setErr(`Barcode ${code} is not in this shop's product list`);
    return false;
  }, [add]);

  const hits = useMemo(() => {
    const t = text.trim();
    if (t.length < 2 || /^\d{5,}$/.test(t)) return [];
    return smartFind(items, t, 8).hits;
  }, [text, items]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    if (findByBarcode(t)) { scan(t); return; }
    if (hits.length === 1) { add(hits[0]); return; }
    if (hits.length === 0) scan(t);
  }

  const setQty = (id: number, qty: number) =>
    setCart((c) => qty <= 0 ? c.filter((l) => l.item.id !== id) : c.map((l) => l.item.id === id ? { ...l, qty } : l));

  function reset() {
    setCart([]); setDiscount(0); setReason(""); setDone(null); setErr(""); setText("");
    clientId.current = uuid();
  }

  return (
    <PosPage title="Sale" subtitle="Scan each item, then press Pay. Prices come from the product list."
      right={<button onClick={() => setRetOpen(true)} className="flex items-center justify-center gap-2 rounded-full border border-line bg-surface px-4 py-2 text-[13px] font-semibold text-ink transition hover:bg-panel dark:border-white/10 dark:bg-white/[0.06] dark:text-white dark:hover:bg-white/[0.12]"><Undo2 size={14} /> Return</button>}>
      <ErrorBar msg={err || catErr} onClose={() => setErr("")} />

      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        <div>
          <form onSubmit={submit} className="relative flex gap-2">
            <div className="relative flex-1">
              <Search size={22} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
              <input ref={box} value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" enterKeyHint="search"
                placeholder={loading ? "Loading products…" : "Scan barcode, or type name / price"}
                className={`${inputCls} h-16 pl-12 text-[20px] ${flash === "ok" ? "!border-[#15803d] bg-success-soft" : flash === "bad" ? "!border-danger bg-danger-soft" : ""}`} />
            </div>
            <button type="button" onClick={() => setCam(true)} aria-label="Scan with camera"
              className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl2 bg-ink text-white lg:hidden"><Camera size={28} /></button>
            {hits.length > 0 && (
              <div className="absolute left-0 right-0 top-[72px] z-20 max-h-[60dvh] overflow-y-auto rounded-xl2 border border-line bg-surface dark:border-white/[0.06] dark:bg-[#201c17]">
                {hits.map((it) => (
                  <button type="button" key={it.id} onClick={() => add(it)}
                    className="flex w-full items-center gap-3 border-b border-line px-4 py-3 text-left last:border-0 active:bg-panel dark:border-white/10">
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[16px] font-semibold text-ink dark:text-[#e7e2d8]">{it.n}</span>
                      <span className="block text-[12px] text-muted dark:text-[#a89f93]">{it.b} · {it.d ?? "—"} · stock {it.q}</span>
                    </span>
                    <span className="text-[17px] font-extrabold tabular-nums text-ink dark:text-white">{rs(it.p)}</span>
                  </button>
                ))}
              </div>
            )}
          </form>

          <div className="mt-3 space-y-2">
            {cart.length === 0 && (
              <Card className="py-14 text-center">
                <ShoppingCart size={56} className="mx-auto text-hint" />
                <p className="mt-3 text-[18px] font-extrabold text-muted">Scan the first item</p>
                <p className="text-[14px] font-semibold text-hint">Pehla item scan karein</p>
              </Card>
            )}
            {cart.map((l) => (
              <Card key={l.item.id} className="flex items-center gap-3 !p-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[15px] font-extrabold tracking-tight text-ink dark:text-[#f4f1ea]">{l.item.n}</div>
                  <div className="text-[13px] text-muted dark:text-[#a89f93]">{l.item.b} · {rs(l.item.p)} each{l.item.q - l.qty < 0 ? " · stock shows 0" : ""}</div>
                </div>
                <div className="flex items-center gap-1">
                  <button onClick={() => setQty(l.item.id, l.qty - 1)} aria-label="Less" className="flex h-12 w-12 items-center justify-center rounded-full bg-panel text-ink dark:bg-white/10 dark:text-white">{l.qty === 1 ? <Trash2 size={20} className="text-danger" /> : <Minus size={22} />}</button>
                  <span className="w-9 text-center text-[22px] font-extrabold tabular-nums text-ink dark:text-white">{l.qty}</span>
                  <button onClick={() => setQty(l.item.id, l.qty + 1)} aria-label="More" className="flex h-12 w-12 items-center justify-center rounded-full bg-panel text-ink dark:bg-white/10 dark:text-white"><Plus size={22} /></button>
                </div>
                <div className="w-[92px] text-right text-[18px] font-extrabold tabular-nums text-ink dark:text-white">{rs(l.item.p * l.qty)}</div>
              </Card>
            ))}
          </div>
        </div>

        {/* The total and the two buttons. Beside the list on a laptop; stuck to
            the bottom of the screen on a phone so it is never scrolled away. */}
        <div className="max-lg:fixed max-lg:inset-x-0 max-lg:bottom-0 max-lg:z-30 max-lg:border-t max-lg:border-line max-lg:bg-surface/95 max-lg:p-3 max-lg:backdrop-blur max-md:bottom-[calc(76px+env(safe-area-inset-bottom))] max-md:mx-2.5 max-md:rounded-card max-md:border max-lg:dark:border-white/[0.08] max-lg:dark:bg-[#201c17]/95 lg:sticky lg:top-6 lg:self-start">
          <Card className="max-lg:!border-0 max-lg:!p-0 max-lg:!shadow-none">
            <div className="flex items-end justify-between gap-3">
              <div>
                <div className="text-[13px] font-medium text-muted dark:text-[#a89f93]">{pieces} items{disc > 0 ? ` · discount ${rs(disc)}` : ""}</div>
                <div className="text-[13px] font-extrabold uppercase tracking-wide text-muted">Total</div>
              </div>
              <div className="text-[40px] font-extrabold leading-none tabular-nums text-ink dark:text-white">{rs(total)}</div>
            </div>
            <div className="mt-3 grid grid-cols-[auto_1fr] gap-2">
              <Big Icon={Percent} tone="soft" disabled={!cart.length} onClick={() => setDiscOpen(true)} className="!px-4">Discount</Big>
              <Big Icon={Banknote} tone="go" disabled={!cart.length} onClick={() => setPayOpen(true)} className="!text-[15px]">PAY</Big>
            </div>
          </Card>
        </div>
      </div>
      <div className="h-56 lg:hidden" />

      {cam && <CameraScanner onClose={() => setCam(false)} onCode={(c) => { scan(c); }} />}

      <Sheet open={discOpen} onClose={() => setDiscOpen(false)} title="Discount">
        <p className="mb-3 text-[14px] font-medium text-muted dark:text-[#a89f93]">This shop may give up to {rs(maxDisc)} on this bill ({n0(shop?.max_discount_pct)}%).</p>
        <Field label="Discount in rupees">
          <input value={discount || ""} onChange={(e) => setDiscount(Math.max(0, n0(e.target.value)))} inputMode="numeric" className={inputCls} placeholder="0" />
        </Field>
        <div className="mt-2 flex gap-2">
          {[5, 10].map((p) => <button key={p} onClick={() => setDiscount(Math.floor(gross * p / 100))} className="h-12 flex-1 rounded-xl2 bg-panel text-[16px] font-extrabold text-ink dark:bg-white/10 dark:text-white">{p}%</button>)}
          <button onClick={() => { setDiscount(0); setReason(""); }} className="h-12 flex-1 rounded-xl2 bg-danger-soft text-[16px] font-extrabold text-[#8a2d22]">None</button>
        </div>
        <div className="mt-4"><Field label="Why? (must choose)"><Choices options={DISCOUNT_REASONS} value={reason} onChange={setReason} /></Field></div>
        <Big className="mt-5 w-full" tone="primary" disabled={disc > 0 && !reason} onClick={() => setDiscOpen(false)}>OK</Big>
      </Sheet>

      {payOpen && (
        <PaySheet total={total} onClose={() => setPayOpen(false)}
          onPay={async (pay, received, cust) => {
            const r = await pos<Receipt>("pos_complete_sale", { p: {
              branch_id: shop?.branch_id, client_id: clientId.current, kind: "sale",
              discount: disc, discount_reason: disc > 0 ? reason : null, cash_received: received,
              customer_name: cust.name, customer_phone: cust.phone, pay,
              lines: cart.map((l) => ({ product_id: l.item.id, qty: l.qty })),
            } });
            cart.forEach((l) => bumpStock(l.item.id, -l.qty));
            setPayOpen(false); setDone(r);
          }} />
      )}

      {retOpen && shop && <ReturnSheet branch={shop.branch_id} onClose={() => setRetOpen(false)} onDone={(r) => { setRetOpen(false); setDone(r); }} />}

      <Sheet open={!!done} onClose={reset} title={done?.kind === "return" ? "Return saved" : "Bill saved"}>
        {done && <BillDone r={done} onNext={reset} />}
      </Sheet>
    </PosPage>
  );
}

/* HOW IS THE CUSTOMER PAYING?
   Four big buttons. Cash asks what the customer handed over and shows the
   change in huge figures — the sum people get wrong at a busy counter. */
function PaySheet({ total, onClose, onPay }: {
  total: number; onClose: () => void;
  onPay: (pay: Record<string, number>, received: number | null, cust: { name: string | null; phone: string | null }) => Promise<void>;
}) {
  const [method, setMethod] = useState<Method>("cash");
  const [received, setReceived] = useState("");
  const [split, setSplit] = useState({ cash: "", card: "", jazzcash: "" });
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const rec = n0(received);
  const change = rec - total;
  const splitSum = n0(split.cash) + n0(split.card) + n0(split.jazzcash);
  const notes = useMemo(() => {
    const out = new Set<number>();
    for (const step of [100, 500, 1000, 5000]) { const v = Math.ceil(total / step) * step; if (v > total) out.add(v); }
    return [...out].slice(0, 4);
  }, [total]);

  const ok = method === "cash" ? (received === "" || rec >= total)
    : method === "split" ? Math.abs(splitSum - total) < 1
    : method === "credit" ? name.trim().length > 1 : true;

  async function go() {
    setBusy(true); setErr("");
    const pay = method === "split" ? { cash: n0(split.cash), card: n0(split.card), jazzcash: n0(split.jazzcash) } : { [method]: total };
    try {
      await onPay(pay, method === "cash" && received !== "" ? rec : null, { name: name.trim() || null, phone: phone.trim() || null });
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }

  const M: { k: Method; label: string; sub: string; Icon: typeof Banknote; tone: string }[] = [
    { k: "cash", label: "CASH", sub: "Naqad", Icon: Banknote, tone: "bg-success-soft" },
    { k: "card", label: "CARD", sub: "Machine", Icon: CreditCard, tone: "bg-periwinkle-soft" },
    { k: "jazzcash", label: "JAZZCASH", sub: "Mobile", Icon: Smartphone, tone: "bg-salmon-soft" },
    { k: "credit", label: "UDHAAR", sub: "Credit", Icon: NotebookPen, tone: "bg-amber-soft" },
  ];

  return (
    <Sheet open onClose={onClose} title={`Pay ${rs(total)}`}>
      <ErrorBar msg={err} />
      <div className="grid grid-cols-2 gap-2">
        {M.map(({ k, label, sub, Icon, tone }) => (
          <PickTile key={k} label={label} sub={sub} Icon={Icon} tint={tone} on={method === k} onClick={() => setMethod(k)} />
        ))}
      </div>
      <button onClick={() => setMethod("split")} className={`mt-2 flex h-12 w-full items-center justify-center gap-2 rounded-xl2 border-2 text-[14px] font-extrabold ${method === "split" ? "border-ink bg-ink text-white" : "border-line text-ink dark:border-white/15 dark:text-white"}`}>
        <Split size={18} /> Part cash, part card
      </button>

      {method === "cash" && (
        <div className="mt-4">
          <Field label="Customer gave / Customer ne diye">
            <input value={received} onChange={(e) => setReceived(e.target.value)} inputMode="numeric" placeholder={String(Math.round(total))} className={`${inputCls} h-16 text-[26px]`} />
          </Field>
          <div className="mt-2 flex gap-2">
            <button onClick={() => setReceived("")} className="h-12 flex-1 rounded-xl2 bg-panel text-[14px] font-extrabold text-ink dark:bg-white/10 dark:text-white">Exact</button>
            {notes.map((v) => <button key={v} onClick={() => setReceived(String(v))} className="h-12 flex-1 rounded-xl2 bg-panel text-[15px] font-extrabold tabular-nums text-ink dark:bg-white/10 dark:text-white">{v.toLocaleString("en-PK")}</button>)}
          </div>
          {received !== "" && (
            <div className={`mt-3 rounded-xl2 p-4 text-center ${change >= 0 ? "bg-success-soft text-[#15803d]" : "bg-danger-soft text-[#8a2d22]"}`}>
              <div className="text-[13px] font-extrabold">{change >= 0 ? "Give back / Wapas dein" : "Still short / Kam hain"}</div>
              <div className="text-[36px] font-extrabold leading-none tabular-nums">{rs(Math.abs(change))}</div>
            </div>
          )}
        </div>
      )}
      {method === "split" && (
        <div className="mt-4 grid gap-2">
          {(["cash", "card", "jazzcash"] as const).map((k) => (
            <Field key={k} label={k === "cash" ? "Cash" : k === "card" ? "Card" : "JazzCash"}>
              <input value={split[k]} onChange={(e) => setSplit({ ...split, [k]: e.target.value })} inputMode="numeric" placeholder="0" className={inputCls} />
            </Field>
          ))}
          <div className={`text-center text-[15px] font-extrabold ${Math.abs(splitSum - total) < 1 ? "text-[#15803d]" : "text-danger"}`}>
            {Math.abs(splitSum - total) < 1 ? "Matches the bill" : `${rs(Math.abs(total - splitSum))} ${splitSum < total ? "still to enter" : "too much"}`}
          </div>
        </div>
      )}
      {method === "credit" && (
        <div className="mt-4"><Field label="Customer name (needed for udhaar)"><input value={name} onChange={(e) => setName(e.target.value)} className={inputCls} /></Field></div>
      )}
      <div className="mt-4">
        <Field label="Customer mobile for WhatsApp bill (optional)">
          <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="03xx xxxxxxx" className={inputCls} />
        </Field>
      </div>
      <Big className="mt-5 w-full !min-h-[54px] !text-[15px]" tone="go" disabled={!ok} busy={busy} onClick={go}>DONE · {rs(total)}</Big>
    </Sheet>
  );
}

/* RETURN. The bill number is on the customer's receipt (or WhatsApp). The
   database decides what can still come back and how much is refunded, so a
   piece cannot be returned twice and a discounted piece is not refunded at
   full price. */
function ReturnSheet({ branch, onClose, onDone }: { branch: number; onClose: () => void; onDone: (r: Receipt) => void }) {
  const [no, setNo] = useState("");
  const [bill, setBill] = useState<Receipt | null>(null);
  const [qty, setQty] = useState<Record<number, number>>({});
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function find(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr(""); setBill(null); setQty({});
    try {
      const padded = /^\d+$/.test(no.trim()) ? no.trim().padStart(6, "0") : no.trim();
      const r = await pos<Receipt | null>("pos_find_bill", { p_branch: branch, p_invoice: padded });
      if (!r || r.kind !== "sale") setErr(`Bill ${padded} was not found in this shop`); else setBill(r);
    } catch (x) { setErr((x as Error).message); }
    setBusy(false);
  }
  const picked = bill ? bill.lines.filter((l) => (qty[l.id] ?? 0) > 0) : [];
  async function go() {
    if (!bill) return;
    setBusy(true); setErr("");
    try {
      /* product_id is on every line the database returns, even though the bill type above does not list it. */
      const lines = picked.map((l) => ({ product_id: (l as unknown as { product_id: number }).product_id, qty: qty[l.id] }));
      const r = await pos<Receipt>("pos_complete_sale", { p: { branch_id: branch, client_id: uuid(), kind: "return", ref_invoice: bill.invoice_no, discount_reason: reason, lines } });
      lines.forEach((l) => bumpStock(l.product_id, l.qty));
      onDone(r);
    } catch (x) { setErr((x as Error).message); setBusy(false); }
  }
  return (
    <Sheet open onClose={onClose} title="Return / Wapsi" wide>
      <ErrorBar msg={err} />
      <form onSubmit={find} className="flex gap-2">
        <input value={no} onChange={(e) => setNo(e.target.value)} inputMode="numeric" placeholder="Bill number on the receipt" className={inputCls} autoFocus />
        <Big type="submit" tone="primary" busy={busy && !bill}>Find</Big>
      </form>
      {bill && (
        <div className="mt-4">
          <p className="text-[14px] font-medium text-muted dark:text-[#a89f93]">Bill {bill.invoice_no} · {bill.sale_date} · {rs(bill.net)}. Choose what came back:</p>
          <div className="mt-2 space-y-2">
            {bill.lines.map((l) => (
              <div key={l.id} className="flex items-center gap-3 rounded-xl2 border border-line p-3 dark:border-white/10">
                <div className="min-w-0 flex-1"><div className="truncate text-[16px] font-semibold text-ink dark:text-[#e7e2d8]">{l.name}</div><div className="text-[12px] text-muted dark:text-[#a89f93]">Bought {l.qty} · {rs(l.net / l.qty)} each</div></div>
                <button onClick={() => setQty({ ...qty, [l.id]: Math.max(0, (qty[l.id] ?? 0) - 1) })} className="flex h-11 w-11 items-center justify-center rounded-full bg-panel text-ink dark:bg-white/10 dark:text-white"><Minus size={20} /></button>
                <span className="w-7 text-center text-[20px] font-extrabold tabular-nums text-ink dark:text-white">{qty[l.id] ?? 0}</span>
                <button onClick={() => setQty({ ...qty, [l.id]: Math.min(l.qty, (qty[l.id] ?? 0) + 1) })} className="flex h-11 w-11 items-center justify-center rounded-full bg-panel text-ink dark:bg-white/10 dark:text-white"><Plus size={20} /></button>
              </div>
            ))}
          </div>
          <div className="mt-4"><Field label="Why? (must choose)"><Choices options={RETURN_REASONS} value={reason} onChange={setReason} /></Field></div>
          <Big className="mt-5 w-full" Icon={Undo2} tone="warn" disabled={!picked.length || !reason} busy={busy} onClick={go}>Take back &amp; refund</Big>
        </div>
      )}
    </Sheet>
  );
}
