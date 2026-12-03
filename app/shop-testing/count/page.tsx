"use client";
/* STOCK COUNT — the monthly inventory.
 *
 *   Head Office   starts the count for a shop, and later approves it.
 *   The shop      scans every piece on the shelf. One scan = one piece.
 *
 * THE COUNT IS BLIND. The shop is never shown how many the system expects —
 * only what it has scanned — so the count is what is really on the shelf, not
 * a copy of the screen. The shop keeps selling while it counts: a piece
 * scanned and then sold is worked out by the database and is not "missing".
 *
 * On approval the shop's stock becomes the counted figure, and the shortage
 * (pieces and rupees at cost) is kept against that shop and month. */
import { useCallback, useEffect, useRef, useState } from "react";
import { ClipboardList, Camera, Search, CheckCircle2, Send, Play, ShieldCheck, XCircle } from "lucide-react";
import { PosPage, Big, Card, ErrorBar, Sheet, Field, CameraScanner, inputCls } from "@/components/pos/ui";
import { beep, findByBarcode, n0, pos, rs, useCatalog, useShop } from "@/lib/pos";
import { usePermissions } from "@/lib/usePermissions";

type CLine = { product_id: number; barcode: string; name: string; counted: number };
type Count = { id: number; count_no: string; status: "open" | "submitted" | "approved"; note: string | null; opened_name: string | null; opened_at: string; submitted_name: string | null; pieces: number; lines: CLine[] };
type Review = { status: string; short_pieces: number | null; short_value: number | null; extra_pieces: number | null; extra_value: number | null;
  lines: { barcode: string; name: string; counted: number; expected: number; variance: number; value: number }[] };

