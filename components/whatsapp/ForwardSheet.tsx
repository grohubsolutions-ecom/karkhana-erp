"use client";

/* FORWARD A MESSAGE (15 Dec 2026) — pick the chats, press send.
 *
 * WhatsApp only lets a business write freely to someone who wrote in the
 * last 24 hours, so only those chats are listed. The copy is built on the
 * server (wa-send "forward") from the stored message, so a photo, video,
 * voice note or document goes on without being downloaded here first.
 * WhatsApp's API has no "Forwarded" label for businesses — the other person
 * sees an ordinary message from the store number.
 */

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Forward, Search, X, Loader2, Check, Send } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { type Chat, type Msg, Avatar, STORE, WINDOW_MS, displayName, prettyPhone, waSend } from "./waShared";

const MAX = 5; // WhatsApp's own limit for one forward

const LABEL: Record<string, string> = {
  image: "📷 Photo", video: "🎥 Video", audio: "🎤 Voice message", document: "📄 Document",
  sticker: "Sticker", location: "📍 Location", contacts: "👤 Contact",
};

export default function ForwardSheet({ msg, onClose, onDone }: {
  msg: Msg;
  onClose: () => void;
  /** closes the sheet and shows this line */
  onDone: (text: string) => void;
}) {
  const [chats, setChats] = useState<Chat[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      if (!supabase) { setErr("Not connected"); return; }
      const since = new Date(Date.now() - WINDOW_MS).toISOString();
      const { data, error } = await supabase.from("online_wa_chats").select("*")
        .gt("last_in_at", since).neq("phone", msg.phone)
        .order("last_in_at", { ascending: false }).limit(300);
      if (!live) return;
      if (error) setErr(error.message); else setChats((data ?? []) as Chat[]);
    })();
    return () => { live = false; };
  }, [msg.phone]);

  /* Esc closes this sheet only, not the chat behind it. */
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); if (!busy) onClose(); } };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [onClose, busy]);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    const digits = s.replace(/\D/g, "");
    if (!s) return chats ?? [];
    return (chats ?? []).filter((c) =>
      (c.name ?? "").toLowerCase().includes(s) || (c.order_name ?? "").toLowerCase().includes(s)
      || (digits.length >= 3 && (c.phone.includes(digits) || ("0" + c.phone.slice(2)).includes(digits))));
  }, [chats, q]);

  const toggle = (phone: string) => setPicked((l) =>
    l.includes(phone) ? l.filter((x) => x !== phone) : l.length >= MAX ? l : [...l, phone]);

  const send = async () => {
    if (!picked.length || busy) return;
    setBusy(true);
    setErr(null);
    const failed: string[] = [];
    let why = "";
    /* one after another: a video is uploaded to WhatsApp once per chat */
    for (const phone of picked) {
      const r = await waSend({ action: "forward", phone, message_id: msg.id });
      if (!r.ok) {
        failed.push(phone);
        why = r.error === "window_closed" ? "their 24-hour window has closed"
          : r.error === "unknown action" ? "the server needs the updated wa-send function" : r.error ?? "not sent";
      }
    }
    setBusy(false);
    const sent = picked.length - failed.length;
    if (!failed.length) { onDone(sent === 1 ? "Forwarded" : `Forwarded to ${sent} chats`); return; }
    setPicked(failed);
    setErr(`${sent ? `Sent to ${sent}. ` : ""}Not sent to ${failed.length}: ${why}.`);
  };

  const preview = msg.body?.trim() || LABEL[msg.kind] || "Message";

  return createPortal(
    <div className="wa-root wa-fade fixed inset-0 z-[85] flex items-end justify-center bg-black/40 md:items-center" onClick={busy ? undefined : onClose}>
      <div className="wa-up wa-panel flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl shadow-2xl md:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="wa-panel-2 flex items-center gap-3 px-4 py-3">
          <Forward size={18} className="wa-green" />
          <div className="flex-1 font-medium">Forward to…</div>
          <button type="button" onClick={onClose} disabled={busy} className="wa-press rounded-full p-1.5 hover:bg-black/5 dark:hover:bg-white/10" aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="px-3 pt-3">
          <div className="mb-2 truncate rounded-lg border-l-4 border-[#06cf9c] bg-black/[0.05] px-3 py-1.5 text-[13px] wa-sub dark:bg-black/20">
            {LABEL[msg.kind] && msg.body?.trim() ? `${LABEL[msg.kind]} · ` : ""}{preview}
          </div>
          <div className="wa-panel-2 flex items-center gap-2 rounded-lg px-3 py-1.5">
            <Search size={15} className="wa-sub" />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, number or order"
              className="w-full bg-transparent py-1 text-[14px] outline-none placeholder:text-[var(--wa-sub)]" />
          </div>
        </div>

        <div className="wa-scroll min-h-0 flex-1 overflow-y-auto py-2">
          {!chats && !err && <div className="flex justify-center py-10"><Loader2 className="animate-spin wa-sub" /></div>}
          {chats && shown.length === 0 && (
            <div className="px-6 py-8 text-center text-[13px] wa-sub">
              {q ? "No open chat matches." : "No other chat is open right now."}
            </div>
          )}
          {shown.map((c) => {
            const on = picked.includes(c.phone);
            const st = c.store_code ? STORE[c.store_code] : null;
            return (
              <button key={c.phone} type="button" onClick={() => toggle(c.phone)} disabled={busy}
                className="wa-row flex w-full items-center gap-3 px-4 py-2 text-left">
                <Avatar chat={c} size={40} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-[15px]">{displayName(c)}</span>
                    {st && <span className={`shrink-0 rounded px-1.5 text-[10px] font-semibold ${st.tone}`}>{st.short}</span>}
                  </div>
                  <div className="truncate text-[12.5px] wa-sub">{prettyPhone(c.phone)}{c.order_name ? ` · ${c.order_name}` : ""}</div>
                </div>
                <span className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full border-2 ${on ? "border-[#00a884] bg-[#00a884] text-white" : "border-black/25 dark:border-white/30"}`}>
                  {on && <Check size={14} strokeWidth={3} />}
                </span>
              </button>
            );
          })}
        </div>

        {err && <div className="mx-3 mb-2 rounded-lg bg-[#ea0038]/10 px-3 py-2 text-[12.5px] text-[#c2002e] dark:text-[#ff6b8b]">{err}</div>}

        <div className="wa-panel-2 flex items-center gap-3 px-4 py-3 pb-[calc(12px+env(safe-area-inset-bottom))]">
          <div className="min-w-0 flex-1 text-[12px] wa-sub">
            {picked.length ? `${picked.length} of ${MAX} chosen` : "Only chats that wrote in the last 24 hours can receive a forward."}
          </div>
          <button type="button" onClick={send} disabled={!picked.length || busy}
            className="wa-press wa-bg-green flex h-10 shrink-0 items-center gap-2 rounded-full px-5 text-[14px] font-medium text-white disabled:opacity-50">
            {busy ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />} {busy ? "Sending…" : "Forward"}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
