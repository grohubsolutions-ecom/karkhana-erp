"use client";
/* EXPENSE — money that left the drawer today.
 * Pick a picture, type the amount, save. The names are fixed tiles, because a
 * typed "bijli", "bijly" and "electric" are three expenses in a report. */
import { useCallback, useEffect, useState } from "react";
import { Wallet, Coffee, Bus, Zap, Sparkles, ShoppingBag, Wrench, HandCoins, Building2, MoreHorizontal, Trash2, Utensils, type LucideIcon } from "lucide-react";
import { PosPage, Big, Card, ErrorBar, Field, PickTile, inputCls } from "@/components/pos/ui";
import { n0, pos, rs, useShop } from "@/lib/pos";
import { supabase } from "@/lib/supabase";
import { usePermissions } from "@/lib/usePermissions";

const KINDS: { name: string; sub: string; Icon: LucideIcon; tone: string }[] = [
  { name: "Tea",            sub: "Chai",          Icon: Coffee,         tone: "bg-salmon-soft" },
  { name: "Food",           sub: "Khana",         Icon: Utensils,       tone: "bg-amber-soft" },
  { name: "Transport",      sub: "Kiraya",        Icon: Bus,            tone: "bg-periwinkle-soft" },
  { name: "Electricity",    sub: "Bijli",         Icon: Zap,            tone: "bg-lavender-soft" },
  { name: "Cleaning",       sub: "Safai",         Icon: Sparkles,       tone: "bg-success-soft" },
  { name: "Shopping bags",  sub: "Shopper",       Icon: ShoppingBag,    tone: "bg-pink-soft" },
  { name: "Repair",         sub: "Marammat",      Icon: Wrench,         tone: "bg-salmon-soft" },
  { name: "Staff advance",  sub: "Advance",       Icon: HandCoins,      tone: "bg-amber-soft" },
  { name: "Head Office",    sub: "Cash sent to office", Icon: Building2, tone: "bg-periwinkle-soft" },
  { name: "Other",          sub: "Koi aur",       Icon: MoreHorizontal, tone: "bg-lavender-soft" },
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
    <PosPage title="Expense" subtitle="Money that left the drawer today. Pick what it was for, type the amount, save.">
      <ErrorBar msg={err} onClose={() => setErr("")} />
      <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
        <div>
          <p className="mb-2 text-[15px] font-extrabold tracking-tight text-ink dark:text-[#f4f1ea]">1. What was it for? <span className="text-muted dark:text-[#a89f93]">Kis cheez ka kharcha?</span></p>
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3">
            {KINDS.map(({ name, sub, Icon, tone }) => (
              <PickTile key={name} label={name} sub={sub} Icon={Icon} tint={tone} on={kind === name} dim={!!kind && kind !== name} onClick={() => setKind(name)} />
            ))}
          </div>
          <p className="mb-2 mt-5 text-[15px] font-extrabold tracking-tight text-ink dark:text-[#f4f1ea]">2. How much? <span className="text-muted dark:text-[#a89f93]">Kitne paise?</span></p>
          <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="numeric" placeholder="0" className={`${inputCls} h-20 text-center text-[36px]`} />
          <div className="mt-3"><Field label="Note (optional)"><input value={note} onChange={(e) => setNote(e.target.value)} className={inputCls} /></Field></div>
          <Big className="mt-4 w-full !min-h-[54px] !text-[15px]" tone="primary" disabled={!kind || n0(amount) <= 0} busy={busy} onClick={save}>SAVE EXPENSE</Big>
        </div>
        <Card>
          <div className="flex items-end justify-between"><h2 className="text-[15px] font-extrabold tracking-tight text-ink dark:text-[#f4f1ea]">Today</h2><span className="text-[22px] font-extrabold tabular-nums text-ink dark:text-white">{rs(total)}</span></div>
          <div className="mt-2 divide-y divide-line dark:divide-white/[0.06]">
            {rows.length === 0 && <p className="py-6 text-center text-[14px] text-muted dark:text-[#a89f93]">No expense yet today</p>}
            {rows.length > 0 && !can(["pos.manage"]) && <p className="py-2 text-[12px] text-muted dark:text-[#a89f93]">Entered something wrong? Tell Head Office — only they can remove it.</p>}
            {rows.map((r) => (
              <div key={r.id} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1"><div className="truncate text-[15px] font-semibold text-ink dark:text-[#e7e2d8]">{r.category}</div><div className="truncate text-[12px] text-muted dark:text-[#a89f93]">{r.description ?? ""} {r.created_name ? "· " + r.created_name : ""}</div></div>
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
