"use client";
/* FORWARD (18 Dec 2026, owner): forward a message to other contacts.

   WhatsApp's Cloud API has no "forward", so each pick gets a fresh copy sent
   through wa-send: text goes as text, a picture / video / voice note / file is
   read back from our own wa-media store and sent as media with its caption.
   Meta only allows free messages inside a contact's 24-hour window, so chats
   whose window is closed are shown but cannot be picked. Up to 5 at a time,
   as on WhatsApp. */
import { useMemo, useState } from "react";
import { Search, Send, Check, Loader2 } from "lucide-react";
import { Drawer } from "@/components/whatsapp/SidePanels";
import { type Chat, type Msg, Avatar, displayName, STORE, windowOpen, mediaUrl, waSend } from "@/components/whatsapp/waShared";

const MAX = 5;
const MEDIA = ["image", "video", "audio", "document"];

/** Can this message be forwarded at all? */
export function forwardable(m: Msg): boolean {
  if (m.pending || m.kind === "reaction" || m.kind === "sticker") return false;
  if (MEDIA.includes(m.kind)) return !!m.media_path;
  return !!(m.body ?? "").trim();
}

async function blobToBase64(b: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result ?? "").replace(/^data:[^,]+,/, ""));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });
}

/** Builds the wa-send payload once; the phone is added per recipient. */
async function buildPayload(m: Msg): Promise<Record<string, unknown>> {
  if (MEDIA.includes(m.kind) && m.media_path) {
    const url = await mediaUrl(m.media_path);
    if (!url) throw new Error("could not open the file");
    const res = await fetch(url);
    if (!res.ok) throw new Error("could not open the file");
    const blob = await res.blob();
    const mime = (m.media_mime || blob.type || "application/octet-stream").split(";")[0];
    const ext = mime.split("/")[1]?.replace(/[^a-z0-9]/gi, "") || "bin";
    return {
      action: "media", base64: await blobToBase64(blob), mime,
      filename: m.media_name || `${m.kind}.${ext}`, caption: m.body ?? "",
    };
  }
  return { action: "text", text: (m.body ?? "").trim() };
}

export default function ForwardSheet({ msg, chats, fromPhone, phone, onClose, flash }: {
  msg: Msg; chats: Chat[]; fromPhone: string; phone: boolean; onClose: () => void; flash: (t: string) => void;
}) {
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    const digits = s.replace(/\D/g, "");
    return chats
      .filter((c) => c.phone !== fromPhone && !c.archived)
      .filter((c) => !s || displayName(c).toLowerCase().includes(s) || (c.order_name ?? "").toLowerCase().includes(s)
        || (digits.length >= 3 && (c.phone.includes(digits) || ("0" + c.phone.slice(2)).includes(digits))))
      .sort((a, b) => Number(windowOpen(b)) - Number(windowOpen(a)) || (b.last_at ?? "").localeCompare(a.last_at ?? ""))
      .slice(0, 200);
  }, [chats, q, fromPhone]);

  const toggle = (p: string) => setPicked((l) => (l.includes(p) ? l.filter((x) => x !== p) : l.length >= MAX ? l : [...l, p]));

  const send = async () => {
    if (!picked.length || busy) return;
    setBusy(true);
    let payload: Record<string, unknown>;
    try { payload = await buildPayload(msg); } catch (e) {
      setBusy(false); flash((e as Error).message || "Could not forward"); return;
    }
    let ok = 0; const failed: string[] = [];
    for (const p of picked) {
      const r = await waSend({ ...payload, phone: p });
      if (r.ok) ok++;
      else {
        const c = chats.find((x) => x.phone === p);
        failed.push(`${c ? displayName(c) : p}${r.error === "window_closed" ? " (24h window closed)" : ""}`);
      }
    }
    setBusy(false);
    if (!failed.length) { flash(ok === 1 ? "Forwarded" : `Forwarded to ${ok} chats`); onClose(); }
    else flash(`${ok ? `Forwarded to ${ok}. ` : ""}Not sent: ${failed.join(", ")}`);
  };

  return (
    <Drawer phone={phone} title="Forward message to" onClose={onClose}>
      <div className="flex min-h-full flex-col">
        <div className="sticky top-0 z-10 wa-panel px-3 py-2">
          <div className="wa-panel-2 flex items-center gap-3 rounded-lg px-3">
            <Search size={16} className="wa-sub" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, number or order" autoFocus={!phone}
              className="w-full bg-transparent py-2 text-[14px] outline-none placeholder:text-[var(--wa-sub)]" />
          </div>
          <div className="mt-1.5 px-1 text-[12px] wa-sub">
            Pick up to {MAX}. Chats outside the 24-hour window can&apos;t receive a forward (WhatsApp rule).
          </div>
        </div>

        <div className="flex-1">
          {list.map((c) => {
            const open = windowOpen(c);
            const on = picked.includes(c.phone);
            const st = c.store_code ? STORE[c.store_code] : null;
            return (
              <button key={c.phone} type="button" disabled={!open || (!on && picked.length >= MAX)} onClick={() => toggle(c.phone)}
                className={`wa-row flex w-full items-center gap-3 px-4 py-2.5 text-left ${open ? "" : "opacity-45"}`}>
                <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] border-2 ${on ? "border-[#00a884] bg-[#00a884] text-white" : "border-current wa-sub"}`}>
                  {on && <Check size={13} strokeWidth={3} />}
                </span>
                <Avatar chat={c} size={40} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15.5px]">{displayName(c)}</span>
                  <span className="block truncate text-[12.5px] wa-sub">{open ? (c.order_name ?? c.last_text ?? "") : "24h window closed"}</span>
                </span>
                {st && <span className={`shrink-0 rounded px-1.5 text-[10.5px] font-semibold ${st.tone}`}>{st.short}</span>}
              </button>
            );
          })}
          {!list.length && <div className="py-10 text-center text-[13px] wa-sub">No chats found.</div>}
        </div>

        {picked.length > 0 && (
          <div className="sticky bottom-0 wa-panel-2 flex items-center gap-3 px-4 py-3">
            <span className="min-w-0 flex-1 truncate text-[13.5px]">
              {picked.map((p) => { const c = chats.find((x) => x.phone === p); return c ? displayName(c) : p; }).join(", ")}
            </span>
            <button type="button" onClick={send} disabled={busy} aria-label="Send"
              className="wa-press flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#00a884] text-white disabled:opacity-60">
              {busy ? <Loader2 size={20} className="animate-spin" /> : <Send size={20} />}
            </button>
          </div>
        )}
      </div>
    </Drawer>
  );
}
