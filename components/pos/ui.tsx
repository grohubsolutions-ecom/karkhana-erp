"use client";
/* SHOP TESTING — the pieces every till screen is built from.
 *
 * These are thin: the page padding, header, sheet and card are the same ones
 * Shops Sales uses (components/retail/kit.tsx), so a till screen is laid out
 * and themed exactly like every other department screen — title on the left,
 * actions on the right, glass cards underneath.
 *
 * What is added here is only what a counter needs on top of that: one big
 * button, fixed-choice chips (staff misspell anything they have to type), the
 * camera scanner, and the printed bill and labels.
 */
import { useEffect, useRef, useState } from "react";
import { Camera, Loader2, MessageCircle, Printer, X, type LucideIcon } from "lucide-react";
import { Shell, PageHeader, Sheet as KitSheet } from "@/components/retail/kit";
import { rs, waLink, type Receipt } from "@/lib/pos";

/** A till screen: the department's page padding and header. `Icon` and `tone`
 *  are accepted for older callers and ignored — the frame names the screen. */
export function PosPage({ title, subtitle, right, children }: {
  title: string; subtitle?: string; Icon?: LucideIcon; tone?: string; back?: string | null; right?: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <Shell>
      <PageHeader title={title} subtitle={subtitle}>{right}</PageHeader>
      <div className="mt-5">{children}</div>
    </Shell>
  );
}

/* ONE BUTTON, FOUR MEANINGS — and the meaning never changes between screens.
     primary  the dark glass pill every department uses for its main action
     go       green: money in, confirm, finished
     warn     the careful one: a return, a difference
     soft     secondary — outlined, sits back */
export type Tone = "primary" | "go" | "warn" | "soft";
const TONES: Record<Tone, string> = {
  primary: "bg-ink text-white hover:opacity-90 dark:bg-white dark:text-[#141414]",
  go: "bg-emerald-600 text-white hover:bg-emerald-700",
  warn: "bg-danger text-white hover:opacity-90",
  soft: "border border-line bg-surface text-ink hover:bg-panel dark:border-white/10 dark:bg-white/[0.06] dark:text-white dark:hover:bg-white/[0.12]",
};
export function Big({ children, onClick, tone = "primary", Icon, disabled, busy, className = "", type = "button" }: {
  children: React.ReactNode; onClick?: () => void; tone?: Tone; Icon?: LucideIcon; disabled?: boolean; busy?: boolean; className?: string; type?: "button" | "submit";
}) {
  return (
    <button type={type} onClick={onClick} disabled={disabled || busy}
      className={`flex min-h-[48px] items-center justify-center gap-2 rounded-full px-5 text-[14px] font-bold transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 ${TONES[tone]} ${className}`}>
      {busy ? <Loader2 size={17} className="animate-spin" /> : Icon ? <Icon size={17} /> : null}
      {children}
    </button>
  );
}

/** The department's glass card. */
export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`rounded-card border border-line bg-surface p-4 sm:p-5 dark:border-white/[0.06] dark:bg-[#201c17] ${className}`}>{children}</div>;
}

/** A choice you tap: a picture, a word, and a second word in Roman Urdu.
 *  Soft tint when idle, a dark rim when chosen — the same language as the
 *  department's menu, where the open item is the one that is filled in. */
export function PickTile({ label, sub, Icon, on, dim, onClick, tint = "bg-panel", big }: {
  label: string; sub?: string; Icon: LucideIcon; on?: boolean; dim?: boolean; onClick?: () => void; tint?: string; big?: boolean;
}) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on}
      className={`flex w-full items-center gap-3 rounded-card border p-3 text-left transition active:scale-[0.98] dark:bg-[#201c17] ${big ? "min-h-[84px]" : "min-h-[64px]"} ${
        on ? "border-ink bg-surface ring-1 ring-ink dark:border-white dark:ring-white" : `border-line ${tint} dark:border-white/[0.06]`} ${dim ? "opacity-55" : ""}`}>
      <span className={`flex flex-none items-center justify-center rounded-full bg-ink text-white dark:bg-white dark:text-[#141414] ${big ? "h-11 w-11" : "h-9 w-9"}`}><Icon size={big ? 20 : 16} /></span>
      <span className="min-w-0 leading-tight">
        <span className={`block truncate font-bold text-ink dark:text-[#f4f1ea] ${big ? "text-[15px]" : "text-[13.5px]"}`}>{label}</span>
        {sub && <span className="block truncate text-[11.5px] text-muted dark:text-[#a89f93]">{sub}</span>}
      </span>
    </button>
  );
}

