"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeftRight, CalendarDays, ChevronLeft, ChevronRight, Clock, LayoutGrid, LogOut, RefreshCw, Search, Trash2, Wallet, X } from "lucide-react";
import { supabase } from "@/lib/supabase";
import ThemeToggle from "@/components/ThemeToggle";
import { usePermissions } from "@/lib/usePermissions";

type Row = {
  employee_id: string;
  code: string;
  name: string;
  designation: string | null;
  section: string | null;
  phone: string | null;
  status: string | null;
  first_in: string | null;
  last_out: string | null;
  worked_minutes: number;
  shift_minutes: number;
  overtime_minutes: number;
  daily_wage: number;
  amount_due: number;
  is_running: boolean;
  amount_paid: number | null;
  paid_note: string | null;
  paid_at: string | null;
  paid_by_name: string | null;
  can_pay: boolean;
  punches: string[];
  last_punch: string | null;
  back_inside: boolean;
  balance: number | null;
  late_min: number;
  early_min: number;
  relax_late_min: number;
  relax_early_min: number;
  ot_choice: "pay" | "bank" | null;
  ot_value: number;
  short_min: number;
  bank_used: number;
  bank_balance: number;
};

type RelaxRule = { id: number; scope: "department" | "employee"; target_id: string; name: string; late: number; early: number; note: string | null };
type RelaxData = { rules: RelaxRule[]; departments: { id: string; name: string }[]; employees: { id: string; name: string; code: string }[] };

type State = "pay" | "balance" | "inside" | "back" | "paid" | "absent";
type Filter = "all" | "to_pay" | "inside" | "paid" | "absent";

const TZ = "Asia/Karachi";
const OTHER_AREAS = [
  "inventory.view", "production.view", "reports.view", "employees.manage", "khana.view", "karkhana.admin",
  "hub.dashboard.view", "hub.orders.view", "hub.logistics.view", "hub.finance.view", "hub.attendance.view",
  "retail.access", "carrefour.view", "users.manage", "roles.manage",
];

