"use client";
/* The employee portal. One person, their own month, nothing else.
 *
 * WHAT IT IS FOR
 *   Somebody who works here signs in and wants three answers: have my days been
 *   marked correctly, what have I already taken as an advance, and what am I
 *   owed so far. That is the whole product.
 *
 * WHY IT SHOWS A RUNNING TOTAL
 *   The payable grows through the month rather than appearing at the end. Being
 *   able to watch it is the point — it turns payday from a figure handed down
 *   into one the person has been able to check all along, and a wrong day gets
 *   queried on the 3rd instead of argued about on the 30th.
 *
 * WHERE THE SECURITY IS
 *   Not here. Every figure comes from a my_* function that filters on
 *   auth.uid() inside Postgres. This page cannot ask for somebody else's data
 *   because there is no parameter to ask with — and if it could, the database
 *   would refuse. A filter written in a page is a filter that can be bypassed
 *   from the browser console.
 */
import { useCallback, useEffect, useState } from "react";
import { CalendarDays, HandCoins, Wallet, Loader2, AlertTriangle, LogOut, Eye, EyeOff, Clock, MessageCircle, Briefcase, Undo2, PhoneCall } from "lucide-react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { supabase, isSupabaseConfigured } from "@/lib/supabase";
import MyWork from "@/components/MyWork";
import { useWaUnread } from "@/components/whatsapp/useWaUnread";
/* 30 Nov 2026: the WhatsApp inbox inside the portal. Loaded only when the tab
   is opened, so the wage and work tabs stay as quick to open as before. */
const Inbox = dynamic(() => import("@/components/whatsapp/Inbox"), {
  ssr: false,
  loading: () => <div className="flex justify-center py-16"><Loader2 size={20} className="animate-spin text-muted" /></div>,
});
import MyPendingReturns from "@/components/MyPendingReturns";
import FirstAttemptDesk from "@/components/FirstAttemptDesk";
import ReturnsTrend from "@/components/ReturnsTrend";
import HubSessionGuard from "@/components/HubSessionGuard";
import HubBell from "@/components/HubBell";
import PushToggle from "@/components/PushToggle";
/* H320: the hours balance, day by day. */
import HoursLedger, { type HoursDay, hoursTotals, signed, tone as hTone } from "@/components/HoursLedger";
/* Headings are Title Case — every word starts with a capital (the owner,
   5 Oct 2026). */
import { tc } from "@/lib/titleCase";
/* The Hub's phone rules (16px inputs so iPhones do not zoom, thumb-sized
   buttons, no sideways drift) apply here too — this is the page staff open on
   their phones. They are scoped to html.hub, switched on below. */
import "../online/hub-mobile.css";

type Me = { emp_id: string; name: string; designation: string | null; department: string | null; salary: number };
type Pay = {
  name: string; designation: string | null; salary: number;
  leave_days: number; absent_deduction: number;
  present: number; half: number; absent: number; paid_off: number;
  extra_days: number; counted_days: number; gross: number; advances: number;
  payable: number; is_paid: boolean;
  /* H284: extra days given, what was cut from the advance when paid, and what
     moved to next month. */
  given_days?: number; given_pay?: number; advance_cut?: number; carried?: number;
  /* H321: hours balance and what minus hours cost (already off gross). */
  time_balance?: number; balance_days?: number; hours_deduction?: number;
  /* Calling bonus, paid with the salary (already inside gross and payable). */
  call_bonus?: number; call_bonus_parcels?: number;
};
type Day = { day: number; status: string };
type Adv = { date: string; amount: number; note: string | null };
type Extra = { day: string; portion: number; reason: string };
/* 1.5 → "1½" */
const dayCount = (v: unknown) => {
  const n = Number(v) || 0;
  const w = Math.floor(n);
  if (Math.abs(n - w - 0.5) < 1e-9) return w ? `${w}½` : "½";
  return String(Math.round(n * 100) / 100);
};

const MONTHS = ["", "January", "February", "March", "April", "May", "June",
                "July", "August", "September", "October", "November", "December"];
/* `rs` is replaced by `money` on this page (H299 — the privacy eye toggles
   every figure). Kept here as a no-op in case a stray caller is added. */
const _rs = (v: unknown) => "Rs " + Math.round(Number(v) || 0).toLocaleString("en-PK");
void _rs;

