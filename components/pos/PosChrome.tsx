"use client";
/* SHOP TESTING — the department frame's moving parts.
 *
 * Built to the same shapes as Shops Sales (components/RetailSidebar.tsx and
 * retail/RetailPhoneChrome.tsx): a 248px sidebar on a computer, a drawer on a
 * tablet, and on a phone a sticky top bar plus the floating glass tab bar. The
 * class names are the department's own (rt-topbar, rt-tabbar), so app/glass.css
 * and retail-mobile.css style this exactly as they style Shops Sales — there
 * is no second theme to keep in step.
 */
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeft, ChevronLeft, LogOut, Menu, MoreHorizontal, ScanBarcode, Store, Building2 } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { usePermissions } from "@/lib/usePermissions";
import ThemeToggle from "@/components/ThemeToggle";
import { Sheet } from "@/components/retail/kit";
import { clearBoot } from "@/lib/boot";
import { setShopId, useShop, useShops } from "@/lib/pos";
import { POS_GROUPS, POS_HOME, posActive, posLeaves, posTitle, type PosLeaf } from "@/components/pos/posNav";

const ACTIVE = "bg-success-soft font-semibold text-ink dark:bg-white/[0.10] dark:text-white";
const IDLE   = "text-muted hover:bg-panel hover:text-ink dark:text-[#a89f93] dark:hover:bg-white/[0.06] dark:hover:text-white";

function useLogout() {
  const router = useRouter();
  return async () => { if (supabase) await supabase.auth.signOut(); clearBoot(); router.replace("/login"); };
}

/** Which shop this device is. A login tied to one shop sees its name and no
 *  choice; the office gets a dropdown. */
export function ShopPicker({ className = "" }: { className?: string }) {
  const shop = useShop();
  const { shops } = useShops();
  if (!shop) return null;
  if (shops.length < 2) {
    return <div className={`flex items-center gap-2 rounded-xl2 bg-panel px-3.5 py-2.5 text-[13px] font-bold text-ink dark:bg-white/[0.06] dark:text-white ${className}`}><Store size={15} className="flex-none" /><span className="truncate">{shop.name}</span></div>;
  }
  return (
    <label className={`block ${className}`}>
      <span className="sr-only">Shop</span>
      <select value={shop.branch_id} onChange={(e) => setShopId(Number(e.target.value))}
        className="w-full rounded-xl2 border border-line bg-surface px-3 py-2.5 text-[13px] font-bold text-ink dark:border-white/10 dark:bg-white/[0.06] dark:text-white">
        {([["Fashion Collection", (c: string) => c !== "TS"], ["Topshop", (c: string) => c === "TS"]] as const).map(([label, mine]) => {
          const list = shops.filter((s) => mine(s.catalog));
          return list.length ? <optgroup key={label} label={label}>{list.map((s) => <option key={s.branch_id} value={s.branch_id}>{s.name}</option>)}</optgroup> : null;
        })}
      </select>
    </label>
  );
}

function NavLink({ leaf, onClick }: { leaf: PosLeaf; onClick?: () => void }) {
  const pathname = usePathname();
  const on = posActive(pathname, leaf.href);
  return (
    <Link href={leaf.href} onClick={onClick} aria-current={on ? "page" : undefined}
      className={`flex items-center gap-3 rounded-xl2 px-3.5 py-2.5 text-[14px] transition ${on ? ACTIVE : IDLE}`}>
      <leaf.Icon size={17} strokeWidth={2} className="flex-none" />
      <span className="flex-1 truncate">{leaf.label}</span>
    </Link>
  );
}

function NavList({ onClick }: { onClick?: () => void }) {
  const { can } = usePermissions();
  const shop = useShop();
  const leaves = posLeaves(shop, can);
  return (
    <>
      <NavLink leaf={POS_HOME} onClick={onClick} />
      {POS_GROUPS.map((g) => {
        const kids = leaves.filter((l) => l.group === g);
        if (!kids.length) return null;
        return (
          <div key={g} className="mt-2">
            <div className="px-3.5 pb-1 pt-2 text-[10.5px] font-bold uppercase tracking-[0.07em] text-hint dark:text-[#8a8175]">{g}</div>
            <div className="space-y-0.5">{kids.map((l) => <NavLink key={l.href} leaf={l} onClick={onClick} />)}</div>
          </div>
        );
      })}
    </>
  );
}

