"use client";
/* SHOP TESTING — everything the till screens share.
 *
 * The till reads one thing a lot (the shop's product list) and writes through
 * a handful of database functions (supabase/migrations/0136). So this file is
 * three small things: which shop this device is, the product list kept in
 * memory so a scan answers at once, and the "smart find" that turns
 * "300 rs ki men t shirt" into a product.
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { supabase } from "@/lib/supabase";

export type PosShop = {
  branch_id: number; name: string; catalog: "TS" | "FC_DHA" | "FC_PG";
  max_discount_pct: number; return_days: number;
  receipt_title: string | null; receipt_address: string | null; receipt_phone: string | null; receipt_footer: string | null;
};
/** One product, in the short keys pos_catalog() sends (the list can be 5,000 rows). */
export type Item = { id: number; b: string; n: string; d: string | null; s: string | null; c: string | null; p: number; q: number };

export type Receipt = {
  id: number; branch: string; invoice_no: string; kind: "sale" | "return"; ref_invoice: string | null;
  sale_date: string; sold_at: string; customer_name: string | null; customer_phone: string | null;
  items: number; gross: number; discount: number; discount_reason: string | null; net: number;
  paid_cash: number; paid_card: number; paid_jazzcash: number; paid_credit: number; cash_received: number | null;
  cashier_name: string | null; shop: PosShop | null;
  lines: { id: number; barcode: string; name: string; qty: number; price: number; discount: number; net: number }[];
};

export const rs = (v: unknown) => "Rs " + Math.round(Number(v) || 0).toLocaleString("en-PK");
export const n0 = (v: unknown) => Number(v) || 0;

/** Call a till function. Returns the data or throws the database's own words,
 *  which are written to be read by the person at the counter. */
export async function pos<T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  if (!supabase) throw new Error("Not connected");
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message);
  return data as T;
}

/* ── which shop is this device? ────────────────────────────────────────────
   Chosen once and remembered on the device, so a cashier never picks a shop. */
const SHOP_KEY = "pos-shop-v1";
const subs = new Set<() => void>();
export function getShopId(): number | null {
  try { const v = Number(localStorage.getItem(SHOP_KEY)); return v > 0 ? v : null; } catch { return null; }
}
export function setShopId(id: number | null) {
  try { if (id) localStorage.setItem(SHOP_KEY, String(id)); else localStorage.removeItem(SHOP_KEY); } catch { /* private mode */ }
  catCache = null; catFor = null;
  subs.forEach((f) => f());
}
export function useShopId(): number | null {
  return useSyncExternalStore(
    (cb) => { subs.add(cb); return () => { subs.delete(cb); }; },
    getShopId, () => null,
  );
}

let shopsCache: PosShop[] | null = null;
export function useShops() {
  const [shops, setShops] = useState<PosShop[]>(shopsCache ?? []);
  const [loading, setLoading] = useState(!shopsCache);
  useEffect(() => {
    if (shopsCache || !supabase) { setLoading(false); return; }
    let live = true;
    (async () => {
      const [a, b] = await Promise.all([
        supabase!.from("pos_shops").select("*").eq("enabled", true),
        supabase!.from("retail_branches").select("id,name"),
      ]);
      const names = new Map(((b.data as { id: number; name: string }[]) ?? []).map((r) => [r.id, r.name]));
      shopsCache = ((a.data as PosShop[]) ?? [])
        .map((s) => ({ ...s, name: names.get(s.branch_id) ?? s.receipt_title ?? "Shop " + s.branch_id }))
        .sort((x, y) => x.name.localeCompare(y.name));
      if (live) { setShops(shopsCache); setLoading(false); }
    })();
    return () => { live = false; };
  }, []);
  return { shops, loading };
}
export function useShop(): PosShop | null {
  const id = useShopId();
  const { shops } = useShops();
  return shops.find((s) => s.branch_id === id) ?? null;
}

/* ── the product list, held in memory ──────────────────────────────────────
   One request brings the whole list with this shop's stock. After that a scan
   is a Map lookup — no waiting on the network between the beep and the line
   appearing, which is what makes a till feel like a till. */
let catCache: Item[] | null = null;
let catFor: number | null = null;
let byCode = new Map<string, Item>();
const catSubs = new Set<() => void>();

