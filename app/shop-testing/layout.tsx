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
 * The only thing of its own is the first question — which shop is this
 * device? — asked once and remembered. A login tied to one shop never sees it.
 */
import { Suspense, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Store, Building2, ChevronRight } from "lucide-react";
import { Shell, PageHeader } from "@/components/retail/kit";
import { PosSidebar, PosSidebarTab, PosTopBar, PosTabBar, PosMoreSheet } from "@/components/pos/PosChrome";
import { setShopId, useShopId, useShops, CATALOG_NAME } from "@/lib/pos";
import "../retail/retail-mobile.css";
import "./pos.css";

function Gate({ children }: { children: React.ReactNode }) {
  const id = useShopId();
  const { shops, loading } = useShops();
  const params = useSearchParams();
  const router = useRouter();
  const picking = params.get("shop") === "1";
  const known = shops.some((s) => s.branch_id === id);
  /* A login tied to one shop never chooses: the shop is set for it. */
  const only = shops.length === 1 ? shops[0].branch_id : null;
  useEffect(() => { if (only && id !== only) setShopId(only); }, [only, id]);

  if (loading) return <Shell><p className="py-16 text-center text-[13px] font-semibold text-muted">Loading…</p></Shell>;
  if (known && (!picking || only)) return <>{children}</>;
  if (only) return null;

  return (
    <Shell>
      <PageHeader title="Which shop is this?" subtitle="Chosen once and remembered on this device. Yeh kaun si dukaan hai?" />
      {shops.length === 0 && (
        <div className="mt-5 rounded-card border border-line bg-surface p-6 text-center text-[14px] font-semibold text-muted dark:border-white/[0.06] dark:bg-[#201c17]">
          This login is not assigned to a shop yet. Ask Head Office to assign it.
        </div>
      )}
      <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {shops.map((s) => (
          <button key={s.branch_id} onClick={() => { setShopId(s.branch_id); router.replace("/shop-testing"); }}
            className={`flex min-h-[76px] items-center gap-3 rounded-card border p-4 text-left transition hover:-translate-y-0.5 dark:border-white/[0.06] dark:bg-[#201c17] ${s.branch_id === id ? "border-ink bg-surface" : "border-line bg-surface"}`}>
            <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-ink text-white dark:bg-white dark:text-[#141414]">{s.kind === "ho" ? <Building2 size={18} /> : <Store size={18} />}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[15px] font-extrabold tracking-tight text-ink dark:text-[#f4f1ea]">{s.name}</span>
              <span className="block truncate text-[12px] text-muted dark:text-[#a89f93]">{s.kind === "ho" ? "Stock in · sends to shops" : CATALOG_NAME[s.catalog] + " product list"}</span>
            </span>
            <ChevronRight size={16} className="flex-none text-hint" />
          </button>
        ))}
      </div>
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
  /* Switches on the department's phone rules; removed again on the way out. */
  useEffect(() => {
    const html = document.documentElement;
    html.classList.add("retail");
    return () => html.classList.remove("retail");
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
