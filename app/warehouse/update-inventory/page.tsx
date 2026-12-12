"use client";
/* UPDATE INVENTORY — the physical count.
 *
 * The man counting the shelf knows one number: what is actually there. He
 * should not have to work out whether that is 14 more or 9 fewer than the
 * book and then post an IN or an OUT himself. He types the actual quantity;
 * the difference and its direction are the system's job.
 *
 * Nothing new underneath: every line goes through khana_set_stock, the same
 * correction the Products list already uses. It reads the live figure at the
 * moment of saving, writes ONE ordinary IN or OUT movement for the gap
 * ("correction: stock count …") and refuses anything below zero. So a count
 * shows up in the item's history and the reports like any other movement, and
 * a GRN booked while the count sheet was open is not overwritten blindly —
 * the stock still ends on the counted figure.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ClipboardCheck, Loader2 } from "lucide-react";
import Topbar from "@/components/Topbar";
import { supabase, isSupabaseConfigured } from "@/lib/supabase";
import { usePermissions } from "@/lib/usePermissions";

type Item = { item_id: string; barcode: string; name: string; category: string | null; quantity: number };

const n = (v: number) => Number(v || 0).toLocaleString(undefined, { maximumFractionDigits: 3 });
/* Local calendar day, for "counted today". */
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
const LS_KEY = "kk.count.done";
const signed = (v: number) => (v > 0 ? "+" : v < 0 ? "−" : "") + n(Math.abs(v));

