"use client";

/* THE ATTACH MENU (30 Nov 2026) — WhatsApp's own paperclip sheet:
 *
 *   Document · Photos & videos · Camera · Location · Current location
 *   Contact · Ask location · Buttons · Link
 *
 * The first three hand a file to the composer (it previews it and takes a
 * caption). The rest are small forms that send straight away through
 * wa-send, the same as everything else — the Meta token never reaches the
 * browser. Everything here is something Meta's WhatsApp Business API lets a
 * business send; polls, stories and "view once" are not, so they are not here.
 *
 * 15 Dec 2026: "Current location" — one tile that reads this device's GPS
 * straight away and opens the pin ready to send. It never sends by itself:
 * the sender sees the pin, how accurate it is and a map link first, because a
 * laptop without GPS can be a long way off and a phone may be at home.
 */

import { useState } from "react";
import { FileText, Image as ImageIcon, Camera, MapPin, UserRound, Navigation, ListChecks, Link2, X, Loader2, Send, LocateFixed } from "lucide-react";
import { type Chat, type Msg, waSend } from "./waShared";

type Kind = "location" | "contact" | "ask" | "buttons" | "link";

const TILES: { k: "doc" | "media" | "camera" | "here" | Kind; label: string; Icon: typeof FileText; tone: string }[] = [
  { k: "doc", label: "Document", Icon: FileText, tone: "#7f66ff" },
  { k: "media", label: "Photos & videos", Icon: ImageIcon, tone: "#007bfc" },
  { k: "camera", label: "Camera", Icon: Camera, tone: "#ff2e74" },
  { k: "location", label: "Location", Icon: MapPin, tone: "#1fa855" },
  { k: "here", label: "Current location", Icon: LocateFixed, tone: "#12b76a" },
  { k: "contact", label: "Contact", Icon: UserRound, tone: "#009de2" },
  { k: "ask", label: "Ask location", Icon: Navigation, tone: "#ffbc38" },
  { k: "buttons", label: "Buttons", Icon: ListChecks, tone: "#02a698" },
  { k: "link", label: "Link button", Icon: Link2, tone: "#5157ae" },
];

const field = "w-full rounded-lg border wa-line bg-transparent px-3 py-2 text-[14px] outline-none focus:border-[var(--wa-green)]";