/** A soft coloured figure tile, the same shape as the department's stat cards. */
export function Tile({ label, value, hint, tint = "bg-periwinkle-soft", Icon }: { label: string; value: React.ReactNode; hint?: React.ReactNode; tint?: string; Icon?: LucideIcon }) {
  return (
    <div className={`rounded-card border border-line ${tint} p-4 dark:border-white/[0.06] dark:bg-[#201c17]`}>
      {Icon && <span className="mb-3 flex h-9 w-9 items-center justify-center rounded-full bg-ink text-white dark:bg-white dark:text-[#141414]"><Icon size={16} /></span>}
      <div className="text-[20px] font-extrabold tabular-nums text-ink dark:text-[#f4f1ea]">{value}</div>
      <div className="text-[12px] font-medium text-muted dark:text-[#a89f93]">{label}</div>
      {hint && <div className="mt-0.5 text-[11px] text-muted dark:text-[#8a8175]">{hint}</div>}
    </div>
  );
}

export function ErrorBar({ msg, onClose }: { msg: string; onClose?: () => void }) {
  if (!msg) return null;
  return (
    <div role="alert" className="mb-4 flex items-start gap-3 rounded-xl2 border border-danger/40 bg-danger-soft px-4 py-3 text-[13.5px] font-semibold text-[#8a2d22] dark:bg-danger/15 dark:text-[#f3b3aa]">
      <span className="flex-1">{msg}</span>
      {onClose && <button onClick={onClose} aria-label="Close" className="rt-tight flex-none"><X size={16} /></button>}
    </div>
  );
}

export function OkBar({ msg, onClose }: { msg: string; onClose?: () => void }) {
  if (!msg) return null;
  return (
    <div className="mb-4 flex items-start gap-3 rounded-xl2 border border-success/50 bg-success-soft px-4 py-3 text-[13.5px] font-semibold text-[#1f6b2c] dark:bg-success/15 dark:text-[#b7e3bd]" onClick={onClose}>
      <span className="flex-1">{msg}</span>
    </div>
  );
}

/** The department's sheet: slides up on a phone, a dialog on a computer. */
export const Sheet = KitSheet;

export const inputCls = "h-12 w-full rounded-xl2 border border-line bg-surface px-3.5 text-[15px] font-semibold text-ink outline-none transition placeholder:font-normal placeholder:text-hint focus:border-ink dark:border-white/10 dark:bg-white/[0.06] dark:text-white dark:focus:border-white/60";

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block"><span className="mb-1.5 block text-[12px] font-semibold text-muted dark:text-[#a89f93]">{label}</span>{children}</label>;
}

/** Fixed choices as chips — the same pill track the department's tabs use. */
export function Choices({ options, value, onChange }: { options: string[]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button key={o} type="button" onClick={() => onChange(o)}
          className={`min-h-[40px] rounded-full px-4 text-[12.5px] font-semibold transition ${value === o ? "bg-ink text-white dark:bg-white dark:text-[#141414]" : "bg-panel text-muted hover:text-ink dark:bg-white/[0.06] dark:text-[#a89f93] dark:hover:text-white"}`}>
          {o}
        </button>
      ))}
    </div>
  );
}

/* ── camera scanner ────────────────────────────────────────────────────────
   Uses the barcode reader built into Chrome on Android. Where the phone does
   not have one (iPhone), it says so and the number can be typed instead. */
type Detector = { detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]> };
export const cameraScanSupported = () => typeof window !== "undefined" && "BarcodeDetector" in window;