function todayPK(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
}
function shiftDate(d: string, days: number): string {
  const dt = new Date(d + "T12:00:00Z");
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}
function fmtTime(ts: string | null): string {
  if (!ts) return "—";
  return new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(ts));
}
function fmt12(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}
function fmtHours(min: number): string {
  if (!min || min <= 0) return "0m";
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}
function rs(n: number | null | undefined): string {
  return "Rs " + Math.round(Number(n || 0)).toLocaleString("en-PK");
}
function fmtDateLong(d: string): string {
  return new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

function stateOf(r: Row): State {
  const paid = r.amount_paid !== null && r.amount_paid !== undefined;
  if (paid && r.back_inside) return "back";
  if (paid && Number(r.balance || 0) >= 1) return "balance";
  if (paid) return "paid";
  if (r.is_running) return "inside";
  if (r.first_in) return "pay";
  return "absent";
}

const RANK: Record<State, number> = { pay: 0, balance: 1, back: 2, inside: 3, paid: 4, absent: 5 };

export default function WageDeskPage() {
  const router = useRouter();
  const { all, can } = usePermissions();
  const hasMore = all || can(OTHER_AREAS);
  const isAdmin = all || can(["karkhana.admin", "employees.manage"]);
  const [relaxOpen, setRelaxOpen] = useState(false);
  const [tab, setTab] = useState<"daily" | "salary">("daily");
  const [profile, setProfile] = useState<{ id: string; name: string } | null>(null);

  const [date, setDate] = useState<string>(todayPK());
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [payFor, setPayFor] = useState<Row | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const isToday = date === todayPK();

  const load = useCallback(async (silent = false) => {
    if (!supabase) { setError("Not connected."); setLoading(false); return; }
    if (!silent) setLoading(true);
    const { data, error } = await supabase.rpc("kk_wage_desk", { p_date: date });
    if (error) {
      setError(error.message.includes("Not allowed") ? "This login is not allowed to open the wage desk." : error.message);
      setRows([]);
    } else {
      setError(null);
      setRows((data ?? []) as Row[]);
      setUpdatedAt(new Date());
    }
    setLoading(false);
  }, [date]);

  useEffect(() => { load(); }, [load]);

  /* Punches reach the database within seconds of the scan; a 30-second poll
     keeps the screen in step without anyone pressing refresh. */
  useEffect(() => {
    if (!isToday) return;
    const t = setInterval(() => { if (!document.hidden) load(true); }, 30000);
    const onShow = () => { if (!document.hidden) load(true); };
    document.addEventListener("visibilitychange", onShow);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onShow); };
  }, [isToday, load]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(t);
  }, [toast]);

  const totals = useMemo(() => {
    let present = 0, inside = 0, earned = 0, paid = 0, toPay = 0;
    for (const r of rows) {
      const s = stateOf(r);
      if (r.first_in) present++;
      if (s === "inside" || s === "back") inside++;
      earned += Number(r.amount_due || 0);
      if (r.amount_paid !== null) paid += Number(r.amount_paid);
      if (s === "pay") toPay += Number(r.amount_due || 0);
      if (s === "balance") toPay += Number(r.balance || 0);
    }
    return { present, inside, earned, paid, toPay };
  }, [rows]);

  const count = (f: Filter) => rows.filter((r) => matches(r, f)).length;

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows
      .filter((r) => matches(r, filter))
      .filter((r) => !needle || [r.name, r.code, r.designation, r.section, r.phone].some((v) => (v || "").toLowerCase().includes(needle)))
      .sort((a, b) => RANK[stateOf(a)] - RANK[stateOf(b)]);
  }, [rows, filter, q]);

  async function undo(r: Row) {
    if (!supabase) return;
    if (!confirm(`Remove the ${rs(r.amount_paid)} payment for ${r.name}?`)) return;
    const { error } = await supabase.rpc("kk_wage_desk_unpay", { p_employee_id: r.employee_id, p_date: date });
    if (error) { setToast(error.message); return; }
    setToast("Payment removed");
    load(true);
  }

  async function signOut() {
    if (supabase) await supabase.auth.signOut();
    router.push("/login");
  }

  async function chooseOt(r: Row, choice: "pay" | "bank" | null) {
    if (!supabase) return;
    const { error } = await supabase.rpc("kk_wage_ot_choose", { p_employee_id: r.employee_id, p_date: date, p_choice: choice });
    if (error) { setToast(error.message); return; }
    setToast(choice === "pay" ? `${fmtHours(r.overtime_minutes)} paid as overtime` : choice === "bank" ? `${fmtHours(r.overtime_minutes)} added to time bank` : "Choice removed");
    load(true);
  }

  async function useBank(r: Row, minutes: number) {
    if (!supabase) return;
    const { error } = await supabase.rpc("kk_wage_bank_use", { p_employee_id: r.employee_id, p_date: date, p_minutes: minutes });
    if (error) { setToast(error.message); return; }
    setToast(minutes ? `${fmtHours(minutes)} covered from time bank` : "Time bank use removed");
    load(true);
  }

  const chips: { key: Filter; label: string }[] = [
    { key: "all", label: "All" },
    { key: "to_pay", label: "To pay" },
    { key: "inside", label: "Inside" },
    { key: "paid", label: "Paid" },
    { key: "absent", label: "Absent" },
  ];

  return (
    <div className="min-h-[100dvh] bg-canvas pb-24 text-ink dark:bg-[#17140f] dark:text-[#f4f1ea]">
      <header className="sticky top-0 z-20 border-b border-line bg-canvas/95 backdrop-blur dark:border-white/[0.06] dark:bg-[#17140f]/95">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 pb-2 pt-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-10 w-10 flex-none items-center justify-center rounded-[13px] bg-ink text-white dark:bg-success dark:text-[#141414]">
              <Wallet size={20} strokeWidth={1.8} />
            </span>
            <div className="min-w-0">
              <h1 className="truncate text-[17px] font-extrabold tracking-tight">Daily Wage Desk</h1>
              <p className="truncate text-[12px] font-medium text-muted dark:text-[#a89f93]">Karkhana · daily wages &amp; salary</p>
            </div>
          </div>
          <div className="flex flex-none items-center gap-2">
            {isAdmin && (
              <button onClick={() => setRelaxOpen(true)} className="flex h-9 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-[12.5px] font-semibold dark:border-white/10 dark:bg-white/[0.06]" aria-label="Relaxation">
                <Clock size={14} /><span className="hidden sm:inline">Relaxation</span>
              </button>
            )}
            {hasMore && (
              <Link href="/" className="flex h-9 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-[12.5px] font-semibold dark:border-white/10 dark:bg-white/[0.06]" aria-label="All departments">
                <LayoutGrid size={14} /><span className="hidden sm:inline">Departments</span>
              </Link>
            )}
            <ThemeToggle />
            <button onClick={signOut} className="flex h-9 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-[12.5px] font-semibold dark:border-white/10 dark:bg-white/[0.06]" aria-label="Sign out">
              <LogOut size={14} /><span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </div>
        <div className="mx-auto max-w-3xl px-4 pb-2 sm:px-6">
          <div className="grid grid-cols-2 gap-1 rounded-xl2 bg-panel p-1 dark:bg-white/[0.04]">
            {(["daily", "salary"] as const).map((t) => (
              <button key={t} onClick={() => setTab(t)}
                className={`h-10 rounded-[14px] text-[13.5px] font-bold transition ${tab === t ? "bg-surface shadow-soft dark:bg-white/[0.1]" : "text-muted dark:text-[#a89f93]"}`}>
                {t === "daily" ? "Daily wages" : "Salary staff"}
              </button>
            ))}
          </div>
        </div>
        {tab === "daily" && (
        <div className="mx-auto flex max-w-3xl items-center gap-2 px-4 pb-3 sm:px-6">
          <button onClick={() => setDate(shiftDate(date, -1))} className="flex h-11 w-11 flex-none items-center justify-center rounded-xl2 border border-line bg-surface dark:border-white/10 dark:bg-white/[0.06]" aria-label="Previous day">
            <ChevronLeft size={18} />
          </button>
          <input
            type="date"
            value={date}
            max={todayPK()}
            onChange={(e) => e.target.value && setDate(e.target.value)}
            className="h-11 min-w-0 flex-1 rounded-xl2 border border-line bg-surface px-3 text-[16px] font-semibold dark:border-white/10 dark:bg-white/[0.06] dark:[color-scheme:dark]"
          />
          <button onClick={() => !isToday && setDate(shiftDate(date, 1))} disabled={isToday} className="flex h-11 w-11 flex-none items-center justify-center rounded-xl2 border border-line bg-surface disabled:opacity-30 dark:border-white/10 dark:bg-white/[0.06]" aria-label="Next day">
            <ChevronRight size={18} />
          </button>
          {!isToday ? (
            <button onClick={() => setDate(todayPK())} className="h-11 flex-none rounded-xl2 bg-ink px-4 text-[13px] font-bold text-white dark:bg-white dark:text-[#141414]">Today</button>
          ) : (
            <button onClick={() => load()} className="flex h-11 w-11 flex-none items-center justify-center rounded-xl2 border border-line bg-surface dark:border-white/10 dark:bg-white/[0.06]" aria-label="Refresh">
              <RefreshCw size={16} className={loading ? "animate-spin" : ""} />
            </button>
          )}
        </div>
        )}
      </header>

      {tab === "salary" && (
        <SalaryView isAdmin={isAdmin} onProfile={(id, name) => setProfile({ id, name })} />
      )}

      {tab === "daily" && (
      <main className="mx-auto max-w-3xl px-4 pt-4 sm:px-6">
        <p className="mb-3 text-[13px] font-semibold text-muted dark:text-[#a89f93]">
          {fmtDateLong(date)}
          {updatedAt && <span className="font-medium text-hint dark:text-[#8a8175]"> · updated {fmtTime(updatedAt.toISOString())}</span>}
        </p>

        <section className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Tile label="Present" value={`${totals.present} / ${rows.length}`} sub={isToday && totals.inside ? `${totals.inside} inside now` : undefined} />
          <Tile label="Earned" value={rs(totals.earned)} sub={isToday && totals.inside ? "incl. running" : undefined} />
          <Tile label="Paid" value={rs(totals.paid)} tone="ok" />
          <Tile label="To pay" value={rs(totals.toPay)} tone={totals.toPay > 0 ? "warn" : undefined} />
        </section>

        <div className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
          {chips.map((c) => (
            <button
              key={c.key}
              onClick={() => setFilter(c.key)}
              className={`flex-none rounded-full border px-3.5 py-2 text-[13px] font-semibold transition ${filter === c.key
                ? "border-ink bg-ink text-white dark:border-white dark:bg-white dark:text-[#141414]"
                : "border-line bg-surface dark:border-white/10 dark:bg-white/[0.06]"}`}
            >
              {c.label} <span className="opacity-60">{count(c.key)}</span>
            </button>
          ))}
        </div>

        <div className="relative mb-4">
          <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-hint" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search name, code, section…"
            className="h-11 w-full rounded-xl2 border border-line bg-surface pl-10 pr-3 text-[16px] dark:border-white/10 dark:bg-white/[0.06]"
          />
        </div>

        {error && <div className="mb-4 rounded-xl2 border border-danger/30 bg-danger-soft p-3 text-[13px] font-medium text-[#a8463a] dark:bg-danger/10 dark:text-danger">{error}</div>}
        {loading && rows.length === 0 && <div className="py-12 text-center text-[14px] text-muted">Loading…</div>}
        {!loading && !error && shown.length === 0 && (
          <div className="rounded-card border border-dashed border-line bg-surface py-12 text-center text-[14px] text-muted dark:border-white/10 dark:bg-white/[0.03]">No workers in this list.</div>
        )}

        <ul className="space-y-3">
          {shown.map((r) => (
            <WorkerCard key={r.employee_id} r={r} onPay={() => setPayFor(r)} onUndo={() => undo(r)}
              onOt={(c) => chooseOt(r, c)} onBank={(m) => useBank(r, m)}
              onProfile={() => setProfile({ id: r.employee_id, name: r.name })} />
          ))}
        </ul>
      </main>
      )}

      {profile && (
        <StaffProfile
          employeeId={profile.id}
          name={profile.name}
          isAdmin={isAdmin}
          onClose={() => setProfile(null)}
          onChanged={(msg) => { setToast(msg); load(true); }}
        />
      )}

      {payFor && (
        <PaySheet
          row={payFor}
          date={date}
          onClose={() => setPayFor(null)}
          onSaved={(msg) => { setPayFor(null); setToast(msg); load(true); }}
        />
      )}

      {relaxOpen && (
        <RelaxSheet
          onClose={() => setRelaxOpen(false)}
          onChanged={(msg) => { setToast(msg); load(true); }}
        />
      )}

      {toast && (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-ink px-5 py-3 text-[13px] font-semibold text-white shadow-card dark:bg-white dark:text-[#141414]">{toast}</div>
      )}
    </div>
  );
}

function matches(r: Row, f: Filter): boolean {
  const s = stateOf(r);
  if (f === "all") return true;
  if (f === "to_pay") return s === "pay" || s === "balance";
  if (f === "inside") return s === "inside" || s === "back";
  if (f === "paid") return s === "paid" || s === "balance" || s === "back";
  return s === "absent";
}

function Tile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "ok" | "warn" }) {
  const color = tone === "ok" ? "text-[#3f8a4b] dark:text-success" : tone === "warn" ? "text-[#b5733a] dark:text-amber" : "";
  return (
    <div className="rounded-xl2 border border-line bg-surface p-3.5 shadow-soft dark:border-white/[0.06] dark:bg-[#201c17] dark:shadow-none">
      <div className="text-[11px] font-bold uppercase tracking-wide text-muted dark:text-[#a89f93]">{label}</div>
      <div className={`mt-1 text-[18px] font-extrabold tabular-nums ${color}`}>{value}</div>
      {sub && <div className="text-[11.5px] font-medium text-muted dark:text-[#a89f93]">{sub}</div>}
    </div>
  );
}

