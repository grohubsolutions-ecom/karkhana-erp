"use client";
/* CALLS WAITING — the number beside "Calling Agent" in the Hub sidebar and on
 * the phone's bottom bar (3 Dec 2026), the same way WhatsApp shows unread chats.
 * The agent sees calls due now (archive + returns, and call-backs whose time
 * has come); the office and managers also see cases waiting for their decision.
 * Read through hub_call_pending_count() every 30 s while the page is open, and
 * at once when the tab comes back into view. */
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

export function useCallPending(enabled: boolean): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!enabled || !supabase) return;
    let live = true;
    const load = () => {
      if (document.visibilityState !== "visible") return;
      supabase!.rpc("hub_call_pending_count").then(({ data, error }) => {
        if (!live || error || typeof data !== "number") return;
        setN(data);
      });
    };
    load();
    const t = setInterval(load, 30000);
    document.addEventListener("visibilitychange", load);
    return () => { live = false; clearInterval(t); document.removeEventListener("visibilitychange", load); };
  }, [enabled]);
  return enabled ? n : 0;
}
