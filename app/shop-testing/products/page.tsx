"use client";
/* PRODUCTS — the shop's list, its barcodes and its stock.
 *
 *   · NEW PRODUCT gives the next barcode in the pattern the shop already uses
 *     (Top Shop 41xxxxx), or keeps the maker's barcode if one is scanned in.
 *   · LABELS prints 50×30mm barcode stickers for whatever is ticked.
 *   · PRODUCT FILE loads an Excel/CSV list. It reads the column headings itself
 *     and shows what it understood before anything is saved.
 *   · Tapping a row edits it, or corrects its stock with a reason.
 * Top Shop and the two Fashion Collection shops each have their own list; this
 * screen only ever touches the list of the shop the device is set to. */
import { useMemo, useRef, useState } from "react";
import { Tags, Plus, Printer, Upload, Search, FileSpreadsheet } from "lucide-react";
import { PosPage, Big, Card, ErrorBar, Sheet, Field, PrintLabels, inputCls } from "@/components/pos/ui";
import { CATALOG_NAME, n0, pos, rs, smartFind, useCatalog, useShop, type Item } from "@/lib/pos";
import { supabase } from "@/lib/supabase";

type Full = { id: number; barcode: string; name: string; department: string | null; size: string | null; color: string | null; cost_price: number; retail_price: number; commission: number; active: boolean };
const blank = { barcode: "", name: "", department: "", size: "", color: "", cost_price: "", retail_price: "", commission: "" };