const BADGE: Record<State, { text: string; cls: string }> = {
  pay: { text: "Left · pay now", cls: "bg-amber-soft text-[#8a5a24] dark:bg-amber/20 dark:text-amber" },
  balance: { text: "Came back · balance due", cls: "bg-amber-soft text-[#8a5a24] dark:bg-amber/20 dark:text-amber" },
  back: { text: "Came back · inside", cls: "bg-periwinkle-soft text-[#3d5f93] dark:bg-periwinkle/20 dark:text-periwinkle" },
  inside: { text: "Inside", cls: "bg-periwinkle-soft text-[#3d5f93] dark:bg-periwinkle/20 dark:text-periwinkle" },
  paid: { text: "Paid", cls: "bg-success-soft text-[#3f8a4b] dark:bg-success/20 dark:text-success" },
  absent: { text: "Not in", cls: "bg-panel text-muted dark:bg-white/[0.06] dark:text-[#a89f93]" },
};

function TimeBlock({ r, onOt, onBank }: { r: Row; onOt: (c: "pay" | "bank" | null) => void; onBank: (m: number) => void }) {
  const extra = r.overtime_minutes;
  const short = r.short_min;
  if (extra <= 0 && short <= 0 && r.bank_balance <= 0 && r.bank_used <= 0) return null;
  const coverable = Math.min(short, r.bank_balance + r.bank_used);
  return (
    <div className="mt-3 space-y-2 rounded-xl2 border border-line p-3 dark:border-white/[0.08]">
      {extra > 0 && (
        r.ot_choice ? (
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0 text-[13px] font-semibold">
              Extra {fmtHours(extra)} ·{" "}
              {r.ot_choice === "pay"
                ? <span className="text-[#3f8a4b] dark:text-success">paid as overtime +{rs(r.ot_value)}</span>
                : <span className="text-[#3d5f93] dark:text-periwinkle">added to time bank</span>}
            </div>
            {r.can_pay && <button onClick={() => onOt(null)} className="h-9 flex-none rounded-xl border border-line px-3 text-[12.5px] font-semibold dark:border-white/10">Change</button>}
          </div>
        ) : (
          <div>
            <div className="mb-2 text-[13px] font-bold">Extra time {fmtHours(extra)} — worker&apos;s choice</div>
            {r.can_pay ? (
              <div className="grid grid-cols-2 gap-2">
                <button onClick={() => onOt("pay")} className="h-11 rounded-xl2 bg-success-soft px-2 text-[13px] font-bold text-[#3f8a4b] dark:bg-success/15 dark:text-success">
                  Pay OT +{rs(r.ot_value)}
                </button>
                <button onClick={() => onOt("bank")} className="h-11 rounded-xl2 bg-periwinkle-soft px-2 text-[13px] font-bold text-[#3d5f93] dark:bg-periwinkle/15 dark:text-periwinkle">
                  Adjust · bank {fmtHours(extra)}
                </button>
              </div>
            ) : <div className="text-[12px] text-muted">Not decided</div>}
          </div>
        )
      )}

      {short > 0 && (
        r.bank_used > 0 ? (
          <div className="flex items-center justify-between gap-2">
            <div className="text-[13px] font-semibold text-[#3d5f93] dark:text-periwinkle">Short {fmtHours(short)} · {fmtHours(r.bank_used)} covered from time bank</div>
            {r.can_pay && <button onClick={() => onBank(0)} className="h-9 flex-none rounded-xl border border-line px-3 text-[12.5px] font-semibold dark:border-white/10">Undo</button>}
          </div>
        ) : coverable > 0 && r.can_pay ? (
          <button onClick={() => onBank(coverable)} className="h-11 w-full rounded-xl2 bg-periwinkle-soft text-[13px] font-bold text-[#3d5f93] dark:bg-periwinkle/15 dark:text-periwinkle">
            Short {fmtHours(short)} — cover {fmtHours(coverable)} from time bank
          </button>
        ) : (
          <div className="text-[13px] font-semibold text-[#b5733a] dark:text-amber">Short {fmtHours(short)} · cut from today&apos;s wage</div>
        )
      )}

      <div className="text-[12px] font-medium text-muted dark:text-[#a89f93]">Time bank: <b className="text-ink dark:text-[#f4f1ea]">{fmtHours(r.bank_balance)}</b></div>
    </div>
  );
}