export default function CountPage() {
  const shop = useShop();
  const { can } = usePermissions();
  const { loading } = useCatalog();
  const [count, setCount] = useState<Count | null | undefined>(undefined);
  const [review, setReview] = useState<Review | null>(null);
  const [text, setText] = useState("");
  const [last, setLast] = useState<CLine | null>(null);
  const [fix, setFix] = useState<CLine | null>(null);
  const [fixQty, setFixQty] = useState("");
  const [cam, setCam] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const box = useRef<HTMLInputElement>(null);
  const office = can(["pos.stock", "pos.manage"]);

  const load = useCallback(async () => {
    if (!shop) return;
    try {
      const c = await pos<Count | null>("pos_count_current", { p_branch: shop.branch_id });
      setCount(c ?? null);
      setReview(c && office ? await pos<Review>("pos_count_review", { p_count: c.id }) : null);
    } catch (e) { setErr((e as Error).message); setCount(null); }
  }, [shop, office]);
  useEffect(() => { load(); }, [load]);

  async function run(fn: () => Promise<unknown>, done?: string) {
    setBusy(true); setErr("");
    try { await fn(); if (done) setMsg(done); await load(); } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }

  /* One scan = one piece. The screen answers at once and the database is told
     in the background; if that fails the line is put back and it says so. */
  async function scan(code: string) {
    if (!count) return;
    const it = findByBarcode(code);
    setText("");
    if (!it) { beep(false); setErr(`Barcode ${code} is not in this shop's product list. Keep the piece aside and tell Head Office.`); return; }
    beep(true); setErr("");
    const prev = count.lines.find((l) => l.product_id === it.id);
    const line: CLine = { product_id: it.id, barcode: it.b, name: it.n, counted: (prev?.counted ?? 0) + 1 };
    setLast(line);
    setCount({ ...count, pieces: count.pieces + 1, lines: [line, ...count.lines.filter((l) => l.product_id !== it.id)] });
    try { await pos("pos_count_scan", { p_count: count.id, p_product: it.id, p_qty: 1 }); }
    catch (e) { beep(false); setErr((e as Error).message); load(); }
  }

  const shortV = review ? review.lines.filter((l) => l.variance < 0).reduce((s, l) => s - l.value, 0) : 0;
  const shortP = review ? review.lines.filter((l) => l.variance < 0).reduce((s, l) => s - l.variance, 0) : 0;
  const extraP = review ? review.lines.filter((l) => l.variance > 0).reduce((s, l) => s + l.variance, 0) : 0;

  return (
    <PosPage title="Stock Count" subtitle="Head Office starts the count, the shop scans the shelf, Head Office approves the difference.">
      <ErrorBar msg={err} onClose={() => setErr("")} />
      {msg && <div className="mb-3 flex items-center gap-2 rounded-xl2 border border-success/50 bg-success-soft px-4 py-3 text-[15px] font-bold text-[#15803d]"><CheckCircle2 size={20} /> {msg}</div>}
      {count === undefined ? <p className="py-10 text-center font-medium text-muted dark:text-[#a89f93]">Loading…</p> : count === null ? (
        <Card className="mx-auto max-w-xl py-10 text-center">
          <ClipboardList size={56} className="mx-auto text-hint" />
          <p className="mt-2 text-[15px] font-extrabold tracking-tight text-ink dark:text-[#f4f1ea]">No count is open for {shop?.name}</p>
          {office ? (
            <>
              <p className="mt-1 text-[13px] text-muted dark:text-[#a89f93]">Starting a count lets the shop scan its shelves. The shop can keep selling.</p>
              <Big className="mx-auto mt-4" Icon={Play} tone="primary" busy={busy}
                onClick={() => run(() => pos("pos_count_open", { p_branch: shop?.branch_id, p_note: new Date().toLocaleDateString("en-PK", { month: "long", year: "numeric" }) }), "Count started. The shop can begin scanning.")}>Start this month&apos;s count</Big>
            </>
          ) : <p className="mt-1 text-[14px] text-muted dark:text-[#a89f93]">Head Office starts the count. Head Office ginti shuru karega.</p>}
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[1fr_400px]">
          <div>
            {count.status === "open" ? (
              <>
                <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) scan(text.trim()); }} className="flex gap-2">
                  <div className="relative flex-1">
                    <Search size={22} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
                    <input ref={box} value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" autoFocus placeholder={loading ? "Loading products…" : "Scan every piece"} className={`${inputCls} h-16 pl-12 text-[20px]`} />
                  </div>
                  <button type="button" onClick={() => setCam(true)} aria-label="Scan with camera" className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl2 bg-ink text-white lg:hidden"><Camera size={28} /></button>
                </form>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <div className="rounded-card border border-line bg-amber-soft p-4 text-center dark:border-white/[0.06] dark:bg-[#201c17]"><div className="text-[11px] font-bold uppercase tracking-wide text-muted">Pieces scanned</div><div className="text-[40px] font-extrabold leading-none tabular-nums text-ink dark:text-[#f4f1ea]">{count.pieces}</div></div>
                  <div className="rounded-card border border-line bg-surface p-4 text-center dark:border-white/[0.06] dark:bg-[#201c17]"><div className="text-[11px] font-bold uppercase tracking-wide text-muted">Last scan</div>
                    <div className="truncate text-[15px] font-extrabold tracking-tight text-ink dark:text-[#f4f1ea]">{last?.name ?? "—"}</div><div className="text-[22px] font-extrabold tabular-nums text-ink dark:text-white">{last ? "× " + last.counted : ""}</div></div>
                </div>
              </>
            ) : (
              <Card className="text-center"><Send size={40} className="mx-auto text-muted" /><p className="mt-1 text-[15px] font-extrabold tracking-tight text-ink dark:text-[#f4f1ea]">{count.count_no} sent to Head Office</p><p className="text-[13px] text-muted dark:text-[#a89f93]">{count.pieces} pieces counted · by {count.submitted_name}. Waiting for approval.</p></Card>
            )}
            <Card className="mt-3">
              <h2 className="text-[15px] font-extrabold tracking-tight text-ink dark:text-[#f4f1ea]">{count.count_no} · {count.lines.length} different items</h2>
              <p className="text-[12px] text-muted dark:text-[#a89f93]">Scanned one too many? Tap the item and type the right number.</p>
              <div className="mt-1 max-h-[50dvh] divide-y divide-line overflow-y-auto dark:divide-white/10">
                {count.lines.map((l) => (
                  <button key={l.product_id} disabled={count.status !== "open"} onClick={() => { setFix(l); setFixQty(String(l.counted)); }} className="flex w-full items-center justify-between gap-3 py-2.5 text-left">
                    <span className="min-w-0"><span className="block truncate text-[15px] font-semibold text-ink dark:text-[#e7e2d8]">{l.name}</span><span className="block text-[12px] text-muted dark:text-[#a89f93]">{l.barcode}</span></span>
                    <span className="text-[20px] font-extrabold tabular-nums text-ink dark:text-white">{l.counted}</span>
                  </button>
                ))}
              </div>
            </Card>
            {count.status === "open" && (
              <Big className="mt-4 w-full !min-h-[54px] !text-[15px]" Icon={Send} tone="go" busy={busy} disabled={!count.lines.length}
                onClick={() => run(() => pos("pos_count_submit", { p_count: count.id }), "Count sent to Head Office.")}>FINISHED — SEND TO HEAD OFFICE</Big>
            )}
          </div>

          {/* Head Office only: what is short and what is extra, in pieces and rupees. */}
          {review && (
            <Card className="self-start">
              <h2 className="flex items-center gap-2 text-[15px] font-extrabold tracking-tight text-ink dark:text-[#f4f1ea]"><ShieldCheck size={18} /> Head Office review</h2>
              {count.status === "open" && <p className="mt-1 rounded-xl bg-amber-soft p-2 text-[12px] font-bold text-[#92400e]">The shop is still counting. Items it has not scanned yet show as short.</p>}
              <div className="mt-3 grid grid-cols-2 gap-2">
                <div className="rounded-xl2 bg-danger-soft p-3"><div className="text-[12px] font-extrabold text-[#8a2d22]">SHORT</div><div className="text-[20px] font-extrabold tabular-nums text-[#8a2d22]">{shortP} pcs</div><div className="text-[13px] font-bold tabular-nums text-[#8a2d22]">{rs(shortV)}</div></div>
                <div className="rounded-xl2 bg-success-soft p-3"><div className="text-[12px] font-extrabold text-[#15803d]">EXTRA</div><div className="text-[20px] font-extrabold tabular-nums text-[#15803d]">{extraP} pcs</div><div className="text-[13px] font-bold text-[#15803d]">found, not in system</div></div>
              </div>
              <div className="mt-3 max-h-[46dvh] overflow-y-auto">
                <table className="w-full text-left text-[13px]">
                  <thead><tr className="text-muted"><th className="py-1 font-extrabold">Item</th><th className="text-right font-extrabold">System</th><th className="text-right font-extrabold">Counted</th><th className="text-right font-extrabold">Diff</th></tr></thead>
                  <tbody>
                    {review.lines.length === 0 && <tr><td colSpan={4} className="py-5 text-center font-bold text-[#15803d]">Everything matches</td></tr>}
                    {review.lines.map((l) => (
                      <tr key={l.barcode} className="border-t border-line text-ink dark:border-white/10 dark:text-white">
                        <td className="py-1.5 font-bold"><span className="block max-w-[170px] truncate">{l.name}</span><span className="text-[11px] text-muted dark:text-[#a89f93]">{l.barcode}</span></td>
                        <td className="text-right tabular-nums">{l.expected}</td><td className="text-right tabular-nums">{l.counted}</td>
                        <td className={`text-right font-extrabold tabular-nums ${l.variance < 0 ? "text-danger" : "text-[#15803d]"}`}>{l.variance > 0 ? "+" : ""}{l.variance}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {can(["pos.manage"]) ? (
                <>
                  <Big className="mt-4 w-full" Icon={ShieldCheck} tone="go" busy={busy} disabled={count.status !== "submitted"}
                    onClick={() => run(() => pos("pos_count_approve", { p_count: count.id }), `${count.count_no} approved. Stock corrected: ${shortP} short (${rs(shortV)}), ${extraP} extra.`)}>
                    {count.status === "submitted" ? "Approve & correct the stock" : "Waiting for the shop to finish"}
                  </Big>
                  <Big className="mt-2 w-full" Icon={XCircle} tone="soft" busy={busy} onClick={() => run(() => pos("pos_count_cancel", { p_count: count.id }), "Count cancelled. Stock was not changed.")}>Cancel this count</Big>
                </>
              ) : <p className="mt-3 text-[12px] text-muted dark:text-[#a89f93]">Only Head Office can approve a count.</p>}
            </Card>
          )}
        </div>
      )}

      <Sheet open={!!fix} onClose={() => setFix(null)} title="Correct the count">
        <p className="text-[15px] font-extrabold tracking-tight text-ink dark:text-[#f4f1ea]">{fix?.name}</p>
        <div className="mt-3"><Field label="How many are really there?"><input value={fixQty} onChange={(e) => setFixQty(e.target.value)} inputMode="numeric" autoFocus className={`${inputCls} h-16 text-center text-[28px]`} /></Field></div>
        <Big className="mt-4 w-full" tone="primary" busy={busy}
          onClick={() => { const f = fix; setFix(null); if (f && count) run(() => pos("pos_count_scan", { p_count: count.id, p_product: f.product_id, p_qty: n0(fixQty), p_set: true })); }}>Save</Big>
      </Sheet>
      {cam && <CameraScanner onClose={() => setCam(false)} onCode={scan} />}
    </PosPage>
  );
}