export default function ProductsPage() {
  const shop = useShop();
  const { items, loading, err: catErr, reload } = useCatalog();
  const [q, setQ] = useState("");
  const [only, setOnly] = useState<"all" | "in" | "out" | "neg">("all");
  const [picked, setPicked] = useState<Record<number, number>>({});
  const [edit, setEdit] = useState<Partial<Full> & { stock?: number } | null>(null);
  const [form, setForm] = useState(blank);
  const [newQty, setNewQty] = useState(""); const [why, setWhy] = useState("");
  const [importing, setImporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");

  const shown = useMemo(() => {
    let list = q.trim().length >= 2 ? smartFind(items, q, 300).hits : items;
    if (only === "in") list = list.filter((i) => i.q > 0);
    if (only === "out") list = list.filter((i) => i.q === 0);
    if (only === "neg") list = list.filter((i) => i.q < 0);
    return list.slice(0, 300);
  }, [items, q, only]);
  const labels = items.filter((i) => picked[i.id] > 0).map((i) => ({ barcode: i.b, name: i.n, price: i.p, copies: picked[i.id] }));
  const depts = useMemo(() => [...new Set(items.map((i) => i.d).filter(Boolean) as string[])].sort(), [items]);

  async function open(it: Item | null) {
    setErr(""); setNewQty(""); setWhy("");
    if (!it) { setForm(blank); setEdit({}); return; }
    const { data } = await supabase!.from("pos_products").select("*").eq("id", it.id).maybeSingle();
    const f = data as Full | null;
    if (!f) return;
    setForm({ barcode: f.barcode, name: f.name, department: f.department ?? "", size: f.size ?? "", color: f.color ?? "",
      cost_price: String(f.cost_price || ""), retail_price: String(f.retail_price || ""), commission: String(f.commission || "") });
    setEdit({ ...f, stock: it.q });
  }
  async function save() {
    if (!shop) return;
    setBusy(true); setErr("");
    try {
      const p = await pos<Full>("pos_save_product", { p: {
        ...(edit?.id ? { id: edit.id } : { catalog: shop.catalog, barcode: form.barcode }),
        name: form.name, department: form.department, size: form.size, color: form.color,
        cost_price: n0(form.cost_price), retail_price: n0(form.retail_price), commission: n0(form.commission), active: true,
      } });
      if (edit?.id && newQty !== "" && n0(newQty) !== edit.stock) {
        await pos("pos_adjust_stock", { p_branch: shop.branch_id, p_product: edit.id, p_new_qty: n0(newQty), p_reason: why });
      }
      setMsg(edit?.id ? "Saved" : `New product saved. Barcode ${p.barcode}`);
      if (!edit?.id) setPicked((x) => ({ ...x, [p.id]: 1 }));
      setEdit(null); await reload();
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }

  return (
    <PosPage title="Products" subtitle="The product list, barcodes, labels and the product file upload.">
      <ErrorBar msg={err || catErr} onClose={() => setErr("")} />
      {msg && <div className="mb-3 rounded-xl2 border border-success/50 bg-success-soft px-4 py-3 text-[15px] font-bold text-[#15803d]" onClick={() => setMsg("")}>{msg}</div>}
      <PrintLabels labels={labels} />
      <div className="flex flex-wrap gap-2">
        <Big Icon={Plus} tone="primary" onClick={() => open(null)}>New product</Big>
        <Big Icon={Printer} tone="primary" disabled={!labels.length} onClick={() => window.print()}>Print labels ({labels.reduce((t, l) => t + l.copies, 0)})</Big>
        <Big Icon={Upload} tone="soft" onClick={() => setImporting(true)}>Product file</Big>
      </div>
      <div className="relative mt-3">
        <Search size={22} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${items.length.toLocaleString()} products — name, barcode, price`} className={`${inputCls} pl-12`} />
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {([["all", "All"], ["in", "In stock"], ["out", "Zero stock"], ["neg", "Minus stock"]] as const).map(([k, l]) => (
          <button key={k} onClick={() => setOnly(k)} className={`h-11 rounded-full border-2 px-4 text-[13px] font-bold ${only === k ? "border-ink bg-ink text-white dark:border-white dark:bg-white dark:text-ink" : "border-line text-ink dark:border-white/15 dark:text-white"}`}>{l}</button>
        ))}
      </div>
      <p className="mt-3 text-[12px] text-muted dark:text-[#a89f93]">{loading ? "Loading…" : `${CATALOG_NAME[shop?.catalog ?? "TS"]} list · showing ${shown.length} · tick the box to print a label`}</p>
      <div className="mt-1 space-y-1.5">
        {shown.map((it) => (
          <div key={it.id} className="flex items-center gap-2 rounded-xl2 border border-line bg-surface p-2.5 dark:border-white/[0.06] dark:bg-[#201c17]">
            <input type="number" min={0} inputMode="numeric" aria-label="Labels to print" value={picked[it.id] ?? ""} placeholder="0"
              onChange={(e) => setPicked({ ...picked, [it.id]: Math.max(0, Math.floor(n0(e.target.value))) })}
              className="h-11 w-14 shrink-0 rounded-xl border border-line bg-transparent text-center text-[15px] font-bold text-ink dark:border-white/15 dark:text-white" />
            <button onClick={() => open(it)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
              <span className="min-w-0 flex-1"><span className="block truncate text-[15px] font-semibold text-ink dark:text-[#e7e2d8]">{it.n}</span><span className="block truncate text-[12px] text-muted dark:text-[#a89f93]">{it.b} · {[it.d, it.s, it.c].filter(Boolean).join(" · ") || "—"}</span></span>
              <span className="text-right"><span className="block text-[15px] font-extrabold tabular-nums text-ink dark:text-white">{rs(it.p)}</span><span className={`block text-[12px] font-bold tabular-nums ${it.q > 0 ? "text-[#15803d]" : it.q < 0 ? "text-danger" : "text-hint"}`}>stock {it.q}</span></span>
            </button>
          </div>
        ))}
      </div>

      <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? "Edit product" : "New product"} wide>
        <ErrorBar msg={err} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={edit?.id ? "Barcode (cannot change)" : "Barcode — leave empty for a new one"}>
            <input value={form.barcode} disabled={!!edit?.id} onChange={(e) => setForm({ ...form, barcode: e.target.value })} placeholder="Scan the maker's barcode, or leave empty" className={`${inputCls} disabled:opacity-60`} />
          </Field>
          <Field label="Name"><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. MEN T SHIRT SUMMER" className={inputCls} /></Field>
          <Field label="Department"><input list="pos-depts" value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} className={inputCls} /><datalist id="pos-depts">{depts.map((d) => <option key={d} value={d} />)}</datalist></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Size"><input value={form.size} onChange={(e) => setForm({ ...form, size: e.target.value })} className={inputCls} /></Field>
            <Field label="Colour"><input value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })} className={inputCls} /></Field>
          </div>
          <Field label="Sale price"><input value={form.retail_price} onChange={(e) => setForm({ ...form, retail_price: e.target.value })} inputMode="numeric" className={inputCls} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Cost"><input value={form.cost_price} onChange={(e) => setForm({ ...form, cost_price: e.target.value })} inputMode="numeric" className={inputCls} /></Field>
            <Field label="Commission / piece"><input value={form.commission} onChange={(e) => setForm({ ...form, commission: e.target.value })} inputMode="numeric" className={inputCls} /></Field>
          </div>
        </div>
        {edit?.id && (
          <div className="mt-4 rounded-xl2 bg-amber-soft p-3">
            <div className="text-[14px] font-extrabold text-ink">Stock in this shop: {edit.stock}</div>
            <div className="mt-2 grid gap-3 sm:grid-cols-2">
              <Field label="Correct it to (only if the count is wrong)"><input value={newQty} onChange={(e) => setNewQty(e.target.value)} inputMode="numeric" placeholder={String(edit.stock ?? 0)} className={inputCls} /></Field>
              <Field label="Reason for the correction"><input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="e.g. counted on shelf" className={inputCls} /></Field>
            </div>
          </div>
        )}
        <Big className="mt-5 w-full" tone="primary" busy={busy} onClick={save}
          disabled={!form.name.trim() || n0(form.retail_price) <= 0 || (newQty !== "" && n0(newQty) !== edit?.stock && !why.trim())}>Save</Big>
      </Sheet>

      {importing && shop && <ImportSheet catalog={shop.catalog} branch={shop.branch_id} shopName={shop.name} onClose={() => setImporting(false)} onDone={(m) => { setImporting(false); setMsg(m); reload(); }} />}
    </PosPage>
  );
}

/* PRODUCT FILE. Reads the first sheet, finds the heading row by looking for a
   barcode column and a name column, and guesses the rest. Every guess is shown
   as a dropdown that can be changed, with the first rows underneath, before a
   single product is written. */
const WANT: { k: string; label: string; need?: boolean; words: string[] }[] = [
  { k: "barcode", label: "Barcode", need: true, words: ["barcode", "bar code", "item code", "itemcode", "product code", "sku", "plu", "code"] },
  { k: "name", label: "Name", need: true, words: ["item name", "product name", "description", "name", "item", "product"] },
  { k: "retail_price", label: "Sale price", words: ["retail price", "sale price", "selling price", "retail", "mrp", "price", "rate"] },
  { k: "cost_price", label: "Cost", words: ["cost price", "purchase price", "cost", "purchase"] },
  { k: "department", label: "Department", words: ["department", "dept", "category", "group"] },
  { k: "size", label: "Size", words: ["size"] },
  { k: "color", label: "Colour", words: ["colour", "color"] },
  { k: "qty", label: "Stock quantity", words: ["closing", "on hand", "balance", "quantity", "stock", "qty"] },
];
const norm = (v: unknown) => String(v ?? "").toLowerCase().replace(/[_\-.]/g, " ").replace(/\s+/g, " ").trim();

function ImportSheet({ catalog, branch, shopName, onClose, onDone }: { catalog: string; branch: number; shopName: string; onClose: () => void; onDone: (msg: string) => void }) {
  const [grid, setGrid] = useState<unknown[][]>([]);
  const [head, setHead] = useState(0);
  const [map, setMap] = useState<Record<string, number>>({});
  const [setStock, setSetStock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [err, setErr] = useState("");
  const file = useRef<HTMLInputElement>(null);

  async function read(f: File) {
    setErr("");
    try {
      const XLSX = await import("xlsx");
      const wb = XLSX.read(await f.arrayBuffer(), { type: "array" });
      const g = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: "" });
      let h = 0, best = -1;
      for (let i = 0; i < Math.min(g.length, 25); i++) {
        const cells = g[i].map(norm);
        const score = WANT.filter((w) => cells.some((c) => w.words.includes(c))).length;
        if (score > best) { best = score; h = i; }
      }
      const cells = (g[h] ?? []).map(norm);
      const m: Record<string, number> = {};
      for (const w of WANT) {
        for (const word of w.words) {
          const i = cells.findIndex((c, idx) => c === word && !Object.values(m).includes(idx));
          if (i >= 0) { m[w.k] = i; break; }
        }
        if (m[w.k] === undefined) {
          const i = cells.findIndex((c, idx) => c && w.words.some((x) => c.includes(x)) && !Object.values(m).includes(idx));
          if (i >= 0) m[w.k] = i;
        }
      }
      setGrid(g); setHead(h); setMap(m);
    } catch { setErr("Could not read this file. Use Excel (.xlsx, .xls) or CSV."); }
  }
  const cols = (grid[head] ?? []).map((c, i) => ({ i, label: String(c || `Column ${i + 1}`) }));
  const body = grid.slice(head + 1);
  const numOf = (v: unknown) => { const x = Number(String(v ?? "").replace(/[^0-9.\-]/g, "")); return Number.isFinite(x) ? x : 0; };
  const rows = useMemo(() => body.map((r) => {
    const g = (k: string) => (map[k] === undefined ? "" : String(r[map[k]] ?? "").trim());
    /* Excel turns long barcodes into 8.9E+12 — put the digits back. */
    let b = g("barcode");
    if (/^\d+(\.\d+)?e\+\d+$/i.test(b)) b = Number(b).toFixed(0);
    if (/^\d+\.0+$/.test(b)) b = b.replace(/\.0+$/, "");
    return { barcode: b, name: g("name"), department: g("department"), size: g("size"), color: g("color"),
      retail_price: numOf(g("retail_price")), cost_price: numOf(g("cost_price")),
      ...(setStock && map.qty !== undefined && g("qty") !== "" ? { qty: numOf(g("qty")) } : {}) };
  }).filter((r) => r.barcode && r.name), [body, map, setStock]);
  const dupes = rows.length - new Set(rows.map((r) => r.barcode)).size;

  async function go() {
    setBusy(true); setErr("");
    let added = 0, updated = 0, stock = 0;
    try {
      for (let i = 0; i < rows.length; i += 400) {
        setProgress(`${Math.min(i + 400, rows.length)} of ${rows.length}`);
        const r = await pos<{ added: number; updated: number; stock_set: number }>("pos_import_products", { p_catalog: catalog, p_rows: rows.slice(i, i + 400), p_branch: setStock ? branch : null });
        added += r.added; updated += r.updated; stock += r.stock_set;
      }
      onDone(`Product file loaded: ${added} new, ${updated} updated${setStock ? `, stock set on ${stock}` : ""}.`);
    } catch (e) { setErr((e as Error).message + ` (stopped after ${added + updated} products — it is safe to load the file again)`); setBusy(false); }
  }

  return (
    <Sheet open onClose={onClose} title={`Product file → ${CATALOG_NAME[catalog]} list`} wide>
      <ErrorBar msg={err} />
      <input ref={file} type="file" accept=".xlsx,.xls,.csv" hidden onChange={(e) => e.target.files?.[0] && read(e.target.files[0])} />
      {!grid.length ? (
        <button onClick={() => file.current?.click()} className="flex w-full flex-col items-center gap-2 rounded-card border border-dashed border-line p-10 text-ink dark:border-white/20 dark:text-white">
          <FileSpreadsheet size={48} /><span className="text-[17px] font-extrabold">Choose the Excel or CSV file</span>
          <span className="text-[13px] text-muted dark:text-[#a89f93]">It must have a barcode column and a name column. Nothing is saved until you press Load.</span>
        </button>
      ) : (
        <>
          <p className="text-[14px] font-semibold text-ink dark:text-[#e7e2d8]">Check the columns. Change any that are wrong.</p>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {WANT.map((w) => (
              <Field key={w.k} label={w.label + (w.need ? " *" : "")}>
                <select value={map[w.k] ?? -1} onChange={(e) => { const v = Number(e.target.value); const m = { ...map }; if (v < 0) delete m[w.k]; else m[w.k] = v; setMap(m); }}
                  className="h-12 w-full rounded-xl border border-line bg-surface px-2 text-[14px] font-bold text-ink dark:border-white/15 dark:bg-[#201c17] dark:text-white">
                  <option value={-1}>— not in file —</option>
                  {cols.map((c) => <option key={c.i} value={c.i}>{c.label}</option>)}
                </select>
              </Field>
            ))}
          </div>
          <label className="mt-3 flex items-start gap-3 rounded-xl2 bg-amber-soft p-3 text-[14px] font-bold text-ink">
            <input type="checkbox" checked={setStock} disabled={map.qty === undefined} onChange={(e) => setSetStock(e.target.checked)} className="mt-0.5 h-6 w-6" />
            <span>Also set the stock of <u>{shopName}</u> to the quantity in this file.<span className="block text-[12px] text-muted dark:text-[#a89f93]">This replaces the shop&apos;s current count for every product in the file. Leave off to load names and prices only.</span></span>
          </label>
          <div className="mt-3 overflow-x-auto rounded-xl2 border border-line dark:border-white/[0.06]">
            <table className="w-full min-w-[560px] text-left text-[13px]">
              <thead><tr className="bg-panel text-ink dark:bg-white/10 dark:text-white">{["Barcode", "Name", "Dept", "Size", "Colour", "Cost", "Price", ...(setStock ? ["Stock"] : [])].map((h) => <th key={h} className="px-2 py-2 font-extrabold">{h}</th>)}</tr></thead>
              <tbody>{rows.slice(0, 6).map((r, i) => (
                <tr key={i} className="border-t border-line text-ink dark:border-white/10 dark:text-white"><td className="px-2 py-1.5 font-bold">{r.barcode}</td><td className="px-2">{r.name}</td><td className="px-2">{r.department}</td><td className="px-2">{r.size}</td><td className="px-2">{r.color}</td><td className="px-2 tabular-nums">{r.cost_price || ""}</td><td className="px-2 tabular-nums">{r.retail_price || ""}</td>{setStock && <td className="px-2 tabular-nums">{(r as { qty?: number }).qty ?? ""}</td>}</tr>
              ))}</tbody>
            </table>
          </div>
          <p className="mt-2 text-[13px] font-medium text-muted dark:text-[#a89f93]">{rows.length.toLocaleString()} products read from {body.length.toLocaleString()} rows{dupes > 0 ? ` · ${dupes} repeated barcodes (the last one wins)` : ""}{rows.some((r) => !r.retail_price) ? ` · ${rows.filter((r) => !r.retail_price).length} have no price (existing price is kept)` : ""}</p>
          <Big className="mt-4 w-full" Icon={Upload} tone="primary" busy={busy} disabled={!rows.length || map.barcode === undefined || map.name === undefined} onClick={go}>
            {busy ? `Loading ${progress}` : `Load ${rows.length.toLocaleString()} products`}
          </Big>
        </>
      )}
    </Sheet>
  );
}
