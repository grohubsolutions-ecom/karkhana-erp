"use client";

/* VOICE NOTES FROM THE INBOX (30 Nov 2026).
 *
 * Press the mic, speak, press send — it arrives on the customer's phone as a
 * WhatsApp voice message.
 *
 * THE FORMAT PROBLEM
 *   WhatsApp accepts voice in Ogg/Opus (also MP4/AAC, MP3, AMR) — not WebM.
 *   Firefox records Ogg/Opus and Safari records MP4, both sent as they are.
 *   Chrome and Edge record only WebM/Opus. The sound inside is already Opus,
 *   so it is not re-encoded: the Opus frames are lifted out of the WebM box
 *   and put into an Ogg box (webmToOgg below). No library, no quality loss,
 *   a few milliseconds of work.
 */

import { useEffect, useRef, useState } from "react";
import { Mic, Send, Trash2, Loader2 } from "lucide-react";

/* ── WebM/Opus → Ogg/Opus ─────────────────────────────────────────────── */

function vint(b: Uint8Array, p: number, keepMarker: boolean): { v: number; n: number; unknown: boolean } {
  const first = b[p];
  let n = 1, mask = 0x80;
  while (n <= 8 && !(first & mask)) { n++; mask >>= 1; }
  if (n > 8) return { v: 0, n: 1, unknown: true };
  let v = keepMarker ? first : first & (mask - 1);
  let allOnes = (first & (mask - 1)) === mask - 1;
  for (let i = 1; i < n; i++) { v = v * 256 + b[p + i]; if (b[p + i] !== 0xff) allOnes = false; }
  return { v, n, unknown: !keepMarker && allOnes };
}

const MASTERS = new Set([0x18538067, 0x1f43b675, 0x1654ae6b, 0xae, 0xa0]); // Segment, Cluster, Tracks, TrackEntry, BlockGroup

function readWebmOpus(buf: Uint8Array): { head: Uint8Array | null; frames: Uint8Array[] } {
  const frames: Uint8Array[] = [];
  let head: Uint8Array | null = null;
  let p = 0;
  while (p < buf.length - 2) {
    const id = vint(buf, p, true); p += id.n;
    if (p >= buf.length) break;
    const size = vint(buf, p, false); p += size.n;
    if (MASTERS.has(id.v)) continue;                       // step inside
    if (size.unknown) break;
    const end = Math.min(p + size.v, buf.length);
    if (id.v === 0x63a2) head = buf.slice(p, end);         // CodecPrivate = OpusHead
    else if (id.v === 0xa3 || id.v === 0xa1) {             // SimpleBlock / Block
      const tr = vint(buf, p, false);
      const flags = buf[p + tr.n + 2];
      if ((flags & 0x06) === 0) frames.push(buf.slice(p + tr.n + 3, end)); // unlaced only (what browsers write)
    }
    p = end;
  }
  return { head, frames };
}

/* samples (at 48 kHz) in one Opus packet, from its TOC byte */
function opusSamples(pkt: Uint8Array): number {
  if (!pkt.length) return 0;
  const toc = pkt[0], cfg = toc >> 3;
  const ms = cfg < 12 ? [10, 20, 40, 60][cfg & 3] : cfg < 16 ? [10, 20][cfg & 1] : [2.5, 5, 10, 20][cfg & 3];
  const c = toc & 3;
  const count = c === 0 ? 1 : c === 3 ? (pkt[1] ?? 0) & 0x3f : 2;
  return Math.round(ms * 48) * count;
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let j = 0; j < 8; j++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    t[i] = r >>> 0;
  }
  return t;
})();

function oggPage(type: number, granule: number, serial: number, seq: number, data: Uint8Array): Uint8Array {
  const lace: number[] = [];
  let n = data.length;
  while (n >= 255) { lace.push(255); n -= 255; }
  lace.push(n);
  const page = new Uint8Array(27 + lace.length + data.length);
  const dv = new DataView(page.buffer);
  page.set([0x4f, 0x67, 0x67, 0x53, 0, type]);             // "OggS", version, header type
  dv.setUint32(6, granule % 0x100000000, true);
  dv.setUint32(10, Math.floor(granule / 0x100000000), true);
  dv.setUint32(14, serial, true);
  dv.setUint32(18, seq, true);
  page[26] = lace.length;
  page.set(lace, 27);
  page.set(data, 27 + lace.length);
  let crc = 0;
  for (let i = 0; i < page.length; i++) crc = ((crc << 8) ^ CRC[((crc >>> 24) ^ page[i]) & 0xff]) >>> 0;
  dv.setUint32(22, crc, true);
  return page;
}

