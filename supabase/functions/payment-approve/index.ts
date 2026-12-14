// Supabase Edge Function: payment-approve
//
// Payment claims from WhatsApp → the owner's approval → Shopify.
//
// The rule (owner, 6 Dec 2026): NOTHING is ever marked paid in Shopify by the
// bot. A customer saying "I have paid", with or without a screenshot, only
// files a claim in online_payment_claims. The order stays COD until a human
// opens the claim, looks at the proof against the real bank / wallet account,
// and approves it here. Approval is the ONLY path that calls orderMarkAsPaid.
//
// Orders paid through PayFast are not claims at all: PayFast tells Shopify
// itself and those orders arrive already paid. This function is for the money
// that lands in a bank account or wallet, where only the owner can confirm it.
//
// POST { action: "list" }                      → open claims + proof links
// POST { action: "decide", id, decision,       → approve: mark paid in Shopify
//        by, note }                              reject : leave it COD
//
// AUTH: either header x-sync-key = SYNC_KEY (the standalone page), or a
// signed-in Karkhana user holding hub.payments.approve (the Hub page).
// DEPLOY WITH VERIFY JWT OFF - this function checks the caller itself.

import { createClient } from "npm:@supabase/supabase-js@2";

const env = (k: string) =>
  (Deno.env.get(k) ?? Deno.env.get(k.toLowerCase()) ?? Deno.env.get(k.toUpperCase()) ?? "").trim();

const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false },
});

const API = env("SHOPIFY_API_VERSION") || "2026-01";
const GRAPH = "https://graph.facebook.com/v21.0";
const META_TOKEN = () => env("META_TOKEN") || env("META_WA_TOKEN");
const STORE_NAME: Record<string, string> = { LM: "Little Minors", TS: "TopShop PK", TRZ: "Trenzee Cosmetics" };
const PAID_TAG = "💰 Payment Approved";

const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), {
    status,
    headers: {
      "content-type": "application/json",
      "access-control-allow-origin": "*",
      "access-control-allow-headers": "content-type, x-sync-key, authorization, apikey",
      "access-control-allow-methods": "POST, OPTIONS",
    },
  });

/* ── Shopify, same credential path as wa-meta / shopify-writeback ───────── */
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
        } catch { /* reported as missing credentials */ }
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
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.errors) throw new Error(JSON.stringify(j.errors ?? j).slice(0, 300));
  return j.data;
}

const gid = (id: string | number) => `gid://shopify/Order/${id}`;