function WorkerCard({ r, onPay, onUndo, onOt, onBank, onProfile }: { r: Row; onPay: () => void; onUndo: () => void; onOt: (c: "pay" | "bank" | null) => void; onBank: (m: number) => void; onProfile: () => void }) {
  const s = stateOf(r);
  const meta = [r.code, r.designation, r.section].filter(Boolean).join(" · ");
  const highlight = s === "pay" || s === "balance";
  const badgeText = s === "absent" && r.status === "off" ? "Off day"
    : s === "inside" && r.back_inside ? "Came back · inside"
    : BADGE[s].text;

  return (
    <li className={`rounded-card border bg-surface p-4 shadow-soft dark:bg-[#201c17] dark:shadow-none ${highlight ? "border-amber-strong ring-1 ring-amber dark:border-amber/50 dark:ring-amber/30" : "border-line dark:border-white/[0.06]"}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <button onClick={onProfile} className="flex max-w-full items-center gap-1.5 text-left">
            <span className="truncate text-[16px] font-bold tracking-tight underline decoration-line decoration-2 underline-offset-4 dark:decoration-white/20">{r.name}</span>
            <CalendarDays size={15} className="flex-none text-muted dark:text-[#a89f93]" />
          </button>
          <div className="truncate text-[12px] font-medium text-muted dark:text-[#a89f93]">{meta}</div>
          {r.phone && <a href={`tel:${r.phone}`} className="text-[12px] font-semibold text-[#3d5f93] dark:text-periwinkle">{r.phone}</a>}
        </div>
        <span className={`flex-none rounded-full px-2.5 py-1 text-[11.5px] font-bold ${BADGE[s].cls}`}>{badgeText}</span>
      </div>

      {r.punches.length > 0 && (
        <div className="mt-3">
          <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-muted dark:text-[#a89f93]">
            Punches today · {r.punches.length}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {r.punches.map((p, i) => (
              <span key={i} className="rounded-lg bg-panel px-2 py-1 text-[12.5px] font-semibold tabular-nums dark:bg-white/[0.06]">
                {fmt12(p)}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="mt-3 grid grid-cols-3 gap-2 text-center">
        <Cell label="First in" value={fmtTime(r.first_in)} />
        <Cell label={r.is_running ? "Now" : "Last punch"} value={r.is_running ? "inside" : r.first_in ? fmtTime(r.last_punch || r.last_out) : "—"} />
        <Cell label="Time" value={r.first_in ? fmtHours(r.worked_minutes) : "—"} sub={r.shift_minutes ? `of ${fmtHours(r.shift_minutes)}` : undefined} />
      </div>

      <TimeBlock r={r} onOt={onOt} onBank={onBank} />

      <div className="mt-3 flex flex-wrap items-end justify-between gap-3 border-t border-line pt-3 dark:border-white/[0.06]">
        <div className="min-w-0">
          <div className="text-[12px] font-medium text-muted dark:text-[#a89f93]">
            Daily rate {rs(r.daily_wage)}
          </div>
          {(r.late_min > 0 || r.early_min > 0) && (
            <div className="text-[12px] font-semibold text-[#b5733a] dark:text-amber">
              {r.late_min > 0 && <>Late {fmtHours(r.late_min)}{r.relax_late_min > 0 && <span className="font-medium text-[#3f8a4b] dark:text-success"> ({fmtHours(Math.min(r.late_min, r.relax_late_min))} relaxed)</span>}</>}
              {r.late_min > 0 && r.early_min > 0 && " · "}
              {r.early_min > 0 && <>Left early {fmtHours(r.early_min)}{r.relax_early_min > 0 && <span className="font-medium text-[#3f8a4b] dark:text-success"> ({fmtHours(Math.min(r.early_min, r.relax_early_min))} relaxed)</span>}</>}
            </div>
          )}
          <div className="text-[21px] font-extrabold tabular-nums">
            {rs(r.amount_due)}
            {r.is_running && <span className="ml-2 align-middle text-[11.5px] font-bold text-[#3d5f93] dark:text-periwinkle">so far</span>}
          </div>
          {r.amount_paid !== null && (
            <div className="mt-0.5 text-[12px] font-medium text-[#3f8a4b] dark:text-success">
              Paid {rs(r.amount_paid)}{r.paid_by_name ? ` by ${r.paid_by_name}` : ""}{r.paid_at ? ` · ${fmtTime(r.paid_at)}` : ""}
              {Number(r.balance || 0) >= 1 && <span className="font-bold text-[#b5733a] dark:text-amber"> · balance {rs(r.balance)}</span>}
              {Number(r.balance || 0) <= -1 && <span className="text-[#b5733a] dark:text-amber"> · over by {rs(-Number(r.balance))}</span>}
              {r.paid_note && <div className="text-muted dark:text-[#a89f93]">“{r.paid_note}”</div>}
            </div>
          )}
        </div>

        {r.can_pay && (
          s === "pay" ? (
            <button onClick={onPay} className="h-11 rounded-xl2 bg-ink px-5 text-[14px] font-bold text-white active:scale-[0.98] dark:bg-success dark:text-[#141414]">
              Pay {rs(r.amount_due)}
            </button>
          ) : s === "balance" ? (
            <div className="flex gap-2">
              <button onClick={onUndo} className="h-11 rounded-xl2 border border-line px-3 text-[13px] font-semibold text-[#a8463a] dark:border-white/10 dark:text-danger">Undo</button>
              <button onClick={onPay} className="h-11 rounded-xl2 bg-ink px-4 text-[14px] font-bold text-white dark:bg-success dark:text-[#141414]">Pay {rs(r.balance)}</button>
            </div>
          ) : s === "paid" || s === "back" ? (
            <div className="flex gap-2">
              <button onClick={onPay} className="h-11 rounded-xl2 border border-line px-4 text-[13px] font-semibold dark:border-white/10">Edit</button>
              <button onClick={onUndo} className="h-11 rounded-xl2 border border-line px-3 text-[13px] font-semibold text-[#a8463a] dark:border-white/10 dark:text-danger">Undo</button>
            </div>
          ) : s === "inside" ? (
            <button onClick={onPay} className="h-11 rounded-xl2 border border-line px-4 text-[13px] font-semibold dark:border-white/10">Pay early</button>
          ) : null
        )}
      </div>
    </li>
  );
}

function Cell({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl bg-panel px-2 py-2 dark:bg-white/[0.04]">
      <div className="text-[10.5px] font-bold uppercase tracking-wide text-muted dark:text-[#a89f93]">{label}</div>
      <div className="text-[13.5px] font-bold tabular-nums">{value}</div>
      {sub && <div className="text-[10.5px] font-medium text-hint dark:text-[#8a8175]">{sub}</div>}
    </div>
  );
}

function PaySheet({ row, date, onClose, onSaved }: { row: Row; date: string; onClose: () => void; onSaved: (msg: string) => void }) {
  const already = row.amount_paid !== null ? Number(row.amount_paid) : 0;
  const due = Number(row.amount_due || 0);
  const topUp = row.amount_paid !== null && Number(row.balance || 0) >= 1;
  const editing = row.amount_paid !== null && !topUp;

  const start = topUp ? Number(row.balance) : editing ? already : due;
  const [amount, setAmount] = useState<string>(String(Math.round(start)));
  const [note, setNote] = useState<string>(editing ? row.paid_note || "" : "");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const amt = Number(amount);
  const total = topUp ? already + amt : amt;
  const diff = total - due;
  const needsNote = !Number.isNaN(amt) && Math.abs(diff) >= 1;

  async function save() {
    if (!supabase) return;
    if (amount.trim() === "" || Number.isNaN(amt) || amt < 0) { setErr("Enter the cash amount."); return; }
    if (needsNote && !note.trim()) { setErr("The total is different from the portal — write a short reason."); return; }
    setSaving(true);
    setErr(null);
    const mergedNote = topUp && row.paid_note ? `${row.paid_note} · ${note.trim()}`.replace(/ · $/, "") : note.trim();
    const { error } = await supabase.rpc("kk_wage_desk_pay", {
      p_employee_id: row.employee_id,
      p_date: date,
      p_amount: total,
      p_note: mergedNote || null,
    });
    setSaving(false);
    if (error) { setErr(error.message); return; }
    onSaved(topUp ? `${rs(amt)} more paid to ${row.name}` : `${rs(total)} paid to ${row.name}`);
  }

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div className="w-full max-w-md rounded-t-[26px] bg-surface p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-ink sm:rounded-card dark:bg-[#201c17] dark:text-[#f4f1ea]" onClick={(e) => e.stopPropagation()}>
        <div className="text-[18px] font-extrabold tracking-tight">{topUp ? "Pay balance" : editing ? "Edit payment" : "Pay cash"}</div>
        <div className="mb-4 text-[13px] font-medium text-muted dark:text-[#a89f93]">
          {row.name} · {row.punches.length ? row.punches.map(fmt12).join(" → ") : "no punches"}
        </div>

        {row.overtime_minutes > 0 && !row.ot_choice && (
          <div className="mb-3 rounded-xl2 bg-amber-soft p-3 text-[13px] font-medium text-[#8a5a24] dark:bg-amber/15 dark:text-amber">
            {fmtHours(row.overtime_minutes)} extra time is not decided yet, so it is not in this amount. Close this and press Pay OT or Adjust first.
          </div>
        )}

        {row.is_running && (
          <div className="mb-3 rounded-xl2 bg-periwinkle-soft p-3 text-[13px] font-medium text-[#3d5f93] dark:bg-periwinkle/15 dark:text-periwinkle">
            Still inside — this is the amount earned so far. Ask him to punch out first if he is leaving.
          </div>
        )}

        <div className="mb-3 space-y-1 rounded-xl2 bg-panel p-3 text-[14px] dark:bg-white/[0.04]">
          <div className="flex justify-between"><span>Portal says</span><b className="tabular-nums">{rs(due)}</b></div>
          {topUp && <div className="flex justify-between text-muted dark:text-[#a89f93]"><span>Already paid</span><span className="tabular-nums">{rs(already)}</span></div>}
          {topUp && <div className="flex justify-between font-bold text-[#b5733a] dark:text-amber"><span>Balance</span><span className="tabular-nums">{rs(row.balance)}</span></div>}
        </div>

        <label className="mb-1 block text-[13px] font-bold">{topUp ? "Cash given now (Rs)" : "Cash given (Rs)"}</label>
        <input
          type="number"
          inputMode="numeric"
          min={0}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className="mb-1 h-14 w-full rounded-xl2 border border-line bg-surface px-3 text-[22px] font-extrabold tabular-nums dark:border-white/10 dark:bg-white/[0.06]"
          autoFocus
        />
        {topUp && !Number.isNaN(amt) && <div className="mb-1 text-[13px] font-medium text-muted dark:text-[#a89f93]">Total for the day: {rs(total)}</div>}
        {needsNote && <div className="mb-1 text-[13px] font-semibold text-[#b5733a] dark:text-amber">{diff > 0 ? "More" : "Less"} than the portal by {rs(Math.abs(diff))}</div>}

        <label className="mb-1 mt-2 block text-[13px] font-bold">Note {needsNote ? "(required)" : "(optional)"}</label>
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={needsNote ? "Why is it different?" : "e.g. took 500 now, rest tomorrow"}
          className="mb-3 h-11 w-full rounded-xl2 border border-line bg-surface px-3 text-[16px] dark:border-white/10 dark:bg-white/[0.06]"
        />

        {err && <div className="mb-3 rounded-xl2 bg-danger-soft p-2.5 text-[13px] font-medium text-[#a8463a] dark:bg-danger/10 dark:text-danger">{err}</div>}

        <div className="flex gap-3">
          <button onClick={onClose} className="h-12 flex-1 rounded-xl2 border border-line font-semibold dark:border-white/10">Cancel</button>
          <button onClick={save} disabled={saving} className="h-12 flex-1 rounded-xl2 bg-ink font-bold text-white disabled:opacity-50 dark:bg-success dark:text-[#141414]">
            {saving ? "Saving…" : editing ? "Save" : "Confirm paid"}
          </button>
        </div>
      </div>
    </div>
  );
}

function RelaxSheet({ onClose, onChanged }: { onClose: () => void; onChanged: (msg: string) => void }) {
  const [data, setData] = useState<RelaxData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [scope, setScope] = useState<"department" | "employee">("department");
  const [target, setTarget] = useState("");
  const [late, setLate] = useState("10");
  const [early, setEarly] = useState("10");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase.rpc("kk_relax_admin");
    if (error) { setErr(error.message); return; }
    setData(data as RelaxData);
  }, []);
  useEffect(() => { load(); }, [load]);

  const options = scope === "department"
    ? (data?.departments ?? []).map((d) => ({ id: d.id, label: d.name }))
    : (data?.employees ?? []).map((e) => ({ id: e.id, label: `${e.name} · ${e.code}` }));

  function pick(rule: RelaxRule) {
    setScope(rule.scope);
    setTarget(rule.target_id);
    setLate(String(rule.late));
    setEarly(String(rule.early));
    setNote(rule.note || "");
  }

  async function save() {
    if (!supabase) return;
    const l = Number(late), e = Number(early);
    if (!target) { setErr(scope === "department" ? "Pick a department." : "Pick an employee."); return; }
    if (!Number.isInteger(l) || !Number.isInteger(e) || l < 0 || e < 0 || l > 240 || e > 240) { setErr("Minutes must be whole numbers from 0 to 240."); return; }
    setSaving(true); setErr(null);
    const { error } = await supabase.rpc("kk_relax_set", {
      p_department_id: scope === "department" ? target : null,
      p_employee_id: scope === "employee" ? target : null,
      p_late: l, p_early: e, p_note: note.trim() || null,
    });
    setSaving(false);
    if (error) { setErr(error.message); return; }
    setTarget(""); setNote("");
    await load();
    onChanged("Relaxation saved");
  }

  async function remove(rule: RelaxRule) {
    if (!supabase) return;
    if (!confirm(`Remove relaxation for ${rule.name}?`)) return;
    const { error } = await supabase.rpc("kk_relax_delete", { p_id: rule.id });
    if (error) { setErr(error.message); return; }
    await load();
    onChanged("Relaxation removed");
  }

  const field = "h-11 w-full rounded-xl2 border border-line bg-surface px-3 text-[16px] dark:border-white/10 dark:bg-white/[0.06] dark:[color-scheme:dark]";

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-[26px] bg-surface p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-ink sm:rounded-card dark:bg-[#201c17] dark:text-[#f4f1ea]" onClick={(e) => e.stopPropagation()}>
        <div className="text-[18px] font-extrabold tracking-tight">Relaxation</div>
        <p className="mb-4 text-[13px] font-medium text-muted dark:text-[#a89f93]">
          Minutes of lateness and early leaving that are not cut from the daily wage. An employee rule overrides his department&apos;s rule.
        </p>

        <div className="mb-4 space-y-2">
          {data && data.rules.length === 0 && (
            <div className="rounded-xl2 border border-dashed border-line p-3 text-center text-[13px] text-muted dark:border-white/10">No relaxation set — every late minute is cut.</div>
          )}
          {data?.rules.map((r) => (
            <div key={r.id} className="flex items-center gap-3 rounded-xl2 bg-panel p-3 dark:bg-white/[0.04]">
              <button onClick={() => pick(r)} className="min-w-0 flex-1 text-left">
                <div className="truncate text-[14px] font-bold">{r.name}</div>
                <div className="text-[12px] font-medium text-muted dark:text-[#a89f93]">
                  {r.scope === "department" ? "Department" : "Employee"} · late {r.late}m · early {r.early}m{r.note ? ` · ${r.note}` : ""}
                </div>
              </button>
              <button onClick={() => remove(r)} className="flex h-9 w-9 flex-none items-center justify-center rounded-full text-[#a8463a] dark:text-danger" aria-label={`Remove ${r.name}`}>
                <Trash2 size={16} />
              </button>
            </div>
          ))}
        </div>

        <div className="mb-3 grid grid-cols-2 gap-2 rounded-xl2 bg-panel p-1 dark:bg-white/[0.04]">
          {(["department", "employee"] as const).map((sc) => (
            <button key={sc} onClick={() => { setScope(sc); setTarget(""); }}
              className={`h-9 rounded-[14px] text-[13px] font-bold ${scope === sc ? "bg-surface shadow-soft dark:bg-white/[0.1]" : "text-muted dark:text-[#a89f93]"}`}>
              {sc === "department" ? "Department" : "Employee"}
            </button>
          ))}
        </div>

        <select value={target} onChange={(e) => setTarget(e.target.value)} className={`${field} mb-3`}>
          <option value="">{scope === "department" ? "Choose department…" : "Choose employee…"}</option>
          {options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>

        <div className="mb-3 grid grid-cols-2 gap-3">
          <label className="block">
            <span className="mb-1 block text-[12px] font-bold">Late (minutes)</span>
            <input type="number" inputMode="numeric" min={0} max={240} value={late} onChange={(e) => setLate(e.target.value)} className={field} />
          </label>
          <label className="block">
            <span className="mb-1 block text-[12px] font-bold">Early leave (minutes)</span>
            <input type="number" inputMode="numeric" min={0} max={240} value={early} onChange={(e) => setEarly(e.target.value)} className={field} />
          </label>
        </div>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional) — e.g. comes from far" className={`${field} mb-3`} />

        {err && <div className="mb-3 rounded-xl2 bg-danger-soft p-2.5 text-[13px] font-medium text-[#a8463a] dark:bg-danger/10 dark:text-danger">{err}</div>}

        <div className="flex gap-3">
          <button onClick={onClose} className="h-12 flex-1 rounded-xl2 border border-line font-semibold dark:border-white/10">Close</button>
          <button onClick={save} disabled={saving || !data} className="h-12 flex-1 rounded-xl2 bg-ink font-bold text-white disabled:opacity-50 dark:bg-success dark:text-[#141414]">
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ================= Salary staff ================= */

type SalaryRow = {
  employee_id: string; code: string; name: string; designation: string | null; section: string | null; phone: string | null;
  salary: number; day_rate: number; working_days_setting: number;
  salary_from: string | null; days_counted: number; present_days: number; half_days: number; absent_days: number;
  late_min: number; early_min: number; short_min: number; review_days: number;
  cut: number; extra_min: number; overtime_pay: number; net: number;
  advances: number | null; deductions: number | null; bonuses: number | null; payable: number;
  today_status: string | null; today_in: string | null; today_out: string | null; bank_balance: number;
};

function monthNow(): string { return todayPK().slice(0, 7); }
function shiftMonth(m: string, n: number): string {
  const [y, mm] = m.split("-").map(Number);
  const d = new Date(Date.UTC(y, mm - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
function monthLabel(m: string): string {
  const [y, mm] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mm - 1, 1)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

function MonthBar({ month, setMonth }: { month: string; setMonth: (m: string) => void }) {
  const isNow = month === monthNow();
  return (
    <div className="mb-4 flex items-center gap-2">
      <button onClick={() => setMonth(shiftMonth(month, -1))} className="flex h-11 w-11 flex-none items-center justify-center rounded-xl2 border border-line bg-surface dark:border-white/10 dark:bg-white/[0.06]" aria-label="Previous month"><ChevronLeft size={18} /></button>
      <div className="flex h-11 min-w-0 flex-1 items-center justify-center rounded-xl2 border border-line bg-surface text-[15px] font-bold dark:border-white/10 dark:bg-white/[0.06]">{monthLabel(month)}</div>
      <button onClick={() => !isNow && setMonth(shiftMonth(month, 1))} disabled={isNow} className="flex h-11 w-11 flex-none items-center justify-center rounded-xl2 border border-line bg-surface disabled:opacity-30 dark:border-white/10 dark:bg-white/[0.06]" aria-label="Next month"><ChevronRight size={18} /></button>
    </div>
  );
}

function SalaryView({ isAdmin, onProfile }: { isAdmin: boolean; onProfile: (id: string, name: string) => void }) {
  const [month, setMonth] = useState(monthNow());
  const [rows, setRows] = useState<SalaryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    const { data, error } = await supabase.rpc("kk_salary_month", { p_month: month + "-01" });
    if (error) { setErr(error.message); setRows([]); } else { setErr(null); setRows((data ?? []) as SalaryRow[]); }
    setLoading(false);
  }, [month]);
  useEffect(() => { load(); }, [load]);

  const t = useMemo(() => rows.reduce((a, r) => ({
    salary: a.salary + Number(r.salary), cut: a.cut + Number(r.cut), ot: a.ot + Number(r.overtime_pay), net: a.net + Number(r.net),
  }), { salary: 0, cut: 0, ot: 0, net: 0 }), [rows]);

  return (
    <main className="mx-auto max-w-3xl px-4 pt-4 sm:px-6">
      <MonthBar month={month} setMonth={setMonth} />
      <section className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tile label="Salaries" value={rs(t.salary)} sub={`${rows.length} staff`} />
        <Tile label="Cut so far" value={rs(t.cut)} tone={t.cut > 0 ? "warn" : undefined} />
        <Tile label="Overtime" value={rs(t.ot)} tone="ok" />
        <Tile label="Net" value={rs(t.net)} />
      </section>
      <p className="mb-3 text-[12.5px] font-medium text-muted dark:text-[#a89f93]">
        Day rate = salary ÷ working days. Each working day is cut by the minutes short of the shift; extra minutes are added as overtime unless put in the time bank. Tap a name for the calendar.
      </p>
      {err && <div className="mb-4 rounded-xl2 bg-danger-soft p-3 text-[13px] font-medium text-[#a8463a] dark:bg-danger/10 dark:text-danger">{err}</div>}
      {loading && rows.length === 0 && <div className="py-12 text-center text-[14px] text-muted">Loading…</div>}
      {!loading && !err && rows.length === 0 && (
        <div className="rounded-card border border-dashed border-line bg-surface p-6 text-center text-[14px] text-muted dark:border-white/10 dark:bg-white/[0.03]">
          No salary staff in Karkhana this month.{isAdmin ? " To move a daily worker to salary, open his calendar from the Daily wages tab and press “Change pay”." : ""}
        </div>
      )}
      <ul className="space-y-3">
        {rows.map((r) => (
          <li key={r.employee_id} className="rounded-card border border-line bg-surface p-4 shadow-soft dark:border-white/[0.06] dark:bg-[#201c17] dark:shadow-none">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <button onClick={() => onProfile(r.employee_id, r.name)} className="flex max-w-full items-center gap-1.5 text-left">
                  <span className="truncate text-[16px] font-bold tracking-tight underline decoration-line decoration-2 underline-offset-4 dark:decoration-white/20">{r.name}</span>
                  <CalendarDays size={15} className="flex-none text-muted" />
                </button>
                <div className="truncate text-[12px] font-medium text-muted dark:text-[#a89f93]">{[r.code, r.designation, r.section].filter(Boolean).join(" · ")}</div>
              </div>
              <span className="flex-none rounded-full bg-lavender-soft px-2.5 py-1 text-[11.5px] font-bold text-[#6b4a99] dark:bg-lavender/20 dark:text-lavender">Salary {rs(r.salary)}</span>
            </div>

            {month === monthNow() && (
              <div className="mt-3 grid grid-cols-2 gap-2 text-center">
                <Cell label="Today in" value={fmtTime(r.today_in)} />
                <Cell label="Today out" value={r.today_out ? fmtTime(r.today_out) : r.today_in ? "inside" : "—"} />
              </div>
            )}

            <div className="mt-3 grid grid-cols-4 gap-2 text-center">
              <Cell label="Present" value={String(Number(r.present_days))} sub={`of ${r.days_counted}`} />
              <Cell label="Absent" value={String(r.absent_days)} />
              <Cell label="Short" value={fmtHours(r.short_min)} />
              <Cell label="Extra" value={fmtHours(r.extra_min)} />
            </div>

            <div className="mt-3 space-y-1 border-t border-line pt-3 text-[13.5px] dark:border-white/[0.06]">
              <div className="flex justify-between"><span className="text-muted dark:text-[#a89f93]">Salary · day rate {rs(r.day_rate)}</span><b className="tabular-nums">{rs(r.salary)}</b></div>
              {r.salary_from && r.salary_from > month + "-01" && (
                <div className="text-[12px] text-muted dark:text-[#a89f93]">On salary from {r.salary_from} — earlier days were daily wages and are cut here.</div>
              )}
              <div className="flex justify-between text-[#b5733a] dark:text-amber"><span>Cut (late, early, absent)</span><span className="tabular-nums">− {rs(r.cut)}</span></div>
              <div className="flex justify-between text-[#3f8a4b] dark:text-success"><span>Overtime {fmtHours(r.extra_min)}</span><span className="tabular-nums">+ {rs(r.overtime_pay)}</span></div>
              <div className="flex justify-between text-[16px] font-extrabold"><span>Net</span><span className="tabular-nums">{rs(r.net)}</span></div>
              {r.advances !== null && (Number(r.advances) > 0 || Number(r.deductions) > 0 || Number(r.bonuses) > 0) && (
                <div className="flex justify-between text-[13px]"><span className="text-muted">After advances / deductions / bonus</span><b className="tabular-nums">{rs(r.payable)}</b></div>
              )}
              {r.review_days > 0 && <div className="text-[12px] font-semibold text-[#b5733a] dark:text-amber">{r.review_days} day(s) with no check-out — not cut, check them in the calendar.</div>}
              {r.bank_balance > 0 && <div className="text-[12px] text-muted">Time bank: <b className="text-ink dark:text-[#f4f1ea]">{fmtHours(r.bank_balance)}</b></div>}
            </div>
          </li>
        ))}
      </ul>
    </main>
  );
}

/* ================= Profile: month calendar ================= */

type DayRow = {
  d: string; pay_type: string; rate: number; salary_day: boolean; working: boolean;
  status: string | null; first_in: string | null; last_out: string | null; punches: string[];
  sched: number; worked: number; late_min: number; early_min: number; relaxed: number;
  short_min: number; extra_min: number; ot_choice: "pay" | "bank" | null; bank_used: number;
  base_amount: number; cut_amount: number; ot_amount: number; paid: number | null;
};

type DayKind = "present" | "short" | "half" | "absent" | "off" | "inside" | "review" | "none";

function dayKind(r: DayRow, today: string): DayKind {
  if (!r.working) return r.first_in ? "present" : "off";
  if (r.status === "paid_leave") return "present";
  if (r.d === today && r.first_in && !r.last_out) return "inside";
  if (r.status === "missing_out") return "review";
  if (!r.first_in) return r.d === today ? "none" : "absent";
  if (r.status === "half_day") return "half";
  if (r.short_min > 0 && r.bank_used < r.short_min) return "short";
  return "present";
}

const KIND_STYLE: Record<DayKind, { cls: string; label: string }> = {
  present: { cls: "bg-success text-[#14321b]", label: "Present" },
  short: { cls: "bg-amber text-[#5c3d12]", label: "Late / early" },
  half: { cls: "bg-amber-strong text-[#4a2f0c]", label: "Half day" },
  absent: { cls: "bg-danger text-white", label: "Absent" },
  off: { cls: "bg-panel text-muted dark:bg-white/[0.06] dark:text-[#a89f93]", label: "Off / holiday" },
  inside: { cls: "bg-periwinkle text-[#1d3557]", label: "Inside now" },
  review: { cls: "bg-lavender text-[#3d2463]", label: "No check-out" },
  none: { cls: "bg-surface text-hint border border-line dark:bg-transparent dark:border-white/10", label: "Not yet" },
};

function StaffProfile({ employeeId, name, isAdmin, onClose, onChanged }: {
  employeeId: string; name: string; isAdmin: boolean; onClose: () => void; onChanged: (msg: string) => void;
}) {
  const [month, setMonth] = useState(monthNow());
  const [days, setDays] = useState<DayRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [switchOpen, setSwitchOpen] = useState(false);
  const today = todayPK();

  const load = useCallback(async () => {
    if (!supabase) return;
    setLoading(true);
    const { data, error } = await supabase.rpc("kk_staff_month", { p_employee_id: employeeId, p_month: month + "-01" });
    if (error) { setErr(error.message); setDays([]); } else { setErr(null); setDays((data ?? []) as DayRow[]); }
    setLoading(false);
  }, [employeeId, month]);
  useEffect(() => { load(); setPick(null); }, [load]);

  const last = days[days.length - 1];
  const payType = last?.pay_type === "monthly" ? "Salary" : "Daily wages";
  const s = useMemo(() => {
    const c = { present: 0, short: 0, half: 0, absent: 0, off: 0, review: 0, worked: 0, extra: 0, short_min: 0, base: 0, cut: 0, ot: 0, paid: 0 };
    for (const r of days) {
      const k = dayKind(r, today);
      if (k === "present" || k === "inside") c.present++;
      if (k === "short") { c.present++; c.short++; }
      if (k === "half") c.half++;
      if (k === "absent") c.absent++;
      if (k === "off") c.off++;
      if (k === "review") c.review++;
      c.worked += r.worked; c.extra += r.extra_min; c.short_min += r.short_min;
      c.base += Number(r.base_amount); c.cut += Number(r.cut_amount); c.ot += Number(r.ot_amount); c.paid += Number(r.paid || 0);
    }
    return c;
  }, [days, today]);

  const [y, mm] = month.split("-").map(Number);
  const firstDow = (new Date(Date.UTC(y, mm - 1, 1)).getUTCDay() + 6) % 7; /* Monday first */
  const daysInMonth = new Date(Date.UTC(y, mm, 0)).getUTCDate();
  const byDate: Record<string, DayRow> = {};
  days.forEach((r) => { byDate[r.d] = r; });
  const sel = pick ? byDate[pick] : null;

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div className="max-h-[94dvh] w-full max-w-lg overflow-y-auto rounded-t-[26px] bg-canvas p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-ink sm:rounded-card dark:bg-[#17140f] dark:text-[#f4f1ea]" onClick={(e) => e.stopPropagation()}>
        <div className="mb-1 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="truncate text-[19px] font-extrabold tracking-tight">{name}</div>
            <div className="text-[12.5px] font-semibold text-muted dark:text-[#a89f93]">
              {payType}{last ? ` · ${last.pay_type === "monthly" ? `day rate ${rs(last.rate)}` : `${rs(last.rate)} a day`}` : ""}
            </div>
          </div>
          <div className="flex flex-none gap-2">
            {isAdmin && (
              <button onClick={() => setSwitchOpen(true)} className="flex h-9 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-[12.5px] font-semibold dark:border-white/10 dark:bg-white/[0.06]">
                <ArrowLeftRight size={14} /> Change pay
              </button>
            )}
            <button onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-full border border-line bg-surface dark:border-white/10 dark:bg-white/[0.06]" aria-label="Close"><X size={16} /></button>
          </div>
        </div>

        <div className="mt-3"><MonthBar month={month} setMonth={setMonth} /></div>

        {err && <div className="mb-3 rounded-xl2 bg-danger-soft p-3 text-[13px] font-medium text-[#a8463a] dark:bg-danger/10 dark:text-danger">{err}</div>}

        <div className="mb-3 flex flex-wrap gap-x-3 gap-y-1 text-[13px] font-semibold">
          <span className="text-[#3f8a4b] dark:text-success">Present {s.present}</span>
          <span className="text-[#b5733a] dark:text-amber">Late/early {s.short}</span>
          <span className="text-[#b5733a] dark:text-amber">Half {s.half}</span>
          <span className="text-[#a8463a] dark:text-danger">Absent {s.absent}</span>
          <span className="text-muted">Off {s.off}</span>
          {s.review > 0 && <span className="text-[#6b4a99] dark:text-lavender">No check-out {s.review}</span>}
        </div>

        <div className="rounded-card border border-line bg-surface p-3 dark:border-white/[0.06] dark:bg-[#201c17]">
          <div className="mb-1 grid grid-cols-7 gap-1 text-center text-[10.5px] font-bold uppercase text-muted">
            {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d}>{d}</div>)}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {Array.from({ length: firstDow }).map((_, i) => <div key={"b" + i} />)}
            {Array.from({ length: daysInMonth }).map((_, i) => {
              const ds = `${month}-${String(i + 1).padStart(2, "0")}`;
              const r = byDate[ds];
              const k: DayKind = r ? dayKind(r, today) : "none";
              const future = ds > today;
              return (
                <button key={ds} disabled={!r} onClick={() => setPick(ds === pick ? null : ds)}
                  className={`relative flex aspect-square flex-col items-center justify-center rounded-xl text-[13px] font-bold tabular-nums transition ${future ? "text-hint opacity-40" : KIND_STYLE[k].cls} ${pick === ds ? "ring-2 ring-ink ring-offset-1 dark:ring-white dark:ring-offset-[#201c17]" : ""}`}>
                  {i + 1}
                  {r && r.extra_min > 0 && <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-[#14321b] dark:bg-white" />}
                </button>
              );
            })}
          </div>
          <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1.5 text-[11.5px] font-medium text-muted dark:text-[#a89f93]">
            {(["present", "short", "half", "absent", "off", "inside", "review"] as DayKind[]).map((k) => (
              <span key={k} className="flex items-center gap-1.5"><i className={`inline-block h-3 w-3 rounded ${KIND_STYLE[k].cls}`} />{KIND_STYLE[k].label}</span>
            ))}
            <span className="flex items-center gap-1.5"><i className="inline-block h-1.5 w-1.5 rounded-full bg-ink dark:bg-white" />Overtime</span>
          </div>
        </div>

        {loading && days.length === 0 && <div className="py-6 text-center text-[13px] text-muted">Loading…</div>}

        {sel && <DayDetail r={sel} today={today} />}

        <div className="mt-3 space-y-1 rounded-card border border-line bg-surface p-4 text-[13.5px] dark:border-white/[0.06] dark:bg-[#201c17]">
          <div className="mb-1 text-[12px] font-bold uppercase tracking-wide text-muted">{monthLabel(month)} so far</div>
          <div className="flex justify-between"><span className="text-muted">Time worked</span><b className="tabular-nums">{fmtHours(s.worked)}</b></div>
          <div className="flex justify-between"><span className="text-muted">Short (after relaxation / bank)</span><b className="tabular-nums">{fmtHours(s.short_min)}</b></div>
          <div className="flex justify-between"><span className="text-muted">Extra time</span><b className="tabular-nums">{fmtHours(s.extra)}</b></div>
          {last?.pay_type === "monthly" ? (
            <>
              <div className="flex justify-between text-[#b5733a] dark:text-amber"><span>Cut</span><span className="tabular-nums">− {rs(s.cut)}</span></div>
              <div className="flex justify-between text-[#3f8a4b] dark:text-success"><span>Overtime</span><span className="tabular-nums">+ {rs(s.ot)}</span></div>
              <div className="text-[12px] text-muted">The month&apos;s net salary is on the Salary staff tab.</div>
            </>
          ) : (
            <>
              <div className="flex justify-between"><span className="text-muted">Earned (wages + OT)</span><b className="tabular-nums">{rs(s.base + s.ot)}</b></div>
              <div className="flex justify-between text-[#3f8a4b] dark:text-success"><span>Paid in cash</span><b className="tabular-nums">{rs(s.paid)}</b></div>
            </>
          )}
        </div>

        <PayHistory employeeId={employeeId} key={switchOpen ? "h1" : "h0"} />

        {switchOpen && last && (
          <PaySwitchSheet
            employeeId={employeeId} name={name}
            currentType={last.pay_type === "monthly" ? "monthly" : "daily"}
            currentRate={Number(last.rate)}
            onClose={() => setSwitchOpen(false)}
            onSaved={(msg) => { setSwitchOpen(false); onChanged(msg); load(); }}
          />
        )}
      </div>
    </div>
  );
}

function DayDetail({ r, today }: { r: DayRow; today: string }) {
  const k = dayKind(r, today);
  const salary = r.pay_type === "monthly";
  return (
    <div className="mt-3 rounded-card border border-line bg-surface p-4 dark:border-white/[0.06] dark:bg-[#201c17]">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="text-[14.5px] font-extrabold">{fmtDateLong(r.d)}</div>
        <span className={`rounded-full px-2.5 py-1 text-[11.5px] font-bold ${KIND_STYLE[k].cls}`}>{KIND_STYLE[k].label}</span>
      </div>
      {r.punches.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {r.punches.map((p, i) => <span key={i} className="rounded-lg bg-panel px-2 py-1 text-[12.5px] font-semibold tabular-nums dark:bg-white/[0.06]">{fmt12(p)}</span>)}
        </div>
      )}
      <div className="grid grid-cols-3 gap-2 text-center">
        <Cell label="In" value={fmtTime(r.first_in)} />
        <Cell label="Out" value={fmtTime(r.last_out)} />
        <Cell label="Worked" value={r.first_in ? fmtHours(r.worked) : "—"} sub={r.sched ? `of ${fmtHours(r.sched)}` : undefined} />
      </div>
      <div className="mt-2 space-y-0.5 text-[13px]">
        {r.late_min > 0 && <div className="text-[#b5733a] dark:text-amber">Late {fmtHours(r.late_min)}</div>}
        {r.early_min > 0 && <div className="text-[#b5733a] dark:text-amber">Left early {fmtHours(r.early_min)}</div>}
        {r.relaxed > 0 && <div className="text-[#3f8a4b] dark:text-success">Relaxation {fmtHours(r.relaxed)}</div>}
        {r.bank_used > 0 && <div className="text-[#3d5f93] dark:text-periwinkle">{fmtHours(r.bank_used)} covered from time bank</div>}
        {r.extra_min > 0 && (
          <div className="text-[#3f8a4b] dark:text-success">
            Extra {fmtHours(r.extra_min)} · {r.ot_choice === "bank" ? "in time bank" : r.ot_choice === "pay" || salary ? `overtime +${rs(r.ot_amount)}` : "not decided yet"}
          </div>
        )}
        <div className="pt-1 font-bold">
          {salary
            ? (Number(r.cut_amount) > 0 ? `Cut ${rs(r.cut_amount)} of day rate ${rs(r.rate)}` : r.working ? "No cut" : "Off day — no cut")
            : `Wage ${rs(Number(r.base_amount) + Number(r.ot_amount))}${r.paid !== null ? ` · paid ${rs(r.paid)}` : ""}`}
        </div>
      </div>
    </div>
  );
}

type PayChange = { effective_date: string; from_type: string; from_amount: number; to_type: string; to_amount: number; note: string | null; changed_by_name: string | null };

function PayHistory({ employeeId }: { employeeId: string }) {
  const [rows, setRows] = useState<PayChange[]>([]);
  useEffect(() => {
    if (!supabase) return;
    supabase.rpc("kk_staff_pay_history", { p_employee_id: employeeId }).then((res: { data: unknown }) => setRows((res.data ?? []) as PayChange[]));
  }, [employeeId]);
  if (!rows.length) return null;
  const label = (t: string, a: number) => (t === "monthly" ? `Salary ${rs(a)}/month` : `Daily ${rs(a)}`);
  return (
    <div className="mt-3 rounded-card border border-line bg-surface p-4 text-[13px] dark:border-white/[0.06] dark:bg-[#201c17]">
      <div className="mb-1 text-[12px] font-bold uppercase tracking-wide text-muted">Pay changes</div>
      {rows.map((c, i) => (
        <div key={i} className="py-1">
          <b>{c.effective_date}</b>: {label(c.from_type, c.from_amount)} → {label(c.to_type, c.to_amount)}
          {c.changed_by_name ? <span className="text-muted"> · by {c.changed_by_name}</span> : null}
          {c.note ? <span className="text-muted"> · {c.note}</span> : null}
        </div>
      ))}
    </div>
  );
}

function PaySwitchSheet({ employeeId, name, currentType, currentRate, onClose, onSaved }: {
  employeeId: string; name: string; currentType: "daily" | "monthly"; currentRate: number; onClose: () => void; onSaved: (msg: string) => void;
}) {
  const [type, setType] = useState<"daily" | "monthly">(currentType === "daily" ? "monthly" : "daily");
  const [amount, setAmount] = useState<string>(currentType === "daily" ? String(Math.round(currentRate * 30)) : String(Math.round(currentRate)));
  const [wd, setWd] = useState("30");
  const [eff, setEff] = useState(todayPK());
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const minDate = shiftDate(todayPK(), -31);

  async function save() {
    if (!supabase) return;
    const a = Number(amount), w = Number(wd);
    if (!a || a <= 0) { setErr(type === "monthly" ? "Enter the monthly salary." : "Enter the daily wage."); return; }
    setSaving(true); setErr(null);
    const { error } = await supabase.rpc("kk_staff_set_pay", {
      p_employee_id: employeeId, p_pay_type: type, p_amount: a, p_effective: eff, p_working_days: w || 30, p_note: note.trim() || null,
    });
    setSaving(false);
    if (error) { setErr(error.message); return; }
    onSaved(`${name} is now on ${type === "monthly" ? `salary ${rs(a)}/month` : `daily wages ${rs(a)}`} from ${eff}`);
  }

  const field = "h-11 w-full rounded-xl2 border border-line bg-surface px-3 text-[16px] dark:border-white/10 dark:bg-white/[0.06] dark:[color-scheme:dark]";
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div className="w-full max-w-md rounded-t-[26px] bg-surface p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-ink sm:rounded-card dark:bg-[#201c17] dark:text-[#f4f1ea]" onClick={(e) => e.stopPropagation()}>
        <div className="text-[18px] font-extrabold tracking-tight">Change how {name} is paid</div>
        <p className="mb-4 text-[13px] font-medium text-muted dark:text-[#a89f93]">
          Now: {currentType === "monthly" ? `Salary · day rate ${rs(currentRate)}` : `Daily wages · ${rs(currentRate)} a day`}. Days before the start date keep the old pay.
        </p>
        <div className="mb-3 grid grid-cols-2 gap-1 rounded-xl2 bg-panel p-1 dark:bg-white/[0.04]">
          {(["daily", "monthly"] as const).map((t) => (
            <button key={t} onClick={() => setType(t)} className={`h-10 rounded-[14px] text-[13px] font-bold ${type === t ? "bg-surface shadow-soft dark:bg-white/[0.1]" : "text-muted"}`}>
              {t === "daily" ? "Daily wages" : "Salary"}
            </button>
          ))}
        </div>
        <label className="mb-3 block">
          <span className="mb-1 block text-[12px] font-bold">{type === "monthly" ? "Monthly salary (Rs)" : "Daily wage (Rs)"}</span>
          <input type="number" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} className={field} />
        </label>
        {type === "monthly" && (
          <label className="mb-3 block">
            <span className="mb-1 block text-[12px] font-bold">Working days per month (day rate = salary ÷ this)</span>
            <input type="number" inputMode="numeric" min={20} max={31} value={wd} onChange={(e) => setWd(e.target.value)} className={field} />
            {Number(amount) > 0 && Number(wd) > 0 && <span className="mt-1 block text-[12px] text-muted">Day rate {rs(Number(amount) / Number(wd))}</span>}
          </label>
        )}
        <label className="mb-3 block">
          <span className="mb-1 block text-[12px] font-bold">Starts from</span>
          <input type="date" value={eff} min={minDate} max={todayPK()} onChange={(e) => e.target.value && setEff(e.target.value)} className={field} />
        </label>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" className={`${field} mb-3`} />
        {err && <div className="mb-3 rounded-xl2 bg-danger-soft p-2.5 text-[13px] font-medium text-[#a8463a] dark:bg-danger/10 dark:text-danger">{err}</div>}
        <div className="flex gap-3">
          <button onClick={onClose} className="h-12 flex-1 rounded-xl2 border border-line font-semibold dark:border-white/10">Cancel</button>
          <button onClick={save} disabled={saving} className="h-12 flex-1 rounded-xl2 bg-ink font-bold text-white disabled:opacity-50 dark:bg-success dark:text-[#141414]">{saving ? "Saving…" : "Save"}</button>
        </div>
      </div>
    </div>
  );
}
