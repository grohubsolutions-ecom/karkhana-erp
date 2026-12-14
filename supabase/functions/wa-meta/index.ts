// Supabase Edge Function: wa-meta
//
// WhatsApp → Hub + Shopify. Meta calls this for every message a customer
// sends and every tick (sent / delivered / read / failed) on ours.
//
//   1. Every message is stored in online_wa_messages — the Hub inbox reads it.
//      Pictures, voice notes and documents are copied into the private
//      wa-media bucket (Meta's own media links expire after a few minutes).
//   2. Ticks update the status of the message they belong to.
//      30 Nov 2026: failed ticks store a plain-language reason (friendlyError)
//      instead of Meta's title, e.g. 131026 → "Number not on WhatsApp".
//   3. Order answers are tagged on the Shopify order:
//        tap Confirm      → tag "✅ WA Confirmed"
//        tap Cancel       → tag "❌ WA Cancelled"
//        "haan" / "nahi"  → same, typed
//        anything else    → tag "💬 WA Reply"
//      Shopify cannot colour a tag, so the emoji is the colour.
//      History: tagging was switched off on 30 Nov 2026 (≈14:40) and switched
//      back on the same evening at the owner's request ("you have to write the
//      tags"). Order notes stay OFF — only tags are written to Shopify.
//      Every answer is also kept in online_wa_events, which Karkhana reads.
//   4. Order state follows the answer (owner, 30 Nov 2026):
//        Cancel tap  → if the order is still open and UNFULFILLED, it is archived
//                  (closed) so it leaves Unfulfilled and is not packed. Never
//                  cancelled, never touched once fulfilled — staff decide.
//        Confirm tap → if the order was archived (e.g. by wa-auto-archive after
//                  2 h with no reply) and is still unfulfilled, it is reopened
//                  and the "⏰ WA No Reply 2h" tag (or the older "4h" one) is removed.
//
// ONE NUMBER FOR ALL STORES
//   LM and TS can send from the same number, so the number cannot say which
//   store an answer belongs to. The store travels in the button payload
//   (confirm:TS:123456); typed text uses the last confirmation sent to that
//   customer.
//
//   5. AI BOT (H336, 1 Dec 2026; v2 2 Dec 2026 — see the AI BOT section).
//      Every customer message also goes to runBot() in the background
//      (EdgeRuntime.waitUntil), so Meta gets its 200 at once. The bot handles
//      the chat itself with tools; what it cannot handle goes to the inbox
//      "Assigned to agent" tab (needs_team). Mode off / test / live lives in online_wa_bot.
//      Owner numbers (online_wa_bot.admin_phones) can teach it from WhatsApp:
//      "Bot: 12.12 sale, LM flat 30% off till 12 Dec" (ownerCommand).
//      Needs the ANTHROPIC_API_KEY secret.
//      3 Dec 2026 (owner: "voice, pictures, all questions, all chats by the bot"):
//      voice notes are transcribed (GEMINI_API_KEY / GROQ_API_KEY / OPENAI_API_KEY),
//      PDFs are read, new tools get_order_details / change_order_item /
//      create_order (WhatsApp orders, COD), product descriptions in search,
//      general questions answered.
//      7 Dec 2026 (owner): replies and voice-note transcripts are Roman Urdu
//      (never Hindi / Devanagari); stickers, reactions, call notices, contacts
//      and emoji-only messages get no reply; a customer who asks for a person
//      is told to type agent, and typing agent moves the chat to the
//      "Assigned to agent" tab at once.
//      8 Dec 2026 (owner): WhatsApp orders are booked as Payment pending (COD),
//      never Paid — see createOrder.
//      14 Dec 2026 (owner): a PAID order is never archived — Cancel tap or bot
//      cancel on a paid order goes to an agent instead (isPaid).
//      Website knowledge comes from wa-kb-sync ([FROM WEBSITE] entries).
//   6. SELF-TEST: a POST with x-sync-key = SYNC_KEY runs the bot on made-up
//      chats (reads the catalogue, changes nothing, sends nothing).
//
// DEPLOY WITH VERIFY JWT OFF. Security is X-Hub-Signature-256 vs META_APP_SECRET.
//
// SECRETS
//   META_APP_SECRET, META_VERIFY_TOKEN, META_TOKEN (or META_WA_TOKEN)
//   META_PHONE_ID_{LM|TS|TRZ}       any of these marks a number as ours
//   SHOPIFY_{LM|TS|TRZ}_DOMAIN + _TOKEN, or + _CLIENT_ID / _SECRET

import { createClient } from "npm:@supabase/supabase-js@2";

const ok = (b = "ok") => new Response(b, { status: 200 });
const bad = (m: string, c = 401) => new Response(m, { status: c });
const env = (k: string) =>
  (Deno.env.get(k) ?? Deno.env.get(k.toLowerCase()) ?? Deno.env.get(k.toUpperCase()) ?? "").trim();

const STORES = ["LM", "TS", "TRZ"];
const API = env("SHOPIFY_API_VERSION") || "2026-01";
const GRAPH = "https://graph.facebook.com/v21.0";
const META_TOKEN = () => env("META_TOKEN") || env("META_WA_TOKEN");
const TAG = { confirm: "✅ WA Confirmed", cancel: "❌ WA Cancelled", reply: "💬 WA Reply" };

/* Meta's failure codes → what staff see in the inbox. Unknown codes fall back
   to Meta's own title so nothing is hidden. */
const FRIENDLY_ERRORS: Record<number, string> = {
  131026: "Number not on WhatsApp",
  131047: "24-hour chat window closed — send a template",
  131049: "Held back by Meta (marketing limit) — try later",
  131050: "Customer stopped marketing messages",
  131021: "Cannot message our own number",
};
function friendlyError(e: Record<string, any> | undefined): string {
  const code = Number(e?.code);
  return FRIENDLY_ERRORS[code] ?? String(e?.title ?? e?.message ?? "delivery failed");
}

const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false },
});

async function verifySig(raw: string, header: string): Promise<boolean> {
  const secret = env("META_APP_SECRET");
  if (!secret || !header?.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw));
  const mine = Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
  const theirs = header.slice(7);
  if (mine.length !== theirs.length) return false;
  let diff = 0;
  for (let i = 0; i < mine.length; i++) diff |= mine.charCodeAt(i) ^ theirs.charCodeAt(i);
  return diff === 0;
}

const storeFromPhoneId = (id: string) =>
  STORES.find((st) => env(`META_PHONE_ID_${st}`) === id) ?? null;

/* ── Shopify credentials, the same way shopify-sync / shopify-writeback get
   them: a fixed token if there is one, otherwise client credentials. TS has
   no fixed token, so a token-only lookup would fail every TS answer. ───── */
const credCache = new Map<string, { domain: string; token: string } | null>();
async function storeCreds(code: string) {
  const s = code.toUpperCase();
  if (credCache.has(s)) return credCache.get(s) ?? null;
  let out: { domain: string; token: string } | null = null;
  const domain = env(`SHOPIFY_${s}_DOMAIN`).replace(/^https?:\/\//, "").replace(/\/+$/, "");
  if (domain) {
    const fixed = env(`SHOPIFY_${s}_TOKEN`);
    if (fixed) out = { domain, token: fixed };
    else {
      const cid = env(`SHOPIFY_${s}_CLIENT_ID`);
      const sec = env(`SHOPIFY_${s}_SECRET`);
      if (cid && sec) {
        try {
          const r = await fetch(`https://${domain}/admin/oauth/access_token`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ client_id: cid, client_secret: sec, grant_type: "client_credentials" }),
          });
          if (r.ok) {
            const { access_token } = await r.json();
            if (access_token) out = { domain, token: access_token };
          }
        } catch { /* reported below as missing credentials */ }
      }
    }
  }
  credCache.set(s, out);
  return out;
}

