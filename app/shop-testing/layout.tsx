"use client";
/* THE SHOP TESTING FRAME — the same three shapes as Shops Sales.
 *
 *   < 768px   phone     No sidebar. The document scrolls. Sticky top bar,
 *                       floating glass tab bar, the rest under More.
 *   768–1023  tablet    Sidebar is a drawer behind an arrow tab.
 *   ≥ 1024px  computer  Permanent 248px sidebar, the page scrolls beside it.
 *
 * It borrows Shops Sales' phone rules outright: `html.retail` switches on
 * app/retail/retail-mobile.css (tap targets, no sideways scroll, clearance
 * above the tab bar), and the bars carry the rt-* names app/glass.css frosts.
 * One theme, one set of rules, for both departments.
 *
 * The only thing of its own is the first question — which business, then
 * which branch — asked on the way in. A login tied to one shop never sees it.
 */
import { Suspense, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Store, Building2, ChevronRight, ArrowLeft, Sparkles, Shirt } from "lucide-react";
import { Shell, PageHeader } from "@/components/retail/kit";
import { PosSidebar, PosSidebarTab, PosTopBar, PosTabBar, PosMoreSheet } from "@/components/pos/PosChrome";
import { setShopId, useShopId, useShops, type PosShop } from "@/lib/pos";
import "../retail/retail-mobile.css";
import "./pos.css";

/* THE FIRST QUESTION, IN TWO STEPS: which business, then which branch.
 *
 *   1. Fashion Collection  or  Topshop
 *   2. that business's branches (Head Office sits with Topshop, whose stock it runs)
 *
 * Asked every time somebody with more than one shop comes into Shop Testing,
 * so the office always lands on the branch it means to look at instead of
 * whichever one was open last. `entered` remembers the answer only for this
 * visit: it is cleared when the section is left. A login tied to one shop is
 * never asked — its shop is set for it. */
type Chain = "FC" | "TS";
const chainOf = (s: PosShop): Chain => (s.catalog === "TS" ? "TS" : "FC");
const CHAINS: { key: Chain; name: string; hint: string; Icon: typeof Store; tint: string }[] = [
  { key: "FC", name: "Fashion Collection", hint: "Cosmetics shops", Icon: Sparkles, tint: "bg-pink-soft" },
  { key: "TS", name: "Topshop", hint: "Garment shops and Head Office", Icon: Shirt, tint: "bg-periwinkle-soft" },
];
let entered = false;

