"use client";

/* The panels that slide over the chat list, like WhatsApp's own drawers
   (H332): Profile, Settings and New chat. On a computer they cover the list
   column; on a phone they take the whole screen. */

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft, Moon, Sun, Monitor, Bell, Volume2, Keyboard, Type, Image as ImageIcon, Zap, Plus, Trash2,
  UserPlus, Search, Loader2, Package, ShieldCheck, Pencil, Check, Phone, BadgeCheck, Clock, Info, ChevronRight, UserRound,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { STORE, prettyPhone, waSend } from "./waShared";
import type { WaSettings, WaTheme, WaWall, WaFont, QuickReply } from "./waSettings";
import { DEFAULT_QUICK } from "./waSettings";

/* ── the sliding drawer ─────────────────────────────────────────────────── */
export function Drawer({ phone, title, onClose, children }: {
  phone: boolean; title: string; onClose: () => void; children: React.ReactNode;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", k, true);
    return () => window.removeEventListener("keydown", k, true);
  }, [onClose]);
  const body = (
    <div className={`wa-drawer wa-panel flex flex-col ${phone ? "wa-root fixed inset-0 z-[78]" : "absolute inset-0 z-40"}`} style={phone ? { height: "100dvh" } : undefined}>
      <header className="wa-drawer-head flex shrink-0 items-end gap-6 px-4 pb-3 pt-[calc(12px+env(safe-area-inset-top))] text-white md:h-[108px] md:pt-0">
        <button type="button" onClick={onClose} className="wa-press -ml-1 rounded-full p-1.5" aria-label="Back"><ArrowLeft size={22} /></button>
        <div className="pb-0.5 text-[19px] font-medium">{title}</div>
      </header>
      <div className="wa-scroll min-h-0 flex-1 overflow-y-auto pb-[env(safe-area-inset-bottom)]">{children}</div>
    </div>
  );
  return phone ? createPortal(body, document.body) : body;
}

const Section = ({ title, children }: { title?: string; children: React.ReactNode }) => (
  <div className="wa-panel mb-2 py-1 shadow-[0_1px_2px_rgba(11,20,26,0.06)]">
    {title && <div className="px-5 pb-1 pt-3 text-[13.5px] font-medium wa-green">{title}</div>}
    {children}
  </div>
);