async function loadCatalog(branch: number) {
  const rows = await pos<Item[]>("pos_catalog", { p_branch: branch });
  catCache = rows ?? []; catFor = branch;
  byCode = new Map(catCache.map((i) => [i.b.toLowerCase(), i]));
  catSubs.forEach((f) => f());
}
export function useCatalog() {
  const branch = useShopId();
  const [, bump] = useState(0);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  const reload = useCallback(async () => {
    if (!branch) return;
    setLoading(true); setErr("");
    try { await loadCatalog(branch); } catch (e) { setErr((e as Error).message); }
    setLoading(false);
  }, [branch]);
  useEffect(() => {
    const f = () => bump((x) => x + 1);
    catSubs.add(f);
    if (branch && catFor !== branch) reload();
    return () => { catSubs.delete(f); };
  }, [branch, reload]);
  const items = catFor === branch && catCache ? catCache : [];
  return { items, loading: loading && !items.length, err, reload };
}
/** Scanner input → product. Scanners sometimes drop or add leading zeros. */
export function findByBarcode(code: string): Item | null {
  const c = code.trim().toLowerCase();
  if (!c) return null;
  return byCode.get(c) ?? byCode.get(c.replace(/^0+/, "")) ?? byCode.get(c.padStart(10, "0")) ?? null;
}
/** Change stock in the memory copy after a sale, so the next lookup is right
 *  without fetching 5,000 rows again. */
export function bumpStock(id: number, delta: number) {
  const it = catCache?.find((i) => i.id === id);
  if (it) it.q += delta;
}

/* ── smart find ────────────────────────────────────────────────────────────
   "300 rs ki men t shirt hai summer ki, iska barcode chahiye"
   → price 300, words: men, t, shirt, summer. Filler words and Roman-Urdu
   glue are dropped, a few everyday words are mapped to what the product file
   calls them, and the best matches come back first. A number that is exactly
   some product's price is treated as the price, not as part of the name. */
const FILLER = new Set(("rs rupay rupees rupaye rupees ka ki ke ko hai hain he wala wali wale iska uska is us ye yeh wo woh " +
  "barcode code chahiye chahye chahie do dena batao bata price qeemat kimat qimat kitne ka of the a for and with mein main me " +
  "please pls item cheez wali").split(" "));
const ALIAS: Record<string, string[]> = {
  men: ["men", "mens", "gents", "male"], mens: ["men", "mens", "gents"], gents: ["men", "mens", "gents"], mard: ["men", "mens", "gents"], mardana: ["men", "mens", "gents"],
  ladies: ["ladies", "lds", "women", "female"], women: ["ladies", "lds", "women"], aurat: ["ladies", "lds", "women"], zanana: ["ladies", "lds", "women"],
  kids: ["kids", "kid", "boys", "girls", "baby", "minors"], bachon: ["kids", "kid", "baby", "minors"], bacha: ["kids", "kid", "baby"], bachay: ["kids", "kid", "baby"],
  girl: ["girl", "girls"], boy: ["boy", "boys"], larki: ["girl", "girls"], larka: ["boy", "boys"],
  summer: ["summer", "smr", "lawn"], garmi: ["summer", "smr", "lawn"], winter: ["winter", "wtr", "warm", "fleece"], sardi: ["winter", "wtr", "warm", "fleece"],
  tshirt: ["t shirt", "t-shirt", "tshirt", "tee"], shirt: ["shirt"], pant: ["pant", "trouser"], trouser: ["trouser", "pant"],
  suit: ["suit"], shalwar: ["shalwar", "shlwar"], kameez: ["kameez", "kamiz", "qameez"], jeans: ["jeans", "jean", "denim"],
  kala: ["black"], safaid: ["white"], safed: ["white"], lal: ["red"], neela: ["blue"], hara: ["green"], peela: ["yellow"],
};
export function smartFind(items: Item[], query: string, limit = 30): { hits: Item[]; price: number | null; words: string[] } {
  const raw = query.toLowerCase().replace(/t[\s-]?shirts?/g, "tshirt").replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter(Boolean);
  let price: number | null = null;
  const words: string[] = [];
  for (const w of raw) {
    if (/^\d+$/.test(w)) {
      const v = Number(w);
      /* A full barcode typed or spoken wins outright. */
      const exact = findByBarcode(w);
      if (exact) return { hits: [exact], price: null, words: [w] };
      if (price === null && v >= 10 && v <= 200000) { price = v; continue; }
    }
    if (!FILLER.has(w)) words.push(w);
  }
  const scored: { it: Item; sc: number }[] = [];
  for (const it of items) {
    if (price !== null && Math.round(it.p) !== price) continue;
    const hay = `${it.n} ${it.d ?? ""} ${it.s ?? ""} ${it.c ?? ""} ${it.b}`.toLowerCase();
    let sc = 0;
    for (const w of words) {
      const alts = ALIAS[w] ?? [w];
      if (alts.some((a) => hay.includes(a))) sc += 1;
    }
    if (words.length && sc === 0) continue;
    scored.push({ it, sc: sc + (it.q > 0 ? 0.25 : 0) });
  }
  scored.sort((a, b) => b.sc - a.sc || a.it.n.localeCompare(b.it.n));
  return { hits: scored.slice(0, limit).map((s) => s.it), price, words };
}