export function CameraScanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useState("");
  const cb = useRef(onCode); cb.current = onCode;
  useEffect(() => {
    let stream: MediaStream | null = null; let alive = true; let timer = 0; let last = ""; let lastAt = 0;
    (async () => {
      if (!cameraScanSupported()) { setErr("This phone cannot scan with the camera. Type the barcode number instead."); return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        if (!alive || !video.current) return;
        video.current.srcObject = stream; await video.current.play();
        const BD = (window as unknown as { BarcodeDetector: new (o?: unknown) => Detector }).BarcodeDetector;
        const det = new BD({ formats: ["code_128", "ean_13", "ean_8", "upc_a", "upc_e", "code_39", "itf", "codabar"] });
        const tick = async () => {
          if (!alive || !video.current) return;
          try {
            const found = await det.detect(video.current);
            const v = found[0]?.rawValue;
            /* The same tag stays in view for a second or two — report it once. */
            if (v && (v !== last || Date.now() - lastAt > 2500)) { last = v; lastAt = Date.now(); cb.current(v); }
          } catch { /* a frame that could not be read is not an error */ }
          timer = window.setTimeout(tick, 220);
        };
        tick();
      } catch { setErr("Camera did not open. Allow camera permission for this site, then try again."); }
    })();
    return () => { alive = false; window.clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, []);
  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-black">
      <div className="flex items-center justify-between p-3 text-white">
        <span className="flex items-center gap-2 text-[17px] font-extrabold"><Camera size={22} /> Scan barcode</span>
        <button onClick={onClose} aria-label="Close" className="flex h-11 w-11 items-center justify-center rounded-full bg-white/20"><X size={22} /></button>
      </div>
      <div className="relative flex-1">
        <video ref={video} playsInline muted className="h-full w-full object-cover" />
        <div className="pointer-events-none absolute inset-x-8 top-1/2 h-28 -translate-y-1/2 rounded-card border-2 border-white/90" />
      </div>
      {err && <div className="bg-danger p-4 text-center text-[15px] font-bold text-white">{err}</div>}
    </div>
  );
}

