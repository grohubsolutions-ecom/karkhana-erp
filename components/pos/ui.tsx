"use client";
/* SHOP TESTING — the pieces every till screen is built from.
 *
 * THE RULE FOR THIS SECTION: somebody who cannot read should still get through
 * a sale. So every action is a big coloured button with a picture, the colours
 * always mean the same thing (green = money in / go, red = stop / remove,
 * amber = careful), and words are few and short.
 */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Camera, Loader2, MessageCircle, Printer, Store, X, type LucideIcon } from "lucide-react";
import { rs, useShop, useShops, waLink, type Receipt } from "@/lib/pos";

export function PosPage({ title, Icon, tone = "bg-ink", back = "/shop-testing", right, children }: {
  title: string; Icon?: LucideIcon; tone?: string; back?: string | null; right?: React.ReactNode; children: React.ReactNode;
}) {
  const shop = useShop();
  const { shops } = useShops();
  return (
    <div className="min-h-[100dvh] bg-canvas pb-10 dark:bg-[#17140f]">
      <header className={`sticky top-0 z-30 flex items-center gap-3 px-3 py-3 text-white shadow-soft sm:px-5 ${tone}`}>
        {back && (
          <Link href={back} aria-label="Back" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white/20 active:bg-white/30">
            <ArrowLeft size={24} />
          </Link>
        )}
        {Icon && <Icon size={26} className="shrink-0" />}
        <h1 className="min-w-0 flex-1 truncate text-[20px] font-extrabold tracking-tight">{title}</h1>
        {right}
        {shop && (shops.length > 1 ? (
          <Link href="/shop-testing?shop=1" className="flex max-w-[45%] items-center gap-1.5 rounded-full bg-white/20 px-3 py-2 text-[12px] font-bold">
            <Store size={14} className="shrink-0" /> <span className="truncate">{shop.name}</span>
          </Link>
        ) : (
          <span className="flex max-w-[45%] items-center gap-1.5 rounded-full bg-white/20 px-3 py-2 text-[12px] font-bold">
            <Store size={14} className="shrink-0" /> <span className="truncate">{shop.name}</span>
          </span>
        ))}
      </header>
      <div className="mx-auto w-full max-w-6xl px-3 pt-4 sm:px-5">{children}</div>
    </div>
  );
}

export function Big({ children, onClick, tone = "bg-ink text-white", Icon, disabled, busy, className = "", type = "button" }: {
  children: React.ReactNode; onClick?: () => void; tone?: string; Icon?: LucideIcon; disabled?: boolean; busy?: boolean; className?: string; type?: "button" | "submit";
}) {
  return (
    <button type={type} onClick={onClick} disabled={disabled || busy}
      className={`flex min-h-[56px] items-center justify-center gap-2 rounded-2xl px-5 text-[17px] font-extrabold shadow-soft transition active:scale-[0.98] disabled:opacity-40 ${tone} ${className}`}>
      {busy ? <Loader2 size={22} className="animate-spin" /> : Icon ? <Icon size={22} /> : null}
      {children}
    </button>
  );
}

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`rounded-card border border-line bg-surface p-4 shadow-soft dark:border-white/10 dark:bg-[#201c17] ${className}`}>{children}</div>;
}

export function ErrorBar({ msg, onClose }: { msg: string; onClose?: () => void }) {
  if (!msg) return null;
  return (
    <div role="alert" className="mb-3 flex items-start gap-3 rounded-2xl border-2 border-danger bg-danger-soft px-4 py-3 text-[15px] font-bold text-[#8a2d22]">
      <span className="flex-1">{msg}</span>
      {onClose && <button onClick={onClose} aria-label="Close"><X size={20} /></button>}
    </div>
  );
}