export default function Page() {
  const { can } = usePermissions();
  const canManage = can(["khana.manage"]);

  const [items, setItems] = useState<Item[]>([]);
  const [manual, setManual] = useState<Record<string, string>>({});
  /* The last count adjustment each item had, by barcode. Once a count is
     saved the book equals the shelf and the live difference is gone — but
     "what did the count change?" is exactly what gets asked afterwards, so
     the Difference column goes on showing it. Read from the ledger, so it
     survives a refresh and shows counts saved by anyone. */
  const [last, setLast] = useState<Record<string, { d: number; at: string }>>({});
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [done, setDone] = useState("");
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("All");
  const [onlyChanged, setOnlyChanged] = useState(false);
  /* What was typed, by item. A blank box means "not counted" — it is never
     read as zero, or an untouched row would be wiped on save. */
  const [actual, setActual] = useState<Record<string, string>>({});
  const [rowErr, setRowErr] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  /* FULL COUNT. Ticked, every product with no figure typed is taken as zero —
     "what I counted is what there is; the rest is not here". It writes off
     real stock, so it is off every time the page opens and the save asks a
     second time, saying how many items and pieces go to nothing. */
  const [zeroRest, setZeroRest] = useState(false);
  const [armed, setArmed] = useState(false);
  /* COUNTED TODAY — and therefore never touched by "Uncounted = 0".
     A saved row's box is emptied, and after a refresh every box is empty, so
     "no figure typed" alone would call an item counted ten minutes ago
     uncounted and write it off. Two records keep that from happening: the
     ledger (any stock-count movement dated today, from any computer) and this
     browser's own note of what it saved today — which also covers a count
     that matched the book and so wrote no movement at all. */
  const [savedToday, setSavedToday] = useState<Set<string>>(new Set());
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem(LS_KEY) || "null");
      if (v && v.day === dayKey(new Date()) && Array.isArray(v.ids)) setSavedToday(new Set(v.ids as string[]));
    } catch { /* a blocked or corrupt store only loses the convenience */ }
  }, []);
  const boxes = useRef<Record<string, HTMLInputElement | null>>({});

  const load = useCallback(async () => {
    if (!isSupabaseConfigured || !supabase) { setLoading(false); return; }
    setLoading(true); setErr("");
    const [i, m, c] = await Promise.all([
      supabase.from("v_khana_stock").select("item_id,barcode,name,category,quantity").order("name"),
      supabase.from("v_warehouse_report").select("system_code,manual_code"),
      supabase.from("v_khana_movements").select("barcode,movement_type,quantity,created_at")
        .ilike("note", "correction: stock count%").is("voided_at", null)
        .order("created_at", { ascending: false }).limit(1000),
    ]);
    const lm: Record<string, { d: number; at: string }> = {};
    ((c.data as { barcode: string; movement_type: string; quantity: number; created_at: string }[]) ?? []).forEach((r) => {
      /* Newest first, so the first one seen for a barcode is its latest. */
      if (!lm[r.barcode]) lm[r.barcode] = { d: (r.movement_type === "IN" ? 1 : -1) * Number(r.quantity), at: r.created_at };
    });
    setLast(lm);
    if (i.error) setErr(i.error.message);
    setItems(((i.data as Item[]) ?? []).map((x) => ({ ...x, quantity: Number(x.quantity) || 0 })));
    const mm: Record<string, string> = {};
    ((m.data as { system_code: string; manual_code: string | null }[]) ?? []).forEach((r) => {
      if (r.manual_code) mm[String(r.system_code)] = r.manual_code;
    });
    setManual(mm);
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  /* Difference for one row, or null when the box is blank or not a number. */
  const countedToday = (i: Item) =>
    savedToday.has(i.item_id) ||
    (!!last[i.barcode] && dayKey(new Date(last[i.barcode].at)) === dayKey(new Date()));
  /* The figure a row will be saved as: what was typed, or zero for an
     untyped row when the full count is on, or null — leave it alone. */
  const valOf = useCallback((i: Item): number | null => {
    const raw = (actual[i.item_id] ?? "").trim();
    if (raw === "") return zeroRest && !countedToday(i) ? 0 : null;
    const v = Number(raw);
    return Number.isFinite(v) ? v : null;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actual, zeroRest, savedToday, last]);
  const diffOf = useCallback((i: Item): number | null => {
    const v = valOf(i);
    return v === null ? null : v - i.quantity;
  }, [valOf]);

  const changed = useMemo(
    () => items.filter((i) => { const d = diffOf(i); return d !== null && d !== 0; }),
    [items, diffOf]);
  const plus = changed.reduce((s, i) => s + Math.max(diffOf(i)!, 0), 0);
  const minus = changed.reduce((s, i) => s + Math.max(-diffOf(i)!, 0), 0);
  const bad = changed.some((i) => (valOf(i) ?? 0) < 0);
  /* The untyped rows the full count is about to zero, and what they hold. */
  const zeroed = zeroRest ? changed.filter((i) => (actual[i.item_id] ?? "").trim() === "") : [];
  const zeroedPcs = zeroed.reduce((s, i) => s + Math.max(i.quantity, 0), 0);
  useEffect(() => { setArmed(false); }, [actual, zeroRest]);

  const cats = useMemo(() => {
    const c: Record<string, number> = {};
    items.forEach((i) => { const k = i.category || "Other"; c[k] = (c[k] ?? 0) + 1; });
    return Object.entries(c).sort((a, b) => a[0].localeCompare(b[0]));
  }, [items]);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return items.filter((i) =>
      (cat === "All" || (i.category || "Other") === cat) &&
      (!onlyChanged || (actual[i.item_id] ?? "").trim() !== "") &&
      (!t || i.name.toLowerCase().includes(t) || (i.barcode ?? "").toLowerCase().includes(t) ||
        (manual[i.barcode] ?? "").toLowerCase().includes(t)));
  }, [items, q, cat, onlyChanged, actual, manual]);

  /* A scanner types the code then presses Enter: an exact code jumps straight
     to that item's box; otherwise the first row of the filtered list. */
  function jumpFromSearch() {
    const t = q.trim().toLowerCase();
    if (!t) return;
    const hit = items.find((i) => (i.barcode ?? "").toLowerCase() === t || (manual[i.barcode] ?? "").toLowerCase() === t)
      ?? shown[0];
    if (hit) { boxes.current[hit.item_id]?.focus(); boxes.current[hit.item_id]?.select(); }
  }
  function nextBox(idx: number) {
    const nx = shown[idx + 1];
    if (nx) { boxes.current[nx.item_id]?.focus(); boxes.current[nx.item_id]?.select(); }
  }

  async function saveAll() {
    if (!supabase || saving || changed.length === 0) return;
    if (bad) { setErr("A quantity cannot be below zero — fix the rows marked in red."); return; }
    /* First press only arms it; the button then says what is about to go. */
    if (zeroed.length > 0 && !armed) { setArmed(true); return; }
    setSaving(true); setErr(""); setDone("");
    const reason = "stock count" + (note.trim() ? " — " + note.trim() : "");
    const zeroReason = reason + " (not counted, set to 0)";
    const fails: Record<string, string> = {};
    const cleared: string[] = [];
    /* Every row with a figure typed counts as counted today, changed or not —
       taken before the save, because a row that matches the book is not in
       `changed` and would otherwise leave no trace. */
    const typed = items.filter((i) => (actual[i.item_id] ?? "").trim() !== "").map((i) => i.item_id);
    let ok = 0;
    /* One at a time, on purpose: each line is its own movement, and a refusal
       on one item must not take the rest of the count down with it. */
    for (const i of changed) {
      const { error } = await supabase.rpc("khana_set_stock", {
        p_item_id: i.item_id, p_new_quantity: valOf(i)!,
        p_reason: (actual[i.item_id] ?? "").trim() === "" ? zeroReason : reason,
      });
      if (error) fails[i.item_id] = error.message;
      else { ok += 1; cleared.push(i.item_id); }
    }
    /* Saved rows are emptied; refused rows keep what was typed, with the
       reason beside them. */
    setActual((a) => { const c = { ...a }; cleared.forEach((id) => delete c[id]); return c; });
    setRowErr(fails);
    const nowDone = new Set(savedToday);
    typed.filter((id) => !fails[id]).forEach((id) => nowDone.add(id));
    setSavedToday(nowDone);
    try { localStorage.setItem(LS_KEY, JSON.stringify({ day: dayKey(new Date()), ids: [...nowDone] })); } catch { /* see above */ }
    const nFail = Object.keys(fails).length;
    if (ok) setDone(`${ok} item${ok === 1 ? "" : "s"} updated.`);
    if (nFail) setErr(`${nFail} item${nFail === 1 ? " was" : "s were"} not updated — see the rows below.`);
    else setNote("");
    setZeroRest(false); setArmed(false);
    setSaving(false);
    load();
  }

  return (
    <>
      <Topbar title="Update inventory"
        subtitle="Type what is actually on the shelf — the plus or minus is worked out for you" />

      <div className="space-y-4 px-6 pb-28">
        {err && <div className="rounded-xl2 border border-danger/30 bg-danger-soft px-4 py-3 text-[13px] text-ink">{err}</div>}
        {done && <div className="rounded-xl2 border border-success/40 bg-success-soft px-4 py-3 text-[13px] text-ink">{done}</div>}
        {!canManage && (
          <div className="rounded-xl2 border border-line bg-panel px-4 py-3 text-[13px] text-ink/80">
            You can see the stock here, but changing it needs the warehouse manage permission.
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <input value={q} onChange={(e) => setQ(e.target.value)} autoFocus
            onKeyDown={(e) => { if (e.key === "Enter") jumpFromSearch(); }}
            placeholder="Scan or search item, barcode…"
            className="w-full max-w-xs rounded-xl2 border border-line bg-surface px-3 py-2 text-[13px] outline-none focus:border-ink/30" />
          {[["All", items.length] as [string, number], ...cats].map(([c, k]) => (
            <button key={c} onClick={() => setCat(c)}
              className={`rounded-full px-3 py-1.5 text-[12px] font-semibold ${cat === c ? "bg-ink text-white" : "border border-line text-ink/70 hover:bg-panel"}`}>
              {c} <span className="opacity-60">{k}</span>
            </button>
          ))}
          <label className="ml-auto flex items-center gap-1.5 text-[12px] text-ink/70">
            <input type="checkbox" checked={onlyChanged} onChange={(e) => setOnlyChanged(e.target.checked)} />
            Only counted
          </label>
          {canManage && (
            <label className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-semibold ${zeroRest ? "bg-danger-soft text-danger" : "border border-line text-ink/70"}`}>
              <input type="checkbox" checked={zeroRest} onChange={(e) => setZeroRest(e.target.checked)} />
              Uncounted = 0
            </label>
          )}
          {/* Always here, even before anything is typed — a save button that
              only appears later, at the foot of the page, reads as missing. */}
          {canManage && (
            <button onClick={saveAll} disabled={saving || bad || changed.length === 0}
              className="flex items-center gap-1.5 rounded-full bg-ink px-5 py-2.5 text-[13px] font-semibold text-white disabled:opacity-40">
              {saving ? <Loader2 size={14} className="animate-spin" /> : <ClipboardCheck size={14} />}
              {saving ? "Updating…" : armed ? `Confirm — set ${zeroed.length} uncounted to 0` : changed.length ? `Update inventory (${changed.length})` : "Update inventory"}
            </button>
          )}
        </div>

        {loading ? (
          <div className="flex items-center gap-2 p-10 text-[13px] text-muted"><Loader2 size={15} className="animate-spin" /> Loading stock…</div>
        ) : shown.length === 0 ? (
          <div className="rounded-card border border-line bg-surface p-10 text-center text-[13px] text-muted">Nothing matches.</div>
        ) : (
          <div className="overflow-hidden rounded-card border border-line bg-surface">
            <div className="overflow-x-auto"><table className="w-full text-left text-[13px]">
              <thead className="border-b border-line text-[11px] uppercase tracking-wide text-hint">
                <tr>
                  <th className="px-4 py-3">Barcode</th>
                  <th className="px-4 py-3">Item</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3 text-right">In system</th>
                  <th className="px-4 py-3 text-right">Actual quantity</th>
                  <th className="px-4 py-3 text-right">Difference</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((i, idx) => {
                  const d = diffOf(i);
                  const neg = (valOf(i) ?? 0) < 0;
                  return (
                    <tr key={i.item_id} className={`border-b border-line/60 last:border-0 ${d ? "bg-amber-soft/40" : ""}`}>
                      <td className="px-4 py-2 tnum text-muted">{manual[i.barcode] || i.barcode}</td>
                      <td className="px-4 py-2 font-semibold text-ink">
                        {i.name}
                        {rowErr[i.item_id] && <span className="block text-[11px] font-normal text-danger">{rowErr[i.item_id]}</span>}
                      </td>
                      <td className="px-4 py-2 text-ink/75">{i.category || "—"}</td>
                      <td className="px-4 py-2 text-right tnum font-bold text-ink">{n(i.quantity)}</td>
                      <td className="px-4 py-2 text-right">
                        <input type="number" min={0} inputMode="decimal" disabled={!canManage || saving}
                          ref={(el) => { boxes.current[i.item_id] = el; }}
                          value={actual[i.item_id] ?? ""}
                          onChange={(e) => setActual((a) => ({ ...a, [i.item_id]: e.target.value }))}
                          onKeyDown={(e) => { if (e.key === "Enter") nextBox(idx); }}
                          placeholder={countedToday(i) ? "counted" : zeroRest ? "0" : "—"}
                          className={`w-24 rounded-lg border px-2 py-1 text-right text-[13px] tnum outline-none focus:border-ink/40 disabled:bg-panel ${neg ? "border-danger" : "border-line"}`} />
                      </td>
                      <td className={`px-4 py-2 text-right tnum font-bold ${d == null || d === 0 ? "text-hint" : d > 0 ? "text-success" : "text-danger"}`}>
                        {d != null ? (d === 0 ? "0 · matches" : signed(d))
                          : last[i.barcode] ? (
                            <span className={last[i.barcode].d > 0 ? "text-success" : "text-danger"}>
                              {signed(last[i.barcode].d)}
                              <span className="block text-[10.5px] font-normal text-hint">
                                counted {new Date(last[i.barcode].at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}
                              </span>
                            </span>
                          ) : "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table></div>
          </div>
        )}
      </div>

      {/* Stays on screen while the list scrolls — forty rows down, the save
          button must not be forty rows up. */}
      {canManage && changed.length > 0 && (
        <div className="sticky bottom-0 z-10 border-t border-line bg-surface/95 px-6 py-3 backdrop-blur">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-[13px] text-ink">
              <b>{changed.length}</b> item{changed.length === 1 ? "" : "s"} to adjust
              {plus > 0 && <span className="ml-2 font-bold text-success">+{n(plus)}</span>}
              {minus > 0 && <span className="ml-2 font-bold text-danger">−{n(minus)}</span>}
              {zeroed.length > 0 && (
                <span className="ml-2 rounded-full bg-danger-soft px-2 py-0.5 text-[12px] font-semibold text-danger">
                  {zeroed.length} uncounted item{zeroed.length === 1 ? "" : "s"} ({n(zeroedPcs)} pcs) will be set to 0
                </span>
              )}
            </span>
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)"
              className="min-w-0 flex-1 rounded-xl2 border border-line bg-surface px-3 py-2 text-[13px] outline-none focus:border-ink/30" />
            <button onClick={() => { setActual({}); setRowErr({}); }} disabled={saving}
              className="rounded-full border border-line px-4 py-2 text-[12px] font-semibold text-ink/70 hover:bg-panel">Clear</button>
            <button onClick={saveAll} disabled={saving || bad}
              className="flex items-center gap-1.5 rounded-full bg-ink px-5 py-2.5 text-[13px] font-semibold text-white disabled:opacity-50">
              {saving ? <Loader2 size={14} className="animate-spin" /> : <ClipboardCheck size={14} />}
              {saving ? "Updating…" : armed ? `Confirm — set ${zeroed.length} uncounted to 0` : "Update inventory"}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
