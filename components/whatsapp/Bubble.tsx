"use client";

/* One message bubble in the WhatsApp inbox (H330): text, template with its
   buttons, picture, voice note, video, document, location, the quoted message
   it answers, its reaction, its time and its ticks. */

import { memo, useEffect, useState } from "react";
import { FileText, MapPin, Reply, Forward, Copy, Download, Bot, AlertCircle, Loader2, X, Trash2, Phone } from "lucide-react";
import { type Msg, Ticks, bubbleTime, mediaUrl, RichText, copyText, downloadMedia } from "./waShared";

function useMedia(path: string | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (path) mediaUrl(path).then((u) => { if (live) setUrl(u); });
    return () => { live = false; };
  }, [path]);
  return url;
}

function Media({ m }: { m: Msg }) {
  const url = useMedia(m.media_path);
  const [big, setBig] = useState(false);
  /* 15 Dec 2026: Esc closes the open photo and stops there. It used to carry
     on to the inbox's own Esc, which closed the whole chat as well. */
  useEffect(() => {
    if (!big) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); setBig(false); } };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [big]);
  if (!m.media_path) {
    return <div className="flex items-center gap-2 px-1 py-2 text-[13px] wa-sub"><AlertCircle size={15} /> {m.kind === "audio" ? "Voice message" : "Media"} not available</div>;
  }
  if (!url) return <div className="flex h-40 w-60 items-center justify-center rounded-md bg-black/5 dark:bg-white/5"><Loader2 size={20} className="animate-spin wa-sub" /></div>;

  if (m.kind === "image" || m.kind === "sticker") {
    const save = (e: React.MouseEvent) => { e.stopPropagation(); if (m.media_path) downloadMedia(m.media_path, m.media_name ?? "photo.jpg"); };
    return (
      <>
        <div className="relative">
          <button type="button" onClick={(e) => { e.stopPropagation(); setBig(true); }} className="block overflow-hidden rounded-md" aria-label="Open photo">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt={m.body ?? "Photo"} loading="lazy"
              className={m.kind === "sticker" ? "h-32 w-32 object-contain" : "max-h-80 w-full min-w-[200px] max-w-[330px] object-cover"} />
          </button>
          {/* Save straight from the chat — no need to open the photo first. */}
          {m.kind === "image" && (
            <button type="button" onClick={save} aria-label="Download photo" title="Download"
              className="wa-nano wa-press absolute left-1.5 top-1.5 flex h-8 w-8 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-sm hover:bg-black/60">
              <Download size={15} />
            </button>
          )}
        </div>
        {big && (
          /* The viewer: pinch-zoom works on the picture only (the page itself
             does not zoom), tap the dark area or X to close, and a real
             Download button that saves instead of opening the picture again. */
          <div className="wa-fade fixed inset-0 z-[90] flex items-center justify-center bg-black/90 p-4" onClick={() => setBig(false)}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt="" onClick={(e) => e.stopPropagation()} style={{ touchAction: "pinch-zoom" }}
              className="max-h-full max-w-full select-none rounded-md object-contain" />
            <div className="absolute right-3 top-[calc(12px+env(safe-area-inset-top))] flex gap-2">
              <button type="button" onClick={save} aria-label="Download"
                className="wa-nano flex h-10 items-center gap-1.5 rounded-full bg-white/15 px-3.5 text-[13px] font-medium text-white backdrop-blur hover:bg-white/25">
                <Download size={16} /> Download
              </button>
              <button type="button" onClick={(e) => { e.stopPropagation(); setBig(false); }} aria-label="Close"
                className="wa-nano flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur hover:bg-white/25">
                <X size={18} />
              </button>
            </div>
          </div>
        )}
      </>
    );
  }
  if (m.kind === "audio") return <audio controls preload="metadata" src={url} className="h-10 w-[260px] max-w-full" />;
  if (m.kind === "video") return <video controls preload="metadata" src={url} className="max-h-80 w-full max-w-[330px] rounded-md bg-black" />;
  return (
    <div className="flex min-w-[220px] items-center gap-2 rounded-md bg-black/[0.04] p-2 dark:bg-white/[0.06]">
      <a href={url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}
        className="flex min-w-0 flex-1 items-center gap-3 rounded p-1 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]">
        <FileText size={30} className="shrink-0 text-[#e2574c]" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px]">{m.media_name ?? "Document"}</div>
          <div className="text-[11px] uppercase wa-sub">{(m.media_name?.split(".").pop() ?? m.media_mime?.split("/").pop() ?? "file").slice(0, 6)}</div>
        </div>
      </a>
      <button type="button" onClick={(e) => { e.stopPropagation(); if (m.media_path) downloadMedia(m.media_path, m.media_name); }}
        aria-label="Download" className="wa-nano wa-press flex h-8 w-8 shrink-0 items-center justify-center rounded-full wa-sub hover:bg-black/[0.06] dark:hover:bg-white/[0.08]">
        <Download size={16} />
      </button>
    </div>
  );
}

