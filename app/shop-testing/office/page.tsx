"use client";
/* HEAD OFFICE — every shop on one page, and who may use which shop.
 *
 * One request (pos_overview) answers the questions the office asks each day:
 * what did each shop sell, did it close and was the cash right, is a box
 * still on the way, is a count waiting for approval. "Open" switches this
 * device to that shop so its screens can be looked at. */
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Building2, Store, Truck, ClipboardList, Lock, AlertTriangle, Users, RefreshCw } from "lucide-react";
import { PosPage, Card, ErrorBar } from "@/components/pos/ui";
import { n0, pos, rs, setShopId, useShops } from "@/lib/pos";
import { usePermissions } from "@/lib/usePermissions";

type Row = {
  branch_id: number; name: string; kind: "shop" | "ho"; own_stock: boolean; bills: number; net: number; expenses: number;
  closed: { counted_cash: number; difference: number; note: string | null; closed_name: string | null } | null;
  last_close: { close_date: string; difference: number } | null;
  pieces: number; stock_value: number; minus: number;
  coming: { n: number; pieces: number; oldest: string | null }; short_on_way: number;
  count_live: { id: number; count_no: string; status: string; pieces: number } | null;
  count_last: { count_no: string; approved_at: string; short_pieces: number; short_value: number; extra_pieces: number } | null;
};
type User = { id: string; name: string; email: string | null; roles: string[]; shops: number[] };