export function Sheet({ open, onClose, title, children, wide }: {
  open: boolean; onClose: () => void; title: string; children: React.ReactNode; wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4" onClick={onClose}>
      <div onClick={(e) => e.stopPropagation()}
        className={`max-h-[94dvh] w-full overflow-y-auto rounded-t-3xl bg-surface p-5 shadow-card dark:bg-[#201c17] sm:rounded-3xl ${wide ? "sm:max-w-3xl" : "sm:max-w-md"}`}>
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-[20px] font-extrabold text-ink dark:text-white">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="flex h-11 w-11 items-center justify-center rounded-full bg-panel text-ink dark:bg-white/10 dark:text-white"><X size={22} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export const inputCls = "h-14 w-full rounded-2xl border-2 border-line bg-surface px-4 text-[18px] font-bold text-ink outline-none focus:border-ink dark:border-white/15 dark:bg-white/[0.06] dark:text-white dark:focus:border-white";

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block"><span className="mb-1 block text-[13px] font-bold text-muted dark:text-[#a89f93]">{label}</span>{children}</label>;
}

/** Fixed choices as buttons — staff misspell anything they have to type. */
export function Choices({ options, value, onChange }: { options: string[]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button key={o} type="button" onClick={() => onChange(o)}
          className={`min-h-[46px] rounded-full border-2 px-4 text-[14px] font-bold ${value === o ? "border-ink bg-ink text-white dark:border-white dark:bg-white dark:text-ink" : "border-line bg-surface text-ink dark:border-white/15 dark:bg-white/[0.06] dark:text-white"}`}>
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
        <button onClick={onClose} aria-label="Close" className="flex h-12 w-12 items-center justify-center rounded-full bg-white/20"><X size={24} /></button>
      </div>
      <div className="relative flex-1">
        <video ref={video} playsInline muted className="h-full w-full object-cover" />
        <div className="pointer-events-none absolute inset-x-8 top-1/2 h-28 -translate-y-1/2 rounded-2xl border-4 border-white/90" />
      </div>
      {err && <div className="bg-danger p-4 text-center text-[15px] font-bold text-white">{err}</div>}
    </div>
  );
}

/* ── the bill: on paper, and on screen with its buttons ─────────────────── */
export function PrintBill({ r }: { r: Receipt }) {
  const disc = r.gross - r.net;
  const ret = r.kind === "return";
  return (
    <div className="pos-print pos-bill">
      <h1>{r.shop?.receipt_title || r.branch}</h1>
      {r.shop?.receipt_address && <div className="c">{r.shop.receipt_address}</div>}
      {r.shop?.receipt_phone && <div className="c">{r.shop.receipt_phone}</div>}
      <hr />
      <div>{ret ? "RETURN" : "Bill"} # <b>{r.invoice_no}</b>{r.ref_invoice ? ` (bill ${r.ref_invoice})` : ""}</div>
      <div>{new Date(r.sold_at).toLocaleString("en-PK", { dateStyle: "medium", timeStyle: "short" })}</div>
      {r.cashier_name && <div>Cashier: {r.cashier_name}</div>}
      {r.customer_name && <div>Customer: {r.customer_name}</div>}
      <hr />
      <table><tbody>
        {r.lines.map((l) => (
          <tr key={l.id}>
            <td>{l.name}<br />{Math.abs(l.qty)} x {Math.round(l.price).toLocaleString("en-PK")}{l.discount > 0 ? ` (-${Math.round(l.discount)})` : ""}</td>
            <td className="r">{Math.round(Math.abs(l.net)).toLocaleString("en-PK")}</td>
          </tr>
        ))}
      </tbody></table>
      <hr />
      <table><tbody>
        {!ret && disc > 0 && <><tr><td>Total</td><td className="r">{rs(r.gross)}</td></tr><tr><td>Discount</td><td className="r">-{rs(disc)}</td></tr></>}
        <tr className="big"><td>{ret ? "REFUND" : "TO PAY"}</td><td className="r">{rs(Math.abs(r.net))}</td></tr>
        {!ret && r.paid_cash > 0 && <tr><td>Cash</td><td className="r">{rs(r.paid_cash)}</td></tr>}
        {!ret && r.paid_card > 0 && <tr><td>Card</td><td className="r">{rs(r.paid_card)}</td></tr>}
        {!ret && r.paid_jazzcash > 0 && <tr><td>JazzCash</td><td className="r">{rs(r.paid_jazzcash)}</td></tr>}
        {!ret && r.paid_credit > 0 && <tr><td>Credit (udhaar)</td><td className="r">{rs(r.paid_credit)}</td></tr>}
        {!ret && r.cash_received != null && r.cash_received > r.paid_cash && <tr><td>Change</td><td className="r">{rs(r.cash_received - r.paid_cash)}</td></tr>}
      </tbody></table>
      <hr />
      <div className="c">Items: {Math.abs(r.items)}</div>
      {r.shop?.receipt_footer && <div className="c">{r.shop.receipt_footer}</div>}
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
      <div className={`rounded-3xl p-5 text-center text-white ${ret ? "bg-[#c2410c]" : "bg-[#15803d]"}`}>
        <div className="text-[14px] font-bold opacity-90">{ret ? "Return" : "Bill"} # {r.invoice_no}</div>
        <div className="mt-1 text-[40px] font-extrabold leading-none tabular-nums">{rs(Math.abs(r.net))}</div>
        <div className="mt-1 text-[14px] font-bold opacity-90">{ret ? "Give this money back" : "Saved"}</div>
        {change > 0 && (
          <div className="mt-3 rounded-2xl bg-white px-4 py-3 text-[#15803d]">
            <div className="text-[13px] font-bold">Give back / Wapas dein</div>
            <div className="text-[32px] font-extrabold leading-none tabular-nums">{rs(change)}</div>
          </div>
        )}
      </div>
      <div className="mt-4 grid gap-3">
        <Big Icon={Printer} tone="bg-ink text-white" onClick={() => window.print()}>Print bill</Big>
        <div className="rounded-2xl border-2 border-[#25D366] p-3">
          <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="Customer mobile 03xx…" className={inputCls} />
          <a href={link ?? undefined} target="_blank" rel="noreferrer" aria-disabled={!link}
            className={`mt-2 flex min-h-[56px] items-center justify-center gap-2 rounded-2xl bg-[#25D366] px-5 text-[17px] font-extrabold text-white ${link ? "" : "pointer-events-none opacity-40"}`}>
            <MessageCircle size={22} /> Send bill on WhatsApp
          </a>
        </div>
        <Big tone="bg-periwinkle-strong text-white" onClick={onNext}>Next customer</Big>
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
