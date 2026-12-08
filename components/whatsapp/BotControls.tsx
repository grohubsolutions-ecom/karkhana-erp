"use client";

/* AI bot controls for the WhatsApp inbox (H336, 1 Dec 2026).
 *
 *   BotToggle — in every chat's header. Shows who is answering this chat:
 *               "🤖 Bot" (tap → Take over) or "👤 Team" (tap → Hand to bot).
 *               Anyone on the team typing a reply also takes the chat over
 *               (database trigger), so the bot never talks over a person.
 *   BotButton — admins only, in the chat-list header. Opens the Bot panel:
 *               Off / Test / Live, test numbers, reply delay, the owner's
 *               extra rules, and the knowledge the bot answers from.
 *
 * The bot itself runs in the wa-meta edge function (Claude Sonnet). */

import { useEffect, useState } from "react";
import { Bot, UserRound, Loader2, Plus, Trash2, Check } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { Drawer } from "./SidePanels";
import type { Chat } from "./waShared";

type BotChat = Chat & { bot_mode?: "bot" | "human" | null; bot_note?: string | null; handed_by_name?: string | null;
  needs_team?: boolean | null; team_reason?: string | null };

export function BotToggle({ chat, canReply, live }: { chat: Chat; canReply: boolean; live?: boolean }) {
  const c = chat as BotChat;
  const [mode, setMode] = useState<"bot" | "human">(c.bot_mode === "human" ? "human" : "bot");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setMode(c.bot_mode === "human" ? "human" : "bot"); }, [c.bot_mode, c.phone]);
  if (live === false) return null;

  const flip = async () => {
    if (!canReply || busy) return;
    const next = mode === "bot" ? "human" : "bot";
    setBusy(true);
    setMode(next);
    const { data, error } = await supabase!.rpc("hub_wa_bot_mode", { p_phone: c.phone, p_mode: next });
    if (error || (data && (data as { ok?: boolean }).ok === false)) setMode(mode);
    setBusy(false);
  };
  const isBot = mode === "bot";
  const tip = isBot
    ? "The AI bot is answering this chat. Tap to take over — the bot stops here."
    : `Your team is answering this chat${c.handed_by_name ? ` (${c.handed_by_name})` : ""}${c.bot_note ? ` — ${c.bot_note}` : ""}. Tap to hand it back to the bot.`;
  const waitingTeam = !!c.needs_team && !isBot;
  return (
    <>
    {waitingTeam && (
      <span title={c.team_reason ? `Bot handed over: ${c.team_reason}` : "The bot handed this chat to the team"}
        className="flex min-w-0 shrink items-center gap-1 rounded-full bg-[#ea0038]/15 px-2.5 py-1 text-[12px] font-semibold text-[#ea0038]">
        <span className="shrink-0">Assigned to agent</span>
        {c.team_reason && <span className="hidden max-w-[260px] truncate font-normal lg:inline">· {c.team_reason}</span>}
      </span>
    )}
    <button type="button" onClick={flip} disabled={!canReply || busy} title={tip}
      className={`wa-press flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold transition-colors disabled:opacity-60 ${
        isBot ? "bg-[#00a884]/15 text-[#008069] dark:text-[#06cf9c]" : "bg-[#f59e0b]/15 text-[#a16207] dark:text-[#fbbf24]"}`}>
      {busy ? <Loader2 size={13} className="animate-spin" /> : isBot ? <Bot size={14} /> : <UserRound size={14} />}
      <span className="hidden sm:inline">{isBot ? "Bot · Take over" : "Team · Hand to bot"}</span>
      <span className="sm:hidden">{isBot ? "Bot" : "Team"}</span>
    </button>
    </>
  );
}

type Kb = { store_code: string | null; topic: string; body: string; active: boolean; source?: string | null };
type Cfg = { mode: "off" | "test" | "live"; stores: string[]; test_phones: string[]; reply_delay_s: number; extra_rules: string | null; model: string; updated_at: string; updated_by_name: string | null };

export function BotButton({ phone, canAdmin }: { phone: boolean; canAdmin: boolean }) {
  const [open, setOpen] = useState(false);
  if (!canAdmin) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="wa-press rounded-full p-2 hover:bg-black/5 dark:hover:bg-white/10" aria-label="AI bot" title="AI bot">
        <Bot size={19} className="wa-sub" />
      </button>
      {open && <BotPanel phone={phone} onClose={() => setOpen(false)} />}
    </>
  );
}

