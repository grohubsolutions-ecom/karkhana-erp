"use client";

/* The customer behind a chat: every order on that number (LM / TS / TRZ),
   newest first, with its parcel and courier status — so "where is my parcel"
   is answered without leaving WhatsApp. */

import { useEffect, useState } from "react";
import { X, Package, Truck, Loader2, Copy, Phone, Check, FileText, Link2, Download, Play } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { type Chat, Avatar, STORE, displayName, prettyPhone, copyText, mediaUrl, downloadMedia } from "./waShared";

export type CustOrder = {
  order_number: string; store_code: string; customer_name: string | null; city: string | null; address: string | null;
  amount: number | null; product: string | null; created_at: string; fulfillment_status: string | null;
  cancelled: boolean; archived: boolean; tags: string[] | null;
  tracking_id: string | null; courier: string | null; delivery_status: string | null;
};

/* One small copy button: shows a tick for a moment so the person knows it
   worked (the old one gave no sign, and on some phones did nothing). */
function CopyBtn({ text, label }: { text: string; label: string }) {
  const [ok, setOk] = useState<boolean | null>(null);
  return (
    <button type="button" aria-label={`Copy ${label}`} title={`Copy ${label}`}
      onClick={async (e) => { e.stopPropagation(); const r = await copyText(text); setOk(r); setTimeout(() => setOk(null), 1200); }}
      className={`wa-nano wa-press inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${ok ? "text-[#008069] dark:text-[#06cf9c]" : "wa-sub"} hover:bg-black/5 dark:hover:bg-white/10`}>
      {ok ? <Check size={12} /> : <Copy size={12} />}
    </button>
  );
}

/* ── MEDIA, LINKS AND DOCS (30 Nov 2026) ──────────────────────────────────
   Everything shared in this chat, both ways, as WhatsApp's contact page
   shows it: photos and videos as a grid, documents and links as lists. */
type Shared = { id: number; kind: string; body: string | null; media_path: string | null; media_name: string | null; at: string };

function Thumb({ s }: { s: Shared }) {
  const [u, setU] = useState<string | null>(null);
  useEffect(() => { let live = true; if (s.media_path) mediaUrl(s.media_path).then((x) => { if (live) setU(x); }); return () => { live = false; }; }, [s.media_path]);
  return (
    <a href={u ?? undefined} target="_blank" rel="noreferrer" className="relative block aspect-square overflow-hidden rounded-md bg-black/5 dark:bg-white/5">
      {u && s.kind === "image" && /* eslint-disable-next-line @next/next/no-img-element */ <img src={u} alt="" loading="lazy" className="h-full w-full object-cover" />}
      {s.kind === "video" && <span className="absolute inset-0 flex items-center justify-center text-white"><span className="rounded-full bg-black/45 p-2"><Play size={16} /></span></span>}
    </a>
  );
}