/* ── the bill: on paper, and on screen with its buttons ─────────────────── */
export function PrintBill({ r }: { r: Receipt }) {
  const disc = r.gross - r.net;
  const ret = r.kind === "return";
  const num = (v: number) => Math.round(Math.abs(v)).toLocaleString("en-PK");
  return (
    <div className="pos-print pos-bill">
      {/* Zero page margin while a bill is on screen: the roll has no room for
          the browser's own header/footer text. Labels keep their 3mm. */}
      <style>{"@media print{@page{margin:0}}"}</style>
      <h1>{r.shop?.receipt_title || r.branch}</h1>
      {r.shop?.receipt_address && <div className="c">{r.shop.receipt_address}</div>}
      {r.shop?.receipt_phone && <div className="c">{r.shop.receipt_phone}</div>}
      <div className="meta">
        <span>{ret ? "RETURN" : "Bill"} # <b>{r.invoice_no}</b>{r.ref_invoice ? ` (bill ${r.ref_invoice})` : ""}</span>
        <span>{new Date(r.sold_at).toLocaleString("en-PK", { dateStyle: "medium", timeStyle: "short" })}</span>
      </div>
      {r.cashier_name && <div>Cashier: {r.cashier_name}</div>}
      {r.customer_name && <div>Customer: {r.customer_name}</div>}
      <table className="items">
        <colgroup><col className="c-item" /><col className="c-qty" /><col className="c-rate" /><col className="c-amt" /></colgroup>
        <thead><tr><th>Item</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead>
        <tbody>
          {r.lines.map((l) => (
            <tr key={l.id}>
              <td>
                <span className="nm">{l.name}</span>
                <span className="sku">{l.barcode}{l.discount > 0 ? ` · disc -${num(l.discount)}` : ""}</span>
              </td>
              <td className="num">{Math.abs(l.qty)}</td>
              <td className="num">{num(l.price)}</td>
              <td className="num">{num(l.net)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <table className="tot"><tbody>
        <tr><td>Items</td><td className="num">{Math.abs(r.items)}</td></tr>
        {!ret && disc > 0 && <><tr><td>Gross</td><td className="num">{rs(r.gross)}</td></tr><tr><td>Discount</td><td className="num">- {rs(disc)}</td></tr></>}
        <tr className="big"><td>{ret ? "REFUND" : "TOTAL"}</td><td className="num">{rs(Math.abs(r.net))}</td></tr>
        {!ret && r.paid_cash > 0 && <tr><td>Cash</td><td className="num">{rs(r.paid_cash)}</td></tr>}
        {!ret && r.paid_card > 0 && <tr><td>Card</td><td className="num">{rs(r.paid_card)}</td></tr>}
        {!ret && r.paid_jazzcash > 0 && <tr><td>JazzCash</td><td className="num">{rs(r.paid_jazzcash)}</td></tr>}
        {!ret && r.paid_credit > 0 && <tr><td>Credit (udhaar)</td><td className="num">{rs(r.paid_credit)}</td></tr>}
        {!ret && r.cash_received != null && r.cash_received > r.paid_cash && <tr><td>Change</td><td className="num">{rs(r.cash_received - r.paid_cash)}</td></tr>}
      </tbody></table>
      <div className="foot">
        {r.shop?.receipt_footer && <div>{r.shop.receipt_footer}</div>}
        <div className="thanks">Thank you for shopping!</div>
      </div>
    </div>
  );
}

/** What the cashier sees the moment a bill is saved: the amount, the change
 *  to give back, then three buttons — print, WhatsApp (green), next customer. */
export function BillDone({ r, onNext }: { r: Receipt; onNext: () => void }) {
  const [phone, setPhone] = useState(r.customer_phone ?? "");
  const link = waLink(r, phone);
  const change = r.cash_received != null ? r.cash_received - r.paid_cash : 0;
  const ret = r.kind === "return";
  return (
    <div>
      <PrintBill r={r} />
      <div className={`rounded-card border border-line p-5 text-center dark:border-white/[0.06] ${ret ? "bg-salmon-soft" : "bg-success-soft"} dark:bg-white/[0.05]`}>
        <div className="text-[12px] font-semibold text-muted dark:text-[#a89f93]">{ret ? "Return" : "Bill"} # {r.invoice_no} · {ret ? "give this money back" : "saved"}</div>
        <div className="mt-1 text-[36px] font-extrabold leading-none tabular-nums text-ink dark:text-[#f4f1ea]">{rs(Math.abs(r.net))}</div>
        {change > 0 && (
          <div className="mt-4 rounded-xl2 border border-line bg-surface px-4 py-3 dark:border-white/10 dark:bg-white/[0.06]">
            <div className="text-[12px] font-semibold text-muted dark:text-[#a89f93]">Give back · Wapas dein</div>
            <div className="text-[28px] font-extrabold leading-none tabular-nums text-ink dark:text-white">{rs(change)}</div>
          </div>
        )}
      </div>
      <div className="mt-4 grid gap-2.5">
        <Big Icon={Printer} tone="primary" onClick={() => window.print()}>Print bill</Big>
        <div className="rounded-card border border-line p-3 dark:border-white/[0.06]">
          <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="Customer mobile 03xx…" className={inputCls} />
          <a href={link ?? undefined} target="_blank" rel="noreferrer" aria-disabled={!link}
            className={`mt-2.5 flex min-h-[48px] items-center justify-center gap-2 rounded-full bg-emerald-600 px-5 text-[14px] font-bold text-white transition hover:bg-emerald-700 ${link ? "" : "pointer-events-none opacity-40"}`}>
            <MessageCircle size={17} /> Send bill on WhatsApp
          </a>
        </div>
        <Big tone="soft" onClick={onNext}>Next customer</Big>
      </div>
    </div>
  );
}

/** A Code 128 barcode as SVG. The library is loaded only when a barcode is drawn. */
export function Barcode({ value, height = 44 }: { value: string; height?: number }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    let live = true;
    import("jsbarcode").then((m) => {
      if (!live || !ref.current) return;
      try { m.default(ref.current, value, { format: "CODE128", height, width: 1.6, margin: 0, fontSize: 12, textMargin: 1 }); } catch { /* not encodable */ }
    });
    return () => { live = false; };
  }, [value, height]);
  return <svg ref={ref} />;
}

/** One 50×30mm label per piece. */
export function PrintLabels({ labels }: { labels: { barcode: string; name: string; price: number; copies: number }[] }) {
  return (
    <div className="pos-print pos-labels">
      {labels.flatMap((l) => Array.from({ length: Math.max(0, Math.min(l.copies, 500)) }, (_, i) => (
        <div className="pos-label" key={l.barcode + "-" + i}>
          <div className="nm">{l.name}</div>
          <Barcode value={l.barcode} />
          <div className="pr">{rs(l.price)}</div>
        </div>
      )))}
    </div>
  );
}