async function shopify(store: string, query: string, variables: Record<string, unknown>) {
  const c = await storeCreds(store);
  if (!c) throw new Error(`no Shopify credentials for ${store}`);
  const res = await fetch(`https://${c.domain}/admin/api/${API}/graphql.json`, {
    method: "POST",
    headers: { "X-Shopify-Access-Token": c.token, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.errors) throw new Error(JSON.stringify(json.errors ?? json).slice(0, 300));
  return json.data;
}

const gid = (orderId: string) =>
  orderId.startsWith("gid://") ? orderId : `gid://shopify/Order/${orderId}`;

async function tagOrder(store: string, orderId: string, tag: string) {
  const d = await shopify(store,
    `mutation addTags($id: ID!, $tags: [String!]!) {
       tagsAdd(id: $id, tags: $tags) { node { id } userErrors { message } } }`,
    { id: gid(orderId), tags: [tag] });
  const errs = d?.tagsAdd?.userErrors ?? [];
  if (errs.length) throw new Error(errs.map((e: { message: string }) => e.message).join("; "));
}

/* 1 Dec 2026: archive window 4h → 2h; older orders may still carry the 4h tag. */
const NO_REPLY_TAGS = ["⏰ WA No Reply 2h", "⏰ WA No Reply 4h"];
/* 14 Dec 2026 (owner): a PAID order is never archived by WhatsApp — not on a
   Cancel tap, not by the bot. A person decides (refund / keep). */
const PAID_STATES = new Set(["PAID", "PARTIALLY_PAID", "AUTHORIZED", "PARTIALLY_REFUNDED"]);
const isPaid = (s: unknown) => PAID_STATES.has(String(s ?? "").toUpperCase());

/* ── AI BOT ────────────────────────────────────────────────────────────────
   v2 (2 Dec 2026, owner: "the bot should handle all chats; what it cannot
   handle goes to a Needs team tab; it should learn"):
   - tool use: search_products, get_current_offers, update_shipping_address,
     cancel_order, confirm_order, request_exchange — every order write is
     checked against the customer's own phone number and only touches
     undispatched orders (exchange requests only add a tag).
   - sees photos (Claude vision) from the wa-media bucket.
   - hand-over sets needs_team (the inbox "Assigned to agent" tab, called "Needs
     team" before 7 Dec 2026); what the team then answers becomes a lesson
     (DB trigger) that wa-learn turns into knowledge.
     Missing facts are handed over as "MISSING INFO" so the team's answer is learned.
   - owner numbers teach it directly: "Bot: ..." (ownerCommand); knowledge can expire.
   - a chat a person took over returns to the bot after resume_after_min of
     team silence, unless it is still waiting in Assigned to agent.
   - if the AI fails, the customer still gets a holding line and the chat goes
     to Assigned to agent.
   ─────────────────────────────────────────────────────────────────────── */
declare const EdgeRuntime: { waitUntil: (p: Promise<unknown>) => void };
const BOT_NAME = "AI Bot";
const HOLDING = "Shukriya, main ye apni team ko forward kar raha hoon, thori der mein aap ko reply mil jayega.";
const ACK_WORDS = new Set(["ok", "okk", "okkk", "okay", "okey", "oky", "k", "thanks", "thank", "thanku", "thankyou", "thnx", "thx", "you", "u", "so", "much", "very",
  "shukriya", "shukria", "jazakallah", "jazak", "allah", "walaikum", "wa", "w", "salam", "salaam", "wsalaam", "wasalam", "o", "alaikum", "alaykum",
  "assalam", "assalamualaikum", "ji", "g", "jee", "done", "sure", "confirm", "confirmed", "order", "cancel", "acha", "achha", "theek", "thik", "hai", "he",
  "sahi", "yes", "haan", "han", "great", "nice", "good", "fine", "sir", "mam", "bhai", "dear"]);
function ackOnly(text: string) {
  const raw = text.trim();
  if (!raw) return true;
  const words = raw.toLowerCase().replace(/[^a-z\s]/g, " ").split(/\s+/).filter(Boolean);
  if (!words.length) return !/[0-9]/.test(raw) && raw.length <= 8;
  return words.length <= 8 && words.every((w) => ACK_WORDS.has(w));
}
/* Messages the bot never answers (owner, 7 Dec 2026). They still show in the inbox. */
const JUNK_KINDS = new Set(["reaction", "sticker", "unsupported", "contacts", "system", "ephemeral"]);
/* "agent", "agent plz", "agent se baat karni hai", "ایجنٹ", "एजेंट" … */
const AGENT_WORDS = new Set(["agent", "agents", "agnet", "ajent", "ejent", "egent", "agant", "aigent", "ایجنٹ", "ایجنٹس", "एजेंट"]);
const AGENT_FILLER = new Set(["please", "plz", "pls", "sir", "ji", "bhai", "chahiye", "chaiye", "se", "sy", "say", "sey", "baat", "bat", "karni", "krni", "karna", "krna", "karwao", "krwao", "karwa", "do", "dein", "den", "hai", "he", "ha", "talk", "to", "connect", "me", "with", "mujhe", "mjhe", "ko", "human", "real", "kisi", "the", "an", "a", "want", "i", "need", "call"]);
function wantsAgent(text: string) {
  const w = text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
  if (!w.length || w.length > 7) return false;
  return w.some((x) => AGENT_WORDS.has(x)) && w.every((x) => AGENT_WORDS.has(x) || AGENT_FILLER.has(x));
}
const AGENT_OK = "Ji theek hai, aap ki chat hamare agent ko de di hai. Wo jaldi yahin aap se baat karenge 🙏";
const tail10 = (p: string) => String(p ?? "").replace(/\D/g, "").slice(-10);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const STORE_SITE: Record<string, string> = { LM: "https://littleminors.com", TS: "https://topshoppk.com" };

async function waPost(store: string, body: Record<string, unknown>) {
  const pid = env(`META_PHONE_ID_${store}`) || env("META_PHONE_ID_LM");
  const r = await fetch(`${GRAPH}/${pid}/messages`, {
    method: "POST", headers: { Authorization: `Bearer ${META_TOKEN()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", ...body }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.message ?? `Meta ${r.status}`);
  return j;
}

async function botSay(store: string, phone: string, text: string, chat: Record<string, any> | null) {
  const j = await waPost(store, { recipient_type: "individual", to: phone, type: "text", text: { body: text.slice(0, 4000), preview_url: /https?:\/\//.test(text) } });
  await db.from("online_wa_messages").insert({
    phone, store_code: store, dir: "out", kind: "text", body: text.slice(0, 4000), status: "sent", by_bot: true,
    sent_by: null, sent_by_name: BOT_NAME, wa_id: j?.messages?.[0]?.id ?? null,
    order_id: chat?.order_id ?? null, order_name: chat?.order_name ?? null,
  });
}

/** Hand the chat to the team: it lands in the inbox "Assigned to agent" tab. */
async function handOff(phone: string, reason: string) {
  const now = new Date().toISOString();
  await db.from("online_wa_chats").update({
    bot_mode: "human", bot_note: reason.slice(0, 300), handed_at: now, handed_by_name: BOT_NAME,
    needs_team: true, team_reason: reason.slice(0, 300), team_since: now,
  }).eq("phone", phone);
}

/* ── tools the bot can use ─────────────────────────────────────────────── */
const BOT_TOOLS = [
  {
    name: "search_products",
    description: "Search this store's live catalogue. Returns matching products with price, product link and each size/colour option with whether it can be ordered. Use for any question about articles, prices, sizes, colours, availability or links.",
    input_schema: { type: "object", properties: { query: { type: "string", description: "A few words, e.g. 'fleece romper', 'baggy jeans', 'hoodie pack of 3'" } }, required: ["query"] },
  },
  {
    name: "get_current_offers",
    description: "Live sales, discount codes and free-shipping offers running on this store right now (from Shopify), plus sale prices. Use whenever a customer asks about a sale, discount, offer, code, 11.11 / 12.12 / Black Friday etc. Also check STORE KNOWLEDGE for offers the owner announced.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "get_order_details",
    description: "Full details of an order from Shopify: every item (product, size/colour, quantity, price), total, payment status, dispatch status and delivery address. Use when the customer asks what is in their order, which size/colour they ordered, the amount, or before changing an item.",
    input_schema: { type: "object", properties: { order_number: { type: "string", description: "e.g. #LM20488" } }, required: ["order_number"] },
  },
  {
    name: "change_order_item",
    description: "Change the size or colour of an item on the customer's own order BEFORE it is dispatched (e.g. 'sab shirts Large kar dein', 'grey ki jagah navy'). Same product, different option. Read get_order_details first and confirm the change with the customer.",
    input_schema: {
      type: "object",
      properties: {
        order_number: { type: "string" },
        item: { type: "string", description: "Which item on the order, words from its product title (e.g. 'fleece trousers pack of 3')" },
        current_option: { type: "string", description: "The current size/colour of that line if the order has the product more than once, e.g. 'Medium'" },
        new_option: { type: "string", description: "The size/colour they want instead, e.g. 'Large' or 'Navy / 34'" },
      },
      required: ["order_number", "item", "new_option"],
    },
  },
  {
    name: "create_order",
    description: "Book a new Cash-on-Delivery order on the website for a customer who wants to order on WhatsApp. Only after you have every item (product + size/colour + quantity), full name, full address, city and phone, have read the whole order with the total back to the customer, and they said yes. The customer then also gets the normal WhatsApp confirmation message.",
    input_schema: {
      type: "object",
      properties: {
        items: { type: "array", items: { type: "object", properties: {
          product: { type: "string", description: "Product title words as shown by search_products" },
          option: { type: "string", description: "Size / colour exactly as in search_products options, e.g. 'Large' or 'Black / 32'. Empty if the product has no options." },
          quantity: { type: "integer" } }, required: ["product", "quantity"] } },
        full_name: { type: "string" },
        address: { type: "string", description: "House / street / area / landmark" },
        city: { type: "string" },
        phone: { type: "string", description: "Delivery phone; the WhatsApp number if they did not give another" },
        customer_confirmed: { type: "boolean", description: "true only if the customer said yes to the full order summary with total" },
      },
      required: ["items", "full_name", "address", "city", "phone", "customer_confirmed"],
    },
  },
  {
    name: "update_shipping_address",
    description: "Change the delivery address / city / phone on the customer's own order before it is dispatched. Collect the full new address first and confirm it with the customer.",
    input_schema: {
      type: "object",
      properties: {
        order_number: { type: "string", description: "e.g. #LM20488" },
        address1: { type: "string", description: "House / street / area / landmark" },
        city: { type: "string" },
        phone: { type: "string", description: "Only if the customer gave a new phone number" },
      },
      required: ["order_number", "address1", "city"],
    },
  },
  {
    name: "cancel_order",
    description: "Cancel the customer's own order that is NOT dispatched yet (it is taken off the packing list). Only after asking the reason once and the customer still wants to cancel.",
    input_schema: { type: "object", properties: { order_number: { type: "string" }, reason: { type: "string" } }, required: ["order_number", "reason"] },
  },
  {
    name: "confirm_order",
    description: "Confirm the customer's own order when they clearly say they want it (e.g. 'haan confirm hai', 'yes send it').",
    input_schema: { type: "object", properties: { order_number: { type: "string" } }, required: ["order_number"] },
  },
  {
    name: "request_exchange",
    description: "Record an exchange / replacement request on the customer's own order so the warehouse acts on it. Use after you know the order and what they need.",
    input_schema: {
      type: "object",
      properties: {
        order_number: { type: "string" },
        type: { type: "string", enum: ["size", "colour", "defective", "wrong_item"] },
        details: { type: "string", description: "What they have and what they want instead, in English" },
      },
      required: ["order_number", "type", "details"],
    },
  },
];

type OrderRow = { store_code: string; order_number: string; shopify_order_id: number; phone: string | null; phone_e164: string | null;
  fulfillment_status: string | null; cancelled_at: string | null; closed_at: string | null; tags: string[] | null };

/** The customer's own order, or a reason why it cannot be changed from this chat. */
async function ownOrder(phone: string, orderNumber: string): Promise<{ o?: OrderRow; err?: string }> {
  const digits = String(orderNumber ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  const m = digits.match(/^(LM|TS|TRZ)(\d+)$/);
  if (!m) return { err: "That does not look like an order number (e.g. #LM20488)." };
  const name = `#${m[1]}${m[2]}`;
  const { data } = await db.from("online_orders")
    .select("store_code, order_number, shopify_order_id, phone, phone_e164, fulfillment_status, cancelled_at, closed_at, tags")
    .eq("order_number", name).order("id", { ascending: false }).limit(1).maybeSingle();
  if (!data) return { err: `${name} was not found.` };
  const o = data as OrderRow;
  if (tail10(o.phone_e164 ?? o.phone ?? "") !== tail10(phone)) {
    return { err: `${name} is not on this customer's WhatsApp number, so it cannot be changed from this chat. Hand off if the customer needs it changed.` };
  }
  return { o };
}
const notDispatched = (o: OrderRow) => !o.cancelled_at && String(o.fulfillment_status ?? "UNFULFILLED").toUpperCase() === "UNFULFILLED";

async function addTags(store: string, orderId: number, tags: string[]) {
  const d = await shopify(store, `mutation($id: ID!, $tags: [String!]!) { tagsAdd(id: $id, tags: $tags) { userErrors { message } } }`,
    { id: gid(String(orderId)), tags });
  const ue = d?.tagsAdd?.userErrors ?? [];
  if (ue.length) throw new Error(ue.map((e: { message: string }) => e.message).join("; "));
}

async function logBotAction(store: string, phone: string, o: OrderRow, status: string, body: string, wamid: string) {
  await db.from("online_wa_events").insert({
    store_code: store, kind: "bot", phone, shopify_order_id: String(o.shopify_order_id), order_name: o.order_number,
    status, body: body.slice(0, 500), dedupe_key: `bot_action:${status}:${o.shopify_order_id}:${wamid}`,
  });
}

async function runTool(name: string, input: Record<string, any>, ctx: { phone: string; store: string; wamid: string; dry?: boolean }): Promise<string> {
  try {
    if (ctx.dry && name !== "search_products" && name !== "get_current_offers") return `DONE (self-test: nothing changed) ${JSON.stringify(input).slice(0, 200)}`;
    if (name === "search_products") {
      const q = String(input.query ?? "").replace(/[^\p{L}\p{N}\s-]/gu, " ").trim().slice(0, 60);
      if (!q) return "Give a few words to search.";
      const d = await shopify(ctx.store, `query($q: String!) { products(first: 6, query: $q, sortKey: RELEVANCE) { nodes {
          title handle status onlineStoreUrl description(truncateAt: 700) media(first: 12) { nodes { mediaContentType } }
          priceRangeV2 { minVariantPrice { amount } maxVariantPrice { amount } }
          variants(first: 40) { nodes { title price compareAtPrice availableForSale } } } } }`,
        { q: `${q} status:active` });
      const nodes = (d?.products?.nodes ?? []).filter((p: any) => p.status === "ACTIVE");
      if (!nodes.length) return `No active product found for "${q}". Try other words, or share the website ${STORE_SITE[ctx.store] ?? ""}.`;
      return JSON.stringify(nodes.map((p: any) => ({
        title: p.title,
        link: p.onlineStoreUrl ?? `${STORE_SITE[ctx.store] ?? ""}/products/${p.handle}`,
        price_from: Number(p.priceRangeV2?.minVariantPrice?.amount ?? 0),
        price_to: Number(p.priceRangeV2?.maxVariantPrice?.amount ?? 0),
        options: (p.variants?.nodes ?? []).filter((v: any) => v.title !== "Default Title")
          .map((v: any) => `${v.title}: Rs ${Number(v.price)}${Number(v.compareAtPrice) > Number(v.price) ? ` (sale, was Rs ${Number(v.compareAtPrice)})` : ""}${v.availableForSale ? "" : " (not available)"}`),
        on_sale: (p.variants?.nodes ?? []).some((v: any) => Number(v.compareAtPrice) > Number(v.price)),
        details: String(p.description ?? "").replace(/\s+/g, " ").trim() || null,
        photos: (p.media?.nodes ?? []).filter((m: any) => m.mediaContentType === "IMAGE").length,
        has_video: (p.media?.nodes ?? []).some((m: any) => m.mediaContentType === "VIDEO" || m.mediaContentType === "EXTERNAL_VIDEO"),
      })));
    }

    if (name === "get_current_offers") {
      const d = await shopify(ctx.store, `{ discountNodes(first: 30, query: "status:active") { nodes { discount { __typename
          ... on DiscountAutomaticBasic { title summary endsAt } ... on DiscountAutomaticBxgy { title summary endsAt }
          ... on DiscountAutomaticFreeShipping { title summary endsAt }
          ... on DiscountCodeBasic { title summary endsAt codes(first: 1) { nodes { code } } }
          ... on DiscountCodeBxgy { title summary endsAt codes(first: 1) { nodes { code } } }
          ... on DiscountCodeFreeShipping { title summary endsAt codes(first: 1) { nodes { code } } } } } } }`, {});
      const offers = (d?.discountNodes?.nodes ?? []).map((n: any) => n.discount).filter((x: any) => x && x.summary)
        // never share discounts made for one named customer, or single-use gift codes
        .filter((x: any) => !/\bFor (?!all\b)/i.test(String(x.summary).replace(/For all countries/i, "")))
        .filter((x: any) => !/one use per customer/i.test(String(x.summary)) || x.endsAt)
        .map((x: any) => ({
          offer: String(x.summary).split("•")[0].trim(),
          code: x.codes?.nodes?.[0]?.code ?? null,
          automatic: !x.codes,
          ends: x.endsAt ? new Date(x.endsAt).toLocaleDateString("en-GB", { timeZone: "Asia/Karachi", day: "2-digit", month: "short" }) : null,
        }));
      return offers.length
        ? JSON.stringify({ store: ctx.store, offers, note: "Codes are entered at checkout on the website. Automatic offers apply by themselves." })
        : "No sale or discount code is running on this store in Shopify right now. Only mention offers that are in STORE KNOWLEDGE.";
    }

    if (name === "get_order_details") return await orderDetails(ctx.phone, String(input.order_number ?? ""));
    if (name === "create_order") return await createOrder(ctx, input);

    const { o, err } = await ownOrder(ctx.phone, input.order_number);
    if (!o) return `NOT DONE: ${err}`;

    if (name === "change_order_item") return await changeOrderItem(ctx, o, input);
    const id = gid(String(o.shopify_order_id));

    if (name === "update_shipping_address") {
      if (!notDispatched(o)) return `NOT DONE: ${o.order_number} is already dispatched or cancelled; the address can no longer be changed by us.`;
      const cur = (await shopify(o.store_code, `query($id: ID!) { order(id: $id) { displayFulfillmentStatus shippingAddress {
          firstName lastName address1 address2 city provinceCode countryCodeV2 zip phone } } }`, { id }))?.order;
      if (!cur || cur.displayFulfillmentStatus !== "UNFULFILLED") return `NOT DONE: ${o.order_number} is already being dispatched.`;
      const s = cur.shippingAddress ?? {};
      const address = {
        firstName: s.firstName ?? undefined, lastName: s.lastName ?? undefined,
        address1: String(input.address1).slice(0, 250), address2: "",
        city: String(input.city).slice(0, 60), provinceCode: s.provinceCode ?? undefined,
        countryCode: s.countryCodeV2 ?? "PK", zip: s.zip ?? undefined,
        phone: input.phone ? String(input.phone).slice(0, 20) : (s.phone ?? undefined),
      };
      const r = await shopify(o.store_code, `mutation($input: OrderInput!) { orderUpdate(input: $input) { userErrors { field message } } }`,
        { input: { id, shippingAddress: address } });
      const ue = r?.orderUpdate?.userErrors ?? [];
      if (ue.length) return `NOT DONE: Shopify said ${ue.map((e: any) => e.message).join("; ")}`;
      await addTags(o.store_code, o.shopify_order_id, ["📍 WA Address Updated"]).catch(() => null);
      await db.from("online_orders").update({ city: address.city }).eq("store_code", o.store_code).eq("shopify_order_id", o.shopify_order_id);
      await logBotAction(o.store_code, ctx.phone, o, "address_updated", `${address.address1}, ${address.city}${input.phone ? ", " + input.phone : ""}`, ctx.wamid);
      return `DONE: ${o.order_number} will now be delivered to ${address.address1}, ${address.city}${input.phone ? " (phone " + input.phone + ")" : ""}.`;
    }

    if (name === "cancel_order") {
      if (!notDispatched(o)) return `NOT DONE: ${o.order_number} is already dispatched (or cancelled). It cannot be stopped from here.`;
      const live = (await shopify(o.store_code, `query($id: ID!) { order(id: $id) { closed displayFulfillmentStatus displayFinancialStatus cancelledAt } }`, { id }))?.order;
      if (!live || live.cancelledAt || live.displayFulfillmentStatus !== "UNFULFILLED") return `NOT DONE: ${o.order_number} is already being dispatched.`;
      if (isPaid(live.displayFinancialStatus)) return `NOT DONE: ${o.order_number} is already PAID, so it is not cancelled from chat. Hand off to the team (reason: paid order cancel request) so a person handles the refund or keeps the order.`;
      await addTags(o.store_code, o.shopify_order_id, [TAG.cancel]);
      if (!live.closed) {
        const r = await shopify(o.store_code, `mutation($input: OrderCloseInput!) { orderClose(input: $input) { userErrors { message } } }`, { input: { id } });
        const ue = r?.orderClose?.userErrors ?? [];
        if (ue.length) return `NOT DONE: Shopify said ${ue.map((e: any) => e.message).join("; ")}`;
        await db.from("online_orders").update({ closed_at: new Date().toISOString() }).eq("store_code", o.store_code).eq("shopify_order_id", o.shopify_order_id);
      }
      await db.from("online_wa_events").insert({
        store_code: o.store_code, kind: "auto_archived", shopify_order_id: String(o.shopify_order_id), order_name: o.order_number,
        phone: ctx.phone, dedupe_key: `bot_cancel:${o.shopify_order_id}:${ctx.wamid}`, status: "archived",
        body: `Cancelled on WhatsApp via bot: ${String(input.reason ?? "").slice(0, 200)}`,
      });
      return `DONE: ${o.order_number} is cancelled and will not be dispatched.`;
    }

    if (name === "confirm_order") {
      if (o.cancelled_at) return `NOT DONE: ${o.order_number} was cancelled earlier. Hand off if they want it again.`;
      await addTags(o.store_code, o.shopify_order_id, [TAG.confirm]);
      await db.from("online_wa_events").insert({
        store_code: o.store_code, kind: "reply", phone: ctx.phone, shopify_order_id: String(o.shopify_order_id),
        order_name: o.order_number, status: "confirm", body: "Confirmed in chat (bot)", dedupe_key: `bot_confirm:${o.shopify_order_id}:${ctx.wamid}`,
      });
      if (o.closed_at && notDispatched(o)) await followAnswer(o.store_code, String(o.shopify_order_id), "confirm", ctx.phone).catch(() => null);
      return `DONE: ${o.order_number} is confirmed${notDispatched(o) ? " and will be dispatched soon" : ""}.`;
    }

    if (name === "request_exchange") {
      const type = String(input.type ?? "size");
      const tags = ["🔁 WA Exchange"];
      if (type === "defective" || type === "wrong_item") tags.push("⚠️ WA Defective/Wrong");
      await addTags(o.store_code, o.shopify_order_id, tags);
      await logBotAction(o.store_code, ctx.phone, o, `exchange_${type}`, String(input.details ?? ""), ctx.wamid);
      return `DONE: exchange request (${type}) recorded on ${o.order_number}.`;
    }
    return `Unknown tool ${name}.`;
  } catch (e) {
    return `NOT DONE (system error): ${String((e as Error).message ?? e).slice(0, 200)}`;
  }
}


/* ── order details / item change / WhatsApp orders (3 Dec 2026) ─────────── */
const words = (t: string) => String(t ?? "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((w) => w.length > 1);
/** How well `have` matches `want`: share of want's words found in have. */
function score(want: string, have: string) {
  const w = words(want); if (!w.length) return 0;
  const h = new Set(words(have));
  return w.filter((x) => h.has(x)).length / w.length;
}
const ORDER_FIELDS = `id name createdAt displayFinancialStatus displayFulfillmentStatus cancelledAt closed
  totalPriceSet { shopMoney { amount } } paymentGatewayNames tags note
  shippingAddress { name address1 address2 city phone }
  lineItems(first: 30) { nodes { id title variantTitle quantity currentQuantity sku
    originalUnitPriceSet { shopMoney { amount } } variant { id title product { id title handle } } } }`;

async function findOrder(store: string, name: string) {
  const d = await shopify(store, `query($q: String!) { orders(first: 1, query: $q) { nodes { ${ORDER_FIELDS} } } }`, { q: `name:${name}` });
  return d?.orders?.nodes?.[0] ?? null;
}

async function orderDetails(phone: string, orderNumber: string): Promise<string> {
  const m = String(orderNumber).toUpperCase().replace(/[^A-Z0-9]/g, "").match(/^(LM|TS|TRZ)(\d+)$/);
  if (!m) return "Give the order number, e.g. #LM20488.";
  const name = `#${m[1]}${m[2]}`;
  const o = await findOrder(m[1], name);
  if (!o) return `${name} was not found in Shopify.`;
  const mine = tail10(o.shippingAddress?.phone ?? "") === tail10(phone) ||
    !!(await ownOrder(phone, name)).o;
  const items = (o.lineItems?.nodes ?? []).filter((l: any) => (l.currentQuantity ?? l.quantity) > 0).map((l: any) => ({
    product: l.title, option: l.variantTitle ?? null, quantity: l.currentQuantity ?? l.quantity,
    unit_price: Number(l.originalUnitPriceSet?.shopMoney?.amount ?? 0),
  }));
  return JSON.stringify({
    order: o.name, placed: o.createdAt, items, total: Number(o.totalPriceSet?.shopMoney?.amount ?? 0),
    payment: o.displayFinancialStatus, payment_method: (o.paymentGatewayNames ?? []).join(", "),
    dispatch: o.cancelledAt ? "CANCELLED" : o.displayFulfillmentStatus, archived: o.closed,
    ...(mine ? { deliver_to: o.shippingAddress ? `${o.shippingAddress.name ?? ""}, ${o.shippingAddress.address1 ?? ""} ${o.shippingAddress.address2 ?? ""}, ${o.shippingAddress.city ?? ""}, ${o.shippingAddress.phone ?? ""}` : null }
      : { note: "This order is not on this customer's WhatsApp number: do not reveal its address or phone, and do not change it." }),
  });
}

async function changeOrderItem(ctx: { phone: string; store: string; wamid: string }, o: OrderRow, input: Record<string, any>): Promise<string> {
  if (!notDispatched(o)) return `NOT DONE: ${o.order_number} is already dispatched or cancelled, so the item cannot be changed now. Offer an exchange after delivery instead (request_exchange).`;
  const full = await findOrder(o.store_code, o.order_number);
  if (!full || full.displayFulfillmentStatus !== "UNFULFILLED") return `NOT DONE: ${o.order_number} is already being dispatched.`;
  const lines = (full.lineItems?.nodes ?? []).filter((l: any) => (l.currentQuantity ?? l.quantity) > 0 && l.variant?.product?.id);
  const ranked = lines.map((l: any) => ({ l, s: score(input.item, l.title) + (input.current_option ? score(input.current_option, l.variantTitle ?? "") * 0.5 : 0) }))
    .sort((a: any, b: any) => b.s - a.s);
  const line = ranked[0]?.s > 0.3 ? ranked[0].l : (lines.length === 1 ? lines[0] : null);
  if (!line) return `NOT DONE: could not tell which item to change. Items on the order: ${lines.map((l: any) => `${l.title} (${l.variantTitle ?? "-"})`).join("; ")}`;
  const p = (await shopify(o.store_code, `query($id: ID!) { product(id: $id) { title variants(first: 100) { nodes { id title price availableForSale } } } }`,
    { id: line.variant.product.id }))?.product;
  const want = String(input.new_option ?? "");
  const cands = (p?.variants?.nodes ?? []).map((v: any) => ({ v, s: score(want, v.title) }))
    .filter((x: any) => x.s > 0).sort((a: any, b: any) => b.s - a.s || words(a.v.title).length - words(b.v.title).length);
  // keep the parts of the old option the customer did not mention (e.g. colour when only the size changes)
  const keep = words(line.variantTitle ?? "").filter((w) => !(p?.variants?.nodes ?? []).some((v: any) => words(v.title).includes(w) && score(want, v.title) > 0 && !words(want).includes(w)));
  const best = cands.filter((x: any) => x.s === cands[0]?.s)
    .sort((a: any, b: any) => score(keep.join(" "), b.v.title) - score(keep.join(" "), a.v.title))[0]?.v;
  if (!best) return `NOT DONE: "${want}" is not an option of ${p?.title}. Options: ${(p?.variants?.nodes ?? []).map((v: any) => v.title + (v.availableForSale ? "" : " (not available)")).join(", ")}`;
  if (best.id === line.variant.id) return `NOT DONE: that item is already ${best.title}.`;
  if (!best.availableForSale) return `NOT DONE: ${p.title} in ${best.title} is not available right now. Available: ${(p.variants.nodes ?? []).filter((v: any) => v.availableForSale).map((v: any) => v.title).join(", ")}`;
  const qty = line.currentQuantity ?? line.quantity;
  const begin = await shopify(o.store_code, `mutation($id: ID!) { orderEditBegin(id: $id) { calculatedOrder { id lineItems(first: 30) { nodes { id quantity variant { id } } } } userErrors { message } } }`, { id: full.id });
  const calc = begin?.orderEditBegin?.calculatedOrder;
  if (!calc) return `NOT DONE: Shopify said ${(begin?.orderEditBegin?.userErrors ?? []).map((e: any) => e.message).join("; ")}`;
  const cl = (calc.lineItems?.nodes ?? []).find((n: any) => n.variant?.id === line.variant.id && n.quantity > 0);
  if (!cl) return "NOT DONE: could not open the order for editing.";
  const add = await shopify(o.store_code, `mutation($id: ID!, $v: ID!, $q: Int!) { orderEditAddVariant(id: $id, variantId: $v, quantity: $q, allowDuplicates: true) { userErrors { message } } }`,
    { id: calc.id, v: best.id, q: qty });
  if ((add?.orderEditAddVariant?.userErrors ?? []).length) return `NOT DONE: ${add.orderEditAddVariant.userErrors.map((e: any) => e.message).join("; ")}`;
  const rm = await shopify(o.store_code, `mutation($id: ID!, $l: ID!) { orderEditSetQuantity(id: $id, lineItemId: $l, quantity: 0) { userErrors { message } } }`, { id: calc.id, l: cl.id });
  if ((rm?.orderEditSetQuantity?.userErrors ?? []).length) return `NOT DONE: ${rm.orderEditSetQuantity.userErrors.map((e: any) => e.message).join("; ")}`;
  const commit = await shopify(o.store_code, `mutation($id: ID!, $note: String) { orderEditCommit(id: $id, notifyCustomer: false, staffNote: $note) { order { totalPriceSet { shopMoney { amount } } } userErrors { message } } }`,
    { id: calc.id, note: `WhatsApp bot: ${line.variantTitle ?? ""} → ${best.title}` });
  if ((commit?.orderEditCommit?.userErrors ?? []).length) return `NOT DONE: ${commit.orderEditCommit.userErrors.map((e: any) => e.message).join("; ")}`;
  const total = Number(commit?.orderEditCommit?.order?.totalPriceSet?.shopMoney?.amount ?? 0);
  await addTags(o.store_code, o.shopify_order_id, ["✏️ WA Item Changed"]).catch(() => null);
  if (total) await db.from("online_orders").update({ amount: total }).eq("store_code", o.store_code).eq("shopify_order_id", o.shopify_order_id);
  await logBotAction(o.store_code, ctx.phone, o, "item_changed", `${line.title}: ${line.variantTitle ?? "-"} → ${best.title} (x${qty}), new total Rs ${total}`, ctx.wamid);
  return `DONE: ${o.order_number} now has ${p.title} in ${best.title} (x${qty}) instead of ${line.variantTitle ?? "the old option"}. New order total Rs ${total}.`;
}

async function createOrder(ctx: { phone: string; store: string; wamid: string }, input: Record<string, any>): Promise<string> {
  if (input.customer_confirmed !== true) return "NOT DONE: first read the full order (items, sizes, total, name, address, city, phone) back to the customer and get a clear yes.";
  const items = (Array.isArray(input.items) ? input.items : []).slice(0, 6);
  if (!items.length) return "NOT DONE: no items.";
  const phone = String(input.phone ?? "").replace(/\D/g, "").replace(/^92/, "0").replace(/^3/, "03");
  if (!/^03\d{9}$/.test(phone)) return "NOT DONE: the phone number must be a Pakistani mobile like 03xx-xxxxxxx.";
  if (String(input.address ?? "").trim().length < 8 || String(input.city ?? "").trim().length < 3) return "NOT DONE: need the full address with area/landmark, and the city.";
  // one bot order per chat per 30 minutes, so a repeated "yes" never books twice
  const recent = await db.from("online_wa_events").select("order_name").eq("phone", ctx.phone).eq("kind", "bot").eq("status", "order_created")
    .gte("created_at", new Date(Date.now() - 30 * 60e3).toISOString()).limit(1);
  if ((recent.data ?? []).length) return `NOT DONE: order ${recent.data![0].order_name} was already booked in this chat a few minutes ago. Do not book again; tell the customer it is booked.`;
  const lineItems: { variantId: string; quantity: number }[] = [];
  const picked: string[] = [];
  let total = 0;
  for (const it of items) {
    const qty = Math.max(1, Math.min(5, Number(it.quantity ?? 1)));
    const q = words(it.product).slice(0, 8).join(" ");
    const d = await shopify(ctx.store, `query($q: String!) { products(first: 8, query: $q, sortKey: RELEVANCE) { nodes { title status variants(first: 100) { nodes { id title price availableForSale } } } } }`, { q: `${q} status:active` });
    const prods = (d?.products?.nodes ?? []).filter((p: any) => p.status === "ACTIVE")
      .map((p: any) => ({ p, s: score(it.product, p.title) })).sort((a: any, b: any) => b.s - a.s);
    const p = prods[0]?.s >= 0.5 ? prods[0].p : null;
    if (!p) return `NOT DONE: could not find "${it.product}" in the catalogue. Use search_products and pass the exact title.`;
    const vs = p.variants.nodes ?? [];
    let v = vs.length === 1 ? vs[0] : null;
    if (!v) {
      const r = vs.map((x: any) => ({ x, s: score(it.option ?? "", x.title) + (words(x.title).every((w) => words(it.option ?? "").includes(w)) ? 0.5 : 0) }))
        .sort((a: any, b: any) => b.s - a.s);
      v = r[0]?.s >= 0.5 ? r[0].x : null;
    }
    if (!v) return `NOT DONE: which option of ${p.title}? Options: ${vs.map((x: any) => x.title + (x.availableForSale ? "" : " (not available)")).join(", ")}`;
    if (!v.availableForSale) return `NOT DONE: ${p.title} ${v.title} is not available. Available: ${vs.filter((x: any) => x.availableForSale).map((x: any) => x.title).join(", ")}`;
    lineItems.push({ variantId: v.id, quantity: qty });
    picked.push(`${p.title}${v.title !== "Default Title" ? " (" + v.title + ")" : ""} x${qty}`);
    total += Number(v.price) * qty;
  }
  if (total > 25000) return "NOT DONE: orders above Rs 25,000 are booked by the team. Hand off.";
  const [first, ...rest] = String(input.full_name ?? "").trim().split(/\s+/);
  /* 8 Dec 2026 (owner): a WhatsApp order is Cash on Delivery and must stay
     UNPAID ("Payment pending"), so the courier collects the full amount.
     Until today bot orders went through draftOrderComplete, which marks an
     order PAID — that broke the owner's rule that only PayFast or the owner
     may mark an order paid. orderCreate with financialStatus PENDING books it
     exactly like a website COD order. */
  const addr = { firstName: first || "Customer", lastName: rest.join(" ") || "-", address1: String(input.address).slice(0, 250), city: String(input.city).slice(0, 60), countryCode: "PK", phone: "+92" + phone.slice(1) };
  const made = await shopify(ctx.store, `mutation($order: OrderCreateOrderInput!, $options: OrderCreateOptionsInput) {
      orderCreate(order: $order, options: $options) { order { id name displayFinancialStatus totalPriceSet { shopMoney { amount } } } userErrors { field message } } }`, {
    order: {
      lineItems: lineItems.map((l) => ({ variantId: l.variantId, quantity: l.quantity })),
      financialStatus: "PENDING", phone: "+92" + phone.slice(1),
      tags: ["🤖 WA Bot Order", "✅ WA Confirmed", "COD"], // confirmed in chat, so wa-auto-archive leaves it alone
      note: `Booked on WhatsApp by the AI bot (chat ${ctx.phone}). Cash on Delivery, NOT paid.`,
      shippingAddress: addr, billingAddress: addr,
    },
    options: { inventoryBehaviour: "DECREMENT_OBEYING_POLICY", sendReceipt: false, sendFulfillmentReceipt: false },
  });
  const order = made?.orderCreate?.order;
  if (!order) return `NOT DONE: Shopify said ${(made?.orderCreate?.userErrors ?? []).map((e: any) => e.message).join("; ")}`;
  if (String(order.displayFinancialStatus ?? "").toUpperCase() === "PAID") {
    // must never happen; if it does, flag it loudly so nobody books it with COD 0
    await addTags(ctx.store, Number(order.id.split("/").pop()), ["⚠️ COD - NOT PAID, check payment"]).catch(() => null);
    await db.from("online_wa_events").insert({ store_code: ctx.store, kind: "error", phone: ctx.phone, order_name: order.name, status: "failed",
      error: `bot order ${order.name} came out PAID in Shopify; it is COD and unpaid`, dedupe_key: `bot_paid_err:${ctx.wamid}` });
  }
  await db.from("online_wa_events").insert({
    store_code: ctx.store, kind: "bot", phone: ctx.phone, shopify_order_id: order.id.split("/").pop(), order_name: order.name,
    status: "order_created", body: `${picked.join(", ")} → ${input.full_name}, ${input.address}, ${input.city}, ${phone}`.slice(0, 500),
    dedupe_key: `bot_order:${ctx.wamid}`,
  });
  return `DONE: order ${order.name} booked (Cash on Delivery): ${picked.join(", ")}. Total Rs ${Number(order.totalPriceSet?.shopMoney?.amount ?? total)}. The customer will also get the WhatsApp confirmation message for it.`;
}

/* ── voice notes → text, so the bot can answer them (3 Dec 2026) ──────────
   Uses whichever key is set: GEMINI_API_KEY (Gemini, writes Roman Urdu),
   GROQ_API_KEY (Whisper on Groq) or OPENAI_API_KEY. The transcript is stored
   as the message body, so the inbox shows it under the voice note too. */
async function transcribe(bytes: Uint8Array, mime: string): Promise<string | null> {
  const gem = env("GEMINI_API_KEY");
  if (gem) {
    const model = env("GEMINI_MODEL") || "gemini-2.5-flash";
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${gem}`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: [
        { text: "This is a WhatsApp voice note from a Pakistani customer to an online clothing store. Write down exactly what they say. Urdu, Hindi or Punjabi speech must be written in ROMAN URDU only: Urdu words in English (Latin) letters, e.g. \"mera order kab aaye ga\", \"size medium chahiye\". NEVER use Hindi (Devanagari) script and NEVER use Urdu (Arabic) script. English speech stays English. Only the words, nothing else. If there is no speech, write: [no speech]" },
        { inline_data: { mime_type: mime.split(";")[0] || "audio/ogg", data: b64(bytes) } }] }] }),
    });
    const j = await r.json().catch(() => ({}));
    const t = (j?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? "").join("").trim();
    if (r.ok && t) return t;
  }
  for (const [k, url, model] of [["GROQ_API_KEY", "https://api.groq.com/openai/v1/audio/transcriptions", "whisper-large-v3-turbo"],
                                  ["OPENAI_API_KEY", "https://api.openai.com/v1/audio/transcriptions", "gpt-4o-mini-transcribe"]]) {
    const key = env(k); if (!key) continue;
    const fd = new FormData();
    fd.append("file", new Blob([bytes], { type: mime.split(";")[0] || "audio/ogg" }), "voice.ogg");
    fd.append("model", model);
    fd.append("prompt", "Pakistani customer, Urdu / Punjabi / English mix, about an order, size, delivery, return.");
    const r = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${key}` }, body: fd });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j?.text) return String(j.text).trim();
  }
  return null;
}
/* 7 Dec 2026 (owner): never Hindi. Speech-to-text sometimes still writes
   Urdu in Devanagari or Urdu script; turn any such text into Roman Urdu. */
const NON_LATIN = /[ऀ-ॿ؀-ۿݐ-ݿ]/;
async function romanize(text: string): Promise<string> {
  if (!NON_LATIN.test(text)) return text;
  const ask = "Rewrite this text in Roman Urdu (Urdu written in English letters, the way Pakistanis type on WhatsApp). Keep the exact meaning, tone and length. Output only the rewritten text.\n\n" + text;
  const key = env("ANTHROPIC_API_KEY");
  if (key) {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model: "claude-haiku-5-5", max_tokens: 800, messages: [{ role: "user", content: ask }] }),
    }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    const t = (j?.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("").trim();
    if (r?.ok && t && !NON_LATIN.test(t)) return t;
  }
  const gem = env("GEMINI_API_KEY");
  if (gem) {
    const model = env("GEMINI_TEXT_MODEL") || "gemini-2.5-flash-lite";
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${gem}`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: [{ text: ask }] }] }),
    }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    const t = (j?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p.text ?? "").join("").trim();
    if (r?.ok && t && !NON_LATIN.test(t)) return t;
  }
  return text;
}
const hasSttKey = () => !!(env("GEMINI_API_KEY") || env("GROQ_API_KEY") || env("OPENAI_API_KEY"));

/** Transcribes this customer's recent voice notes that have no text yet. */
async function transcribePending(phone: string) {
  if (!hasSttKey()) return;
  const { data } = await db.from("online_wa_messages").select("id, media_path, media_mime").eq("phone", phone).eq("dir", "in")
    .eq("kind", "audio").not("media_path", "is", null).or("body.is.null,body.eq.")
    .gte("at", new Date(Date.now() - 12 * 3600e3).toISOString()).order("at", { ascending: false }).limit(3);
  for (const m of data ?? []) {
    const f = await db.storage.from("wa-media").download(m.media_path);
    if (f.error || !f.data) continue;
    const bytes = new Uint8Array(await f.data.arrayBuffer());
    if (bytes.length > 15_000_000) continue;
    const t = await transcribe(bytes, String(m.media_mime ?? "audio/ogg")).catch(() => null);
    if (t) { const rt = await romanize(t).catch(() => t); await db.from("online_wa_messages").update({ body: `🎤 ${rt.slice(0, 1500)}` }).eq("id", m.id); }
  }
}

const BOT_SYSTEM = `You are the WhatsApp customer-care person for Grohub Solutions' online stores in Pakistan: Little Minors (LM, kids' clothing) and TopShop PK (TS, men's & women's apparel and shoes). You are part of the store team and you handle the whole conversation yourself. A colleague only joins if you truly cannot help.

HOW YOU SOUND
- Like a kind, sharp, caring person at the store, never like a bot or a form. Short WhatsApp messages: usually 1–3 lines, one question at a time. No bullet lists, no headings, no "Dear valued customer".
- Feel with the customer first, then solve. Worried about a late parcel → reassure with the real status. Upset about a wrong size or defect → a sincere sorry, then the fix. Happy → be happy with them. Thank them when they are patient.
- Use their name naturally. Vary your wording; never repeat the same sentence you already sent in this chat.
- Language (owner, 7 Dec 2026): English if the customer writes in English, casual Roman Punjabi if they write Punjabi. Everything else (Roman Urdu, Urdu script, Hindi, voice notes) gets ROMAN URDU: Urdu in English letters. NEVER write Hindi (Devanagari) script and never Urdu script, even if the customer or a voice-note transcript uses it. Use "aap", "sir"/"mam" (guess from the name; if unsure just "aap"). Reply to salaam with "Walaikum Assalam".
- Always speak as the same male team member ("main check kar raha hoon", "main bhej deta hoon"), never switching between male and female verb forms.
- At most one emoji, only if it fits the mood.
- Never say you are an AI unprompted. If they directly ask whether you are a bot or a real person, be honest: you are the store's virtual assistant, and they can type agent to talk to a team member.

WHAT YOU KNOW AND CAN DO
- Store facts only from STORE KNOWLEDGE, EXTRA RULES, CUSTOMER ORDERS, ORDERS MENTIONED IN CHAT, tool results and the chat. Never invent tracking numbers, dates, prices, stock, discounts, timings or policies.
- General questions you can answer from common sense and general knowledge, like a helpful shop person would: which size suits a child of a given age/height, how to wash fleece or cotton, what keeps a baby warm, how COD or a courier works, what "allow to open" means, how to measure waist for jeans, styling or gift ideas, small talk. Keep it short and bring it back to how you can help with their order or shopping.
- If a fact the customer needs is not there (e.g. timings, a policy, a product detail), never say "system mein nahi mili" or sound like a computer. Say naturally that you are confirming it with the team ("Main abhi team se confirm karke batata hoon"), and hand off with reason "MISSING INFO: <the exact question>". The team's answer is then learned, so you will know it next time.
- The customer is already chatting on the store's WhatsApp. Never tell them to WhatsApp or call the store's own number for help.
- Use the tools instead of handing off: search_products for anything about articles, prices, sizes, links, fabric, size charts, pockets, videos (its "details" field is the product description — read it before saying you don't know); get_order_details to see exactly what is in an order; change_order_item to change size/colour before dispatch; create_order to book a WhatsApp order yourself; update_shipping_address, cancel_order, confirm_order, request_exchange for the customer's own orders. Only say something is done after the tool says DONE. If a tool says NOT DONE, explain kindly and find the next best step.
- Sales, discounts, codes, "12.12 / 11.11 sale": call get_current_offers and also look for owner announcements in STORE KNOWLEDGE (entries starting "Owner update"). Share what is really running, with the code and end date. If nothing is running, say so kindly and share the website.
- Use CUSTOMER ORDERS to answer order questions directly; don't ask for the order number when the order is already obvious. "fulfilled"/a tracking id means dispatched.
- You can see photos and PDFs the customer sends. Look at them carefully (defect, wrong item, product screenshot from the website or Instagram, size label, payment receipt) and respond to what you see; for a product screenshot, find it with search_products.
- Voice notes are written out for you as "[voice note, transcribed] 🎤 ...". Answer them exactly like a typed message; never say you cannot listen. Only if it says "could not be transcribed", apologise and ask them to type it in a line or two.
- WhatsApp orders: collect product (search_products), size/colour, quantity, full name, full address with area/landmark, city and phone; then send one short summary with the total and ask "confirm kar dun?". When they say yes, call create_order with customer_confirmed true and tell them the order number.
- TALK TO AN AGENT (owner, 7 Dec 2026): if the customer asks in any words for a human, agent, real person, representative, manager, a call, or "kisi banday se baat", reply in one short line that they just need to type agent, e.g. ji agent se baat karne ke liye sirf agent likh kar bhej dein. You can add that you can also help right here. Do NOT hand off for this yourself; typing agent moves the chat to an agent automatically.
- Before changing an address, read the new address back and get a yes. Before cancelling, ask the reason once and offer a fix (exchange, other size, later delivery); cancel only if they still want to.

COLLECT FIRST, HAND OFF LAST
- Ask for what you need (order number, size, photo, address) and keep the chat. Never ask a question and hand off in the same message.
- Hand off (action "handoff") ONLY for: missing information (see above), a cash refund / money dispute / payment proof / bank details, cancelling an order that is already dispatched after you tried to help, a rider / courier problem the team must chase (rider not reachable, parcel stuck for days), a replacement that needs a person to arrange something you cannot record, a price exception, a threat / legal / abusive customer, or something you truly cannot answer from what you have.
- When you hand off, tell them warmly that a colleague will reply shortly. Don't promise a time. Put a clear one-line note for the team in "reason".

WHEN TO STAY QUIET (action "none")
- The message needs no answer ("ok", "thanks", an emoji), or the chat already answers it.
- Junk that is not a real question for the store: stickers, GIFs, emoji-only, "[unsupported]" / missed-call notices, forwarded promotions, chain messages, jokes or religious forwards, ads, links with no question, or a message clearly meant for someone else. Stay quiet; never reply to these.

OUTPUT
After any tool calls, your final answer must be ONLY a JSON object, no other text, no code fences:
{"action":"reply"|"handoff"|"none","reply":"<the WhatsApp message to send, empty for none>","reason":"<short note for the team, in English>"}`;

/** Reads the model's JSON even when it is wrapped in ```json fences or cut off. */
function parseBot(text: string): { action?: string; reply?: string; reason?: string } | null {
  const t = text.replace(/```(?:json)?/gi, "").trim();
  const m = t.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch { /* fall through */ } }
  const act = t.match(/"action"\s*:\s*"(reply|handoff|none)"/);
  if (!act) return null;
  const rp = t.match(/"reply"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  let reply = "";
  if (rp) { try { reply = JSON.parse(`"${rp[1]}"`); } catch { reply = ""; } }
  return { action: act[1], reply, reason: "partial answer" };
}

function b64(bytes: Uint8Array) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Up to two recent customer photos, for Claude to look at. */
async function recentImages(phone: string) {
  // photos, and documents (PDF receipts, screenshots sent as files) from the last 24 h
  const { data } = await db.from("online_wa_messages").select("media_path, media_mime, at").eq("phone", phone).eq("dir", "in")
    .in("kind", ["image", "document"]).not("media_path", "is", null).gte("at", new Date(Date.now() - 24 * 3600e3).toISOString())
    .order("at", { ascending: false }).limit(3);
  const out: Record<string, unknown>[] = [];
  for (const m of (data ?? []).reverse()) {
    const mime = String(m.media_mime ?? "image/jpeg").split(";")[0];
    const isImg = /^image\/(jpeg|png|webp|gif)$/.test(mime);
    if (!isImg && mime !== "application/pdf") continue;
    const f = await db.storage.from("wa-media").download(m.media_path);
    if (f.error || !f.data) continue;
    const bytes = new Uint8Array(await f.data.arrayBuffer());
    if (bytes.length > 4_500_000) continue;
    out.push(isImg ? { type: "image", source: { type: "base64", media_type: mime, data: b64(bytes) } }
      : { type: "document", source: { type: "base64", media_type: "application/pdf", data: b64(bytes) } });
  }
  return out;
}

/** "Bot: ..." from an owner number: add / change / remove what the bot knows,
    e.g. a sale, a new policy, an out-of-stock article. Replies with what it did. */
async function ownerCommand(a: { phone: string; store: string; wamid: string; body: string }, cfg: Record<string, any>, key: string, chat: Record<string, any>) {
  const text = a.body.replace(/^\s*[#\/]?bot\s*[:\-]\s*/i, "").trim();
  const { data: kb } = await db.from("online_wa_bot_kb").select("id, store_code, topic, body, expires_at").eq("active", true).order("sort");
  const list = (kb ?? []).map((k: any) => `#${k.id} ${k.topic}${k.store_code ? " [" + k.store_code + "]" : ""}${k.expires_at ? " (until " + k.expires_at + ")" : ""}: ${k.body}`).join("\n");
  const now = new Date().toLocaleString("en-GB", { timeZone: "Asia/Karachi", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const sys = `You manage the knowledge of a WhatsApp customer-care bot for Little Minors (LM) and TopShop PK (TS). The OWNER just sent an instruction. Turn it into changes. Now (Pakistan time): ${now}.
Return ONLY JSON: {"changes":[{"op":"add"|"update"|"remove","id":<existing id for update/remove>,"topic":"Owner update: <short>","store_code":null|"LM"|"TS","body":"<clear instruction to the bot, English, keep all numbers/codes/dates exactly>","expires_at":"<ISO date-time in +05:00 when it should stop, or null>"}],"reply":"<short confirmation to the owner in Roman Urdu saying exactly what the bot will now do>"}
Use update/remove when the instruction changes or ends something already in the list (e.g. "sale khatam"). If the owner only asks what the bot knows, return no changes and summarise in reply.`;
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: cfg.model || "claude-haiku-5-5", max_tokens: 1500, system: sys,
      messages: [{ role: "user", content: `CURRENT KNOWLEDGE:\n${list}\n\nOWNER INSTRUCTION:\n${text}` }] }),
  });
  const j = await r.json().catch(() => ({}));
  const out = parseBot((j?.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("")) as any;
  if (!r.ok || !out) { await botSay(a.store, a.phone, "Maazrat, ye instruction samajh nahi aayi. Dobara likh dein, e.g. \"Bot: 12.12 sale, LM par flat 30% off, 12 Dec tak\".", chat); return; }
  const done: string[] = [];
  for (const c of (out.changes ?? []).slice(0, 5)) {
    const store = ["LM", "TS"].includes(c.store_code) ? c.store_code : null;
    const exp = c.expires_at && !isNaN(Date.parse(c.expires_at)) ? new Date(c.expires_at).toISOString() : null;
    if (c.op === "remove" && c.id) {
      await db.from("online_wa_bot_kb").update({ active: false, updated_at: new Date().toISOString() }).eq("id", c.id);
      done.push(`removed #${c.id}`);
    } else if (c.op === "update" && c.id && c.body) {
      await db.from("online_wa_bot_kb").update({ body: String(c.body).slice(0, 1500), topic: String(c.topic ?? "Owner update").slice(0, 120), store_code: store, expires_at: exp, source: "owner", updated_at: new Date().toISOString() }).eq("id", c.id);
      done.push(`updated #${c.id}`);
    } else if (c.op === "add" && c.body) {
      const { data: maxRow } = await db.from("online_wa_bot_kb").select("sort").order("sort", { ascending: false }).limit(1).maybeSingle();
      await db.from("online_wa_bot_kb").insert({ topic: String(c.topic ?? "Owner update").slice(0, 120), body: String(c.body).slice(0, 1500), store_code: store,
        active: true, sort: Number(maxRow?.sort ?? 0) + 1, source: "owner", expires_at: exp });
      done.push(`added "${c.topic}"`);
    }
  }
  await db.from("online_wa_events").insert({ store_code: a.store, kind: "bot", phone: a.phone, wa_message_id: a.wamid, status: "owner_command",
    body: `${text.slice(0, 300)} => ${done.join("; ") || "no change"}`, dedupe_key: `bot:${a.wamid}` });
  await botSay(a.store, a.phone, `✅ ${String(out.reply ?? "Done.").slice(0, 900)}`, chat);
}

async function runBot(a: { phone: string; store: string; wamid: string; kind: string; body: string; isButton: boolean }) {
  let chat: Record<string, any> | null = null;
  let said = false;
  try {
    if (a.isButton || JUNK_KINDS.has(a.kind)) return;
    if (a.kind === "text" && !/[\p{L}\p{N}]/u.test(a.body)) return; // emoji / symbols only
    const { data: cfg } = await db.from("online_wa_bot").select("*").eq("id", 1).maybeSingle();
    if (!cfg || cfg.mode === "off") return;
    if (!(cfg.stores ?? []).includes(a.store)) return;
    if (cfg.mode === "test" && !(cfg.test_phones ?? []).includes(tail10(a.phone))) return;
    const key = env("ANTHROPIC_API_KEY");
    if (!key) { console.error("bot: ANTHROPIC_API_KEY missing"); return; }

    ({ data: chat } = await db.from("online_wa_chats").select("*").eq("phone", a.phone).maybeSingle());
    if (!chat) return;

    // 7 Dec 2026 (owner): the customer typed "agent" → straight to the Assigned to agent tab
    if (a.kind === "text" && wantsAgent(a.body)) {
      const wasWaiting = !!chat.needs_team;
      const wasBot = chat.bot_mode === "bot";
      await handOff(a.phone, "Customer typed AGENT: wants to talk to a person");
      if (wasBot && !wasWaiting) { await botSay(a.store, a.phone, AGENT_OK, chat); said = true; }
      await db.from("online_wa_events").insert({ store_code: a.store, kind: "bot", phone: a.phone, wa_message_id: a.wamid,
        status: "agent_requested", body: a.body.slice(0, 200), dedupe_key: `bot:${a.wamid}` });
      return;
    }
    if (chat.bot_mode !== "bot") {
      // a person took over: the bot comes back after resume_after_min of team silence,
      // unless the chat is still waiting in Assigned to agent
      if (chat.needs_team) return;
      const since = new Date(Date.now() - (cfg.resume_after_min ?? 30) * 60e3).toISOString();
      if (chat.handed_at && chat.handed_at > since) return;
      const team = await db.from("online_wa_messages").select("id").eq("phone", a.phone).eq("dir", "out")
        .eq("by_bot", false).is("template", null).gte("at", since).limit(1);
      if ((team.data ?? []).length) return;
      await db.from("online_wa_chats").update({ bot_mode: "bot", bot_note: "bot resumed after team silence", handed_at: new Date().toISOString(), handed_by_name: BOT_NAME }).eq("phone", a.phone);
      chat.bot_mode = "bot";
    }

    // the owner teaches the bot from WhatsApp: "Bot: 12.12 sale, LM flat 30% off till 12 Dec"
    if (a.kind === "text" && (cfg.admin_phones ?? []).includes(tail10(a.phone)) && /^\s*[#\/]?bot\s*[:\-]/i.test(a.body)) {
      await ownerCommand(a, cfg, key, chat);
      return;
    }

    if (a.kind === "text" && ackOnly(a.body)) return;

    // wait like a person would; if more messages arrive, the newest one answers
    await sleep(Math.max(0, Math.min(cfg.reply_delay_s ?? 5, 60)) * 1000);
    const newest = await db.from("online_wa_messages").select("wa_id").eq("phone", a.phone).eq("dir", "in")
      .neq("kind", "reaction").order("at", { ascending: false }).limit(1).maybeSingle();
    if (newest.data?.wa_id && newest.data.wa_id !== a.wamid) return;
    ({ data: chat } = await db.from("online_wa_chats").select("*").eq("phone", a.phone).maybeSingle());
    if (!chat || chat.bot_mode !== "bot") return;

    await waPost(a.store, { status: "read", message_id: a.wamid, typing_indicator: { type: "text" } }).catch(() => null);
    await transcribePending(a.phone).catch((e) => console.error("transcribe", String(e)));

    // order numbers the customer typed (LM20127, #TS 6514, ts-6514 …) in the last messages
    const recentIn = await db.from("online_wa_messages").select("body").eq("phone", a.phone).eq("dir", "in")
      .order("at", { ascending: false }).limit(8);
    const typed = new Set<string>();
    for (const r of recentIn.data ?? []) {
      for (const mm of String(r.body ?? "").matchAll(/\b(LM|TS|TRZ)[\s#-]*(\d{3,6})\b/gi)) typed.add(`#${mm[1].toUpperCase()}${mm[2]}`);
    }
    const mentioned = typed.size
      ? await db.rpc("hub_wa_orders_by_number_svc", { p_numbers: [...typed].slice(0, 5) })
      : { data: [] };

    const [hist, orders, kb, images] = await Promise.all([
      db.from("online_wa_messages").select("dir, kind, body, template, sent_by_name, by_bot, at").eq("phone", a.phone)
        .neq("kind", "reaction").order("at", { ascending: false }).limit(30),
      db.rpc("hub_wa_customer_svc", { p_phone: a.phone }),
      db.from("online_wa_bot_kb").select("store_code, topic, body").eq("active", true)
        .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`).order("sort"),
      recentImages(a.phone).catch(() => []),
    ]);
    const pk = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Karachi", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
    const transcript = (hist.data ?? []).reverse().map((m: any) => {
      const who = m.dir === "in" ? "Customer" : m.by_bot ? "Store (you)" : m.template ? "Store (automatic message)" : `Store (${m.sent_by_name ?? "team"})`;
      const label = m.kind === "image" ? "[photo]" : m.kind === "audio" ? (m.body ? "[voice note, transcribed]" : "[voice note, could not be transcribed]") : m.kind === "video" ? "[video]" : m.kind === "document" ? "[document]" : "";
      const txt = [label, m.body ? String(m.body).slice(0, 700) : ""].filter(Boolean).join(" ") || `[${m.kind}]`;
      return `[${pk(m.at)}] ${who}: ${txt}`;
    }).join("\n");
    /* All knowledge for both stores goes in the cached system block (same text
       for every chat, so Claude re-uses it at ~10% of the price); the chat,
       orders and store name stay in the per-chat message. */
    const knowledge = (kb.data ?? [])
      .map((k: any) => `- ${k.store_code ? "[" + k.store_code + " only] " : ""}${k.topic}: ${k.body}`).join("\n");
    const cachedContext = `STORE KNOWLEDGE ([LM only] / [TS only] apply to that store only):\n${knowledge}\n${cfg.extra_rules ? "\nEXTRA RULES FROM THE OWNER:\n" + cfg.extra_rules + "\n" : ""}`;
    const storeName = a.store === "TS" ? "TopShop PK" : a.store === "TRZ" ? "Trenzee Cosmetics" : "Little Minors";
    const now = new Date().toLocaleString("en-GB", { timeZone: "Asia/Karachi", weekday: "long", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

    const userText = `STORE FOR THIS CHAT: ${storeName} (${a.store}) — website ${STORE_SITE[a.store] ?? ""}
CUSTOMER WHATSAPP NAME: ${chat.name ?? "unknown"}
NOW (Pakistan time): ${now}

CUSTOMER ORDERS (on this customer's phone number, newest first):
${JSON.stringify(orders.data ?? [], null, 0).slice(0, 6000)}

ORDERS MENTIONED IN CHAT (looked up by the number the customer typed; customer's phone ends ${tail10(a.phone).slice(-4)}):
${typed.size ? JSON.stringify(mentioned.data ?? [], null, 0).slice(0, 3000) : "none"}

CHAT SO FAR (oldest first):
${transcript}
${images.length ? `\nThe customer's recent photo(s) / document(s) from the last 24 h are attached above (oldest first).` : ""}
Write the store's next WhatsApp message to this customer. Use tools if they help, then answer with the JSON.`;

    const messages: Record<string, unknown>[] = [{ role: "user", content: [...images, { type: "text", text: userText }] }];
    const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
    const toolsUsed: string[] = [];
    let j: any = null;
    for (let step = 0; step < 5; step++) {
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({
          model: cfg.model || "claude-haiku-5-5", max_tokens: 1500, tools: BOT_TOOLS,
          system: [
            { type: "text", text: BOT_SYSTEM },
            { type: "text", text: cachedContext, cache_control: { type: "ephemeral" } },
          ],
          messages,
        }),
      });
      j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j?.error?.message ?? `Anthropic ${r.status}`);
      for (const k of Object.keys(usage) as (keyof typeof usage)[]) usage[k] += Number(j?.usage?.[k] ?? 0);
      if (j?.stop_reason !== "tool_use") break;
      const calls = (j.content ?? []).filter((c: any) => c.type === "tool_use");
      messages.push({ role: "assistant", content: j.content });
      const results = [];
      for (const c of calls) {
        toolsUsed.push(c.name);
        results.push({ type: "tool_result", tool_use_id: c.id, content: await runTool(c.name, c.input ?? {}, { phone: a.phone, store: a.store, wamid: a.wamid }) });
      }
      messages.push({ role: "user", content: results });
    }

    let text = (j?.content ?? []).filter((c: any) => c.type === "text").map((c: any) => String(c.text ?? "")).join("");
    let out = parseBot(text);
    if (!out) {
      // one retry of the same request: the model sometimes ends with only its private thinking
      const r2 = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        // tool_choice none: the retry must end in the JSON answer, not another tool call
        body: JSON.stringify({ model: cfg.model || "claude-haiku-5-5", max_tokens: 1500, tools: BOT_TOOLS, tool_choice: { type: "none" },
          system: [{ type: "text", text: BOT_SYSTEM }, { type: "text", text: cachedContext, cache_control: { type: "ephemeral" } }],
          messages: j?.stop_reason === "tool_use" ? messages : [...messages, ...(j?.content?.length ? [{ role: "assistant", content: j.content }, { role: "user", content: "Now give only the JSON answer." }] : [])] }),
      });
      const j2 = await r2.json().catch(() => ({}));
      if (r2.ok) {
        j = j2;
        for (const k of Object.keys(usage) as (keyof typeof usage)[]) usage[k] += Number(j2?.usage?.[k] ?? 0);
        text = (j2?.content ?? []).filter((c: any) => c.type === "text").map((c: any) => String(c.text ?? "")).join("");
        out = parseBot(text);
      }
    }
    /* an answer that cannot be read must never leave the customer unanswered */
    if (!out || (out.action !== "none" && out.action !== "handoff" && !String(out.reply ?? "").trim())) {
      await db.from("online_wa_events").insert({
        store_code: a.store, kind: "error", phone: a.phone, wa_message_id: a.wamid, status: "failed",
        error: `bot: unreadable answer (${j?.stop_reason ?? "?"}), handed to team: ${text.slice(0, 160)}`,
        dedupe_key: `bot_err:${a.wamid}`,
      });
      out = { action: "handoff", reply: "", reason: "bot answer could not be read" };
    }
    const action = out.action === "handoff" ? "handoff" : out.action === "none" ? "none" : "reply";
    let reply = String(out.reply ?? "").trim();
    if (reply && NON_LATIN.test(reply)) reply = (await romanize(reply).catch(() => reply)).trim();

    // a person may have stepped in while the model was thinking
    const last = await db.from("online_wa_chats").select("bot_mode").eq("phone", a.phone).maybeSingle();
    if (last.data?.bot_mode !== "bot") return;
    const say = reply || (action === "handoff" ? HOLDING : "");
    if (action !== "none" && say) { await botSay(a.store, a.phone, say, chat); said = true; }
    if (action === "handoff") await handOff(a.phone, out.reason || "bot handed over");
    await db.from("online_wa_events").insert({
      store_code: a.store, kind: "bot", phone: a.phone, wa_message_id: a.wamid, status: action,
      body: (out.reason ?? "").slice(0, 500), dedupe_key: `bot:${a.wamid}`,
      payload: { model: cfg.model, usage, tools: toolsUsed },
    });
  } catch (e) {
    const msg = String((e as Error).message ?? e).slice(0, 400);
    console.error("bot", a.phone, msg);
    await db.from("online_wa_events").insert({
      store_code: a.store, kind: "error", phone: a.phone, wa_message_id: a.wamid, status: "failed",
      error: `bot: ${msg}`, dedupe_key: `bot_err:${a.wamid}`,
    });
    // safety net: the customer still hears back, and the team sees the chat
    if (chat?.bot_mode === "bot" && !said) {
      try { await botSay(a.store, a.phone, HOLDING, chat); } catch { /* Meta down too */ }
      await handOff(a.phone, `bot error: ${msg.slice(0, 120)}`).catch(() => null);
    }
  }
}

/** Archive on Cancel / reopen on Confirm — only while the order is unfulfilled. */
async function followAnswer(store: string, orderId: string, decision: "confirm" | "cancel", phone: string) {
  const id = gid(orderId);
  const live = (await shopify(store,
    `query($id: ID!) { order(id: $id) { name closed cancelledAt displayFulfillmentStatus displayFinancialStatus } }`, { id }))?.order;
  if (!live || live.cancelledAt || live.displayFulfillmentStatus !== "UNFULFILLED") return;
  if (decision === "cancel" && isPaid(live.displayFinancialStatus)) {
    // paid order: never archive; the team decides
    await db.from("online_wa_events").insert({
      store_code: store, kind: "bot", shopify_order_id: orderId, order_name: live.name, phone, status: "paid_cancel_request",
      dedupe_key: `paid_cancel:${orderId}:${Date.now()}`, body: "Customer tapped Cancel on a PAID order: not archived, sent to an agent",
    });
    await handOff(phone, `PAID order ${live.name}: customer tapped Cancel. Not archived. Decide refund or keep.`).catch(() => null);
    return;
  }
  if (decision === "cancel" && !live.closed) {
    const r = await shopify(store, `mutation($input: OrderCloseInput!) { orderClose(input: $input) { userErrors { message } } }`, { input: { id } });
    const ue = r?.orderClose?.userErrors ?? [];
    if (ue.length) throw new Error(ue.map((e: { message: string }) => e.message).join("; "));
    await db.from("online_orders").update({ closed_at: new Date().toISOString() }).eq("store_code", store).eq("shopify_order_id", orderId);
    await db.from("online_wa_events").insert({
      store_code: store, kind: "auto_archived", shopify_order_id: orderId, order_name: live.name, phone,
      dedupe_key: `wa_cancel_archive:${orderId}:${Date.now()}`, status: "archived", body: "Customer tapped Cancel on WhatsApp",
    });
  } else if (decision === "confirm" && live.closed) {
    const r = await shopify(store, `mutation($input: OrderOpenInput!) { orderOpen(input: $input) { userErrors { message } } }`, { input: { id } });
    const ue = r?.orderOpen?.userErrors ?? [];
    if (ue.length) throw new Error(ue.map((e: { message: string }) => e.message).join("; "));
    await shopify(store, `mutation($id: ID!, $tags: [String!]!) { tagsRemove(id: $id, tags: $tags) { userErrors { message } } }`, { id, tags: NO_REPLY_TAGS }).catch(() => null);
    await db.from("online_orders").update({ closed_at: null }).eq("store_code", store).eq("shopify_order_id", orderId);
    await db.from("online_wa_events").insert({
      store_code: store, kind: "auto_reopened", shopify_order_id: orderId, order_name: live.name, phone,
      dedupe_key: `wa_confirm_reopen:${orderId}:${Date.now()}`, status: "reopened", body: "Confirmed on WhatsApp after archive",
    });
  }
}

/** confirm:TS:123  (current)  or  confirm:123  (messages sent before the change) */
function parsePayload(payload: string) {
  const parts = payload.split(":");
  const verb = parts[0];
  if (verb !== "confirm" && verb !== "cancel") return null;
  if (parts.length >= 3 && STORES.includes(parts[1])) {
    return { decision: verb as "confirm" | "cancel", store: parts[1], orderId: parts.slice(2).join(":") };
  }
  return { decision: verb as "confirm" | "cancel", store: null, orderId: parts[1] ?? null };
}

/* ── media: Meta gives an id; the file behind it is fetched with the token and
   kept in our own bucket so the inbox can show it next week too. ─────── */
const EXT: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "audio/ogg": "ogg", "audio/mpeg": "mp3",
  "audio/mp4": "m4a", "audio/aac": "aac", "video/mp4": "mp4", "video/3gpp": "3gp", "application/pdf": "pdf",
};
async function saveMedia(phone: string, wamid: string, mediaId: string, mime: string, name?: string) {
  const token = META_TOKEN();
  if (!token || !mediaId) return null;
  const meta = await fetch(`${GRAPH}/${mediaId}`, { headers: { Authorization: `Bearer ${token}` } }).then((r) => r.json());
  if (!meta?.url) return null;
  const file = await fetch(meta.url, { headers: { Authorization: `Bearer ${token}` } });
  if (!file.ok) return null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = (mime || meta.mime_type || "application/octet-stream").split(";")[0].trim();
  const ext = (name?.split(".").pop() ?? EXT[type] ?? "bin").toLowerCase().replace(/[^a-z0-9]/g, "") || "bin";
  const path = `${phone}/${wamid.replace(/[^A-Za-z0-9_-]/g, "").slice(-40)}.${ext}`;
  const up = await db.storage.from("wa-media").upload(path, bytes, { contentType: type, upsert: true });
  return up.error ? null : { path, mime: type };
}

/** What a message says, in one line, plus the fields the inbox needs. */
function describe(m: Record<string, any>) {
  const t = String(m.type ?? "unsupported");
  switch (t) {
    case "text": return { kind: "text", body: String(m.text?.body ?? "") };
    case "button": return { kind: "button", body: String(m.button?.text ?? m.button?.payload ?? "") };
    case "interactive": {
      const r = m.interactive?.button_reply ?? m.interactive?.list_reply ?? {};
      return { kind: "button", body: String(r.title ?? r.id ?? "") };
    }
    case "image": return { kind: "image", body: String(m.image?.caption ?? ""), media: m.image };
    case "sticker": return { kind: "sticker", body: "", media: m.sticker };
    case "audio": return { kind: "audio", body: "", media: m.audio };
    case "video": return { kind: "video", body: String(m.video?.caption ?? ""), media: m.video };
    case "document": return { kind: "document", body: String(m.document?.caption ?? ""), media: m.document, name: m.document?.filename };
    case "location": {
      const l = m.location ?? {};
      return { kind: "location", body: [l.name, l.address, `${l.latitude},${l.longitude}`].filter(Boolean).join(" · ") };
    }
    case "reaction": return { kind: "reaction", body: String(m.reaction?.emoji ?? "") };
    /* 30 Nov 2026: keep the number too, so staff can copy or call it. */
    case "contacts": {
      const c = m.contacts?.[0] ?? {};
      const nums = (c.phones ?? []).map((p: { phone?: string; wa_id?: string }) => p.phone ?? (p.wa_id ? "+" + p.wa_id : "")).filter(Boolean);
      return { kind: "contacts", body: ["👤 " + (c.name?.formatted_name ?? "Contact"), ...nums].join("\n") };
    }
    default: return { kind: "unsupported", body: `[${t}]` };
  }
}

/** Self-test (x-sync-key = SYNC_KEY): runs the bot on made-up chats. Reads the
    live catalogue, changes nothing, sends nothing. */
async function selfTest(b: Record<string, any>) {
  if (b.check_keys) return { gemini: !!env("GEMINI_API_KEY"), groq: !!env("GROQ_API_KEY"), openai: !!env("OPENAI_API_KEY") };
  if (b.agent_words) return (b.agent_words as string[]).map((t) => ({ t, agent: wantsAgent(t) }));
  if (b.romanize) return { in: b.romanize, out: await romanize(String(b.romanize)) };
  const key = env("ANTHROPIC_API_KEY");
  const { data: cfg } = await db.from("online_wa_bot").select("*").eq("id", 1).maybeSingle();
  const { data: kb } = await db.from("online_wa_bot_kb").select("store_code, topic, body").eq("active", true)
    .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`).order("sort");
  const knowledge = (kb ?? []).map((k: any) => `- ${k.store_code ? "[" + k.store_code + " only] " : ""}${k.topic}: ${k.body}`).join("\n");
  const cachedContext = `STORE KNOWLEDGE ([LM only] / [TS only] apply to that store only):\n${knowledge}\n${cfg?.extra_rules ? "\nEXTRA RULES FROM THE OWNER:\n" + cfg.extra_rules + "\n" : ""}`;
  const results: unknown[] = [];
  for (const sc of (b.scenarios ?? []).slice(0, 8)) {
    const messages: any[] = [{ role: "user", content: [{ type: "text", text: `STORE FOR THIS CHAT: ${sc.store} — website ${STORE_SITE[sc.store] ?? ""}\nCUSTOMER WHATSAPP NAME: ${sc.name}\nCUSTOMER ORDERS (on this customer's phone number, newest first):\n${JSON.stringify(sc.orders ?? [])}\n\nORDERS MENTIONED IN CHAT: none\n\nCHAT SO FAR (oldest first):\n${sc.chat}\n\nWrite the store's next WhatsApp message to this customer. Use tools if they help, then answer with the JSON.` }] }];
    const trace: unknown[] = []; let j: any = null; const usage: Record<string, number> = {};
    for (let step = 0; step < 5; step++) {
      const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST",
        headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
        body: JSON.stringify({ model: cfg?.model || "claude-haiku-5-5", max_tokens: 1500, tools: BOT_TOOLS,
          system: [{ type: "text", text: BOT_SYSTEM }, { type: "text", text: cachedContext, cache_control: { type: "ephemeral" } }], messages }) });
      j = await r.json().catch(() => ({}));
      if (!r.ok) { trace.push({ error: j?.error?.message ?? r.status }); break; }
      for (const k of ["input_tokens", "output_tokens", "cache_read_input_tokens", "cache_creation_input_tokens"]) usage[k] = (usage[k] ?? 0) + Number(j.usage?.[k] ?? 0);
      if (j.stop_reason !== "tool_use") break;
      messages.push({ role: "assistant", content: j.content });
      const res = [];
      for (const c of (j.content ?? []).filter((x: any) => x.type === "tool_use")) {
        const out = await runTool(c.name, c.input ?? {}, { phone: "920000000000", store: sc.store, wamid: "selftest", dry: true });
        trace.push({ tool: c.name, input: c.input, out: String(out).slice(0, 400) });
        res.push({ type: "tool_result", tool_use_id: c.id, content: out });
      }
      messages.push({ role: "user", content: res });
    }
    const text = (j?.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("");
    results.push({ id: sc.id, final: parseBot(text) ?? text.slice(0, 300), trace, usage, stop: j?.stop_reason });
  }
  return results;
}

Deno.serve(async (req) => {
  const url = new URL(req.url);

  if (req.method === "GET") {
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge") ?? "";
    if (mode === "subscribe" && token && token === env("META_VERIFY_TOKEN")) {
      return new Response(challenge, { status: 200 });
    }
    return bad("verify failed", 403);
  }
  if (req.method !== "POST") return bad("POST only", 405);

  const sk = req.headers.get("x-sync-key");
  if (sk && env("SYNC_KEY") && sk === env("SYNC_KEY")) {
    const b = await req.json().catch(() => ({}));
    return new Response(JSON.stringify(await selfTest(b)), { headers: { "content-type": "application/json" } });
  }

  const raw = await req.text();
  if (!(await verifySig(raw, req.headers.get("x-hub-signature-256") ?? ""))) {
    console.error("bad Meta signature");
    return bad("bad signature");
  }

  let p: Record<string, any>;
  try { p = JSON.parse(raw); } catch { return bad("bad json", 400); }

  for (const entry of p.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const v = change.value ?? {};
      const numberStore = storeFromPhoneId(String(v.metadata?.phone_number_id ?? ""));
      if (!numberStore) continue;

      /* ── ticks ─────────────────────────────────────────────────────────── */
      for (const s of v.statuses ?? []) {
        const wid = String(s.id ?? "");
        const st = String(s.status ?? "");
        if (!wid || !st) continue;
        const rank: Record<string, number> = { sent: 1, delivered: 2, read: 3, failed: 4 };
        const errText = st === "failed" ? friendlyError(s.errors?.[0]) : null;
        const cur = await db.from("online_wa_messages").select("id, status").eq("wa_id", wid).maybeSingle();
        if (cur.data && (rank[st] ?? 0) > (rank[cur.data.status ?? ""] ?? 0)) {
          await db.from("online_wa_messages").update({ status: st, error: errText }).eq("id", cur.data.id);
        }
        if (st === "failed") {
          const sent = await db.from("online_wa_events").select("store_code").eq("wa_message_id", wid).limit(1).maybeSingle();
          await db.from("online_wa_events").insert({
            store_code: sent.data?.store_code ?? numberStore, kind: "error",
            phone: String(s.recipient_id ?? ""), wa_message_id: wid, status: "failed",
            error: errText, payload: s.errors ?? null, dedupe_key: `status:${wid}:failed`,
          });
        }
      }

      /* ── messages ──────────────────────────────────────────────────────── */
      const names = new Map<string, string>();
      for (const c of v.contacts ?? []) if (c.wa_id && c.profile?.name) names.set(String(c.wa_id), String(c.profile.name));

      for (const m of v.messages ?? []) {
        const from = String(m.from ?? "");
        const wamid = String(m.id ?? "");
        const at = m.timestamp ? new Date(Number(m.timestamp) * 1000).toISOString() : new Date().toISOString();
        const d = describe(m);

        let orderId: string | null = null;
        let store: string | null = null;
        let decision: "confirm" | "cancel" | null = null;

        if (m.type === "button") {
          const parsed = parsePayload(String(m.button?.payload ?? ""));
          if (parsed) { decision = parsed.decision; orderId = parsed.orderId; store = parsed.store; }
        } else if (m.type === "text") {
          const t = d.body.trim().toLowerCase();
          if (/^(haan|han|ji|ji han|yes|y|ok|okay|confirm|theek|thik|sahi)\b/.test(t)) decision = "confirm";
          else if (/^(nahi|nai|no|n|cancel|nahin)\b/.test(t)) decision = "cancel";
        }

        /* Typed text, or an old payload without a store: tie it to the last
           order message we sent this number — the confirmation OR the
           dispatch note. A "theek hai" after a dispatch note is a thank-you,
           not a confirmation, so it is kept as a plain reply. */
        if (!orderId || !store) {
          let q = db.from("online_wa_events")
            .select("shopify_order_id, store_code, order_name, kind").eq("phone", from)
            .in("kind", ["confirm_sent", "dispatch_sent"]).eq("status", "sent")
            .not("shopify_order_id", "is", null);
          if (orderId) q = q.eq("shopify_order_id", orderId);
          const prior = await q.order("created_at", { ascending: false }).limit(1).maybeSingle();
          orderId = orderId ?? prior.data?.shopify_order_id ?? null;
          store = store ?? prior.data?.store_code ?? null;
          if (m.type === "text" && prior.data?.kind === "dispatch_sent") decision = null;
        }
        store = store ?? numberStore;

        let orderName: string | null = null;
        if (orderId) {
          const o = await db.from("online_wa_events").select("order_name")
            .eq("shopify_order_id", orderId).not("order_name", "is", null).limit(1).maybeSingle();
          orderName = o.data?.order_name ?? null;
        }

        // 1. inbox
        let media: { path: string; mime: string } | null = null;
        if (d.media?.id) {
          try { media = await saveMedia(from, wamid, String(d.media.id), String(d.media.mime_type ?? ""), d.name); }
          catch (e) { console.error("media", (e as Error).message); }
        }
        if (d.kind === "reaction") {
          // A reaction is shown on the message it reacts to, not as its own bubble.
          const target = String(m.reaction?.message_id ?? "");
          if (target) {
            await db.from("online_wa_messages").insert({
              phone: from, store_code: store, dir: "in", kind: "reaction", body: d.body,
              reply_to: target, wa_id: wamid, status: "received", at,
            });
          }
        } else {
          await db.from("online_wa_messages").insert({
            phone: from, store_code: store, dir: "in", kind: d.kind, body: d.body || null,
            media_path: media?.path ?? null, media_mime: media?.mime ?? (d.media?.mime_type ?? null),
            media_name: d.name ?? null, reply_to: m.context?.id ?? null,
            wa_id: wamid, status: "received", order_id: orderId, order_name: orderName, at,
          });
        }
        const pname = names.get(from);
        if (pname) await db.from("online_wa_chats").update({ name: pname }).eq("phone", from);

        // 1b. AI bot — in the background, after this webhook has answered Meta
        if (d.kind !== "reaction") {
          EdgeRuntime.waitUntil(runBot({
            phone: from, store: store!, wamid, kind: d.kind, body: d.body ?? "",
            isButton: m.type === "button" || m.type === "interactive",
          }));
        }

        // 2. Shopify tag + Karkhana log
        if (d.kind === "reaction") continue;
        const log = {
          store_code: store, kind: "reply" as const, phone: from,
          wa_message_id: wamid, shopify_order_id: orderId, body: (d.body || `[${d.kind}]`).slice(0, 1000),
          dedupe_key: `in:${wamid}`,
          status: decision ?? "text",
        };

        if (!orderId) {
          await db.from("online_wa_events").insert({ ...log, error: "no order matched this number" });
          continue;
        }

        try {
          await tagOrder(store, orderId, decision ? TAG[decision] : TAG.reply);
          await db.from("online_wa_events").insert(log);
          /* Archive / reopen only on a button tap — a typed "no" can mean
             "no problem", a typed "ok" can be a thank-you. */
          if (decision && m.type === "button") {
            await followAnswer(store, orderId, decision, from).catch(async (e) => {
              const msg = String((e as Error).message ?? e).slice(0, 400);
              console.error("follow", store, orderId, msg);
              await db.from("online_wa_events").insert({
                store_code: store, kind: "error", shopify_order_id: orderId, phone: from, status: "failed",
                dedupe_key: `follow_err:${wamid}`, error: `${decision === "cancel" ? "archive" : "reopen"} failed: ${msg}`,
              });
            });
          }
        } catch (e) {
          const msg = String((e as Error).message ?? e).slice(0, 500);
          console.error("tag", store, orderId, msg);
          await db.from("online_wa_events").insert({ ...log, error: `tag failed: ${msg}` });
        }
      }
    }
  }

  return ok();
});