type Props = {
  m: Msg;
  tail: boolean;
  quoted?: Msg | null;
  reaction?: string | null;
  onReply?: (m: Msg) => void;
  onJump?: (waId: string) => void;
  /** 15 Dec 2026: send this message on to another chat */
  onForward?: (m: Msg) => void;
  /** H334: delete for us (hidden from the inbox) */
  onDelete?: (m: Msg) => void;
  /** 30 Nov 2026: emoji reaction on a customer's message ("" removes it) */
  onReact?: (m: Msg, emoji: string) => void;
};

const REACT = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

function BubbleInner({ m, tail, quoted, reaction, onReply, onJump, onForward, onDelete, onReact }: Props) {
  const out = m.dir === "out";
  const status = m.pending ? "pending" : m.status;
  const media = ["image", "sticker", "audio", "video", "document"].includes(m.kind);
  const text = m.body ?? "";
  /* "Copied" / "Saving…" for a moment after a press. */
  const [note, setNote] = useState<string | null>(null);
  /* Phones have no hover, so the Reply / Copy / Download buttons were never
     reachable there. A tap on the message shows them; a second tap (or 4 s)
     hides them. A computer still gets them on hover as well. */
  const [acts, setActs] = useState(false);
  useEffect(() => { if (!acts) return; const t = setTimeout(() => setActs(false), 4000); return () => clearTimeout(t); }, [acts]);
  const say = (t: string) => { setNote(t); setTimeout(() => setNote((x) => (x === t ? null : x)), 1100); };
  const canSave = media && !!m.media_path;

  return (
    <div className={`group flex ${out ? "justify-end wa-out" : "justify-start wa-in"} ${tail ? "wa-tail mt-[10px]" : "mt-[2px]"} px-[5%] md:px-[7%]`}
      data-wa={m.wa_id ?? undefined}>
      <div className="relative flex max-w-full flex-col items-stretch" style={{ alignItems: out ? "flex-end" : "flex-start" }}>
        <div className={`wa-bubble ${m.pending ? "" : "wa-pop"} ${reaction ? "mb-3" : ""}`}
          onClick={(e) => { if ((e.target as HTMLElement).closest("a,button,audio,video")) return; setActs((v) => !v); }}>
          {/* reply / copy / download — tap on a phone, hover on a computer */}
          <div className={`wa-acts absolute ${acts && onReact && !out && m.wa_id ? "-bottom-4" : "-top-4"} ${out ? "right-1" : "left-1"} z-10 gap-1 ${acts ? "flex" : "hidden md:group-hover:flex"}`}>
            {onReply && m.wa_id && !m.pending && (
              <button type="button" onClick={(e) => { e.stopPropagation(); setActs(false); onReply(m); }} aria-label="Reply" title="Reply"
                className="wa-nano wa-press flex h-7 w-7 items-center justify-center rounded-full">
                <Reply size={13} />
              </button>
            )}
            {onForward && !m.pending && m.id > 0 && m.kind !== "unsupported" && (text || m.media_path) && (
              <button type="button" onClick={(e) => { e.stopPropagation(); setActs(false); onForward(m); }} aria-label="Forward" title="Forward"
                className="wa-nano wa-press flex h-7 w-7 items-center justify-center rounded-full">
                <Forward size={13} />
              </button>
            )}
            {text && (
              <button type="button" aria-label="Copy" title="Copy"
                onClick={async (e) => { e.stopPropagation(); say((await copyText(text)) ? "Copied" : "Could not copy"); setActs(false); }}
                className="wa-nano wa-press flex h-7 w-7 items-center justify-center rounded-full">
                <Copy size={12} />
              </button>
            )}
            {canSave && (
              <button type="button" aria-label="Download" title="Download"
                onClick={async (e) => { e.stopPropagation(); say("Saving…"); const ok = await downloadMedia(m.media_path!, m.media_name); if (!ok) say("Could not download"); setActs(false); }}
                className="wa-nano wa-press flex h-7 w-7 items-center justify-center rounded-full">
                <Download size={12} />
              </button>
            )}
            {onDelete && !m.pending && m.id > 0 && (
              <button type="button" aria-label="Delete" title="Delete for us"
                onClick={(e) => { e.stopPropagation(); setActs(false); onDelete(m); }}
                className="wa-nano wa-press flex h-7 w-7 items-center justify-center rounded-full !text-[#ea0038]">
                <Trash2 size={12} />
              </button>
            )}
          </div>
          {/* the reaction strip, like holding a message on a phone */}
          {acts && onReact && !out && m.wa_id && !m.pending && (
            <div className="wa-acts wa-react absolute -top-[52px] left-0 z-20 flex gap-0.5 rounded-full px-1.5 py-1">
              {REACT.map((e) => (
                <button key={e} type="button" aria-label={`React ${e}`}
                  onClick={(ev) => { ev.stopPropagation(); setActs(false); onReact(m, reaction === e ? "" : e); }}
                  className={`wa-nano wa-press flex h-9 w-9 items-center justify-center rounded-full text-[21px] transition-transform hover:scale-125 ${reaction === e ? "bg-black/10 dark:bg-white/15" : ""}`}>
                  {e}
                </button>
              ))}
            </div>
          )}
          {note && <div className="wa-fade absolute -top-9 left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded-full bg-black/80 px-2.5 py-0.5 text-[11px] text-white">{note}</div>}

          <div className={media && !text ? "p-[3px]" : "px-[7px] pb-[6px] pt-[6px]"}>
            {out && m.sent_by_name && (
              <div className="mb-0.5 flex items-center gap-1 text-[11.5px] font-medium text-[#06cf9c]">
                {m.sent_by_name === "Bot" ? <Bot size={12} /> : null}
                {m.sent_by_name === "Bot" ? "Order bot" : m.sent_by_name}
                {m.template && <span className="font-normal wa-sub">· template</span>}
              </div>
            )}

            {quoted !== undefined && m.reply_to && (
              <button type="button" onClick={() => m.reply_to && onJump?.(m.reply_to)}
                className="mb-1 block w-full overflow-hidden rounded-[5px] border-l-4 border-[#06cf9c] bg-black/[0.05] px-2 py-1 text-left dark:bg-black/20">
                <div className="text-[12px] font-medium text-[#06cf9c]">{quoted ? (quoted.dir === "out" ? "You" : "Customer") : "Message"}</div>
                <div className="line-clamp-2 text-[12.5px] wa-sub">{quoted?.body ?? (quoted ? `[${quoted.kind}]` : "Earlier message")}</div>
              </button>
            )}

            {media && <Media m={m} />}

            {m.kind === "location" && (
              <a href={`https://maps.google.com/?q=${encodeURIComponent((text.split(" · ").pop() ?? text))}`} target="_blank" rel="noreferrer"
                className="mb-1 flex items-center gap-2 rounded-md bg-black/[0.04] p-2 text-[13px] hover:underline dark:bg-white/[0.06]">
                <MapPin size={18} className="text-[#ea0038]" /> Open location
              </a>
            )}

            {/* a contact card: call or copy the number in one tap */}
            {m.kind === "contacts" && (() => {
              const num = (text.match(/\+?\d[\d\s-]{8,}/) ?? [""])[0].replace(/[\s-]/g, "");
              return num ? (
                <div className="mb-1 flex gap-1.5">
                  <a href={`tel:${num}`} onClick={(e) => e.stopPropagation()}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-black/[0.04] py-1.5 text-[12.5px] font-medium text-[#008069] dark:bg-white/[0.06] dark:text-[#06cf9c]">
                    <Phone size={14} /> Call
                  </a>
                  <button type="button" onClick={async (e) => { e.stopPropagation(); say((await copyText(num)) ? "Number copied" : "Could not copy"); }}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-md bg-black/[0.04] py-1.5 text-[12.5px] font-medium text-[#008069] dark:bg-white/[0.06] dark:text-[#06cf9c]">
                    <Copy size={13} /> Copy number
                  </button>
                </div>
              ) : null;
            })()}

            {text && (
              <div className={`whitespace-pre-wrap break-words ${media ? "px-[4px] pt-1" : ""}`}>
                {m.kind === "button" && <span className="mr-1 inline-block rounded bg-[#06cf9c]/15 px-1.5 text-[11px] font-medium text-[#008069] dark:text-[#06cf9c]">Tapped</span>}
                <RichText text={text} />
                {/* room so the time never sits on top of the last word */}
                <span className="inline-block w-[72px]" aria-hidden />
              </div>
            )}

            <div className={`wa-meta flex items-center justify-end gap-1 ${text ? "-mt-[14px] float-right relative" : media ? "absolute bottom-1.5 right-2 rounded-full bg-black/35 px-1.5 text-white" : ""}`}>
              {m.order_name && !out && <span className="mr-1 opacity-80">{m.order_name}</span>}
              <span>{bubbleTime(m.at)}</span>
              {out && <Ticks status={status} />}
            </div>
            <div className="clear-both" />
          </div>
        </div>

        {/* template quick-reply buttons, shown as WhatsApp shows them */}
        {(m.kind === "template" || m.kind === "interactive") && Array.isArray(m.buttons) && m.buttons.length > 0 && (
          <div className="mt-[2px] flex w-full flex-col gap-[2px]" style={{ maxWidth: "min(78%, 560px)", minWidth: "100%" }}>
            {m.buttons.map((b) => (
              <div key={b} className="wa-tplbtn flex items-center justify-center gap-1.5 rounded-[7.5px] py-2 text-[14px]">
                <Reply size={14} className="-scale-x-100" /> {b}
              </div>
            ))}
          </div>
        )}

        {reaction && (
          <div className={`absolute -bottom-0 ${out ? "right-2" : "left-2"} rounded-full border-2 border-[var(--wa-chat-bg)] bg-[var(--wa-panel)] px-1 text-[14px] leading-5 shadow-sm`}>
            {reaction}
          </div>
        )}

        {out && m.status === "failed" && (
          <div className="mt-1 max-w-[320px] text-right text-[11.5px] text-[#ea0038]">Not delivered{m.error ? ` — ${m.error}` : ""}</div>
        )}
      </div>
    </div>
  );
}

export const Bubble = memo(BubbleInner);