/* ── WhatsApp bill ─────────────────────────────────────────────────────────
   Opens WhatsApp (the app on a phone, WhatsApp Web on the shop laptop) with
   the bill already typed to the customer's number. Nothing is sent until the
   cashier presses send, and it costs nothing per message. */
export function waNumber(phone: string): string | null {
  const d = phone.replace(/\D/g, "");
  if (d.length === 11 && d.startsWith("03")) return "92" + d.slice(1);
  if (d.length === 12 && d.startsWith("92")) return d;
  if (d.length === 10 && d.startsWith("3")) return "92" + d;
  return null;
}
export function receiptText(r: Receipt): string {
  const L: string[] = [];
  L.push(`*${r.shop?.receipt_title || r.branch}*`);
  if (r.shop?.receipt_address) L.push(r.shop.receipt_address);
  L.push(`${r.kind === "return" ? "Return" : "Bill"} # ${r.invoice_no}` + (r.ref_invoice ? ` (against ${r.ref_invoice})` : ""));
  L.push(new Date(r.sold_at).toLocaleString("en-PK", { dateStyle: "medium", timeStyle: "short" }));
  L.push("");
  for (const l of r.lines) L.push(`${l.name} x${Math.abs(l.qty)} — ${rs(Math.abs(l.net))}`);
  L.push("");
  const disc = r.gross - r.net;
  if (r.kind === "sale" && disc > 0) { L.push(`Total: ${rs(r.gross)}`); L.push(`Discount: -${rs(disc)}`); }
  L.push(`*${r.kind === "return" ? "Refund" : "Paid"}: ${rs(Math.abs(r.net))}*`);
  if (r.shop?.receipt_footer) { L.push(""); L.push(r.shop.receipt_footer); }
  if (r.shop?.receipt_phone) L.push(`Contact: ${r.shop.receipt_phone}`);
  return L.join("\n");
}
export function waLink(r: Receipt, phone: string): string | null {
  const num = waNumber(phone);
  return num ? `https://wa.me/${num}?text=${encodeURIComponent(receiptText(r))}` : null;
}

/* ── small things ──────────────────────────────────────────────────────── */
let actx: AudioContext | null = null;
/** A short beep: high for "got it", low for "not found". A cashier listens, not looks. */
export function beep(ok: boolean) {
  try {
    actx = actx ?? new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    const o = actx.createOscillator(); const g = actx.createGain();
    o.frequency.value = ok ? 1100 : 220; o.type = ok ? "sine" : "square";
    g.gain.value = 0.08; o.connect(g); g.connect(actx.destination);
    o.start(); o.stop(actx.currentTime + (ok ? 0.08 : 0.3));
  } catch { /* no sound is fine */ }
}
export const uuid = () =>
  (crypto as Crypto & { randomUUID?: () => string }).randomUUID?.() ??
  "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
    (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))).toString(16));

export const CATALOG_NAME: Record<string, string> = { TS: "Top Shop", FC_DHA: "Fashion Collection DHA", FC_PG: "Fashion Collection Paragon" };