export function PosSidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const logout = useLogout();
  const shop = useShop();
  return (
    <>
      {open && <div className="fixed inset-0 z-40 hidden bg-black/40 md:block lg:hidden" onClick={onClose} />}
      <aside className={`hidden w-[248px] shrink-0 flex-col border-r border-line bg-surface md:flex md:fixed md:inset-y-0 md:left-0 md:z-50 md:transition-transform lg:static lg:z-auto lg:translate-x-0 dark:border-white/[0.06] dark:bg-[#201c17] ${open ? "md:translate-x-0" : "md:-translate-x-full"}`}>
        <Link href="/" onClick={onClose} className="flex items-center gap-2 px-5 pt-5 text-[12.5px] font-semibold text-muted transition hover:text-ink dark:text-[#a89f93] dark:hover:text-white">
          <ArrowLeft size={15} /> All departments
        </Link>
        <div className="flex items-center gap-2.5 px-5 pb-3 pt-4">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-ink text-white dark:bg-white dark:text-[#141414]">{shop?.kind === "ho" ? <Building2 size={18} /> : <ScanBarcode size={18} />}</span>
          <div className="min-w-0 leading-tight">
            <div className="text-[15px] font-extrabold tracking-tight dark:text-[#f4f1ea]">Shop Testing</div>
            <div className="text-[11px] text-muted dark:text-[#a89f93]">Shop till &amp; stock</div>
          </div>
        </div>
        <button onClick={onClose} className="mx-3 mb-1 hidden items-center gap-1.5 rounded-xl2 px-2.5 py-2 text-[12px] font-semibold text-muted transition hover:bg-panel hover:text-ink md:flex lg:hidden dark:text-[#a89f93] dark:hover:bg-white/[0.06] dark:hover:text-white">
          <ChevronLeft size={15} /> Hide menu
        </button>
        <ShopPicker className="mx-3 mb-2" />
        <nav className="flex-1 overflow-y-auto px-3 pb-2"><NavList onClick={onClose} /></nav>
        <div className="space-y-1 border-t border-line p-3 dark:border-white/[0.06]">
          <div className="flex items-center justify-between px-2 py-1"><span className="text-[11px] text-hint dark:text-[#8a8175]">Theme</span><ThemeToggle /></div>
          <button onClick={logout} className="flex w-full items-center gap-2 rounded-xl2 px-3.5 py-2.5 text-[13.5px] font-semibold text-muted transition hover:bg-panel hover:text-ink dark:text-[#a89f93] dark:hover:bg-white/[0.06] dark:hover:text-white"><LogOut size={16} /> Sign out</button>
        </div>
      </aside>
    </>
  );
}

/** The arrow tab that opens the drawer between 768 and 1023px. */
export function PosSidebarTab({ onOpen, hidden }: { onOpen: () => void; hidden?: boolean }) {
  if (hidden) return null;
  return (
    <button onClick={onOpen} aria-label="Show menu"
      className="fixed left-0 top-3 z-30 hidden h-[44px] w-[34px] items-center justify-center rounded-r-xl2 border border-l-0 border-line bg-surface text-muted shadow-sm transition hover:text-ink md:flex lg:hidden dark:border-white/[0.08] dark:bg-[#201c17] dark:text-[#a89f93] dark:hover:text-white">
      <Menu size={17} />
    </button>
  );
}