/* ── WhatsApp: tell the customer what was decided ───────────────────────── */
async function waSay(store: string, phone: string, text: string, orderName: string | null) {
  const pid = env(`META_PHONE_ID_${store}`) || env("META_PHONE_ID_LM");
  const token = META_TOKEN();
  if (!pid || !token) return null;
  const r = await fetch(`${GRAPH}/${pid}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      messaging_product: "whatsapp", recipient_type: "individual", to: phone,
      type: "text", text: { body: text.slice(0, 4000) },
    }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return null;
  const waId = j?.messages?.[0]?.id ?? null;
  await db.from("online_wa_messages").insert({
    phone, store_code: store, dir: "out", kind: "text", body: text.slice(0, 4000),
    status: "sent", by_bot: true, sent_by_name: "AI Bot", wa_id: waId, order_name: orderName,
  });
  return waId;
}

const money = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n.toLocaleString("en-PK", { maximumFractionDigits: 0 }) : "0";
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return json({ ok: true });
  if (req.method !== "POST") return json({ ok: false, error: "POST only" }, 405);

  /* Two ways in. The standalone page uses the shared key. Inside Karkhana the
     signed-in person is checked against hub.payments.approve, which only the
     owner holds, and the decision is recorded under their own name. */
  let who: string | null = null;
  const key = req.headers.get("x-sync-key") ?? "";
  if (env("SYNC_KEY") && key === env("SYNC_KEY")) {
    who = "Owner";
  } else {
    const auth = req.headers.get("authorization") ?? "";
    const jwt = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
    if (jwt && jwt !== env("SUPABASE_ANON_KEY")) {
      const asUser = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), {
        auth: { persistSession: false },
        global: { headers: { Authorization: `Bearer ${jwt}` } },
      });
      const { data: u } = await asUser.auth.getUser();
      if (u?.user) {
        const { data: allowed } = await asUser.rpc("has_permission", { p_permission_code: "hub.payments.approve" });
        if (allowed === true) {
          const m = (u.user.user_metadata ?? {}) as Record<string, unknown>;
          who = String(m.full_name ?? m.name ?? u.user.email ?? "Hub user").slice(0, 80);
        }
      }
    }
  }
  if (!who) return json({ ok: false, error: "not allowed" }, 401);

  const body = await req.json().catch(() => ({} as Record<string, any>));
  const action = String(body.action ?? "list");

  /* ── the approval list ───────────────────────────────────────────────── */
  if (action === "list") {
    const { data, error } = await db.from("online_payment_claims")
      .select("*")
      .in("status", body.status ? [String(body.status)] : ["pending"])
      .order("created_at", { ascending: false })
      .limit(Math.min(Number(body.limit ?? 50), 200));
    if (error) return json({ ok: false, error: error.message });

    const claims = await Promise.all((data ?? []).map(async (c: Record<string, any>) => {
      let proof_url: string | null = null;
      if (c.proof_path) {
        const s = await db.storage.from("wa-media").createSignedUrl(c.proof_path, 60 * 60 * 6);
        proof_url = s.data?.signedUrl ?? null;
      }
      return { ...c, store_name: STORE_NAME[c.store_code] ?? c.store_code, proof_url };
    }));
    return json({ ok: true, count: claims.length, claims });
  }

  /* ── recent decisions, for the history tab ───────────────────────────── */
  if (action === "history") {
    const { data, error } = await db.from("online_payment_claims")
      .select("id, store_code, order_number, phone, customer_name, amount, method, claimed_ref, status, decided_by, decided_at, decided_note, marked_paid, shopify_error, created_at")
      .neq("status", "pending")
      .order("decided_at", { ascending: false })
      .limit(Math.min(Number(body.limit ?? 50), 200));
    if (error) return json({ ok: false, error: error.message });
    return json({ ok: true, claims: data ?? [] });
  }

  if (action !== "decide") return json({ ok: false, error: `unknown action ${action}` });

  /* ── the decision ────────────────────────────────────────────────────── */
  const id = Number(body.id);
  const decision = String(body.decision ?? "");
  const by = String(body.by ?? "").slice(0, 80) || who;
  const note = String(body.note ?? "").slice(0, 300);
  if (!id) return json({ ok: false, error: "no claim id" });
  if (decision !== "approve" && decision !== "reject") return json({ ok: false, error: "decision must be approve or reject" });

  const { data: claim } = await db.from("online_payment_claims").select("*").eq("id", id).maybeSingle();
  if (!claim) return json({ ok: false, error: `claim ${id} not found` });
  if (claim.status !== "pending") return json({ ok: false, error: `claim ${id} was already ${claim.status}` });

  const now = new Date().toISOString();
  const store = String(claim.store_code ?? "LM");
  const orderName = claim.order_number ?? null;

  /* Reject: the order simply stays COD. Nothing is written to Shopify. */
  if (decision === "reject") {
    await db.from("online_payment_claims").update({
      status: "rejected", decided_by: by, decided_at: now, decided_note: note || null,
    }).eq("id", id).eq("status", "pending");

    await waSay(store, claim.phone,
      `Aap ka message mil gaya hai. Abhi tak hamein ye payment apne account mein nahi mili${orderName ? ` ${orderName} ke liye` : ""}. Agar aap ne bheji hai to thora intezaar karein ya transaction ki tafseel dobara bhej dein, main check karwa deta hoon. Tab tak order Cash on Delivery hi rahega.`,
      orderName);

    await db.from("online_wa_events").insert({
      store_code: store, kind: "bot", phone: claim.phone,
      shopify_order_id: claim.shopify_order_id ? String(claim.shopify_order_id) : null,
      order_name: orderName, status: "payment_rejected",
      body: `Payment claim #${id} rejected by ${by}${note ? ": " + note : ""}`,
      dedupe_key: `pay_claim_reject:${id}`,
    });
    return json({ ok: true, id, status: "rejected", marked_paid: false });
  }

  /* Approve: this is the only place an order is marked paid. */
  if (!claim.shopify_order_id) {
    return json({ ok: false, error: "this claim has no Shopify order linked, so it cannot be marked paid" });
  }

  const oid = gid(claim.shopify_order_id);
  let markedPaid = false;
  let shopifyError: string | null = null;
  let paidAmount = claim.amount;

  try {
    const live = (await shopify(store,
      `query($id: ID!) { order(id: $id) { id name displayFinancialStatus cancelledAt
         totalOutstandingSet { shopMoney { amount } } totalPriceSet { shopMoney { amount } } } }`,
      { id: oid }))?.order;

    if (!live) throw new Error("order not found in Shopify");
    if (live.cancelledAt) throw new Error(`${live.name} is cancelled, so it cannot be marked paid`);

    if (live.displayFinancialStatus === "PAID") {
      markedPaid = true;                               // already paid: nothing to charge twice
      shopifyError = "order was already marked paid in Shopify";
    } else {
      const r = await shopify(store,
        `mutation($input: OrderMarkAsPaidInput!) { orderMarkAsPaid(input: $input) {
           order { id name displayFinancialStatus totalPriceSet { shopMoney { amount } } }
           userErrors { field message } } }`,
        { input: { id: oid } });
      const ue = r?.orderMarkAsPaid?.userErrors ?? [];
      if (ue.length) throw new Error(ue.map((e: { message: string }) => e.message).join("; "));
      markedPaid = r?.orderMarkAsPaid?.order?.displayFinancialStatus === "PAID";
      paidAmount = Number(r?.orderMarkAsPaid?.order?.totalPriceSet?.shopMoney?.amount ?? claim.amount ?? 0) || claim.amount;
      if (!markedPaid) throw new Error("Shopify did not report the order as paid");
    }

    await shopify(store, `mutation($id: ID!, $tags: [String!]!) { tagsAdd(id: $id, tags: $tags) { userErrors { message } } }`,
      { id: oid, tags: [PAID_TAG] }).catch(() => null);

    await db.from("online_orders")
      .update({ financial_status: "PAID", updated_at: now })
      .eq("shopify_order_id", claim.shopify_order_id);
  } catch (e) {
    shopifyError = String((e as Error).message ?? e).slice(0, 300);
  }

  await db.from("online_payment_claims").update({
    status: markedPaid ? "approved" : "pending",
    decided_by: markedPaid ? by : null,
    decided_at: markedPaid ? now : null,
    decided_note: markedPaid ? (note || null) : null,
    marked_paid: markedPaid,
    shopify_error: shopifyError,
  }).eq("id", id).eq("status", "pending");

  if (!markedPaid) {
    // left pending on purpose: the owner can try again once the cause is fixed
    return json({ ok: false, id, status: "pending", marked_paid: false, error: shopifyError });
  }

  await waSay(store, claim.phone,
    `Shukriya! Aap ki payment Rs ${money(paidAmount)} receive ho gayi hai${orderName ? ` aur ${orderName} paid mark kar diya gaya hai` : ""}. Order jald dispatch ho jaye ga, tracking aap ko yahin bhej dein ge.`,
    orderName);

  await db.from("online_wa_events").insert({
    store_code: store, kind: "bot", phone: claim.phone,
    shopify_order_id: String(claim.shopify_order_id), order_name: orderName,
    status: "payment_approved",
    body: `Payment claim #${id} approved by ${by}${note ? ": " + note : ""} — Rs ${money(paidAmount)} marked paid`,
    dedupe_key: `pay_claim_approve:${id}`,
  });

  return json({ ok: true, id, status: "approved", marked_paid: true, amount: paidAmount, order: orderName });
});