function SharedMedia({ phone }: { phone: string }) {
  const [rows, setRows] = useState<Shared[] | null>(null);
  const [tab, setTab] = useState<"media" | "docs" | "links">("media");
  useEffect(() => {
    let live = true;
    supabase?.from("online_wa_messages").select("id,kind,body,media_path,media_name,at").eq("phone", phone)
      .is("hidden_at", null).or("media_path.not.is.null,body.ilike.%http%").order("at", { ascending: false }).limit(150)
      .then(({ data }) => { if (live) setRows((data ?? []) as Shared[]); });
    return () => { live = false; };
  }, [phone]);
  const media = (rows ?? []).filter((r) => r.media_path && (r.kind === "image" || r.kind === "video"));
  const docs = (rows ?? []).filter((r) => r.media_path && r.kind === "document");
  const links = (rows ?? []).flatMap((r) => (r.body?.match(/https?:\/\/[^\s]+/g) ?? []).map((u) => ({ u, at: r.at })));
  const count = { media: media.length, docs: docs.length, links: links.length };
  return (
    <div className="border-t-[10px] border-[var(--wa-panel-2)] px-4 py-3">
      <div className="mb-2 text-[14px] wa-sub">Media, links and docs</div>
      <div className="mb-3 flex gap-1">
        {(["media", "docs", "links"] as const).map((k) => (
          <button key={k} type="button" onClick={() => setTab(k)}
            className={`wa-nano wa-press rounded-full px-3 py-1 text-[12.5px] ${tab === k ? "wa-dock-on" : "wa-panel-2 wa-sub"}`}>
            {k === "media" ? "Media" : k === "docs" ? "Docs" : "Links"} {count[k] ? count[k] : ""}
          </button>
        ))}
      </div>
      {!rows && <div className="flex justify-center py-4"><Loader2 size={18} className="animate-spin wa-sub" /></div>}
      {rows && tab === "media" && (media.length
        ? <div className="grid grid-cols-3 gap-1">{media.slice(0, 60).map((r) => <Thumb key={r.id} s={r} />)}</div>
        : <div className="py-3 text-[13px] wa-sub">No photos or videos yet.</div>)}
      {rows && tab === "docs" && (docs.length
        ? <div className="flex flex-col gap-1">{docs.map((r) => (
            <button key={r.id} type="button" onClick={() => r.media_path && downloadMedia(r.media_path, r.media_name)}
              className="flex items-center gap-2.5 rounded-lg p-2 text-left hover:bg-[var(--wa-hover)]">
              <FileText size={22} className="shrink-0 text-[#e2574c]" />
              <span className="min-w-0 flex-1 truncate text-[13.5px]">{r.media_name ?? "Document"}</span>
              <Download size={15} className="wa-sub" />
            </button>))}</div>
        : <div className="py-3 text-[13px] wa-sub">No documents yet.</div>)}
      {rows && tab === "links" && (links.length
        ? <div className="flex flex-col gap-1">{links.map((l, i) => (
            <a key={i} href={l.u} target="_blank" rel="noreferrer" className="flex items-center gap-2.5 rounded-lg p-2 text-[13px] text-[#027eb5] hover:bg-[var(--wa-hover)] dark:text-[#53bdeb]">
              <Link2 size={16} className="shrink-0" /><span className="min-w-0 flex-1 truncate">{l.u}</span>
            </a>))}</div>
        : <div className="py-3 text-[13px] wa-sub">No links yet.</div>)}
    </div>
  );
}

const rs = (v: number | null) => (v == null ? "—" : "Rs " + Math.round(v).toLocaleString("en-PK"));

function state(o: CustOrder) {
  if (o.cancelled) return { t: "Cancelled", c: "bg-[#ea0038]/12 text-[#c2002e] dark:text-[#ff6b8b]" };
  if (o.delivery_status) {
    const d = o.delivery_status.toLowerCase();
    const tone = d.includes("deliver") && !d.includes("un") ? "bg-[#00a884]/12 text-[#008069] dark:text-[#06cf9c]"
      : d.includes("return") ? "bg-[#ea0038]/12 text-[#c2002e] dark:text-[#ff6b8b]" : "bg-[#53bdeb]/15 text-[#027eb5] dark:text-[#53bdeb]";
    return { t: o.delivery_status, c: tone };
  }
  if (o.archived) return { t: "Archived", c: "bg-black/5 wa-sub dark:bg-white/10" };
  if (o.fulfillment_status?.toLowerCase() === "fulfilled") return { t: "Fulfilled", c: "bg-[#53bdeb]/15 text-[#027eb5] dark:text-[#53bdeb]" };
  return { t: "Unfulfilled", c: "bg-[#f59e0b]/15 text-[#a16207] dark:text-[#fbbf24]" };
}