function Toggle({ on, onChange, label, sub, icon: I }: { on: boolean; onChange: (v: boolean) => void; label: string; sub?: string; icon: typeof Bell }) {
  return (
    <button type="button" onClick={() => onChange(!on)} className="wa-row flex w-full items-center gap-5 px-5 py-3 text-left">
      <I size={20} className="shrink-0 wa-sub" />
      <div className="min-w-0 flex-1"><div className="text-[15.5px]">{label}</div>{sub && <div className="text-[13px] wa-sub">{sub}</div>}</div>
      <span className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors ${on ? "bg-[#00a884]" : "bg-black/20 dark:bg-white/20"}`}>
        <span className={`absolute top-[3px] h-4 w-4 rounded-full bg-white shadow transition-transform ${on ? "translate-x-[19px]" : "translate-x-[3px]"}`} />
      </span>
    </button>
  );
}

/* ── PROFILE ────────────────────────────────────────────────────────────── */
type Profile = {
  store: string; phone_id: string | null;
  number?: { display_phone_number?: string; verified_name?: string; quality_rating?: string; name_status?: string; messaging_limit_tier?: string; status?: string; error?: string };
  profile?: { about?: string; description?: string; email?: string; address?: string; websites?: string[]; profile_picture_url?: string; vertical?: string; error?: string };
};

const NAME_STATUS: Record<string, string> = {
  APPROVED: "Name approved", AVAILABLE_WITHOUT_REVIEW: "Name live", PENDING_REVIEW: "Name under Meta review — customers may see the number until approved",
  DECLINED: "Name declined by Meta", NONE: "No display name",
};
const TIER: Record<string, string> = { TIER_250: "250 new customers / day", TIER_1K: "1,000 / day", TIER_10K: "10,000 / day", TIER_100K: "100,000 / day", TIER_UNLIMITED: "Unlimited" };

export function ProfilePanel({ phone, canAdmin, onClose }: { phone: boolean; canAdmin: boolean; onClose: () => void }) {
  const [me, setMe] = useState<{ name: string; email: string } | null>(null);
  const [list, setList] = useState<Profile[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [edit, setEdit] = useState<string | null>(null);

  const load = async () => {
    const r = await waSend<{ profiles: Profile[] }>({ action: "profiles" });
    if (r.ok) setList(r.profiles.filter((p) => p.phone_id)); else setErr(r.error ?? "Could not load");
  };
  useEffect(() => {
    (async () => {
      const { data } = await supabase!.auth.getUser();
      const u = data.user;
      if (!u) return;
      const { data: row } = await supabase!.from("app_users").select("full_name, email").eq("id", u.id).maybeSingle();
      setMe({ name: row?.full_name || u.email || "You", email: row?.email || u.email || "" });
    })();
    load();
  }, []);

  return (
    <Drawer phone={phone} title="Profile" onClose={onClose}>
      <div className="wa-panel-2 min-h-full">
        <div className="wa-panel flex flex-col items-center gap-3 px-5 pb-6 pt-7">
          <div className="flex h-[120px] w-[120px] items-center justify-center rounded-full bg-[#dfe5e7] text-[44px] font-light text-[#54656f] dark:bg-[#374248] dark:text-[#aebac1]">
            {me?.name ? me.name.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase() : <UserRound size={52} />}
          </div>
          <div className="text-center">
            <div className="text-[19px]">{me?.name ?? "…"}</div>
            <div className="text-[13.5px] wa-sub">{me?.email}</div>
          </div>
          <div className="text-center text-[12.5px] wa-sub">You reply to customers as the store. Customers see the store&apos;s name, never yours.</div>
        </div>

        <div className="px-5 pb-1 pt-4 text-[13.5px] font-medium wa-green">Business numbers</div>
        {!list && !err && <div className="flex justify-center py-8"><Loader2 className="animate-spin wa-sub" /></div>}
        {err && <div className="px-5 py-4 text-[13.5px] text-[#ea0038]">{err}</div>}
        {list?.map((p) => {
          const st = STORE[p.store];
          const n = p.number ?? {};
          const pr = p.profile ?? {};
          const q = (n.quality_rating ?? "").toUpperCase();
          return (
            <div key={p.store} className="wa-panel mb-2 px-5 py-4 shadow-[0_1px_2px_rgba(11,20,26,0.06)]">
              <div className="flex items-center gap-3">
                {pr.profile_picture_url
                  // eslint-disable-next-line @next/next/no-img-element
                  ? <img src={pr.profile_picture_url} alt="" className="h-12 w-12 rounded-full object-cover" />
                  : <div className={`flex h-12 w-12 items-center justify-center rounded-full text-[15px] font-semibold ${st?.tone ?? ""}`}>{st?.short ?? p.store}</div>}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-[16px]">{n.verified_name ?? st?.name}{n.name_status === "APPROVED" && <BadgeCheck size={16} className="wa-green" />}</div>
                  <div className="text-[14px] wa-sub">{n.display_phone_number ?? "—"}</div>
                </div>
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${q === "GREEN" ? "bg-[#00a884]/15 text-[#008069] dark:text-[#06cf9c]" : q === "YELLOW" ? "bg-[#f59e0b]/15 text-[#a16207]" : q === "RED" ? "bg-[#ea0038]/15 text-[#c2002e]" : "bg-black/5 wa-sub"}`}>
                  {q ? `Quality ${q.toLowerCase()}` : "Quality —"}
                </span>
              </div>
              <div className="mt-3 space-y-1.5 text-[13px] wa-sub">
                <div className="flex items-start gap-2"><ShieldCheck size={14} className="mt-0.5 shrink-0" /> {NAME_STATUS[n.name_status ?? ""] ?? n.name_status ?? "—"} · {n.status === "CONNECTED" ? "Connected" : n.status ?? "—"}</div>
                {n.messaging_limit_tier && <div className="flex items-start gap-2"><Clock size={14} className="mt-0.5 shrink-0" /> Can start {TIER[n.messaging_limit_tier] ?? n.messaging_limit_tier}</div>}
                {n.error && <div className="text-[#ea0038]">{n.error}</div>}
              </div>
              {edit === p.store ? (
                <ProfileForm p={p} onDone={(saved) => { setEdit(null); if (saved) { setList(null); load(); } }} />
              ) : (
                <div className="mt-3 space-y-2 border-t pt-3 text-[14px] wa-line">
                  <Field k="About" v={pr.about} />
                  <Field k="Description" v={pr.description} />
                  <Field k="Email" v={pr.email} />
                  <Field k="Website" v={(pr.websites ?? []).join("  ·  ")} />
                  <Field k="Address" v={pr.address} />
                  {canAdmin && (
                    <button type="button" onClick={() => setEdit(p.store)} className="wa-press mt-1 flex items-center gap-2 text-[13.5px] font-medium wa-green">
                      <Pencil size={14} /> Edit what customers see
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
        <p className="px-5 pb-6 pt-2 text-[12px] wa-sub">The profile photo is set in Meta Business Manager → WhatsApp Manager → Phone numbers → Profile.</p>
      </div>
    </Drawer>
  );
}

const Field = ({ k, v }: { k: string; v?: string }) => (
  <div><div className="text-[12px] wa-sub">{k}</div><div className={v ? "" : "wa-sub italic"}>{v || "Not set"}</div></div>
);

function ProfileForm({ p, onDone }: { p: Profile; onDone: (saved: boolean) => void }) {
  const pr = p.profile ?? {};
  const [f, setF] = useState({ about: pr.about ?? "", description: pr.description ?? "", email: pr.email ?? "", website: (pr.websites ?? [])[0] ?? "", address: pr.address ?? "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setBusy(true); setErr(null);
    const r = await waSend({ action: "profile_update", store: p.store, about: f.about, description: f.description, email: f.email, address: f.address, websites: f.website ? [f.website] : [] });
    setBusy(false);
    if (r.ok) onDone(true); else setErr(r.error ?? "Not saved");
  };
  const inp = "mt-0.5 w-full rounded-lg border wa-line bg-transparent px-3 py-2 text-[14.5px] outline-none focus:border-[#00a884]";
  return (
    <div className="wa-fade mt-3 space-y-2.5 border-t pt-3 wa-line">
      {([["about", "About (139)", 139], ["description", "Description", 512], ["email", "Email", 128], ["website", "Website", 256], ["address", "Address", 256]] as const).map(([k, l, max]) => (
        <label key={k} className="block text-[12px] wa-sub">{l}
          {k === "description"
            ? <textarea rows={3} maxLength={max} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} className={inp + " resize-none text-[var(--wa-ink)]"} />
            : <input maxLength={max} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} className={inp + " text-[var(--wa-ink)]"} />}
        </label>
      ))}
      {err && <div className="text-[12.5px] text-[#ea0038]">{err}</div>}
      <div className="flex gap-2 pt-1">
        <button type="button" onClick={() => onDone(false)} className="wa-press flex-1 rounded-full border wa-line py-2 text-[14px]">Cancel</button>
        <button type="button" disabled={busy} onClick={save} className="wa-press wa-bg-green flex flex-1 items-center justify-center gap-2 rounded-full py-2 text-[14px] font-medium text-white disabled:opacity-60">
          {busy ? <Loader2 size={15} className="animate-spin" /> : <Check size={15} />} Save to WhatsApp
        </button>
      </div>
    </div>
  );
}

/* ── SETTINGS ───────────────────────────────────────────────────────────── */
export const WALLS: Record<WaWall, { label: string; light: string; dark: string; doodle: boolean }> = {
  doodle: { label: "WhatsApp", light: "#efeae2", dark: "#0b141a", doodle: true },
  plain: { label: "Plain", light: "#efeae2", dark: "#0b141a", doodle: false },
  green: { label: "Mint", light: "#d6efe3", dark: "#0c1f1a", doodle: true },
  blue: { label: "Sky", light: "#dbe7f3", dark: "#0d1824", doodle: true },
  rose: { label: "Blush", light: "#f3e1e1", dark: "#1f1416", doodle: true },
};

export function SettingsPanel({ phone, s, set, onClose, onProfile }: {
  phone: boolean; s: WaSettings; set: (p: Partial<WaSettings>) => void; onClose: () => void; onProfile: () => void;
}) {
  const [quickOpen, setQuickOpen] = useState(false);
  const askNotify = async (v: boolean) => {
    if (!v) { set({ notify: false }); return; }
    if (!("Notification" in window)) return;
    const p = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
    set({ notify: p === "granted" });
  };
  const themes: { k: WaTheme; l: string; i: typeof Sun }[] = [
    { k: "system", l: "System default", i: Monitor }, { k: "light", l: "Light", i: Sun }, { k: "dark", l: "Dark", i: Moon },
  ];
  if (quickOpen) return <QuickEditor phone={phone} list={s.quick} onSave={(quick) => set({ quick })} onClose={() => setQuickOpen(false)} />;
  return (
    <Drawer phone={phone} title="Settings" onClose={onClose}>
      <div className="wa-panel-2 min-h-full pb-6">
        <Section>
          <button type="button" onClick={onProfile} className="wa-row flex w-full items-center gap-4 px-5 py-4 text-left">
            <div className="flex h-[58px] w-[58px] items-center justify-center rounded-full bg-[#dfe5e7] dark:bg-[#374248]"><UserRound size={28} className="wa-sub" /></div>
            <div className="min-w-0 flex-1"><div className="text-[17px]">Profile</div><div className="text-[13.5px] wa-sub">You, and the LM / TS business numbers</div></div>
            <ChevronRight size={18} className="wa-sub" />
          </button>
        </Section>

        <Section title="Theme">
          {themes.map(({ k, l, i: I }) => (
            <button key={k} type="button" onClick={() => set({ theme: k })} className="wa-row flex w-full items-center gap-5 px-5 py-3 text-left">
              <I size={20} className="wa-sub" />
              <span className="flex-1 text-[15.5px]">{l}</span>
              <span className={`flex h-5 w-5 items-center justify-center rounded-full border-2 ${s.theme === k ? "border-[#00a884]" : "border-[var(--wa-sub)]"}`}>
                {s.theme === k && <span className="wa-pop h-2.5 w-2.5 rounded-full bg-[#00a884]" />}
              </span>
            </button>
          ))}
          <div className="px-5 pb-2 text-[12.5px] wa-sub">Only the WhatsApp inbox changes. The rest of Karkhana keeps its own theme.</div>
        </Section>

        <Section title="Chat wallpaper">
          <div className="grid grid-cols-5 gap-3 px-5 pb-3 pt-1">
            {(Object.keys(WALLS) as WaWall[]).map((k) => (
              <button key={k} type="button" onClick={() => set({ wall: k })} className="wa-press flex flex-col items-center gap-1">
                <span className={`h-14 w-full rounded-lg ring-2 ${s.wall === k ? "ring-[#00a884]" : "ring-transparent"} ${WALLS[k].doodle ? "wa-wall-swatch" : ""}`}
                  style={{ backgroundColor: `var(--wall-${k})` }} />
                <span className="text-[11.5px] wa-sub">{WALLS[k].label}</span>
              </button>
            ))}
          </div>
        </Section>

        <Section title="Chats">
          <div className="flex items-center gap-5 px-5 py-3">
            <Type size={20} className="wa-sub" />
            <span className="flex-1 text-[15.5px]">Text size</span>
            <div className="flex overflow-hidden rounded-full border wa-line text-[13px]">
              {(["small", "medium", "large"] as WaFont[]).map((k) => (
                <button key={k} type="button" onClick={() => set({ font: k })}
                  className={`px-3 py-1 capitalize ${s.font === k ? "bg-[#00a884] text-white" : ""}`}>{k}</button>
              ))}
            </div>
          </div>
          <Toggle icon={Keyboard} on={s.enterSends} onChange={(v) => set({ enterSends: v })} label="Enter is send" sub="On a computer. Shift + Enter makes a new line." />
          <button type="button" onClick={() => setQuickOpen(true)} className="wa-row flex w-full items-center gap-5 px-5 py-3 text-left">
            <Zap size={20} className="wa-sub" />
            <div className="flex-1"><div className="text-[15.5px]">Quick replies</div><div className="text-[13px] wa-sub">{s.quick.length} saved · type / in the message box</div></div>
            <ChevronRight size={18} className="wa-sub" />
          </button>
        </Section>

        <Section title="Notifications">
          <Toggle icon={Volume2} on={s.sound} onChange={(v) => set({ sound: v })} label="Sound for new messages" />
          <Toggle icon={Bell} on={s.notify} onChange={askNotify} label="Desktop notifications" sub="A pop-up when a customer writes and this tab is in the background" />
        </Section>

        <Section title="Help">
          <div className="space-y-2 px-5 py-3 text-[13.5px] wa-sub">
            <div className="flex gap-3"><Clock size={16} className="mt-0.5 shrink-0" /> You can write freely for 24 hours after the customer&apos;s last message. After that, or to a new number, only an approved template can be sent.</div>
            <div className="flex gap-3"><Phone size={16} className="mt-0.5 shrink-0" /> Calls open your phone dialer or WhatsApp on your own device. The business number cannot place calls from the web yet.</div>
            <div className="flex gap-3"><Keyboard size={16} className="mt-0.5 shrink-0" /> Esc closes a chat or panel · / opens quick replies · Ctrl + Alt + N starts a new chat.</div>
          </div>
        </Section>
      </div>
    </Drawer>
  );
}

function QuickEditor({ phone, list, onSave, onClose }: { phone: boolean; list: QuickReply[]; onSave: (l: QuickReply[]) => void; onClose: () => void }) {
  const [rows, setRows] = useState<QuickReply[]>(list);
  const close = () => {
    const clean = rows.map((r) => ({ k: r.k.trim().toLowerCase().replace(/[^a-z0-9_-]/g, ""), t: r.t.trim() })).filter((r) => r.k && r.t);
    onSave(clean.length ? clean : DEFAULT_QUICK);
    onClose();
  };
  return (
    <Drawer phone={phone} title="Quick replies" onClose={close}>
      <div className="wa-panel-2 min-h-full space-y-2 p-3 pb-8">
        {rows.map((r, i) => (
          <div key={i} className="wa-panel wa-fade rounded-xl p-3 shadow-[0_1px_2px_rgba(11,20,26,0.06)]">
            <div className="flex items-center gap-2">
              <span className="wa-green text-[14px] font-medium">/</span>
              <input value={r.k} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, k: e.target.value } : x)))} placeholder="shortcut"
                className="min-w-0 flex-1 bg-transparent text-[14px] font-medium outline-none" />
              <button type="button" onClick={() => setRows(rows.filter((_, j) => j !== i))} className="wa-press rounded-full p-1.5" aria-label="Delete"><Trash2 size={16} className="wa-sub" /></button>
            </div>
            <textarea rows={2} value={r.t} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, t: e.target.value } : x)))} placeholder="Message"
              className="mt-1 w-full resize-none bg-transparent text-[14px] outline-none" />
          </div>
        ))}
        <button type="button" onClick={() => setRows([...rows, { k: "", t: "" }])} className="wa-press flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed wa-line py-3 text-[14px] wa-green">
          <Plus size={16} /> Add a quick reply
        </button>
        <p className="px-1 text-[12px] wa-sub">Saved on this device. Go back to save.</p>
      </div>
    </Drawer>
  );
}