/** Phone: the sticky bar that names the screen and the shop. */
export function PosTopBar({ onMore }: { onMore: () => void }) {
  const pathname = usePathname();
  const router = useRouter();
  const shop = useShop();
  return (
    <header className="rt-topbar sticky top-0 z-[45] border-b border-line bg-surface md:hidden dark:border-white/[0.06] dark:bg-[#201c17]">
      <div className="flex items-center gap-2 px-2 py-2.5">
        <button type="button" onClick={() => (pathname === "/shop-testing" ? router.push("/") : router.back())} aria-label="Back"
          className="flex h-10 w-10 flex-none items-center justify-center rounded-xl2 text-ink transition active:bg-panel dark:text-white dark:active:bg-white/[0.08]">
          <ArrowLeft size={20} />
        </button>
        <span className="flex h-9 w-9 flex-none items-center justify-center rounded-xl bg-ink text-white dark:bg-white dark:text-[#141414]">{shop?.kind === "ho" ? <Building2 size={17} /> : <ScanBarcode size={17} />}</span>
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[15.5px] font-extrabold tracking-tight text-ink dark:text-[#f4f1ea]">{posTitle(pathname)}</div>
          <div className="truncate text-[10.5px] uppercase tracking-wide text-hint dark:text-[#8a8175]">{shop?.name ?? "Shop Testing"}</div>
        </div>
        <button onClick={onMore} aria-label="Menu"
          className="flex h-10 w-10 flex-none items-center justify-center rounded-xl2 text-ink transition active:bg-panel dark:text-white dark:active:bg-white/[0.06]">
          <Menu size={21} />
        </button>
      </div>
    </header>
  );
}

/** Phone: the floating glass bar. Home, the first three screens this login
 *  has here, and More — for a cashier that is Sale, Expense, Closing. */
export function PosTabBar({ onMore, moreOpen }: { onMore: () => void; moreOpen: boolean }) {
  const pathname = usePathname();
  const { can } = usePermissions();
  const shop = useShop();
  const tabs = [POS_HOME, ...posLeaves(shop, can).slice(0, 3)];
  const onTab = tabs.some((t) => posActive(pathname, t.href));
  const hot = moreOpen || !onTab;
  return (
    <nav className="rt-tabbar fixed inset-x-0 bottom-0 z-40 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden dark:border-white/[0.06] dark:bg-[#201c17]">
      <div className="flex">
        {tabs.map(({ href, label, short, Icon }) => {
          const on = posActive(pathname, href) && !moreOpen;
          return (
            <Link key={href} href={href} aria-current={on ? "page" : undefined}
              className={`flex min-h-[60px] flex-1 flex-col items-center justify-center gap-1 px-1 py-2 transition ${on ? "text-ink dark:text-white" : "text-hint dark:text-[#8a8175]"}`}>
              <span className="flex h-7 w-11 items-center justify-center rounded-full"><Icon size={21} strokeWidth={on ? 2.4 : 2} /></span>
              <span className={`text-[10.5px] leading-none ${on ? "font-bold" : "font-medium"}`}>{short ?? label}</span>
            </Link>
          );
        })}
        <button onClick={onMore} aria-label="More"
          className={`flex min-h-[60px] flex-1 flex-col items-center justify-center gap-1 px-1 py-2 transition ${hot ? "text-ink dark:text-white" : "text-hint dark:text-[#8a8175]"}`}>
          <span className="flex h-7 w-11 items-center justify-center rounded-full"><MoreHorizontal size={21} strokeWidth={hot ? 2.4 : 2} /></span>
          <span className={`text-[10.5px] leading-none ${hot ? "font-bold" : "font-medium"}`}>More</span>
        </button>
      </div>
    </nav>
  );
}

/** Phone: everything else — the whole menu, the shop, theme and sign out. */
export function PosMoreSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const logout = useLogout();
  return (
    <Sheet open={open} onClose={onClose} title="Shop Testing">
      <ShopPicker className="mb-3" />
      <nav><NavList onClick={onClose} /></nav>
      <div className="mt-3 space-y-1 border-t border-line pt-3 dark:border-white/[0.06]">
        <div className="flex items-center justify-between px-2 py-1"><span className="text-[12px] text-hint dark:text-[#8a8175]">Theme</span><ThemeToggle /></div>
        <Link href="/" className="flex items-center gap-2 rounded-xl2 px-3.5 py-2.5 text-[13.5px] font-semibold text-muted dark:text-[#a89f93]"><ArrowLeft size={16} /> All departments</Link>
        <button onClick={logout} className="flex w-full items-center gap-2 rounded-xl2 px-3.5 py-2.5 text-[13.5px] font-semibold text-muted dark:text-[#a89f93]"><LogOut size={16} /> Sign out</button>
      </div>
    </Sheet>
  );
}
