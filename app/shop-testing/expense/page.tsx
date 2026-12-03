"use client";
/* EXPENSE — money that left the drawer today.
 * Pick a picture, type the amount, save. The names are fixed tiles, because a
 * typed "bijli", "bijly" and "electric" are three expenses in a report. */
import { useCallback, useEffect, useState } from "react";
import { Wallet, Coffee, Bus, Zap, Sparkles, ShoppingBag, Wrench, HandCoins, Building2, MoreHorizontal, Trash2, Utensils, type LucideIcon } from "lucide-react";
import { PosPage, Big, Card, ErrorBar, Field, inputCls } from "@/components/pos/ui";
import { n0, pos, rs, useShop } from "@/lib/pos";
import { supabase } from "@/lib/supabase";
import { usePermissions } from "@/lib/usePermissions";

const KINDS: { name: string; sub: string; Icon: LucideIcon; tone: string }[] = [
  { name: "Tea",            sub: "Chai",          Icon: Coffee,         tone: "bg-[#92400e]" },
  { name: "Food",           sub: "Khana",         Icon: Utensils,       tone: "bg-[#b45309]" },
  { name: "Transport",      sub: "Kiraya",        Icon: Bus,            tone: "bg-[#0369a1]" },
  { name: "Electricity",    sub: "Bijli",         Icon: Zap,            tone: "bg-[#ca8a04]" },
  { name: "Cleaning",       sub: "Safai",         Icon: Sparkles,       tone: "bg-[#0f766e]" },
  { name: "Shopping bags",  sub: "Shopper",       Icon: ShoppingBag,    tone: "bg-[#7c3aed]" },
  { name: "Repair",         sub: "Marammat",      Icon: Wrench,         tone: "bg-[#475569]" },
  { name: "Staff advance",  sub: "Advance",       Icon: HandCoins,      tone: "bg-[#be185d]" },
  { name: "Head Office",    sub: "Cash sent to office", Icon: Building2, tone: "bg-[#1d4ed8]" },
  { name: "Other",          sub: "Koi aur",       Icon: MoreHorizontal, tone: "bg-[#334155]" },
];
type Exp = { id: number; category: string; description: string | null; amount: number; created_name: string | null; created_at: string };

export default function ExpensePage() {
  const shop = useShop();
  /* A shop records an expense; only Head Office can take one back. */
  const { can } = usePermissions();
  const [kind, setKind] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [rows, setRows] = useState<Exp[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    if (!shop || !supabase) return;
    const d = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" });
    const { data } = await supabase.from("pos_expenses").select("id,category,description,amount,created_name,created_at")
      .eq("branch_id", shop.branch_id).eq("expense_date", d).order("id", { ascending: false });
    setRows((data as Exp[]) ?? []);
  }, [shop]);
  useEffect(() => { load(); }, [load]);

  async function save() {
    if (!shop) return;
    setBusy(true); setErr("");
    try {
      await pos("pos_add_expense", { p_branch: shop.branch_id, p_category: kind, p_amount: n0(amount), p_description: note || null });
      setKind(""); setAmount(""); setNote(""); await load();
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }
  async function remove(id: number) {
    setErr("");
    try { await pos("pos_void_expense", { p_id: id }); await load(); } catch (e) { setErr((e as Error).message); }
  }
  const total = rows.reduce((t, r) => t + n0(r.amount), 0);

  return (
    <PosPage title="Expense" Icon={Wallet} tone="bg-[#d97706]">
      <ErrorBar msg={err} onClose={() => setErr("")} />
      <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
        <div>
          <p className="mb-2 text-[15px] font-extrabold text-ink dark:text-white">1. What was it for? <span className="font-semibold text-muted">Kis cheez ka kharcha?</span></p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-5 lg:grid-cols-5">
            {KINDS.map(({ name, sub, Icon, tone }) => (
              <button key={name} onClick={() => setKind(name)}
                className={`flex min-h-[96px] flex-col items-center justify-center gap-1 rounded-2xl p-2 text-center text-white ${tone} ${kind === name ? "ring-4 ring-ink ring-offset-2 dark:ring-white" : kind ? "opacity-50" : ""}`}>
                <Icon size={30} /><span className="text-[14px] font-extrabold leading-tight">{name}</span><span className="text-[11px] font-semibold opacity-90">{sub}</span>
              </button>
            ))}
          </div>
          <p className="mb-2 mt-5 text-[15px] font-extrabold text-ink dark:text-white">2. How much? <span className="font-semibold text-muted">Kitne paise?</span></p>
          <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="numeric" placeholder="0" className={`${inputCls} h-20 text-center text-[36px]`} />
          <div className="mt-3"><Field label="Note (optional)"><input value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} /></Field></div>
          <Big className="mt-4 w-full !min-h-[68px] !text-[22px]" tone="bg-[#d97706] text-white" disabled={!kind || n0(amount) <= 0} busy={busy} onClick={save}>SAVE EXPENSE</Big>
        </div>
        <Card>
          <div className="flex items-end justify-between"><h2 className="text-[16px] font-extrabold text-ink dark:text-white">Today</h2><span className="text-[22px] font-extrabold tabular-nums text-ink dark:text-white">{rs(total)}</span></div>
          <div className="mt-2 divide-y divide-line dark:divide-white/10">
            {rows.length === 0 && <p className="py-6 text-center text-[14px] font-semibold text-muted">No expense yet today</p>}
            {rows.length > 0 && !can(["pos.manage"]) && <p className="py-2 text-[12px] font-semibold text-muted">Entered something wrong? Tell Head Office — only they can remove it.</p>}
            {rows.map((r) => (
              <div key={r.id} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1"><div className="truncate text-[15px] font-bold text-ink dark:text-white">{r.category}</div><div className="truncate text-[12px] font-semibold text-muted">{r.description ?? ""} {r.created_name ? "· " + r.created_name : ""}</div></div>
                <span className="text-[16px] font-extrabold tabular-nums text-ink dark:text-white">{rs(r.amount)}</span>
                {can(["pos.manage"]) && <button onClick={() => remove(r.id)} aria-label="Remove" className="flex h-11 w-11 items-center justify-center rounded-full bg-danger-soft text-danger"><Trash2 size={18} /></button>}
              </div>
            ))}
          </div>
        </Card>
      </div>
    </PosPage>
  );
}