export default function CustomerPanel({ chat, onClose, onOrders }: {
  chat: Chat; onClose: () => void; onOrders?: (o: CustOrder[]) => void;
}) {
  const [orders, setOrders] = useState<CustOrder[] | null>(null);

  useEffect(() => {
    let live = true;
    setOrders(null);
    supabase?.rpc("hub_wa_customer", { p_phone: chat.phone }).then(({ data }) => {
      if (!live) return;
      const list = ((data as { orders?: CustOrder[] } | null)?.orders ?? []) as CustOrder[];
      setOrders(list);
      onOrders?.(list);
    });
    return () => { live = false; };
  }, [chat.phone, onOrders]);

  const delivered = orders?.filter((o) => (o.delivery_status ?? "").toLowerCase().startsWith("deliver")).length ?? 0;
  const returned = orders?.filter((o) => (o.delivery_status ?? "").toLowerCase().includes("return")).length ?? 0;

  return (
    <aside className="wa-slide wa-panel flex h-full w-full flex-col border-l wa-line">
      <div className="wa-panel-2 flex h-[59px] shrink-0 items-center gap-4 px-4">
        <button type="button" onClick={onClose} className="wa-press rounded-full p-1.5 hover:bg-black/5 dark:hover:bg-white/10" aria-label="Close">
          <X size={20} />
        </button>
        <span className="text-[16px]">Customer info</span>
      </div>
      <div className="wa-scroll min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-col items-center gap-1 px-6 py-6">
          <Avatar chat={chat} size={120} />
          <div className="mt-3 text-center text-[20px]">{displayName(chat)}</div>
          <div className="flex items-center gap-2 text-[15px] wa-sub">
            {prettyPhone(chat.phone)}
            <CopyBtn text={"0" + chat.phone.slice(2)} label="number" />
            <a href={`tel:+${chat.phone}`} className="wa-press rounded p-1 hover:bg-black/5 dark:hover:bg-white/10" aria-label="Call"><Phone size={13} /></a>
          </div>
          {orders && orders.length > 0 && (
            <div className="mt-3 grid w-full grid-cols-3 gap-2 text-center">
              <div className="wa-panel-2 rounded-lg py-2"><div className="text-[17px] font-semibold">{orders.length}</div><div className="text-[11px] wa-sub">Orders</div></div>
              <div className="wa-panel-2 rounded-lg py-2"><div className="text-[17px] font-semibold text-[#008069] dark:text-[#06cf9c]">{delivered}</div><div className="text-[11px] wa-sub">Delivered</div></div>
              <div className="wa-panel-2 rounded-lg py-2"><div className="text-[17px] font-semibold text-[#c2002e] dark:text-[#ff6b8b]">{returned}</div><div className="text-[11px] wa-sub">Returned</div></div>
            </div>
          )}
        </div>
        <SharedMedia phone={chat.phone} />
        <div className="border-t-[10px] border-[var(--wa-panel-2)] px-4 py-3">
          <div className="mb-2 text-[14px] wa-sub">Orders on this number</div>
          {!orders && <div className="flex justify-center py-6"><Loader2 className="animate-spin wa-sub" /></div>}
          {orders && orders.length === 0 && <div className="py-4 text-[13px] wa-sub">No Shopify order found for this number.</div>}
          <div className="flex flex-col gap-2">
            {orders?.map((o, i) => {
              const s = state(o);
              return (
                <div key={o.store_code + o.order_number} className="wa-up rounded-xl border wa-line p-3" style={{ animationDelay: `${i * 30}ms` }}>
                  <div className="flex items-center gap-2">
                    <Package size={15} className="wa-sub" />
                    <span className="font-medium">{o.order_number}</span>
                    <CopyBtn text={o.order_number} label="order number" />
                    <span className={`rounded px-1.5 text-[10.5px] font-semibold ${STORE[o.store_code]?.tone ?? ""}`}>{STORE[o.store_code]?.short ?? o.store_code}</span>
                    <span className="ml-auto text-[13px] font-medium">{rs(o.amount)}</span>
                  </div>
                  {o.product && <div className="mt-1 line-clamp-2 text-[12.5px] wa-sub">{o.product}</div>}
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11.5px]">
                    <span className={`rounded-full px-2 py-0.5 font-medium ${s.c}`}>{s.t}</span>
                    {o.courier && <span className="flex items-center gap-1 wa-sub"><Truck size={12} />{o.courier}{o.tracking_id ? ` · ${o.tracking_id}` : ""}{o.tracking_id && <CopyBtn text={o.tracking_id} label="tracking ID" />}</span>}
                    <span className="ml-auto wa-sub">{new Date(o.created_at).toLocaleDateString("en-GB", { day: "2-digit", month: "short" })}</span>
                  </div>
                  {o.tags?.some((t) => /\bWA\b/.test(t)) && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {o.tags.filter((t) => /\bWA\b/.test(t)).map((t) => (
                        <span key={t} className="rounded bg-[#00a884]/12 px-1.5 text-[10.5px] font-medium text-[#008069] dark:text-[#06cf9c]">{t}</span>
                      ))}
                    </div>
                  )}
                  {o.address && (
                    <div className="mt-1.5 flex items-start gap-1 text-[11.5px] wa-sub">
                      <span className="min-w-0 flex-1">{[o.address, o.city].filter(Boolean).join(", ")}</span>
                      <CopyBtn text={[o.customer_name, o.address, o.city, "0" + chat.phone.slice(2)].filter(Boolean).join(", ")} label="address" />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </aside>
  );
}
