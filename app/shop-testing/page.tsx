"use client";
/* SHOP TESTING — Dashboard.
 *
 * The same shape as every department's first screen: today's figures across
 * the top, then the places to go, grouped the way the menu groups them.
 * A shop sees its day (sale, bills, expense, cash that should be in the
 * drawer). Head Office sells nothing, so it goes straight to its work.
 * Two things are flagged because a shop must not miss them: a box on its way
 * from Head Office, and a stock count that has been opened. */
import { useEffect, useState } from "react";
import Link from "next/link";
import { Receipt, ShoppingBag, Wallet, Banknote, ChevronRight } from "lucide-react";
import { Shell, PageHeader, StatCards, Pill } from "@/components/retail/kit";
import { usePermissions } from "@/lib/usePermissions";
import { POS_GROUPS, posLeaves } from "@/components/pos/posNav";
import { pos, rs, useShop } from "@/lib/pos";

type Day = { bills: number; items: number; net_sales: number; expenses: number; expected_cash: number; closed: unknown | null };

export default function ShopTestingHome() {
  const { can } = usePermissions();
  const shop = useShop();
  const [day, setDay] = useState<Day | null>(null);
  const [waiting, setWaiting] = useState(0);
  const [counting, setCounting] = useState(false);

  useEffect(() => {
    if (!shop) return;
    let live = true;
    setDay(null);
    if (shop.kind === "shop") pos<Day>("pos_day", { p_branch: shop.branch_id }).then((d) => { if (live) setDay(d); }).catch(() => {});
    pos<{ status: string; to_branch: number }[]>("pos_transfers_for", { p_branch: shop.branch_id })
      .then((t) => { if (live) setWaiting((t ?? []).filter((x) => x.status === "sent" && x.to_branch === shop.branch_id).length); }).catch(() => {});
    pos<{ status: string } | null>("pos_count_current", { p_branch: shop.branch_id })
      .then((c) => { if (live) setCounting(c?.status === "open"); }).catch(() => {});
    return () => { live = false; };
  }, [shop]);

  const leaves = posLeaves(shop, can);
  const flag = (href: string) =>
    href.endsWith("/receive") && waiting ? `${waiting} waiting` : href.endsWith("/count") && counting ? "Count is open" : "";

  return (
    <Shell>
      <PageHeader title="Dashboard" subtitle={shop ? `${shop.name} · ${shop.kind === "ho" ? "stock in and dispatch" : "today at the counter"}` : undefined} />
      {shop?.kind === "shop" && (
        <StatCards loading={!day} stats={[
          { label: day?.closed ? "Sale today · day closed" : "Sale today", value: rs(day?.net_sales), Icon: Receipt },
          { label: "Bills", value: String(day?.bills ?? 0), Icon: ShoppingBag },
          { label: "Expenses", value: rs(day?.expenses), Icon: Wallet },
          { label: "Cash that should be in the drawer", value: rs(day?.expected_cash), Icon: Banknote },
        ]} />
      )}
      {POS_GROUPS.map((g) => {
        const kids = leaves.filter((l) => l.group === g);
        if (!kids.length) return null;
        return (
          <section key={g} className="mt-6">
            <h2 className="px-1 text-[10.5px] font-bold uppercase tracking-[0.07em] text-hint dark:text-[#8a8175]">{g}</h2>
            <div className="mt-2 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {kids.map(({ href, label, hint, Icon }) => (
                <Link key={href} href={href}
                  className="flex min-h-[72px] items-center gap-3 rounded-card border border-line bg-surface p-4 transition hover:-translate-y-0.5 dark:border-white/[0.06] dark:bg-[#201c17]">
                  <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-ink text-white dark:bg-white dark:text-[#141414]"><Icon size={18} /></span>
                  <span className="min-w-0 flex-1 leading-tight">
                    <span className="block truncate text-[15px] font-extrabold tracking-tight text-ink dark:text-[#f4f1ea]">{label}</span>
                    <span className="block truncate text-[12px] text-muted dark:text-[#a89f93]">{hint}</span>
                  </span>
                  {flag(href) ? <Pill tone="warn">{flag(href)}</Pill> : <ChevronRight size={16} className="flex-none text-hint" />}
                </Link>
              ))}
            </div>
          </section>
        );
      })}
    </Shell>
  );
}