function BotPanel({ phone, onClose }: { phone: boolean; onClose: () => void }) {
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [kb, setKb] = useState<Kb[]>([]);
  const [tests, setTests] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [stats, setStats] = useState<{ reply: number; handoff: number; none: number; failed: number } | null>(null);

  useEffect(() => {
    (async () => {
      const [{ data: c }, { data: k }] = await Promise.all([
        supabase!.from("online_wa_bot").select("*").eq("id", 1).maybeSingle(),
        supabase!.from("online_wa_bot_kb").select("store_code, topic, body, active, source").order("sort"),
      ]);
      if (c) { setCfg(c as Cfg); setTests(((c as Cfg).test_phones ?? []).map((p) => "0" + p).join("\n")); }
      setKb((k ?? []) as Kb[]);
      const since = new Date(Date.now() - 24 * 3600e3).toISOString();
      const { data: ev } = await supabase!.from("online_wa_events").select("kind, status, error").gte("created_at", since).or("kind.eq.bot,error.ilike.bot:%");
      if (ev) {
        const s = { reply: 0, handoff: 0, none: 0, failed: 0 };
        for (const e of ev as { kind: string; status: string }[]) {
          if (e.kind === "error") s.failed++; else if (e.status in s) s[e.status as keyof typeof s]++;
        }
        setStats(s);
      }
    })();
  }, []);

  const save = async () => {
    if (!cfg) return;
    setBusy(true); setMsg(null);
    const { data, error } = await supabase!.rpc("hub_wa_bot_save", { p: {
      mode: cfg.mode, stores: cfg.stores, reply_delay_s: cfg.reply_delay_s, extra_rules: cfg.extra_rules ?? "",
      test_phones: tests.split(/[\s,]+/).filter(Boolean), kb,
    } });
    setBusy(false);
    const res = data as { ok?: boolean; error?: string } | null;
    setMsg(error ? error.message : res?.ok === false ? res.error ?? "Not saved" : "Saved — the bot uses this from the next message.");
  };

  const modes: { k: Cfg["mode"]; l: string; d: string }[] = [
    { k: "off", l: "Off", d: "The bot never replies." },
    { k: "test", l: "Test", d: "Replies only to the test numbers below." },
    { k: "live", l: "Live", d: "Replies to every customer of the ticked stores." },
  ];
  const inp = "w-full rounded-lg border wa-line bg-transparent px-3 py-2 text-[14px] outline-none focus:border-[#00a884]";

  return (
    <Drawer phone={phone} title="AI bot" onClose={onClose}>
      <div className="wa-panel-2 min-h-full space-y-2 pb-10">
        {!cfg ? <div className="flex justify-center py-10"><Loader2 className="animate-spin wa-sub" /></div> : (
          <>
            <div className="wa-panel px-5 py-4">
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[#00a884]/15"><Bot size={22} className="wa-green" /></span>
                <div className="min-w-0 flex-1">
                  <div className="text-[16px] font-medium">Store assistant</div>
                  <div className="text-[12.5px] wa-sub">Answers like your team from past chats, the customer&apos;s orders and the knowledge below. Hands the chat to a person for complaints, refunds, cancellations, photos and voice notes.</div>
                </div>
              </div>
              {stats && (
                <div className="mt-3 grid grid-cols-4 gap-2 text-center text-[11.5px]">
                  {([["Replies", stats.reply], ["Handed over", stats.handoff], ["Stayed quiet", stats.none], ["Errors", stats.failed]] as const).map(([l, n]) => (
                    <div key={l} className="rounded-lg bg-black/5 py-1.5 dark:bg-white/5"><div className="text-[16px] font-semibold">{n}</div><div className="wa-sub">{l}</div></div>
                  ))}
                </div>
              )}
              {stats && <div className="mt-1 text-[11px] wa-sub">Last 24 hours</div>}
            </div>

            <div className="wa-panel px-5 py-3">
              <div className="pb-1 text-[13.5px] font-medium wa-green">Mode</div>
              {modes.map((m) => (
                <button key={m.k} type="button" onClick={() => setCfg({ ...cfg, mode: m.k })} className="wa-row flex w-full items-center gap-3 py-2 text-left">
                  <span className={`flex h-5 w-5 items-center justify-center rounded-full border-2 ${cfg.mode === m.k ? "border-[#00a884]" : "border-[var(--wa-sub)]"}`}>
                    {cfg.mode === m.k && <span className="h-2.5 w-2.5 rounded-full bg-[#00a884]" />}
                  </span>
                  <span className="flex-1"><span className="text-[15px]">{m.l}</span><span className="block text-[12px] wa-sub">{m.d}</span></span>
                </button>
              ))}
              <div className="mt-2 flex gap-4 text-[14px]">
                {(["LM", "TS"] as const).map((st) => (
                  <label key={st} className="flex items-center gap-2">
                    <input type="checkbox" checked={cfg.stores.includes(st)} className="accent-[#00a884]"
                      onChange={(e) => setCfg({ ...cfg, stores: e.target.checked ? [...cfg.stores, st] : cfg.stores.filter((x) => x !== st) })} />
                    {st === "LM" ? "Little Minors" : "TopShop"}
                  </label>
                ))}
              </div>
            </div>

            <div className="wa-panel space-y-3 px-5 py-3">
              <label className="block text-[12.5px] wa-sub">Test numbers (one per line) — used in Test mode
                <textarea rows={3} value={tests} onChange={(e) => setTests(e.target.value)} placeholder="0300 1234567" className={inp + " mt-1 resize-none text-[var(--wa-ink)]"} />
              </label>
              <label className="block text-[12.5px] wa-sub">Wait before replying (seconds) — feels human, and one answer for a burst of messages
                <input type="number" min={0} max={60} value={cfg.reply_delay_s} onChange={(e) => setCfg({ ...cfg, reply_delay_s: Math.max(0, Math.min(60, Number(e.target.value) || 0)) })} className={inp + " mt-1 text-[var(--wa-ink)]"} />
              </label>
              <label className="block text-[12.5px] wa-sub">Extra rules for the bot (optional)
                <textarea rows={3} value={cfg.extra_rules ?? ""} onChange={(e) => setCfg({ ...cfg, extra_rules: e.target.value })}
                  placeholder="e.g. This week: 10% off on all jeans with code DEC10." className={inp + " mt-1 resize-none text-[var(--wa-ink)]"} />
              </label>
              <div className="text-[11.5px] wa-sub">Model: {cfg.model}</div>
            </div>

            <div className="px-5 pb-1 pt-3 text-[13.5px] font-medium wa-green">What the bot knows ({kb.filter((k) => k.active).length})</div>
            {kb.map((k, i) => (
              <div key={i} className={`wa-panel mx-3 rounded-xl p-3 ${k.active ? "" : "opacity-50"}`}>
                <div className="flex items-center gap-2">
                  <input value={k.topic} onChange={(e) => setKb(kb.map((x, j) => (j === i ? { ...x, topic: e.target.value } : x)))}
                    className="min-w-0 flex-1 bg-transparent text-[14px] font-medium outline-none" placeholder="Topic" />
                  {k.source === "learned" && <span title="The bot learned this from how your team answered a chat"
                    className="shrink-0 rounded-full bg-[#7c3aed]/15 px-1.5 text-[10px] font-bold leading-[18px] text-[#7c3aed]">Learned</span>}
                  <select value={k.store_code ?? ""} onChange={(e) => setKb(kb.map((x, j) => (j === i ? { ...x, store_code: e.target.value || null } : x)))}
                    className="rounded border wa-line bg-transparent px-1 text-[12px]">
                    <option value="">Both</option><option value="LM">LM</option><option value="TS">TS</option>
                  </select>
                  <input type="checkbox" checked={k.active} title="Use this" className="accent-[#00a884]"
                    onChange={(e) => setKb(kb.map((x, j) => (j === i ? { ...x, active: e.target.checked } : x)))} />
                  <button type="button" onClick={() => setKb(kb.filter((_, j) => j !== i))} className="wa-press rounded-full p-1" aria-label="Delete"><Trash2 size={15} className="wa-sub" /></button>
                </div>
                <textarea rows={3} value={k.body} onChange={(e) => setKb(kb.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)))}
                  className="mt-1 w-full resize-y bg-transparent text-[13.5px] outline-none" placeholder="What the bot should know or say" />
              </div>
            ))}
            <div className="px-3">
              <button type="button" onClick={() => setKb([...kb, { store_code: null, topic: "", body: "", active: true }])}
                className="wa-press flex w-full items-center justify-center gap-2 rounded-xl border-2 border-dashed wa-line py-3 text-[14px] wa-green">
                <Plus size={16} /> Add knowledge
              </button>
            </div>

            <div className="sticky bottom-0 space-y-2 px-3 pb-3 pt-2 wa-panel-2">
              {msg && <div className="text-center text-[12.5px] wa-sub">{msg}</div>}
              <button type="button" onClick={save} disabled={busy}
                className="wa-press wa-bg-green flex w-full items-center justify-center gap-2 rounded-full py-2.5 text-[14.5px] font-medium text-white disabled:opacity-60">
                {busy ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />} Save
              </button>
            </div>
          </>
        )}
      </div>
    </Drawer>
  );
}
