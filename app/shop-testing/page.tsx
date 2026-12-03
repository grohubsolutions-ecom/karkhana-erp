"use client";
/* SHOP TESTING — home. Big doors, each a colour and a picture.
 *
 * WHICH DOORS depends on where the device is and who is signed in:
 *   a shop          Sale · Expense · Closing · Price check · Receive · Stock count
 *   Head Office     Stock in · Send to shop · Products · Stock count · Reports
 *   FC shops        as a shop, plus their own Stock in and Products
 * A cashier's login simply does not have the rights for the office doors, so
 * they never appear — and the database refuses them even if typed in. */
import { useEffect, useState } from "react";
import Link from "next/link";
import { ShoppingCart, Wallet, Lock, ScanLine, PackagePlus, Tags, BarChart3, Home, Truck, PackageCheck, ClipboardList, Building2, type LucideIcon } from "lucide-react";
import { usePermissions } from "@/lib/usePermissions";
import { ROUTE_PERMS } from "@/lib/access";
import { PosPage } from "@/components/pos/ui";
import { pos, useShop } from "@/lib/pos";

type Door = { href: string; title: string; sub: string; Icon: LucideIcon; tone: string; big?: boolean; at: ("shop" | "ho")[]; own?: boolean; fromHo?: boolean };
const DOORS: Door[] = [
  { href: "/shop-testing/sale",     title: "SALE",          sub: "Bikri · make a bill",            Icon: ShoppingCart, tone: "bg-[#15803d]", big: true, at: ["shop"] },
  { href: "/shop-testing/expense",  title: "EXPENSE",       sub: "Kharcha · money going out",      Icon: Wallet,       tone: "bg-[#d97706]", big: true, at: ["shop"] },
  { href: "/shop-testing/closing",  title: "CLOSING",       sub: "Din band · count the cash",      Icon: Lock,         tone: "bg-[#1d4ed8]", big: true, at: ["shop"] },
  { href: "/shop-testing/stock-in", title: "STOCK IN",      sub: "GRN · new stock arrived",        Icon: PackagePlus,  tone: "bg-[#0f766e]", big: true, at: ["ho"] },
  { href: "/shop-testing/transfer", title: "SEND TO SHOP",  sub: "Dukaan ko maal bhejein",         Icon: Truck,        tone: "bg-[#0369a1]", big: true, at: ["ho"] },
  { href: "/shop-testing/receive",  title: "RECEIVE",       sub: "Maal aaya · confirm the box",    Icon: PackageCheck, tone: "bg-[#0369a1]", at: ["shop"], fromHo: true },
  { href: "/shop-testing/check",    title: "PRICE CHECK",   sub: "Scan with phone · price & stock", Icon: ScanLine,    tone: "bg-[#7c3aed]", at: ["shop", "ho"] },
  { href: "/shop-testing/count",    title: "STOCK COUNT",   sub: "Monthly counting · ginti",       Icon: ClipboardList, tone: "bg-[#a16207]", at: ["shop", "ho"] },
  { href: "/shop-testing/stock-in", title: "STOCK IN",      sub: "GRN · new stock arrived",        Icon: PackagePlus,  tone: "bg-[#0f766e]", at: ["shop"], own: true },
  { href: "/shop-testing/products", title: "PRODUCTS",      sub: "Barcodes · labels · product file", Icon: Tags,       tone: "bg-[#be185d]", at: ["shop", "ho"] },
  { href: "/shop-testing/reports",  title: "REPORTS",       sub: "Sales · stock · closings",       Icon: BarChart3,    tone: "bg-[#334155]", at: ["shop", "ho"] },
  { href: "/shop-testing/office",   title: "HEAD OFFICE",   sub: "All shops on one page · logins", Icon: Building2,    tone: "bg-[#111827]", at: ["shop", "ho"] },
];

export default function ShopTestingHome() {
  const { can } = usePermissions();
  const shop = useShop();
  const [waiting, setWaiting] = useState(0);
  const [counting, setCounting] = useState(false);

  /* Two things a shop must not miss: a box on its way, and a count to do. */
  useEffect(() => {
    if (!shop) return;
    let live = true;
    pos<{ status: string; to_branch: number }[]>("pos_transfers_for", { p_branch: shop.branch_id })
      .then((t) => { if (live) setWaiting((t ?? []).filter((x) => x.status === "sent" && x.to_branch === shop.branch_id).length); }).catch(() => {});
    pos<{ status: string } | null>("pos_count_current", { p_branch: shop.branch_id })
      .then((c) => { if (live) setCounting(c?.status === "open"); }).catch(() => {});
    return () => { live = false; };
  }, [shop]);

  const doors = !shop ? [] : DOORS.filter((d) =>
    d.at.includes(shop.kind) && can(ROUTE_PERMS[d.href] ?? null)
    && (!d.own || shop.own_stock) && (!d.fromHo || !shop.own_stock));
  const badge = (href: string) => href.endsWith("/receive") && waiting ? `${waiting} waiting` : href.endsWith("/count") && counting ? "Count is open" : "";

  return (
    <PosPage title="Shop Testing" back={null}
      right={<Link href="/" aria-label="All departments" className="flex h-12 w-12 items-center justify-center rounded-full bg-white/20"><Home size={22} /></Link>}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {doors.map(({ href, title, sub, Icon, tone, big }) => (
          <Link key={href + title} href={href}
            className={`relative flex flex-col items-center justify-center gap-2 rounded-3xl p-4 text-center text-white shadow-card active:scale-[0.98] ${tone} ${big ? "min-h-[150px] lg:min-h-[190px]" : "min-h-[120px]"}`}>
            {badge(href) && <span className="absolute right-3 top-3 animate-pulse rounded-full bg-white px-3 py-1 text-[12px] font-extrabold text-danger">{badge(href)}</span>}
            <Icon size={big ? 52 : 38} strokeWidth={2.2} />
            <span className={`font-extrabold tracking-tight ${big ? "text-[24px]" : "text-[18px]"}`}>{title}</span>
            <span className="text-[12px] font-semibold opacity-90">{sub}</span>
          </Link>
        ))}
      </div>
    </PosPage>
  );
}