/* ── NEW CHAT ───────────────────────────────────────────────────────────── */
type Cust = { phone: string; name: string | null; store: string; order_number: string; order_id: string | null; amount: number | null; at: string };
type StartFn = (d: { phone: string; name?: string | null; store: string; order_id?: string | null; order_name?: string | null }) => void;

function toWa(input: string) {
  let d = input.replace(/\D/g, "");
  if (d.startsWith("0092")) d = d.slice(2);
  if (d.startsWith("0")) d = "92" + d.slice(1);
  if (d.startsWith("3") && d.length === 10) d = "92" + d;
  return /^92\d{10}$/.test(d) ? d : null;
}

export function NewChatPanel({ phone, known, onStart, onClose }: { phone: boolean; known: Set<string>; onStart: StartFn; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<Cust[] | null>(null);
  const [typing, setTyping] = useState(false);
  const [num, setNum] = useState("");
  const [store, setStore] = useState<"LM" | "TS">("LM");
  const box = useRef<HTMLInputElement>(null);

  useEffect(() => { if (!phone) box.current?.focus(); }, [phone]);
  useEffect(() => {
    const term = q.trim().replace(/[%,()]/g, " ");
    const t = setTimeout(async () => {
      let req = supabase!.from("online_orders").select("store_code, order_number, shopify_order_id, customer_name, phone, phone_e164, amount, created_at")
        .in("store_code", ["LM", "TS"]).order("created_at", { ascending: false }).limit(60);
      if (term.length >= 2) {
        const tail = term.replace(/\D/g, "").replace(/^0+/, "").replace(/^92/, "");
        req = req.or([`order_number.ilike.%${term.replace(/^#/, "")}%`, `customer_name.ilike.%${term}%`, ...(tail.length >= 4 ? [`phone.ilike.%${tail}%`, `phone_e164.ilike.%${tail}%`] : [])].join(","));
      }
      const { data } = await req;
      const seen = new Set<string>();
      setRows(((data ?? []) as Array<Record<string, unknown>>).map((r) => ({
        phone: toWa(String(r.phone_e164 ?? r.phone ?? "")) ?? "", name: (r.customer_name as string) ?? null, store: String(r.store_code),
        order_number: String(r.order_number), order_id: r.shopify_order_id ? String(r.shopify_order_id) : null,
        amount: (r.amount as number) ?? null, at: String(r.created_at),
      })).filter((c) => c.phone && !seen.has(c.phone) && (seen.add(c.phone), true)));
    }, term ? 250 : 0);
    return () => clearTimeout(t);
  }, [q]);

  const wa = toWa(num);
  const typedQ = toWa(q);

  return (
    <Drawer phone={phone} title="New chat" onClose={onClose}>
      <div className="px-3 pb-2 pt-3">
        <div className="wa-panel-2 flex items-center gap-3 rounded-lg px-3">
          <Search size={16} className="wa-sub" />
          <input ref={box} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, number or order"
            className="w-full bg-transparent py-2 text-[15px] outline-none placeholder:text-[var(--wa-sub)]" />
        </div>
      </div>

      {typing ? (
        <div className="wa-fade px-5 pb-4 pt-2">
          <label className="mb-1 block text-[12.5px] wa-sub">Customer WhatsApp number</label>
          <input autoFocus inputMode="tel" value={num} onChange={(e) => setNum(e.target.value)} placeholder="0300 1234567"
            onKeyDown={(e) => { if (e.key === "Enter" && wa) onStart({ phone: wa, store }); }}
            className="w-full rounded-lg border wa-line bg-transparent px-3 py-2.5 text-[16px] outline-none focus:border-[#00a884]" />
          {num && !wa && <div className="mt-1 text-[12px] text-[#ea0038]">Enter a Pakistani mobile number, e.g. 0300 1234567</div>}
          <label className="mb-1 mt-4 block text-[12.5px] wa-sub">Send from</label>
          <div className="grid grid-cols-2 gap-2">
            {(["LM", "TS"] as const).map((st) => (
              <button key={st} type="button" onClick={() => setStore(st)}
                className={`wa-press rounded-xl border-2 px-3 py-2.5 text-[14px] font-medium ${store === st ? "border-[#00a884]" : "wa-line"}`}>
                {STORE[st].name}<div className="text-[11px] font-normal wa-sub">{st === "LM" ? "0301-8481401" : "0307-9542935"}</div>
              </button>
            ))}
          </div>
          <div className="mt-4 flex gap-2">
            <button type="button" onClick={() => setTyping(false)} className="wa-press flex-1 rounded-full border wa-line py-2.5 text-[14px]">Back</button>
            <button type="button" disabled={!wa} onClick={() => wa && onStart({ phone: wa, store })}
              className="wa-press wa-bg-green flex-1 rounded-full py-2.5 text-[14px] font-medium text-white disabled:opacity-50">Start chat</button>
          </div>
          <p className="mt-3 text-[12px] wa-sub">A new chat starts with a template. Free text opens once the customer replies.</p>
        </div>
      ) : (
        <button type="button" onClick={() => { setTyping(true); if (typedQ) setNum(q); }} className="wa-row flex w-full items-center gap-4 px-4 py-3 text-left">
          <span className="wa-bg-green flex h-[49px] w-[49px] items-center justify-center rounded-full text-white"><UserPlus size={22} /></span>
          <span className="text-[16px]">New number{typedQ ? ` · ${prettyPhone(typedQ)}` : ""}</span>
        </button>
      )}

      <div className="px-5 pb-2 pt-4 text-[14px] wa-green">{q.trim().length >= 2 ? "Customers found" : "Recent order customers"}</div>
      {!rows && <div className="flex justify-center py-6"><Loader2 className="animate-spin wa-sub" /></div>}
      {rows?.length === 0 && <div className="px-5 py-6 text-[13.5px] wa-sub">No customers match. Use “New number”.</div>}
      {rows?.map((c) => (
        <button key={c.phone} type="button" onClick={() => onStart({ phone: c.phone, name: c.name, store: c.store, order_id: c.order_id, order_name: c.order_number })}
          className="wa-row wa-cv flex w-full items-center gap-4 px-4 text-left">
          <span className="flex h-[49px] w-[49px] shrink-0 items-center justify-center rounded-full bg-[#00a884]/12"><Package size={20} className="wa-green" /></span>
          <span className="min-w-0 flex-1 border-b py-3 wa-line">
            <span className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-[16px]">{c.name || prettyPhone(c.phone)}</span>
              {known.has(c.phone) && <span className="shrink-0 text-[11px] wa-green">Has chat</span>}
              <span className={`shrink-0 rounded px-1.5 text-[10px] font-semibold ${STORE[c.store]?.tone ?? ""}`}>{STORE[c.store]?.short ?? c.store}</span>
            </span>
            <span className="block truncate text-[13.5px] wa-sub">{c.order_number} · {prettyPhone(c.phone)}{c.amount != null ? ` · Rs ${Math.round(c.amount).toLocaleString("en-PK")}` : ""}</span>
          </span>
        </button>
      ))}
    </Drawer>
  );
}

/* ── CALL ───────────────────────────────────────────────────────────────── */
export function CallSheet({ phoneNo, name, onClose, onCopied }: { phoneNo: string; name: string; onClose: () => void; onCopied: () => void }) {
  const local = useMemo(() => "0" + phoneNo.slice(2), [phoneNo]);
  return createPortal(
    <div className="wa-fade wa-root fixed inset-0 z-[90] flex items-end justify-center bg-black/45 md:items-center" onClick={onClose}>
      <div className="wa-up wa-panel w-full max-w-sm rounded-t-2xl pb-[env(safe-area-inset-bottom)] shadow-2xl md:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex flex-col items-center gap-1 px-5 pb-3 pt-6">
          <div className="wa-ring flex h-16 w-16 items-center justify-center rounded-full bg-[#00a884] text-white"><Phone size={28} /></div>
          <div className="mt-2 text-[18px]">{name}</div>
          <div className="text-[14px] wa-sub">{prettyPhone(phoneNo)}</div>
        </div>
        <div className="py-1">
          <a href={`tel:+${phoneNo}`} className="wa-row flex items-center gap-4 px-5 py-3.5" onClick={onClose}>
            <Phone size={20} className="wa-green" /><div><div className="text-[15.5px]">Voice call</div><div className="text-[12.5px] wa-sub">Opens your phone&apos;s dialer · normal call rates</div></div>
          </a>
          <a href={`https://wa.me/${phoneNo}`} target="_blank" rel="noreferrer" className="wa-row flex items-center gap-4 px-5 py-3.5" onClick={onClose}>
            <svg viewBox="0 0 24 24" width="20" height="20" className="wa-green" fill="currentColor" aria-hidden><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.7.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.7-1.3a.5.5 0 0 0 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a.9.9 0 0 0-.7.3 2.8 2.8 0 0 0-.9 2.1 4.9 4.9 0 0 0 1 2.6 11.2 11.2 0 0 0 4.3 3.8c1.6.7 2.2.7 3 .6a2.6 2.6 0 0 0 1.7-1.2 2.1 2.1 0 0 0 .1-1.2c0-.1-.2-.2-.4-.3Z" /></svg>
            <div><div className="text-[15.5px]">WhatsApp call</div><div className="text-[12.5px] wa-sub">Opens WhatsApp on this device — the call is from your own WhatsApp</div></div>
          </a>
          <button type="button" onClick={() => { navigator.clipboard?.writeText(local); onCopied(); onClose(); }} className="wa-row flex w-full items-center gap-4 px-5 py-3.5 text-left">
            <Info size={20} className="wa-sub" /><div><div className="text-[15.5px]">Copy number</div><div className="text-[12.5px] wa-sub">{local}</div></div>
          </button>
        </div>
        <div className="px-5 pb-4 pt-1"><button type="button" onClick={onClose} className="wa-press w-full rounded-full border wa-line py-2.5 text-[14px]">Cancel</button></div>
      </div>
    </div>,
    document.body,
  );
}
