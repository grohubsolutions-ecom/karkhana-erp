"use client";
/* UNREAD WHATSAPP CHATS — one count for every place that shows it (30 Nov 2026):
 * the Hub sidebar, the phone's bottom bar, the employee portal's tab, and the
 * number on the installed app's icon (navigator.setAppBadge, where the phone
 * or computer supports it). Read through hub_wa_unread_count() every 30 s
 * while the page is open, and at once when the tab comes back into view. */
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

type BadgeNav = Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };

export function useWaUnread(enabled: boolean): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!enabled || !supabase) return;
    let live = true;
    const load = () => {
      if (document.visibilityState !== "visible") return;
      supabase!.rpc("hub_wa_unread_count").then(({ data, error }) => {
        if (!live || error || typeof data !== "number") return;
        setN(data);
        const nav = navigator as BadgeNav;
        try { if (data > 0) nav.setAppBadge?.(data); else nav.clearAppBadge?.(); } catch { /* not supported */ }
      });
    };
    load();
    const t = setInterval(load, 30e3);
    document.addEventListener("visibilitychange", load);
    return () => { live = false; clearInterval(t); document.removeEventListener("visibilitychange", load); };
  }, [enabled]);
  return n;
}