function Gate({ children }: { children: React.ReactNode }) {
  const id = useShopId();
  const { shops, loading } = useShops();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [chain, setChain] = useState<Chain | null>(null);
  const [, bump] = useState(0);
  const known = shops.some((s) => s.branch_id === id);
  /* A login tied to one shop never chooses: the shop is set for it. */
  const only = shops.length === 1 ? shops[0].branch_id : null;
  useEffect(() => { if (only && id !== only) setShopId(only); }, [only, id]);

  /* Ask on the way in (the dashboard), or when the shop name is tapped (?shop=1).
     A deep link to a screen with a shop already remembered is left alone. */
  const asking = !only && (params.get("shop") === "1" || !known || (pathname === "/shop-testing" && !entered));

  if (loading) return <Shell><p className="py-16 text-center text-[13px] font-semibold text-muted">Loading…</p></Shell>;
  if (!asking && known) return <>{children}</>;
  if (only) return null;

  const chains = CHAINS.filter((c) => shops.some((s) => chainOf(s) === c.key));
  /* Somebody who only has one of the two businesses skips straight to its branches. */
  const step: Chain | null = chain ?? (chains.length === 1 ? chains[0].key : null);
  const branches = shops.filter((s) => step && chainOf(s) === step);
  const pick = (branch: number) => { entered = true; setShopId(branch); bump((x) => x + 1); router.replace("/shop-testing"); };
  const card = "flex items-center gap-3 rounded-card border border-line p-4 text-left transition hover:-translate-y-0.5 dark:border-white/[0.06] dark:bg-[#201c17]";
  const chip = "flex flex-none items-center justify-center rounded-full bg-ink text-white dark:bg-white dark:text-[#141414]";

  return (
    <Shell>
      {!step ? (
        <>
          <PageHeader title="Shop Testing" subtitle="Choose the business. Kaun sa karobar?" />
          {shops.length === 0 && (
            <div className="mt-5 rounded-card border border-line bg-surface p-6 text-center text-[14px] font-semibold text-muted dark:border-white/[0.06] dark:bg-[#201c17]">
              This login is not assigned to a shop yet. Ask Head Office to assign it.
            </div>
          )}
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            {chains.map(({ key, name, hint, Icon, tint }) => {
              const n = shops.filter((s) => chainOf(s) === key && s.kind === "shop").length;
              return (
                <button key={key} onClick={() => setChain(key)} className={`${card} ${tint} min-h-[132px]`}>
                  <span className={`${chip} h-14 w-14`}><Icon size={26} /></span>
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block truncate text-[20px] font-extrabold tracking-tight text-ink dark:text-[#f4f1ea]">{name}</span>
                    <span className="mt-0.5 block truncate text-[12.5px] text-muted dark:text-[#a89f93]">{hint} · {n} {n === 1 ? "branch" : "branches"}</span>
                  </span>
                  <ChevronRight size={18} className="flex-none text-hint" />
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <>
          <PageHeader title={CHAINS.find((c) => c.key === step)?.name ?? ""} subtitle="Choose the branch. Kaun si branch?">
            {chains.length > 1 && (
              <button onClick={() => setChain(null)} className="flex items-center justify-center gap-2 rounded-full border border-line bg-surface px-4 py-2 text-[13px] font-semibold text-ink transition hover:bg-panel dark:border-white/10 dark:bg-white/[0.06] dark:text-white dark:hover:bg-white/[0.12]">
                <ArrowLeft size={14} /> Back
              </button>
            )}
          </PageHeader>
          <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {branches.map((s) => (
              <button key={s.branch_id} onClick={() => pick(s.branch_id)} className={`${card} min-h-[76px] bg-surface ${s.branch_id === id ? "!border-ink dark:!border-white" : ""}`}>
                <span className={`${chip} h-10 w-10`}>{s.kind === "ho" ? <Building2 size={18} /> : <Store size={18} />}</span>
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block truncate text-[15px] font-extrabold tracking-tight text-ink dark:text-[#f4f1ea]">{s.name.replace(/^(Top Shop|Fashion Collection) /, "")}</span>
                  <span className="block truncate text-[12px] text-muted dark:text-[#a89f93]">{s.kind === "ho" ? "Stock in · sends to shops" : s.branch_id === id ? "Last opened on this device" : s.own_stock ? "Own stock control" : "Stock from Head Office"}</span>
                </span>
                <ChevronRight size={16} className="flex-none text-hint" />
              </button>
            ))}
          </div>
        </>
      )}
    </Shell>
  );
}

export default function ShopTestingLayout({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const pathname = usePathname();

  useEffect(() => { setOpen(false); setMore(false); }, [pathname]);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open]);
  /* Switches on the department's phone rules; removed again on the way out.
     Leaving the section also forgets this visit's branch choice, so the next
     time in starts at the two businesses again. */
  useEffect(() => {
    const html = document.documentElement;
    html.classList.add("retail");
    return () => { html.classList.remove("retail"); entered = false; };
  }, []);

  return (
    <div className="bg-canvas md:flex md:h-[100dvh] md:overflow-hidden dark:bg-[#17140f]">
      <PosSidebar open={open} onClose={() => setOpen(false)} />
      <PosSidebarTab onOpen={() => setOpen(true)} hidden={open} />
      <div className="flex min-w-0 flex-1 flex-col">
        <PosTopBar onMore={() => setMore(true)} />
        <main key={pathname} className="dept-in dept-retail min-w-0 md:flex-1 md:overflow-y-auto md:overflow-x-hidden md:pl-10 lg:pl-0">
          <Suspense fallback={null}><Gate>{children}</Gate></Suspense>
        </main>
      </div>
      <PosTabBar onMore={() => setMore(true)} moreOpen={more} />
      <PosMoreSheet open={more} onClose={() => setMore(false)} />
    </div>
  );
}