export default function OfficePage() {
  const { can } = usePermissions();
  const router = useRouter();
  const { shops } = useShops();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [err, setErr] = useState("");
  const manage = can(["pos.manage"]);

  const load = useCallback(async () => {
    setErr("");
    try {
      setRows(await pos<Row[]>("pos_overview"));
      if (manage) setUsers(await pos<User[]>("pos_users"));
    } catch (e) { setErr((e as Error).message); }
  }, [manage]);
  useEffect(() => { load(); }, [load]);

  const go = (branch: number, path: string) => { setShopId(branch); router.push(path); };
  async function assign(u: User, branch: number) {
    const next = u.shops.includes(branch) ? u.shops.filter((b) => b !== branch) : [...u.shops, branch];
    setUsers((l) => l.map((x) => x.id === u.id ? { ...x, shops: next } : x));
    try { await pos("pos_assign_user", { p_user: u.id, p_branches: next }); } catch (e) { setErr((e as Error).message); load(); }
  }
  const sellers = (rows ?? []).filter((r) => r.kind === "shop");
  const Flag = ({ tone, Icon, children }: { tone: string; Icon: typeof Lock; children: React.ReactNode }) =>
    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-extrabold ${tone}`}><Icon size={12} /> {children}</span>;

  return (
    <PosPage title="Head Office" Icon={Building2} tone="bg-[#111827]"
      right={<button onClick={load} aria-label="Refresh" className="flex h-12 w-12 items-center justify-center rounded-full bg-white/20"><RefreshCw size={20} /></button>}>
      <ErrorBar msg={err} onClose={() => setErr("")} />
      {!rows ? <p className="py-10 text-center font-bold text-muted">Loading…</p> : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[{ l: "Sale today, all shops", v: rs(sellers.reduce((s, r) => s + n0(r.net), 0)) },
              { l: "Shops closed today", v: `${sellers.filter((r) => r.closed).length} of ${sellers.length}` },
              { l: "Boxes on the way", v: String(rows.reduce((s, r) => s + n0(r.coming?.n), 0)) },
              { l: "Stock at cost, everywhere", v: rs(rows.reduce((s, r) => s + n0(r.stock_value), 0)) }].map((t) => (
              <div key={t.l} className="rounded-card bg-surface p-4 shadow-soft dark:bg-[#201c17]"><div className="text-[12px] font-bold text-muted">{t.l}</div><div className="mt-1 text-[22px] font-extrabold tabular-nums text-ink dark:text-white">{t.v}</div></div>
            ))}
          </div>

          <div className="mt-4 grid gap-3 lg:grid-cols-2">
            {rows.map((r) => (
              <Card key={r.branch_id}>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className={`flex h-11 w-11 items-center justify-center rounded-2xl text-white ${r.kind === "ho" ? "bg-[#334155]" : "bg-[#0891b2]"}`}>{r.kind === "ho" ? <Building2 size={22} /> : <Store size={22} />}</span>
                    <div><div className="text-[17px] font-extrabold text-ink dark:text-white">{r.name}</div>
                      <div className="text-[12px] font-semibold text-muted">{r.kind === "ho" ? "Stock in · sends to shops" : r.own_stock ? "Own stock control" : "Stock from Head Office"}</div></div>
                  </div>
                  <button onClick={() => go(r.branch_id, "/shop-testing")} className="rounded-full border-2 border-line px-4 py-2 text-[13px] font-extrabold text-ink dark:border-white/15 dark:text-white">Open</button>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                  {r.kind === "shop" && <div className="rounded-2xl bg-success-soft p-2"><div className="text-[11px] font-extrabold text-ink">SALE TODAY</div><div className="text-[16px] font-extrabold tabular-nums text-ink">{rs(r.net)}</div><div className="text-[11px] font-semibold text-ink/60">{r.bills} bills</div></div>}
                  {r.kind === "shop" && <div className="rounded-2xl bg-amber-soft p-2"><div className="text-[11px] font-extrabold text-ink">EXPENSE</div><div className="text-[16px] font-extrabold tabular-nums text-ink">{rs(r.expenses)}</div><div className="text-[11px] font-semibold text-ink/60">today</div></div>}
                  <div className={`rounded-2xl bg-periwinkle-soft p-2 ${r.kind === "ho" ? "col-span-3" : ""}`}><div className="text-[11px] font-extrabold text-ink">STOCK</div><div className="text-[16px] font-extrabold tabular-nums text-ink">{n0(r.pieces).toLocaleString("en-PK")} pcs</div><div className="text-[11px] font-semibold text-ink/60">{rs(r.stock_value)}</div></div>
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {r.kind === "shop" && (r.closed
                    ? <Flag tone={Math.abs(r.closed.difference) < 1 ? "bg-success-soft text-[#15803d]" : "bg-danger-soft text-[#8a2d22]"} Icon={Lock}>Closed{Math.abs(r.closed.difference) >= 1 ? ` · cash ${r.closed.difference > 0 ? "over" : "short"} ${rs(Math.abs(r.closed.difference))}` : " · cash correct"}</Flag>
                    : <Flag tone="bg-panel text-muted" Icon={Lock}>Not closed yet{r.last_close ? ` · last ${r.last_close.close_date}` : ""}</Flag>)}
                  {n0(r.coming?.n) > 0 && <Flag tone="bg-amber-soft text-[#92400e]" Icon={Truck}>{r.coming.n} box on the way · {r.coming.pieces} pcs</Flag>}
                  {n0(r.short_on_way) > 0 && <Flag tone="bg-danger-soft text-[#8a2d22]" Icon={AlertTriangle}>{r.short_on_way} pcs short on receipt this month</Flag>}
                  {n0(r.minus) > 0 && <Flag tone="bg-danger-soft text-[#8a2d22]" Icon={AlertTriangle}>{r.minus} products in minus</Flag>}
                  {r.count_last && <Flag tone={n0(r.count_last.short_pieces) > 0 ? "bg-danger-soft text-[#8a2d22]" : "bg-success-soft text-[#15803d]"} Icon={ClipboardList}>Last count {new Date(r.count_last.approved_at).toLocaleDateString("en-PK", { day: "numeric", month: "short" })} · short {r.count_last.short_pieces} pcs ({rs(r.count_last.short_value)})</Flag>}
                </div>
                <button onClick={() => go(r.branch_id, "/shop-testing/count")}
                  className={`mt-3 flex w-full items-center justify-center gap-2 rounded-2xl px-4 py-3 text-[14px] font-extrabold ${r.count_live?.status === "submitted" ? "bg-[#15803d] text-white" : r.count_live ? "bg-amber-soft text-[#92400e]" : "bg-panel text-ink dark:bg-white/10 dark:text-white"}`}>
                  <ClipboardList size={16} /> {r.count_live?.status === "submitted" ? `${r.count_live.count_no} is waiting for your approval` : r.count_live ? `${r.count_live.count_no} — shop is counting (${r.count_live.pieces} pcs)` : "Start a stock count"}
                </button>
              </Card>
            ))}
          </div>

          {manage && (
            <Card className="mt-4">
              <h2 className="flex items-center gap-2 text-[16px] font-extrabold text-ink dark:text-white"><Users size={18} /> Shop logins</h2>
              <p className="text-[12px] font-semibold text-muted">Create the login in Administration and give it the role <b>Shop Cashier</b> (or <b>Shop Stock Keeper</b> for a Fashion Collection shop). Then tick its shop here. A cashier with no shop ticked can open nothing.</p>
              <div className="mt-2 divide-y divide-line dark:divide-white/10">
                {users.length === 0 && <p className="py-4 text-center text-[13px] font-semibold text-muted">No shop logins yet.</p>}
                {users.map((u) => (
                  <div key={u.id} className="py-3">
                    <div className="text-[15px] font-bold text-ink dark:text-white">{u.name} <span className="text-[12px] font-semibold text-muted">· {u.roles.join(", ")}</span></div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {shops.map((s) => (
                        <button key={s.branch_id} onClick={() => assign(u, s.branch_id)}
                          className={`rounded-full border-2 px-3 py-1.5 text-[12px] font-extrabold ${u.shops.includes(s.branch_id) ? "border-ink bg-ink text-white dark:border-white dark:bg-white dark:text-ink" : "border-line text-muted dark:border-white/15"}`}>{s.name.replace("Top Shop ", "TS ").replace("Fashion Collection ", "FC ")}</button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </>
      )}
    </PosPage>
  );
}
