"use client";
/* SHOP TESTING — the frame.
 *
 * One job: make sure the device knows which shop it is before any till screen
 * opens. The choice is remembered on the device, so a cashier sees it once.
 * Tapping the shop name in any header comes back here (?shop=1) to change it.
 */
import { Suspense, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Store, Loader2, Building2 } from "lucide-react";
import { setShopId, useShopId, useShops, CATALOG_NAME } from "@/lib/pos";
import "./pos.css";

function Gate({ children }: { children: React.ReactNode }) {
  const id = useShopId();
  const { shops, loading } = useShops();
  const params = useSearchParams();
  const router = useRouter();
  const picking = params.get("shop") === "1";
  const known = shops.some((s) => s.branch_id === id);
  /* A login tied to one shop never sees this screen: the shop is set for it. */
  const only = shops.length === 1 ? shops[0].branch_id : null;
  useEffect(() => { if (only && id !== only) setShopId(only); }, [only, id]);

  if (loading) return <div className="flex min-h-[100dvh] items-center justify-center bg-canvas dark:bg-[#17140f]"><Loader2 className="animate-spin text-muted" size={32} /></div>;
  if (known && (!picking || only)) return <>{children}</>;
  if (only) return null;

  return (
    <div className="min-h-[100dvh] bg-canvas px-4 py-8 dark:bg-[#17140f]">
      <div className="mx-auto max-w-2xl">
        <h1 className="text-center text-[26px] font-extrabold text-ink dark:text-white">Which shop is this?</h1>
        <p className="mt-1 text-center text-[15px] font-semibold text-muted">Yeh kaun si dukaan hai?</p>
        {shops.length === 0 && <p className="mt-8 text-center text-[15px] font-bold text-danger">This login is not assigned to a shop yet. Ask Head Office to assign it.</p>}
        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          {shops.map((s) => (
            <button key={s.branch_id} onClick={() => { setShopId(s.branch_id); router.replace("/shop-testing"); }}
              className={`flex min-h-[84px] items-center gap-4 rounded-3xl border-2 p-4 text-left shadow-soft active:scale-[0.98] ${s.branch_id === id ? "border-ink bg-amber-soft" : "border-line bg-surface dark:border-white/10 dark:bg-[#201c17]"}`}>
              <span className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl text-white ${s.kind === "ho" ? "bg-[#334155]" : s.catalog === "TS" ? "bg-[#0891b2]" : "bg-[#be185d]"}`}>{s.kind === "ho" ? <Building2 size={28} /> : <Store size={28} />}</span>
              <span>
                <span className="block text-[18px] font-extrabold text-ink dark:text-white">{s.name}</span>
                <span className="block text-[12px] font-semibold text-muted">{s.kind === "ho" ? "Stock in · send to shops" : CATALOG_NAME[s.catalog] + " product list"}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function ShopTestingLayout({ children }: { children: React.ReactNode }) {
  return <Suspense fallback={null}><Gate>{children}</Gate></Suspense>;
}
