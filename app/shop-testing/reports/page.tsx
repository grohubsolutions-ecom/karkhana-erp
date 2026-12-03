"use client";
/* REPORTS — for the owner and the office, not the counter.
 * One request per date range (pos_report) returns everything on the page. */
import { useCallback, useEffect, useState } from "react";
import { BarChart3, Banknote, CreditCard, Smartphone, NotebookPen, Receipt, TrendingUp, Wallet, Boxes, Percent } from "lucide-react";
import { PosPage, Card, ErrorBar } from "@/components/pos/ui";
import { n0, pos, rs, useShop } from "@/lib/pos";

type Rep = {
  totals: { bills: number; returns: number; net: number; discount: number; cash: number; card: number; jazzcash: number; credit: number; commission: number };
  profit: number; expenses: number;
  days: { date: string; bills: number; net: number; cash: number; card: number; jazzcash: number }[];
  departments: { name: string; qty: number; net: number }[];
  top: { barcode: string; name: string; qty: number; net: number }[];
  closings: { close_date: string; expected_cash: number; counted_cash: number; difference: number; note: string | null; closed_name: string | null }[];
  stock: { pieces: number; cost_value: number; sale_value: number; negative: number };
};
const day = (offset = 0) => { const d = new Date(Date.now() + offset * 864e5); return d.toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" }); };
const RANGES: { k: string; label: string; from: () => string; to: () => string }[] = [
  { k: "today", label: "Today", from: () => day(), to: () => day() },
  { k: "yday", label: "Yesterday", from: () => day(-1), to: () => day(-1) },
  { k: "7", label: "7 days", from: () => day(-6), to: () => day() },
  { k: "month", label: "This month", from: () => day().slice(0, 8) + "01", to: () => day() },
];

export default function ReportsPage() {
  const shop = useShop();
  const [range, setRange] = useState("today");
  const [rep, setRep] = useState<Rep | null>(null);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    if (!shop) return;
    const r = RANGES.find((x) => x.k === range)!;
    setErr("");
    try { setRep(await pos<Rep>("pos_report", { p_branch: shop.branch_id, p_from: r.from(), p_to: r.to() })); }
    catch (e) { setErr((e as Error).message); }
  }, [shop, range]);
  useEffect(() => { load(); }, [load]);

  const t = rep?.totals;
  const tiles = rep && t ? [
    { l: "Net sale", v: rs(t.net), s: `${t.bills} bills · ${t.returns} returns`, I: Receipt, c: "bg-success-soft" },
    { l: "Gross profit", v: rs(rep.profit), s: "sale − cost of goods", I: TrendingUp, c: "bg-periwinkle-soft" },
    { l: "Expenses", v: rs(rep.expenses), s: "paid from the drawer", I: Wallet, c: "bg-amber-soft" },
    { l: "Discount given", v: rs(t.discount), s: `commission ${rs(t.commission)}`, I: Percent, c: "bg-salmon-soft" },
    { l: "Cash", v: rs(t.cash), s: "after refunds", I: Banknote, c: "bg-success-soft" },
    { l: "Card", v: rs(t.card), s: "", I: CreditCard, c: "bg-periwinkle-soft" },
    { l: "JazzCash", v: rs(t.jazzcash), s: "", I: Smartphone, c: "bg-danger-soft" },
    { l: "Udhaar", v: rs(t.credit), s: "credit sales", I: NotebookPen, c: "bg-amber-soft" },
  ] : [];
  const Table = ({ head, rows }: { head: string[]; rows: (string | number)[][] }) => (
    <div className="mt-2 overflow-x-auto">
      <table className="w-full text-left text-[14px]">
        <thead><tr className="text-muted">{head.map((h, i) => <th key={h} className={`py-1.5 font-extrabold ${i ? "text-right" : ""}`}>{h}</th>)}</tr></thead>
        <tbody>{rows.length === 0 ? <tr><td colSpan={head.length} className="py-5 text-center text-muted dark:text-[#a89f93]">Nothing in this period</td></tr>
          : rows.map((r, i) => <tr key={i} className="border-t border-line text-ink dark:border-white/10 dark:text-white">{r.map((c, j) => <td key={j} className={`py-2 font-bold ${j ? "text-right tabular-nums" : ""}`}>{c}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );

  return (
    <PosPage title="Reports" subtitle="Sales, profit, payments, best sellers, closings and stock value for this shop.">
      <ErrorBar msg={err} onClose={() => setErr("")} />
      <div className="flex flex-wrap gap-2">
        {RANGES.map((r) => <button key={r.k} onClick={() => setRange(r.k)} className={`h-12 rounded-full border-2 px-5 text-[14px] font-extrabold ${range === r.k ? "border-ink bg-ink text-white dark:border-white dark:bg-white dark:text-ink" : "border-line text-ink dark:border-white/15 dark:text-white"}`}>{r.label}</button>)}
      </div>
      {!rep ? <p className="py-10 text-center font-medium text-muted dark:text-[#a89f93]">Loading…</p> : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {tiles.map(({ l, v, s, I, c }) => (
              <div key={l} className={`rounded-card p-4 ${c}`}><div className="flex items-center gap-1.5 text-[12px] font-extrabold text-ink"><I size={15} /> {l}</div><div className="mt-1 text-[22px] font-extrabold tabular-nums text-ink">{v}</div><div className="text-[11px] font-semibold text-ink/60">{s}</div></div>
            ))}
          </div>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <Card><h2 className="text-[15px] font-extrabold tracking-tight text-ink dark:text-[#f4f1ea]">Day by day</h2>
              <Table head={["Date", "Bills", "Net", "Cash", "Card", "JazzCash"]} rows={rep.days.map((d) => [d.date, d.bills, rs(d.net), rs(d.cash), rs(d.card), rs(d.jazzcash)])} /></Card>
            <Card><h2 className="text-[15px] font-extrabold tracking-tight text-ink dark:text-[#f4f1ea]">Closings</h2>
              <Table head={["Date", "Should be", "Counted", "Difference", "By"]} rows={rep.closings.map((c) => [c.close_date, rs(c.expected_cash), rs(c.counted_cash), (c.difference > 0 ? "+" : "") + rs(c.difference) + (c.note ? " · " + c.note : ""), c.closed_name ?? ""])} /></Card>
            <Card><h2 className="text-[15px] font-extrabold tracking-tight text-ink dark:text-[#f4f1ea]">By department</h2>
              <Table head={["Department", "Pieces", "Net"]} rows={rep.departments.map((d) => [d.name, n0(d.qty), rs(d.net)])} /></Card>
            <Card><h2 className="text-[15px] font-extrabold tracking-tight text-ink dark:text-[#f4f1ea]">Best sellers</h2>
              <Table head={["Item", "Pieces", "Net"]} rows={rep.top.map((d) => [`${d.name} (${d.barcode})`, n0(d.qty), rs(d.net)])} /></Card>
          </div>
          <Card className="mt-4">
            <h2 className="flex items-center gap-2 text-[15px] font-extrabold tracking-tight text-ink dark:text-[#f4f1ea]"><Boxes size={18} /> Stock in this shop now</h2>
            <div className="mt-2 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div><div className="text-[12px] font-medium text-muted dark:text-[#a89f93]">Pieces</div><div className="text-[20px] font-extrabold tabular-nums text-ink dark:text-white">{n0(rep.stock.pieces).toLocaleString("en-PK")}</div></div>
              <div><div className="text-[12px] font-medium text-muted dark:text-[#a89f93]">Value at cost</div><div className="text-[20px] font-extrabold tabular-nums text-ink dark:text-white">{rs(rep.stock.cost_value)}</div></div>
              <div><div className="text-[12px] font-medium text-muted dark:text-[#a89f93]">Value at sale price</div><div className="text-[20px] font-extrabold tabular-nums text-ink dark:text-white">{rs(rep.stock.sale_value)}</div></div>
              <div><div className="text-[12px] font-medium text-muted dark:text-[#a89f93]">Products in minus</div><div className={`text-[20px] font-extrabold tabular-nums ${rep.stock.negative ? "text-danger" : "text-ink dark:text-white"}`}>{rep.stock.negative}</div></div>
            </div>
            <p className="mt-2 text-[12px] text-muted dark:text-[#a89f93]">A product in minus was sold without being received first. Open Products → Minus stock to see which, then receive it in Stock In or correct the count.</p>
          </Card>
        </>
      )}
    </PosPage>
  );
}