export function webmToOgg(webm: Uint8Array): Blob | null {
  const { head: cp, frames } = readWebmOpus(webm);
  if (!frames.length) return null;
  const enc = new TextEncoder();
  let head = cp && cp.length >= 19 && new TextDecoder().decode(cp.slice(0, 8)) === "OpusHead" ? cp : null;
  if (!head) {
    head = new Uint8Array(19);
    head.set(enc.encode("OpusHead"));
    const dv = new DataView(head.buffer);
    head[8] = 1; head[9] = 1;                              // version, mono
    dv.setUint16(10, 312, true); dv.setUint32(12, 48000, true);
  }
  const vendor = enc.encode("Karkhana");
  const tags = new Uint8Array(8 + 4 + vendor.length + 4);
  tags.set(enc.encode("OpusTags"));
  new DataView(tags.buffer).setUint32(8, vendor.length, true);
  tags.set(vendor, 12);

  const serial = (Math.random() * 0xffffffff) >>> 0;
  const pages: Uint8Array[] = [oggPage(0x02, 0, serial, 0, head), oggPage(0, 0, serial, 1, tags)];
  let granule = 0;
  frames.forEach((f, i) => {
    granule += opusSamples(f);
    pages.push(oggPage(i === frames.length - 1 ? 0x04 : 0, granule, serial, i + 2, f));
  });
  return new Blob(pages as BlobPart[], { type: "audio/ogg" });
}

/* ── the recorder ─────────────────────────────────────────────────────── */

function pickType(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  for (const t of ["audio/ogg;codecs=opus", "audio/webm;codecs=opus", "audio/mp4"]) {
    try { if (MediaRecorder.isTypeSupported(t)) return t; } catch { /* old browser */ }
  }
  return null;
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export default function VoiceRecorder({ onSend, onActive, onError }: {
  onSend: (f: File) => void;
  onActive: (on: boolean) => void;
  onError: (msg: string) => void;
}) {
  const [state, setState] = useState<"idle" | "rec" | "busy">("idle");
  const [secs, setSecs] = useState(0);
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const send = useRef(false);
  const stream = useRef<MediaStream | null>(null);

  useEffect(() => {
    if (state !== "rec") return;
    const t = setInterval(() => setSecs((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [state]);
  useEffect(() => () => { stream.current?.getTracks().forEach((t) => t.stop()); }, []);

  const stopTracks = () => { stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null; };

  async function start() {
    const type = pickType();
    if (!type || !navigator.mediaDevices?.getUserMedia) { onError("This browser cannot record voice. Use Chrome, Edge, Firefox or Safari."); return; }
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    } catch {
      onError("Microphone blocked — allow the microphone for this site in the browser's settings.");
      return;
    }
    chunks.current = []; send.current = false; setSecs(0);
    const r = new MediaRecorder(stream.current, { mimeType: type, audioBitsPerSecond: 32000 });
    r.ondataavailable = (e) => { if (e.data.size) chunks.current.push(e.data); };
    r.onstop = async () => {
      stopTracks();
      if (!send.current) { setState("idle"); onActive(false); return; }
      setState("busy");
      try {
        const raw = new Blob(chunks.current, { type });
        const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
        let file: File;
        if (type.startsWith("audio/webm")) {
          const ogg = webmToOgg(new Uint8Array(await raw.arrayBuffer()));
          if (!ogg) throw new Error("empty");
          file = new File([ogg], `voice-${stamp}.ogg`, { type: "audio/ogg" });
        } else if (type.startsWith("audio/ogg")) {
          file = new File([raw], `voice-${stamp}.ogg`, { type: "audio/ogg" });
        } else {
          file = new File([raw], `voice-${stamp}.m4a`, { type: "audio/mp4" });
        }
        onSend(file);
      } catch {
        onError("The recording could not be prepared — try again.");
      }
      setState("idle"); onActive(false);
    };
    rec.current = r;
    r.start(250);
    setState("rec"); onActive(true);
  }

  function finish(andSend: boolean) {
    if (andSend && secs < 1) andSend = false;              // a tap, not a message
    send.current = andSend;
    if (rec.current && rec.current.state !== "inactive") rec.current.stop();
    else { stopTracks(); setState("idle"); onActive(false); }
  }

  if (state === "idle") {
    return (
      <button type="button" onClick={start} aria-label="Record voice message" title="Record voice message"
        className="wa-press wa-bg-green mb-[1px] flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full text-white">
        <Mic size={20} />
      </button>
    );
  }

  return (
    <div className="wa-up flex min-w-0 flex-1 items-center gap-2" role="status" aria-live="polite">
      <button type="button" onClick={() => finish(false)} disabled={state === "busy"} aria-label="Discard recording"
        className="wa-press flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full text-[#ea0038] hover:bg-black/5 dark:hover:bg-white/10">
        <Trash2 size={20} />
      </button>
      <div className="wa-input flex h-[42px] min-w-0 flex-1 items-center gap-3 rounded-full px-4">
        <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-[#ea0038]" />
        <span className="text-[15px] tabular-nums">{mmss(secs)}</span>
        <span className="wa-voice-bars flex h-5 flex-1 items-center gap-[3px] overflow-hidden" aria-hidden>
          {Array.from({ length: 28 }).map((_, i) => <i key={i} style={{ animationDelay: `${(i % 7) * 90}ms` }} />)}
        </span>
        <span className="hidden text-[12px] wa-sub sm:inline">{state === "busy" ? "Preparing…" : "Recording"}</span>
      </div>
      <button type="button" onClick={() => finish(true)} disabled={state === "busy"} aria-label="Send voice message"
        className="wa-press wa-bg-green flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full text-white">
        {state === "busy" ? <Loader2 size={18} className="animate-spin" /> : <Send size={19} className="translate-x-[1px]" />}
      </button>
    </div>
  );
}
