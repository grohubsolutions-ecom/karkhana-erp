"use client";
/* SHOP TESTING — home. Seven big doors, each a colour and a picture.
 * The first three are the counter's whole day, in the order it happens:
 * sell, spend, close. */
import Link from "next/link";
import { ShoppingCart, Wallet, Lock, ScanLine, PackagePlus, Tags, BarChart3, Home, type LucideIcon } from "lucide-react";
import { usePermissions } from "@/lib/usePermissions";
import { ROUTE_PERMS } from "@/lib/access";
import { PosPage } from "@/components/pos/ui";

const DOORS: { href: string; title: string; sub: string; Icon: LucideIcon; tone: string; big?: boolean }[] = [
  { href: "/shop-testing/sale",     title: "SALE",        sub: "Bikri · make a bill",          Icon: ShoppingCart, tone: "bg-[#15803d]", big: true },
  { href: "/shop-testing/expense",  title: "EXPENSE",     sub: "Kharcha · money going out",    Icon: Wallet,       tone: "bg-[#d97706]", big: true },
  { href: "/shop-testing/closing",  title: "CLOSING",     sub: "Din band · count the cash",    Icon: Lock,         tone: "bg-[#1d4ed8]", big: true },
  { href: "/shop-testing/check",    title: "PRICE CHECK", sub: "Scan with phone · price & stock", Icon: ScanLine,  tone: "bg-[#7c3aed]" },
  { href: "/shop-testing/stock-in", title: "STOCK IN",    sub: "GRN · new stock arrived",      Icon: PackagePlus,  tone: "bg-[#0f766e]" },
  { href: "/shop-testing/products", title: "PRODUCTS",    sub: "Barcodes · labels · product file", Icon: Tags,     tone: "bg-[#be185d]" },
  { href: "/shop-testing/reports",  title: "REPORTS",     sub: "Sales · stock · closings",     Icon: BarChart3,    tone: "bg-[#334155]" },
];

export default function ShopTestingHome() {
  const { can } = usePermissions();
  const doors = DOORS.filter((d) => can(ROUTE_PERMS[d.href] ?? null));
  return (
    <PosPage title="Shop Testing" back={null}
      right={<Link href="/" aria-label="All departments" className="flex h-12 w-12 items-center justify-center rounded-full bg-white/20"><Home size={22} /></Link>}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {doors.map(({ href, title, sub, Icon, tone, big }) => (
          <Link key={href} href={href}
            className={`flex flex-col items-center justify-center gap-2 rounded-3xl p-4 text-center text-white shadow-card active:scale-[0.98] ${tone} ${big ? "min-h-[150px] lg:min-h-[190px]" : "min-h-[120px]"}`}>
            <Icon size={big ? 52 : 38} strokeWidth={2.2} />
            <span className={`font-extrabold tracking-tight ${big ? "text-[24px]" : "text-[18px]"}`}>{title}</span>
            <span className="text-[12px] font-semibold opacity-90">{sub}</span>
          </Link>
        ))}
      </div>
    </PosPage>
  );
}
