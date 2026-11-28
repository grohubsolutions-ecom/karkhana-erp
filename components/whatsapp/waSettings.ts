"use client";

/* WhatsApp inbox settings (H332). They belong to this device, like WhatsApp
   Web's own settings: kept in localStorage, never in the database.

   The theme is the inbox's own. "Dark" is WhatsApp's dark (#0b141a, green
   bubbles), not the Hub's brown dark. While the inbox is open it sets the
   page's `dark` class to match, and puts back whatever the Hub had when the
   inbox closes, so the rest of Karkhana keeps its own choice. */

import { useCallback, useEffect, useState } from "react";

export type WaTheme = "system" | "light" | "dark";
export type WaWall = "doodle" | "plain" | "green" | "blue" | "rose";
export type WaFont = "small" | "medium" | "large";
export type QuickReply = { k: string; t: string };

export type WaSettings = {
  theme: WaTheme;
  wall: WaWall;
  font: WaFont;
  enterSends: boolean;
  sound: boolean;
  notify: boolean;
  quick: QuickReply[];
};

export const DEFAULT_QUICK: QuickReply[] = [
  { k: "confirmed", t: "Shukriya! Aap ka order confirm ho gaya hai. In shaa Allah 2-4 working days mein deliver ho jayega." },
  { k: "dispatched", t: "Aap ka parcel dispatch ho chuka hai. Rider jald aap se rabta karega." },
  { k: "tracking", t: "Aap ka parcel courier ke paas hai. Tracking number upar message mein diya gaya hai." },
  { k: "cancelled", t: "Aap ki request par order cancel kar diya gaya hai. Koi aur madad chahiye to batayein." },
  { k: "address", t: "Please apna mukammal address aur nearest landmark bhej dein taa ke delivery mein asani ho." },
  { k: "exchange", t: "Size exchange ke liye parcel receive karne ke 3 din ke andar humein WhatsApp par batayein." },
  { k: "thanks", t: "Shukriya! Koi aur sawal ho to zaroor batayein. 😊" },
];

const DEFAULTS: WaSettings = {
  theme: "system", wall: "doodle", font: "medium", enterSends: true, sound: true, notify: false, quick: DEFAULT_QUICK,
};

const KEY = "wa-settings";

function read(): WaSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return DEFAULTS;
    const j = JSON.parse(raw);
    return { ...DEFAULTS, ...j, quick: Array.isArray(j.quick) && j.quick.length ? j.quick : DEFAULT_QUICK };
  } catch { return DEFAULTS; }
}

export function useWaSettings() {
  const [s, setS] = useState<WaSettings>(DEFAULTS);
  useEffect(() => { setS(read()); }, []);
  const set = useCallback((patch: Partial<WaSettings>) => {
    setS((cur) => {
      const next = { ...cur, ...patch };
      try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode */ }
      return next;
    });
  }, []);
  return [s, set] as const;
}

/** Applies the inbox theme to the page while the inbox is mounted. */
export function useWaTheme(theme: WaTheme) {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const html = document.documentElement;
    const hubWasDark = html.classList.contains("dark");
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const meta = document.querySelector('meta[name="theme-color"]:not([media])') as HTMLMetaElement | null;
    const metaBefore = meta?.content;
    const apply = () => {
      const d = theme === "dark" || (theme === "system" && mq.matches);
      html.classList.toggle("dark", d);
      setDark(d);
      if (meta) meta.content = d ? "#111b21" : "#ffffff";
    };
    apply();
    mq.addEventListener("change", apply);
    return () => {
      mq.removeEventListener("change", apply);
      html.classList.toggle("dark", hubWasDark);
      if (meta && metaBefore) meta.content = metaBefore;
    };
  }, [theme]);
  return dark;
}

/* A short two-note ping made in the browser — no sound file to load. */
let ctx: AudioContext | null = null;
export function playPing() {
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = ctx ?? new AC();
    const now = ctx.currentTime;
    [880, 1320].forEach((f, i) => {
      const o = ctx!.createOscillator();
      const g = ctx!.createGain();
      o.type = "sine"; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, now + i * 0.09);
      g.gain.exponentialRampToValueAtTime(0.18, now + i * 0.09 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.09 + 0.16);
      o.connect(g).connect(ctx!.destination);
      o.start(now + i * 0.09); o.stop(now + i * 0.09 + 0.18);
    });
  } catch { /* no audio */ }
}

export const FONT_PX: Record<WaFont, number> = { small: 13.2, medium: 14.2, large: 16 };