export default function MyPortal() {
  useEffect(() => {
    const html = document.documentElement;
    html.classList.add("hub");
    return () => html.classList.remove("hub");
  }, []);
  const router = useRouter();
  const today = new Date();
  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth() + 1);
  const [me, setMe] = useState<Me | null>(null);
  const [pay, setPay] = useState<Pay | null>(null);
  const [days, setDays] = useState<Day[]>([]);
  const [advs, setAdvs] = useState<Adv[]>([]);
  const [extras, setExtras] = useState<Extra[]>([]);
  const [hours, setHours] = useState<HoursDay[]>([]);
  /* The calendar has to know about public holidays too.
     It only checked for Sundays, so 14 August — Independence Day, worked —
     showed as an ordinary "present" day while the figures above it said
     "days off you worked +1". The two disagreed on the same screen, and the
     calendar was the one that was wrong. */
  const [hols, setHols] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  /* null = the person has not picked a tab yet, so the portal opens on his
     main job: Delivery Under Review for whoever works that desk, My work for
     everyone else. Work first because it is the half that changes during the
     day; the wage figure has not moved since last night. */
  const [tab, setTab] = useState<"work" | "pay" | "returns" | "attempt" | "wa" | null>(null);
  /* /me?tab=whatsapp|returns|pay|work opens that tab (the Hub's WhatsApp
     page sends portal-only staff here). */
  useEffect(() => {
    try {
      const t = new URLSearchParams(window.location.search).get("tab");
      const map: Record<string, "work" | "pay" | "returns" | "attempt" | "wa"> = { whatsapp: "wa", wa: "wa", returns: "returns", pay: "pay", attendance: "pay", work: "work", review: "attempt" };
      if (t && map[t]) setTab(map[t]);
    } catch { /* ignore */ }
  }, []);
  /* TWO TABS ARE NOT FOR EVERYONE.
     Each is one person's job and appears only for whoever holds its key:
     'returns.print' is Abdul Rehman's printed returns sheet, 'returns.rescue'
     is Abdullah's Delivery Under Review desk. They are separate keys on
     purpose — the two jobs are different, and neither man should inherit the
     other's screen. Neither permission opens a page of its own; the database
     functions behind the tabs are the only things they unlock, so a portal
     without them is exactly the portal it was before.
     Both are asked before the portal is shown, so it opens on the right tab
     rather than flicking from My work to the desk a moment later. */
  const [perms, setPerms] = useState<{ returns: boolean; rescue: boolean; wa?: boolean } | null>(null);
  const canReturns = perms?.returns === true;
  const canRescue = perms?.rescue === true;
  /* How many parcels are waiting on the desk — shown on its tab, so it is
     seen from the other tabs too. Reported by the desk itself. */
  const [rescueCount, setRescueCount] = useState<number | null>(null);
  /* H299 — PRIVACY. The portal opens with the money hidden, so a colleague
     reading over his shoulder sees no figure. The eye in the top band toggles
     every rupee on the page. Kept this session only (sessionStorage): closing
     the tab or signing out hides it again next time. */
  const [showMoney, setShowMoney] = useState(false);
  useEffect(() => {
    try { if (sessionStorage.getItem("hub_show_money") === "1") setShowMoney(true); } catch { /* private window */ }
  }, []);
  function toggleMoney() {
    setShowMoney((v) => {
      const n = !v;
      try { if (n) sessionStorage.setItem("hub_show_money", "1"); else sessionStorage.removeItem("hub_show_money"); } catch { /* ignore */ }
      return n;
    });
  }
  /* Rs figures everywhere on this page go through this. Hidden ones are the
     same width so nothing jumps when the eye is pressed. */
  const money = (v: unknown) => showMoney ? "Rs " + Math.round(Number(v) || 0).toLocaleString("en-PK") : "Rs ••••••";

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) { setPerms({ returns: false, rescue: false }); return; }
    Promise.all([
      supabase.rpc("has_permission", { p_permission_code: "returns.print" }),
      supabase.rpc("has_permission", { p_permission_code: "returns.rescue" }),
      /* 30 Nov 2026: WhatsApp inbox, for whoever answers customers (Rehman). */
      supabase.rpc("has_permission", { p_permission_code: "hub.whatsapp.view" }),
    ]).then(([p, r, w]) => setPerms({ returns: p.data === true, rescue: r.data === true, wa: w.data === true }))
      .catch(() => setPerms({ returns: false, rescue: false }));
  }, []);
  /* Opens on the person's main job: the Under Review desk, else the WhatsApp
     inbox for whoever answers customers, else My work. */
  const canWa = perms?.wa === true;
  const shown = tab ?? (canRescue ? "attempt" : canWa ? "wa" : "work");

  /* Unread WhatsApp chats, for the badge on the WhatsApp tab — checked every
     minute while the portal is open. */
  const waUnread = useWaUnread(canWa);

  /* The portal's sections, in the order they matter to the person. The same
     list draws the tabs on a computer and the bottom bar on a phone. */
  type TabKey = "work" | "pay" | "returns" | "attempt" | "wa";
  const TABS: { key: TabKey; label: string; short: string; Icon: typeof Wallet; badge?: number | null; hot?: boolean }[] = [
    ...(canRescue ? [{ key: "attempt" as const, label: "Delivery Under Review", short: "Review", Icon: PhoneCall, badge: rescueCount, hot: (rescueCount ?? 0) > 0 }] : []),
    ...(canWa ? [{ key: "wa" as const, label: "WhatsApp", short: "WhatsApp", Icon: MessageCircle, badge: waUnread || null, hot: waUnread > 0 }] : []),
    { key: "work" as const, label: "My Work", short: "Work", Icon: Briefcase },
    ...(canReturns ? [{ key: "returns" as const, label: "Pending Returns", short: "Returns", Icon: Undo2 }] : []),
    { key: "pay" as const, label: "Attendance & Pay", short: "Attendance", Icon: Wallet },
  ];

  const load = useCallback(async () => {
    if (!isSupabaseConfigured || !supabase) { setLoading(false); return; }
    setLoading(true); setErr("");
    const [m, p, d, a, h, x, hr] = await Promise.all([
      supabase.rpc("my_employee"),
      supabase.rpc("my_monthly_payable", { p_year: year, p_month: month }),
      supabase.rpc("my_attendance", { p_year: year, p_month: month }),
      supabase.rpc("my_advances", { p_year: year, p_month: month }),
      supabase.from("online_att_holidays").select("hdate,name"),
      supabase.rpc("my_extra_days", { p_year: year, p_month: month }),
      supabase.rpc("my_hours_daily", { p_year: year, p_month: month }),
    ]);
    /* Any failure is said. Only the first one was checked, so a failed pay
       figure showed Rs 0 — as if nothing had been earned this month. */
    const firstErr = m.error ?? p.error ?? d.error ?? a.error ?? h.error ?? x.error;
    if (firstErr) setErr(firstErr.message);
    setMe(((m.data as Me[]) ?? [])[0] ?? null);
    setPay(((p.data as Pay[]) ?? [])[0] ?? null);
    setDays((d.data as Day[]) ?? []);
    setAdvs((a.data as Adv[]) ?? []);
    setExtras((x.data as Extra[]) ?? []);
    /* Not in firstErr: before H320 is run the hours simply do not show. */
    setHours(hr.error ? [] : ((hr.data as HoursDay[]) ?? []));
    setHols(new Set(((h.data as { hdate: string }[]) ?? []).map((x) => x.hdate)));
    setLoading(false);
  }, [year, month]);
  useEffect(() => { load(); }, [load]);

  async function signOut() {
    if (supabase) await supabase.auth.signOut();
    router.push("/login");
  }

  const daysInMonth = new Date(year, month, 0).getDate();
  const firstDow = new Date(year, month - 1, 1).getDay();
  const byDay = new Map(days.map((d) => [d.day, d.status]));
  const extraByDay = new Map(extras.map((x) => [Number(x.day.slice(8, 10)), Number(x.portion)]));
  const isCurrent = year === today.getFullYear() && month === today.getMonth() + 1;
  /* The gross comes from the database, not from salary ÷ 30 × days here.
     That local sum cannot know a rate changed mid-month, which is precisely how
     Hamza Khan's August was overstated by Rs 7,700. */
  const gross = Number(pay?.gross ?? 0);
  /* H321: the days' pay before the minus-hours cut, for the breakdown. */
  const callBonus = Number(pay?.call_bonus ?? 0);
  const daysPay = gross + Number(pay?.hours_deduction ?? 0) - callBonus;
  const given = Number(pay?.given_days ?? 0);
  /* What actually comes off: the amount chosen when the month was paid, or —
     before it is paid — the whole advance. */
  const advCut = Number(pay?.advance_cut ?? pay?.advances ?? 0);
  const carried = Number(pay?.carried ?? 0);
  const nextMonth = MONTHS[month === 12 ? 1 : month + 1];
  const ht = hoursTotals(hours);
  const extraLabel = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[month].slice(0, 3)}`;

  if (loading || !perms) {
    return <div className="flex min-h-screen items-center justify-center bg-canvas dark:bg-[#17140f]">
      <Loader2 size={20} className="animate-spin text-muted" /></div>;
  }

  /* No link, no data. Said plainly rather than shown as an empty portal, which
     looks like a broken page rather than an unfinished setup step. */
  if (!me) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas p-6 dark:bg-[#17140f]">
        <div className="max-w-sm rounded-card border border-line bg-surface p-6 text-center dark:border-white/10 dark:bg-[#201c17]">
          <AlertTriangle size={22} className="mx-auto text-amber-600" />
          <div className="mt-3 text-[15px] font-bold text-ink dark:text-[#f4f1ea]">Not Linked Yet</div>
          <p className="mt-1.5 text-[13px] text-muted dark:text-[#a89f93]">
            Your login is not attached to an employee record, so there is nothing to show.
            Ask whoever manages the department to link it.
          </p>
          {err && <p className="mt-2 text-[12px] text-red-700">{err}</p>}
          <button onClick={signOut} className="mt-4 rounded-full border border-line px-4 py-2 text-[13px] font-semibold dark:border-white/15 dark:text-white">
            Sign out
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="me-app hub-clip min-h-screen bg-canvas pb-[calc(84px+env(safe-area-inset-bottom))] dark:bg-[#17140f] md:pb-10">
      {/* Staff sign in less often than the office and leave the tab open for
          days — the likeliest place for a sign-in to go stale unnoticed. */}
      <HubSessionGuard />

      {/* THE IDENTITY BAND.
          A wage slip opens by saying who it is for and what it is worth, and
          everything after that is the working. So the department, the person and
          the amount share one dark field at the top — the single bold thing on
          the page. Everything below stays light and ruled, which is what makes
          this read as a document rather than a wall of cards. */}
      {shown !== "pay" && (
        /* THE SLIM BAR — on every tab but pay. Work, returns and WhatsApp
           want the screen; the wage band would push them below the fold. */
        <header className="me-bar sticky top-0 z-40 bg-ink text-white dark:bg-[#221d17]">
          <div className={`mx-auto flex h-14 items-center gap-3 px-4 pt-[env(safe-area-inset-top)] sm:px-6 ${shown === "wa" ? "max-w-[1400px]" : "max-w-5xl"}`} style={{ boxSizing: "content-box" }}>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/15 text-[14px] font-bold">
              {(tc(me.name) || "?").split(" ").map((w) => w[0]).slice(0, 2).join("")}
            </span>
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-[15px] font-bold">{tc(me.name)}</div>
              <div className="truncate text-[11.5px] text-white/60">{TABS.find((t) => t.key === shown)?.label} · {tc(me.department) || "Employee"}</div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <PushToggle dark />
              <HubBell dark size="lg" />
              <button onClick={signOut} aria-label="Sign out"
                className="flex h-10 w-10 items-center justify-center rounded-full border border-white/20 text-white/70 transition hover:bg-white/10 hover:text-white">
                <LogOut size={16} />
              </button>
            </div>
          </div>
        </header>
      )}
      {shown === "pay" && (
      <header className="bg-ink text-white dark:bg-[#221d17]">
        <div className="mx-auto max-w-5xl px-4 pb-7 pt-[calc(20px+env(safe-area-inset-top))] sm:px-6 sm:pb-9 sm:pt-7">

          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="text-[12.5px] font-bold tracking-wide text-white/60">
                {tc(me.department) || "Employee"}
              </div>
              <h1 className="mt-1.5 truncate text-[26px] font-extrabold leading-none tracking-tight sm:text-[32px]">
                {tc(me.name)}
              </h1>
              <p className="mt-1.5 text-[13px] text-white/60">
                {me.designation ?? "—"} · {money(me.salary)} a month
              </p>
            </div>
            {/* The bell sits on the dark band, where the person is already
                looking when the page opens. Work assigned to them is the one
                thing here that is time-sensitive; their wages are not. */}
            <div className="flex shrink-0 items-center gap-2">
              {/* H299: hide the money. The portal opens hidden; this eye is the
                  only way to reveal it, and the next session hides it again. */}
              <button onClick={toggleMoney} aria-pressed={showMoney}
                      aria-label={showMoney ? "Hide the money" : "Show the money"}
                      title={showMoney ? "Hide the money — the figures are private" : "Show the money"}
                      className="flex h-11 w-11 items-center justify-center rounded-full border border-white/20 text-white/70 transition hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
                {showMoney ? <Eye size={17} /> : <EyeOff size={17} />}
              </button>
              {/* H290: ring this phone when a bell notification arrives. */}
              <PushToggle dark />
              <HubBell dark size="lg" />
              <button onClick={signOut} aria-label="Sign out"
                      className="flex h-11 w-11 items-center justify-center rounded-full border border-white/20 text-white/70 transition hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
                <LogOut size={17} />
              </button>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
            <div>
              <div className="text-[12.5px] font-semibold text-white/60">
                {isCurrent ? `Earned Up To ${today.getDate()} ${MONTHS[month]}` : `Payable For ${MONTHS[month]}`}
              </div>
              <div className="mt-1 text-[42px] font-extrabold leading-none tabular-nums tracking-tight sm:text-[54px]">
                {money(isCurrent ? gross : (pay?.payable ?? 0))}
              </div>
              {/* Earned and payable are a pair: the big figure matches the label
                  above (earned this month, or payable for a past month), and the
                  small one is its mate — shown only when they differ, i.e. when
                  an advance or an absent day sits between the two. */}
              {Number(pay?.payable ?? 0) !== gross && (
                <div className="mt-1 text-[12.5px] font-semibold text-white/55 tabular-nums">
                  {isCurrent
                    ? `To be paid after advances: ${money(pay?.payable ?? 0)}`
                    : `Earned: ${money(gross)}`}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              {pay?.is_paid ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400/20 px-3 py-1.5 text-[12px] font-bold text-emerald-200">
                  <Wallet size={12} /> Paid
                </span>
              ) : (
                <span className="rounded-full border border-white/25 px-3 py-1.5 text-[12px] font-semibold text-white/70">
                  Not paid yet
                </span>
              )}
              <label className="sr-only" htmlFor="m">Month</label>
              <select id="m" value={month} onChange={(e) => setMonth(Number(e.target.value))}
                      className="h-10 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-[12.5px] font-semibold text-white outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
                {MONTHS.slice(1).map((m, i) => <option key={m} value={i + 1} className="text-ink">{m}</option>)}
              </select>
              <label className="sr-only" htmlFor="y">Year</label>
              <select id="y" value={year} onChange={(e) => setYear(Number(e.target.value))}
                      className="h-10 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-[12.5px] font-semibold text-white outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
                {/* Built from TODAY's year, not the chosen one. Choosing last year
                    used to drop this year from the list, with no way back but a reload. */}
                {[today.getFullYear() - 1, today.getFullYear()].map((y) => <option key={y} value={y} className="text-ink">{y}</option>)}
              </select>
            </div>
          </div>
        </div>
      </header>
      )}

      {/* Two columns on a desktop, stacked on a phone. The order is the order
          somebody reads in: the money first, then the days behind it, then the
          evidence. On a wide screen the calendar sits beside the figures rather
          than a screen below them. */}
      {/* TABS, ONE PORTAL.
          A man opening this in the morning wants one of exactly two things:
          what have I been given to do, or what am I owed. Stacking them made a
          long scroll on a phone where the second half was never reached. Work
          is first because it is the half that changes during the day — and for
          Abdullah his work IS the Delivery Under Review desk, so that tab comes
          first and the portal opens on it.
          The same tabs on a phone and on a desktop — there is no third layout
          to keep in step. */}
      <div className={`mx-auto px-4 sm:px-6 ${shown === "pay" ? "-mt-4" : "mt-3 sm:mt-4"} ${shown === "wa" ? "max-w-[1400px] px-0 sm:px-6" : "max-w-5xl"}`}>
        {/* Two to a row on a phone. With four tabs a single row ran 170px past
            the edge of a 390px screen and the last two could not be reached;
            a lone last tab takes the whole width rather than sitting half-empty. */}
        {/* On a computer: the sections as tabs along the top. On a phone they
            are the bottom bar instead (below), the way phone apps are. */}
        <div role="tablist" aria-label="Your portal"
          className="mb-4 hidden w-max gap-1 rounded-full bg-panel p-1 dark:bg-white/[0.06] md:flex">
          {TABS.map(({ key, label, Icon, badge, hot }) => (
            <button key={key} role="tab" aria-selected={shown === key} onClick={() => setTab(key)}
              className={`flex items-center gap-1.5 whitespace-nowrap rounded-full px-4 py-2 text-[13px] font-semibold transition ${
                shown === key ? "bg-ink text-white shadow-soft dark:bg-white dark:text-[#141414]"
                              : "text-muted hover:text-ink dark:text-[#a89f93] dark:hover:text-white"}`}>
              <Icon size={15} /> {label}
              {badge != null && (
                <span className={`ml-0.5 inline-block min-w-[20px] rounded-full px-1.5 text-center text-[11px] font-bold leading-[18px] tabular-nums ${
                  hot ? (key === "wa" ? "bg-[#25d366] text-white" : "bg-[#E5786B] text-white")
                  : shown === key ? "bg-white/20 dark:bg-black/10" : "bg-black/[0.06] dark:bg-white/10"}`}>
                  {badge}
                </span>
              )}
            </button>
          ))}
        </div>

        {shown === "wa" && canWa && <Inbox embedded />}

        {shown === "work" && <MyWork />}

        {shown === "returns" && canReturns && <MyPendingReturns />}

        {/* DELIVERY UNDER REVIEW — the whole section, as the office sees it
            under Hub → Logistics: the same component and the same pair of
            database functions, so the two lists cannot drift apart. It stays
            mounted behind the other tabs, so coming back to it keeps the
            attempt tab and the ticks he left it on. */}
        {canRescue && (
          <section aria-label="Delivery Under Review" className={shown === "attempt" ? "" : "hidden"}>
            <div className="px-1">
              <h2 className="text-[20px] font-extrabold tracking-tight text-ink dark:text-[#f4f1ea] sm:text-[22px]">
                Delivery Under Review
              </h2>
              <p className="mt-1 max-w-[70ch] text-[13px] leading-snug text-muted dark:text-[#a89f93]">
                Exactly the parcels on PostEx&rsquo;s Delivery Under Review and OwnEx&rsquo;s Shipper Advice, read
                from both every 10 minutes, sorted by which try they are on, with the courier&rsquo;s own reason. Ring
                the customer, copy the tracking IDs into the courier&rsquo;s group, ring the rider — then press
                Re-attempt or Return. Follow-up holds the parcels we re-attempted, to ring again.
              </p>
            </div>
            <FirstAttemptDesk onCount={setRescueCount} />
            {/* H298: are returns going down? Any month against any month. */}
            <h2 className="mt-8 px-1 text-[17px] font-extrabold tracking-tight text-ink dark:text-[#f4f1ea]">
              Returns, Month By Month
            </h2>
            <ReturnsTrend />
          </section>
        )}

        <div className={`grid gap-4 lg:grid-cols-[1fr_1.05fr] lg:items-start ${shown === "pay" ? "" : "hidden"}`}>

          <div className="space-y-4">

            <section className="overflow-hidden rounded-card border border-line bg-surface shadow-card dark:border-white/10 dark:bg-[#201c17]">
              <h2 className="border-b border-line px-4 py-3 text-[13px] font-bold text-ink dark:border-white/10 dark:text-[#f4f1ea] sm:px-5">
                How This Is Worked Out
              </h2>
              <dl className="text-[13px]">
                <div className="flex items-baseline justify-between gap-4 border-b border-line px-4 py-2.5 dark:border-white/[0.06] sm:px-5">
                  <dt className="text-muted dark:text-[#a89f93]">
                    Earned over {pay?.counted_days ?? 0} days
                    <span className="mt-0.5 block text-[11.5px] text-hint dark:text-[#8a8175]">
                      each day at that day&rsquo;s rate, over the days in the month
                    </span>
                    {given > 0 && (
                      <span className="mt-0.5 block text-[11.5px] font-semibold text-emerald-700">
                        includes {dayCount(given)} extra day{given > 1 ? "s" : ""} given (+{money(pay?.given_pay)})
                      </span>
                    )}
                  </dt>
                  <dd className="shrink-0 font-semibold tabular-nums text-ink dark:text-[#e7e2d8]">{money(daysPay)}</dd>
                </div>
                {/* Everything that came off, or could have, said out loud. */}
                {Number(pay?.absent) > 0 && (
                  <div className="flex items-baseline justify-between gap-4 border-b border-line px-4 py-2.5 dark:border-white/[0.06] sm:px-5">
                    <dt className="text-muted dark:text-[#a89f93]">
                      {pay?.absent} absent day{Number(pay?.absent) > 1 ? "s" : ""} — not paid
                      <span className="mt-0.5 block text-[11.5px] text-hint dark:text-[#8a8175]">already left out of the earned figure above</span>
                    </dt>
                    <dd className="shrink-0 font-semibold tabular-nums text-red-700">− {money(pay?.absent_deduction)}</dd>
                  </div>
                )}
                {Number(pay?.half) > 0 && (
                  <div className="flex items-baseline justify-between gap-4 border-b border-line px-4 py-2.5 dark:border-white/[0.06] sm:px-5">
                    <dt className="text-muted dark:text-[#a89f93]">
                      {pay?.half} half day{Number(pay?.half) > 1 ? "s" : ""} — paid as half
                    </dt>
                    <dd className="shrink-0 font-semibold tabular-nums text-amber-700">½ each</dd>
                  </div>
                )}
                {ht.days > 0 && (
                  <div className="flex items-baseline justify-between gap-4 border-b border-line px-4 py-2.5 dark:border-white/[0.06] sm:px-5">
                    <dt className="text-muted dark:text-[#a89f93]">
                      Hours balance
                      <span className={`ml-1.5 font-semibold ${hTone(ht.balance)}`}>{signed(ht.balance)}</span>
                      <span className="mt-0.5 block text-[11.5px] text-hint dark:text-[#8a8175]">
                        {Number(pay?.hours_deduction) > 0
                          ? "month is in minus — those hours are cut from your pay"
                          : "plus or even — nothing cut (plus hours add no pay)"}; see Your Hours below
                      </span>
                    </dt>
                    <dd className={`shrink-0 font-semibold tabular-nums ${Number(pay?.hours_deduction) > 0 ? "text-red-700" : "text-muted dark:text-[#a89f93]"}`}>
                      {Number(pay?.hours_deduction) > 0 ? `− ${money(pay?.hours_deduction)}` : money(0)}
                    </dd>
                  </div>
                )}
                {callBonus > 0 && (
                  <div className="flex items-baseline justify-between gap-4 border-b border-line px-4 py-2.5 dark:border-white/[0.06] sm:px-5">
                    <dt className="text-muted dark:text-[#a89f93]">
                      Calling bonus — {pay?.call_bonus_parcels} parcels
                      <span className="mt-0.5 block text-[11.5px] text-hint dark:text-[#8a8175]">
                        delivered and paid by the courier; paid to you with this salary
                      </span>
                    </dt>
                    <dd className="shrink-0 font-semibold tabular-nums text-emerald-700">+ {money(callBonus)}</dd>
                  </div>
                )}
                {advCut > 0 && (
                  <div className="flex items-baseline justify-between gap-4 border-b border-line px-4 py-2.5 dark:border-white/[0.06] sm:px-5">
                    <dt className="text-muted dark:text-[#a89f93]">
                      {carried > 0 ? "Advance cut from this month" : "Advances already taken"}
                    </dt>
                    <dd className="shrink-0 font-semibold tabular-nums text-amber-700">− {money(advCut)}</dd>
                  </div>
                )}
                <div className="flex items-baseline justify-between gap-4 bg-panel px-4 py-3 dark:bg-white/[0.04] sm:px-5">
                  <dt className="font-bold text-ink dark:text-[#f4f1ea]">Net payable</dt>
                  <dd className="shrink-0 text-[16px] font-extrabold tabular-nums text-ink dark:text-[#f4f1ea]">
                    {money(pay?.payable ?? 0)}
                  </dd>
                </div>
                {carried > 0 && (
                  <div className="flex items-baseline justify-between gap-4 border-t border-line px-4 py-2.5 dark:border-white/[0.06] sm:px-5">
                    <dt className="text-muted dark:text-[#a89f93]">
                      Advance carried forward to {nextMonth}
                      <span className="mt-0.5 block text-[11.5px] text-hint dark:text-[#8a8175]">not cut this month — it comes off {nextMonth}&rsquo;s pay</span>
                    </dt>
                    <dd className="shrink-0 font-semibold tabular-nums text-amber-700">{money(carried)}</dd>
                  </div>
                )}
              </dl>
            </section>

            {/* Zero rows are dropped. A line reading "Half days 0" is one the
                reader has to check and then discard. */}
            <section className="overflow-hidden rounded-card border border-line bg-surface shadow-card dark:border-white/10 dark:bg-[#201c17]">
              <h2 className="border-b border-line px-4 py-3 text-[13px] font-bold text-ink dark:border-white/10 dark:text-[#f4f1ea] sm:px-5">
                The {pay?.counted_days ?? 0} Days You Are Paid For
              </h2>
              <dl className="text-[13px]">
                {([
                  ["Days present", String(pay?.present ?? 0), "text-emerald-700", true],
                  ["Half days", String(pay?.half ?? 0), "text-amber-700", Number(pay?.half) > 0],
                  ["Approved leave — paid", String(pay?.leave_days ?? 0), "text-sky-700", Number(pay?.leave_days) > 0],
                  ["Absent — not counted", String(pay?.absent ?? 0), "text-red-700", Number(pay?.absent) > 0],
                  ["Sundays & holidays — paid", String(pay?.paid_off ?? 0), "text-ink dark:text-[#e7e2d8]", true],
                  ["Days off you worked", `+${pay?.extra_days ?? 0}`, "text-emerald-700", Number(pay?.extra_days) > 0],
                  ["Extra days given to you", `+${dayCount(given)}`, "text-emerald-700", given > 0],
                ] as [string, string, string, boolean][]).filter(([, , , show]) => show).map(([label, value, tone], i) => (
                  <div key={i} className="flex items-baseline justify-between gap-4 border-b border-line px-4 py-2.5 dark:border-white/[0.06] sm:px-5">
                    <dt className="text-muted dark:text-[#a89f93]">{label}</dt>
                    <dd className={`shrink-0 text-[14px] font-bold tabular-nums ${tone}`}>{value}</dd>
                  </div>
                ))}
                {/* Each extra day with its reason — the person sees why, not
                    just that a number went up. */}
                {extras.map((x) => (
                  <div key={x.day} className="flex items-baseline gap-3 border-b border-line bg-success-soft/40 px-4 py-2 text-[12.5px] dark:border-white/[0.06] dark:bg-white/[0.02] sm:px-5">
                    <dt className="flex shrink-0 gap-3">
                      <span className="w-[48px] font-semibold tabular-nums text-ink dark:text-[#e7e2d8]">{extraLabel(x.day)}</span>
                      <span className="font-semibold text-emerald-700">{Number(x.portion) === 1 ? "Full day" : "Half day"}</span>
                    </dt>
                    <dd className="min-w-0 flex-1 text-muted [overflow-wrap:anywhere] dark:text-[#a89f93]">{x.reason}</dd>
                  </div>
                ))}
                <div className="flex items-baseline justify-between gap-4 bg-panel px-4 py-3 dark:bg-white/[0.04] sm:px-5">
                  <dt className="font-bold text-ink dark:text-[#f4f1ea]">Counted days</dt>
                  <dd className="shrink-0 text-[16px] font-extrabold tabular-nums text-ink dark:text-[#f4f1ea]">
                    {pay?.counted_days ?? 0}
                  </dd>
                </div>
              </dl>
            </section>

            {/* H320: YOUR HOURS — every day, plus and minus, with the running balance. */}
            <section className="overflow-hidden rounded-card border border-line bg-surface shadow-card dark:border-white/10 dark:bg-[#201c17]">
              <h2 className="flex items-center gap-2 border-b border-line px-4 py-3 text-[13px] font-bold text-ink dark:border-white/10 dark:text-[#f4f1ea] sm:px-5">
                <Clock size={15} /> Your Hours In {MONTHS[month]}
              </h2>
              <HoursLedger rows={hours} />
            </section>

          </div>

          <div className="space-y-4">

            <section className="rounded-card border border-line bg-surface p-4 shadow-card dark:border-white/10 dark:bg-[#201c17] sm:p-5">
              <h2 className="mb-3 flex items-center gap-2 text-[13px] font-bold text-ink dark:text-[#f4f1ea]">
                <CalendarDays size={15} /> Your Days In {MONTHS[month]}
              </h2>
              <div className="grid grid-cols-7 gap-1 text-center sm:gap-1.5">
                {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => (
                  <div key={i} className="pb-1 text-[10px] font-bold uppercase tracking-wider text-hint dark:text-[#8a8175]">{d}</div>
                ))}
                {Array.from({ length: firstDow }).map((_, i) => <div key={`b${i}`} />)}
                {Array.from({ length: daysInMonth }).map((_, i) => {
                  const dnum = i + 1;
                  const st = byDay.get(dnum);
                  const iso = `${year}-${String(month).padStart(2, "0")}-${String(dnum).padStart(2, "0")}`;
                  const sunday = new Date(year, month - 1, dnum).getDay() === 0;
                  const holiday = hols.has(iso);
                  const off = sunday || holiday;
                  const workedOff = off && (st === "P" || st === "H" || st === "L");
                  const cls =
                    workedOff ? "bg-success-soft text-emerald-900 ring-2 ring-emerald-400"
                    : st === "P" ? "bg-success-soft text-emerald-800"
                    : st === "L" ? "bg-periwinkle-soft text-sky-800"
                    : st === "H" ? "bg-amber-soft text-amber-900"
                    : st === "A" ? "bg-salmon-soft text-red-800"
                    : off ? "bg-panel text-muted dark:bg-white/[0.06]"
                    : "text-hint dark:text-[#6f675d]";
                  const word = workedOff ? "worked" : st === "P" ? "present" : st === "H" ? "half"
                    : st === "L" ? "leave" : st === "A" ? "absent"
                    : holiday ? "holiday" : sunday ? "off" : "";
                  const ext = extraByDay.get(dnum);
                  return (
                    <div key={dnum} title={`${dnum} ${MONTHS[month]}${holiday ? " · public holiday" : ""} — ${word || "not marked"}${ext ? ` · ${ext === 1 ? "full" : "half"} extra day given` : ""}`}
                         className={`rounded-xl py-2 ${cls} ${ext ? "ring-2 ring-inset ring-emerald-500" : ""}`}>
                      <div className="text-[12.5px] font-bold tabular-nums leading-none">{dnum}</div>
                      <div className="mt-1 text-[8.5px] font-semibold uppercase leading-none tracking-wide opacity-75">{word}</div>
                      {ext ? <div className="mt-0.5 text-[8.5px] font-bold leading-none text-emerald-700">+{ext === 1 ? "1" : "½"}</div> : null}
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="overflow-hidden rounded-card border border-line bg-surface shadow-card dark:border-white/10 dark:bg-[#201c17]">
              <h2 className="flex items-center gap-2 border-b border-line px-4 py-3 text-[13px] font-bold text-ink dark:border-white/10 dark:text-[#f4f1ea] sm:px-5">
                <HandCoins size={15} /> Advances Taken
              </h2>
              {advs.length === 0 ? (
                <p className="px-4 py-5 text-[13px] text-muted dark:text-[#a89f93] sm:px-5">
                  You have not taken any advance in {MONTHS[month]}.
                </p>
              ) : (
                <dl className="text-[13px]">
                  {advs.map((a, i) => {
                    /* H296: a minus row is money you gave back — it comes off the advance. */
                    const back = Number(a.amount) < 0;
                    return (
                      <div key={i} className="flex items-baseline justify-between gap-4 border-b border-line px-4 py-2.5 dark:border-white/[0.06] sm:px-5">
                        <dt className="min-w-0">
                          <span className="text-ink dark:text-[#e7e2d8]">{a.date}</span>
                          {back && <span className="ml-2 font-semibold text-emerald-700">You gave back</span>}
                          {a.note && !(back && a.note === "Advance returned") && <span className="ml-2 text-muted dark:text-[#a89f93]">{a.note}</span>}
                        </dt>
                        <dd className={`shrink-0 font-semibold tabular-nums ${back ? "text-emerald-700" : ""}`}>
                          {back ? `− ${money(-Number(a.amount))}` : money(a.amount)}
                        </dd>
                      </div>
                    );
                  })}
                  <div className="flex items-baseline justify-between gap-4 bg-panel px-4 py-3 dark:bg-white/[0.04] sm:px-5">
                    <dt className="font-bold text-ink dark:text-[#f4f1ea]">Deducted this month</dt>
                    <dd className="shrink-0 font-extrabold tabular-nums text-amber-700">− {money(advCut)}</dd>
                  </div>
                  {carried > 0 && (
                    <div className="flex items-baseline justify-between gap-4 border-t border-line px-4 py-2.5 dark:border-white/[0.06] sm:px-5">
                      <dt className="text-muted dark:text-[#a89f93]">Carried forward to {nextMonth}</dt>
                      <dd className="shrink-0 font-semibold tabular-nums text-ink dark:text-[#e7e2d8]">{money(carried)}</dd>
                    </div>
                  )}
                </dl>
              )}
            </section>

          </div>
        </div>

        <p className={`mt-5 px-1 text-[11.5px] leading-relaxed text-hint dark:text-[#8a8175] ${shown === "pay" ? "" : "hidden"}`}>
          Sundays and public holidays are paid. Working one adds a day, and an extra day
          given to you is paid the same way. An absent day is not counted, and it is the
          main thing that reduces what you earn. If your hours for the month end in minus, those minus hours are cut too; plus hours add no pay. Advance not cut in a month moves to the
          next month as &ldquo;Advance carried forward&rdquo;.
          {isCurrent && " This month is still running, so the figure grows each day you are marked present."}
          {" "}Something look wrong? Speak to whoever marks attendance for your department.
        </p>
      </div>
      {/* THE BOTTOM BAR — a phone app's tabs, under the thumb. Hidden while
          a WhatsApp chat is open (the chat covers the screen, as on a phone). */}
      <nav aria-label="Your portal" className="me-tabbar fixed inset-x-2 bottom-[calc(8px+env(safe-area-inset-bottom))] z-50 flex rounded-[26px] p-1.5 md:hidden">
        {TABS.map(({ key, short, Icon, badge, hot }) => {
          const on = shown === key;
          return (
            <button key={key} type="button" onClick={() => { setTab(key); window.scrollTo({ top: 0 }); }} aria-current={on ? "page" : undefined}
              className="relative flex min-w-0 flex-1 flex-col items-center gap-0.5 rounded-[20px] py-1.5 text-[10.5px] font-semibold transition active:scale-95">
              <span className={`relative flex h-8 w-12 items-center justify-center rounded-full transition ${on ? "me-tab-on" : "text-muted dark:text-[#a89f93]"}`}>
                <Icon size={19} />
                {badge != null && badge > 0 && (
                  <span className={`absolute -right-1 -top-1 min-w-[18px] rounded-full px-1 text-center text-[10px] font-bold leading-[18px] text-white ${hot && key === "wa" ? "bg-[#25d366]" : "bg-[#E5786B]"}`}>
                    {badge > 99 ? "99+" : badge}
                  </span>
                )}
              </span>
              <span className={`max-w-full truncate ${on ? "text-ink dark:text-white" : "text-muted dark:text-[#a89f93]"}`}>{short}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
