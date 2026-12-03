/* SHOP TESTING — the menu, in one place.
 *
 * The sidebar, the phone's bottom bar, the phone's More sheet and the
 * dashboard's shortcuts all read this list, so a screen cannot be in one and
 * missing from another.
 *
 * WHAT A PERSON SEES depends on two things:
 *   · where the device is — a shop sells; Head Office receives and sends
 *   · what the login may do — the same ROUTE_PERMS every department uses
 */
import {
  LayoutDashboard, ShoppingCart, Wallet, Lock, ScanLine, PackagePlus, Tags, BarChart3,
  Truck, PackageCheck, ClipboardList, Building2, type LucideIcon,
} from "lucide-react";
import { ROUTE_PERMS } from "@/lib/access";
import type { PosShop } from "@/lib/pos";

export type PosLeaf = {
  href: string; label: string; short?: string; hint: string; Icon: LucideIcon;
  group: "Counter" | "Stock" | "Office";
  at: ("shop" | "ho")[];
  /** only where the shop receives its own stock (Head Office, Fashion Collection) */
  own?: boolean;
  /** only where stock arrives from Head Office (Top Shop branches) */
  fromHo?: boolean;
};

export const POS_HOME: PosLeaf = {
  href: "/shop-testing", label: "Dashboard", short: "Home", hint: "Today at a glance",
  Icon: LayoutDashboard, group: "Counter", at: ["shop", "ho"],
};

export const POS_NAV: PosLeaf[] = [
  { href: "/shop-testing/sale",     label: "Sale",         hint: "Make a bill · Bikri",             Icon: ShoppingCart,  group: "Counter", at: ["shop"] },
  { href: "/shop-testing/expense",  label: "Expense",      hint: "Money going out · Kharcha",       Icon: Wallet,        group: "Counter", at: ["shop"] },
  { href: "/shop-testing/closing",  label: "Closing",      hint: "Count the cash · Din band",       Icon: Lock,          group: "Counter", at: ["shop"] },
  { href: "/shop-testing/check",    label: "Price Check",  short: "Check", hint: "Scan · price and stock", Icon: ScanLine, group: "Counter", at: ["shop", "ho"] },
  { href: "/shop-testing/stock-in", label: "Stock In",     short: "Stock in", hint: "GRN · new stock arrived", Icon: PackagePlus, group: "Stock", at: ["shop", "ho"], own: true },
  { href: "/shop-testing/transfer", label: "Send to Shop", short: "Send", hint: "Dispatch stock to a shop", Icon: Truck,  group: "Stock",   at: ["ho"] },
  { href: "/shop-testing/receive",  label: "Receive",      hint: "Confirm a box from Head Office",  Icon: PackageCheck,  group: "Stock",   at: ["shop"], fromHo: true },
  { href: "/shop-testing/count",    label: "Stock Count",  short: "Count", hint: "Monthly counting · Ginti", Icon: ClipboardList, group: "Stock", at: ["shop", "ho"] },
  { href: "/shop-testing/products", label: "Products",     hint: "Barcodes · labels · product file", Icon: Tags,         group: "Stock",   at: ["shop", "ho"] },
  { href: "/shop-testing/reports",  label: "Reports",      hint: "Sales · stock · closings",        Icon: BarChart3,     group: "Office",  at: ["shop", "ho"] },
  { href: "/shop-testing/office",   label: "Head Office",  short: "Office", hint: "All shops on one page · logins", Icon: Building2, group: "Office", at: ["shop", "ho"] },
];

export const POS_GROUPS: PosLeaf["group"][] = ["Counter", "Stock", "Office"];

/** The screens this login may open on this device. */
export function posLeaves(shop: PosShop | null, can: (req: string[] | null) => boolean): PosLeaf[] {
  if (!shop) return [];
  return POS_NAV.filter((l) =>
    l.at.includes(shop.kind) && can(ROUTE_PERMS[l.href] ?? null)
    && (!l.own || shop.own_stock) && (!l.fromHo || !shop.own_stock));
}

export const posActive = (pathname: string, href: string) =>
  href === "/shop-testing" ? pathname === href : pathname === href || pathname.startsWith(href + "/");

export function posTitle(pathname: string): string {
  return POS_NAV.find((l) => posActive(pathname, l.href))?.label ?? "Shop Testing";
}