export default function AttachSheet({ chat, onPick, onSent, onClose, onError }: {
  chat: Chat;
  /** doc / media / camera: the composer opens the right file picker */
  onPick: (which: "doc" | "media" | "camera") => void;
  onSent: (m: Msg) => void;
  onClose: () => void;
  onError: (e: string) => void;
}) {
  const [form, setForm] = useState<Kind | null>(null);
  const [busy, setBusy] = useState(false);
  const [v, setV] = useState<Record<string, string>>({});
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setV((o) => ({ ...o, [k]: e.target.value }));

  async function go(payload: Record<string, unknown>) {
    setBusy(true);
    const r = await waSend<{ message: Msg }>({ phone: chat.phone, ...payload });
    setBusy(false);
    if (r.ok && r.message) { onSent(r.message); onClose(); return; }
    onError(r.error === "window_closed" ? "24-hour window closed — send a template first"
      : r.error === "unknown action" ? "This needs the updated wa-send function on the server"
      : r.error ?? "Not sent");
  }

  function here() {
    if (!navigator.geolocation) { onError("This browser cannot read your location"); return; }
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      (p) => { setBusy(false); setV((o) => ({ ...o, pin: "", lat: p.coords.latitude.toFixed(6), lng: p.coords.longitude.toFixed(6), acc: String(Math.round(p.coords.accuracy)) })); },
      () => { setBusy(false); onError("Location blocked — allow it for this site, or type the coordinates"); },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    );
  }

  const submit = () => {
    if (form === "location") {
      /* Paste a Google Maps link or "31.52, 74.35" into one box — easier than two. */
      const m = (v.pin ?? "").match(/(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/);
      const lat = v.lat || m?.[1], lng = v.lng || m?.[2];
      if (!lat || !lng) { onError("No location yet — allow location for this site, or paste the coordinates"); return; }
      return go({ action: "location", latitude: Number(lat), longitude: Number(lng), name: v.name, address: v.address });
    }
    if (form === "contact") return go({ action: "contact", name: v.cname, number: v.cnum, org: v.org });
    if (form === "ask") return go({ action: "location_request", text: v.ask });
    if (form === "buttons") return go({ action: "buttons", text: v.q, buttons: [v.b1, v.b2, v.b3].filter(Boolean), footer: v.foot });
    if (form === "link") return go({ action: "link", text: v.lt, label: v.ll, url: v.lu, footer: v.foot });
  };

  return (
    <>
      <div className="fixed inset-0 z-30" onClick={onClose} />
      <div className="wa-up wa-panel absolute bottom-full left-2 right-2 z-40 mb-2 overflow-hidden rounded-2xl shadow-2xl ring-1 ring-black/5 md:left-3 md:right-auto md:w-[380px]">
        {!form ? (
          <div className="grid grid-cols-4 gap-y-3 p-4">
            {TILES.map(({ k, label, Icon, tone }, i) => (
              <button key={k} type="button" style={{ animationDelay: `${i * 18}ms` }}
                onClick={() => { if (k === "doc" || k === "media" || k === "camera") { onPick(k); onClose(); } else if (k === "here") { setV({}); setForm("location"); here(); } else { setV(k === "ask" ? { ask: "Please share your location so the rider can find you." } : {}); setForm(k); } }}
                className="wa-pop wa-press flex flex-col items-center gap-1.5 rounded-xl p-1 text-center">
                <span className="flex h-[52px] w-[52px] items-center justify-center rounded-full text-white shadow-sm" style={{ background: tone }}>
                  <Icon size={22} />
                </span>
                <span className="text-[11.5px] leading-tight wa-sub">{label}</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="space-y-2.5 p-4">
            <div className="flex items-center justify-between">
              <span className="text-[15px] font-semibold">
                {form === "location" ? "Send a location" : form === "contact" ? "Send a contact" : form === "ask" ? "Ask for their location"
                  : form === "buttons" ? "Question with buttons" : "Message with a link button"}
              </span>
              <button type="button" onClick={() => setForm(null)} aria-label="Back" className="wa-press rounded-full p-1"><X size={18} className="wa-sub" /></button>
            </div>

            {form === "location" && (<>
              <button type="button" onClick={here} className="wa-press flex w-full items-center gap-2 rounded-lg bg-[#1fa855]/10 px-3 py-2 text-[13.5px] font-medium text-[#008069] dark:text-[#06cf9c]">
                {busy && !v.lat ? <Loader2 size={16} className="animate-spin" /> : <LocateFixed size={16} />} {busy && !v.lat ? "Finding where you are…" : v.lat ? "Refresh my location" : "Use where I am now"}
              </button>
              {v.lat
                ? (<>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] wa-sub">
                    <span>Pin: {v.lat}, {v.lng}{v.acc ? ` · within about ${v.acc} m` : ""}</span>
                    <a href={`https://maps.google.com/?q=${v.lat},${v.lng}`} target="_blank" rel="noreferrer" className="font-medium text-[#008069] hover:underline dark:text-[#06cf9c]">Check on map</a>
                    <button type="button" onClick={() => setV((o) => ({ ...o, lat: "", lng: "", acc: "" }))} className="font-medium text-[#008069] hover:underline dark:text-[#06cf9c]">Change</button>
                  </div>
                  {Number(v.acc) > 300 && (
                    <p className="rounded-lg bg-[#ffbc38]/15 px-3 py-2 text-[12px] text-[#9a6700] dark:text-[#ffd479]">
                      This device only knows roughly where it is. Check the pin on the map before sending, or use a phone.
                    </p>
                  )}
                </>)
                : <input className={field} placeholder="or paste a Google Maps link / 31.5204, 74.3587" value={v.pin ?? ""} onChange={set("pin")} />}
              <input className={field} placeholder="Name (e.g. TopShop Gulberg)" value={v.name ?? ""} onChange={set("name")} />
              <input className={field} placeholder="Address (optional)" value={v.address ?? ""} onChange={set("address")} />
            </>)}

            {form === "contact" && (<>
              <input className={field} placeholder="Name" value={v.cname ?? ""} onChange={set("cname")} />
              <input className={field} placeholder="Number, e.g. 0300 1234567" inputMode="tel" value={v.cnum ?? ""} onChange={set("cnum")} />
              <input className={field} placeholder="Company (optional)" value={v.org ?? ""} onChange={set("org")} />
            </>)}

            {form === "ask" && (
              <textarea className={field} rows={3} value={v.ask ?? ""} onChange={set("ask")} />
            )}

            {form === "buttons" && (<>
              <textarea className={field} rows={2} placeholder="Question, e.g. Which size do you want?" value={v.q ?? ""} onChange={set("q")} />
              {(["b1", "b2", "b3"] as const).map((k, i) => (
                <input key={k} className={field} maxLength={20} placeholder={`Button ${i + 1}${i ? " (optional)" : ""} — max 20 letters`} value={v[k] ?? ""} onChange={set(k)} />
              ))}
              <input className={field} maxLength={60} placeholder="Small footer text (optional)" value={v.foot ?? ""} onChange={set("foot")} />
              <p className="text-[11.5px] wa-sub">Their tap comes back into this chat as their answer.</p>
            </>)}

            {form === "link" && (<>
              <textarea className={field} rows={2} placeholder="Message, e.g. See the full size chart" value={v.lt ?? ""} onChange={set("lt")} />
              <input className={field} maxLength={20} placeholder="Button name, e.g. Size chart" value={v.ll ?? ""} onChange={set("ll")} />
              <input className={field} placeholder="https://…" inputMode="url" value={v.lu ?? ""} onChange={set("lu")} />
            </>)}

            <button type="button" disabled={busy} onClick={submit}
              className="wa-press wa-bg-green flex h-10 w-full items-center justify-center gap-2 rounded-full text-[14px] font-medium text-white disabled:opacity-60">
              {busy ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />} Send
            </button>
          </div>
        )}
      </div>
    </>
  );
}
