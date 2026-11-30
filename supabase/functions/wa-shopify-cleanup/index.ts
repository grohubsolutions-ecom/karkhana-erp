// wa-shopify-cleanup — ONE-TIME: undo what the WhatsApp functions wrote to Shopify (30 Nov 2026).
//
// The owner: "our work has a boundary till WhatsApp in Karkhana, not Shopify —
// stop it and remove the old tags." wa-meta (since 27 Nov) tagged every answered
// order and appended the customer's text to the order note; wa-auto-archive
// (30 Nov) tagged "⏰ WA No Reply 4h" and closed orders. Both are stopped. This
// takes it back out:
//
//   1. tags    removes these tags from every order that has them:
//                ✅ WA Confirmed · ❌ WA Cancelled · 💬 WA Reply · ⏰ WA No Reply 4h
//                WA Confirm · WA Cancel   (the older wording)
//   2. notes   removes the "[WhatsApp yyyy-mm-dd hh:mm] …" lines from order notes
//              (any other note text is left exactly as it was)
//   3. reopen  reopens the orders wa-auto-archive closed, if they are still
//              closed, unfulfilled and not cancelled
//
// Orders are found from Karkhana's copy (online_orders.tags, online_wa_events)
// and every one is re-read live from Shopify before it is changed.
//
// CALL  { dry_run: true|false, max: 300 }  with SYNC_KEY in x-sync-key
//       (from SQL:  select call_sync('wa-shopify-cleanup', '{"dry_run": true}'::jsonb); )
// dry_run defaults to TRUE — it only reports what it would change.
// Safe to run again: an order with nothing left to remove is skipped.
//
// DEPLOY WITH VERIFY JWT OFF (the SYNC_KEY is the lock), run once, then delete it.

import { createClient } from "npm:@supabase/supabase-js@2";

const API = Deno.env.get("SHOPIFY_API_VERSION") ?? "2026-01";
const TAGS = ["✅ WA Confirmed", "❌ WA Cancelled", "💬 WA Reply", "⏰ WA No Reply 4h", "WA Confirm", "WA Cancel"];
const env = (k: string) =>
  (Deno.env.get(k) ?? Deno.env.get(k.toLowerCase()) ?? Deno.env.get(k.toUpperCase()) ?? "").trim();
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { "content-type": "application/json" } });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Creds = { domain: string; token: string };
const cache = new Map<string, Creds | null>();
async function creds(code: string): Promise<Creds | null> {
  const s = code.toUpperCase();
  if (cache.has(s)) return cache.get(s) ?? null;
  let out: Creds | null = null;
  const domain = env(`SHOPIFY_${s}_DOMAIN`).replace(/^https?:\/\//, "").replace(/\/+$/, "");
  if (domain) {
    const fixed = env(`SHOPIFY_${s}_TOKEN`);
    if (fixed) out = { domain, token: fixed };
    else {
      const cid = env(`SHOPIFY_${s}_CLIENT_ID`), sec = env(`SHOPIFY_${s}_SECRET`);
      if (cid && sec) {
        try {
          const r = await fetch(`https://${domain}/admin/oauth/access_token`, {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ client_id: cid, client_secret: sec, grant_type: "client_credentials" }),
          });
          if (r.ok) { const { access_token } = await r.json(); if (access_token) out = { domain, token: access_token }; }
        } catch { /* reported as missing credentials */ }
      }
    }
  }
  cache.set(s, out);
  return out;
}

async function gql(c: Creds, query: string, variables: unknown) {
  const r = await fetch(`https://${c.domain}/admin/api/${API}/graphql.json`, {
    method: "POST",
    headers: { "X-Shopify-Access-Token": c.token, "content-type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  if (j?.errors?.length) throw new Error(j.errors.map((e: { message: string }) => e.message).join("; "));
  return j.data;
}
const ue = (res: any, key: string) => {
  const e = res?.[key]?.userErrors ?? [];
  if (e.length) throw new Error(e.map((x: { message: string }) => x.message).join("; "));
};

const Q = `query($id: ID!) { order(id: $id) { name tags note closed cancelledAt displayFulfillmentStatus } }`;
const M_TAG_REM = `mutation($id: ID!, $tags: [String!]!) { tagsRemove(id: $id, tags: $tags) { userErrors { message } } }`;
const M_NOTE = `mutation($input: OrderInput!) { orderUpdate(input: $input) { order { id } userErrors { message } } }`;
const M_OPEN = `mutation($input: OrderOpenInput!) { orderOpen(input: $input) { order { id closed } userErrors { message } } }`;
const WA_LINE = /^\[WhatsApp \d{4}-\d{2}-\d{2} \d{2}:\d{2}\].*$/;

Deno.serve(async (req) => {
  try {
    const body = await req.json().catch(() => ({}));
    const given = req.headers.get("x-sync-key") ?? String(body.key ?? "");
    if (given !== (Deno.env.get("SYNC_KEY") ?? "\u0000")) return json({ error: "Not authorised." }, 401);
    const dryRun = body.dry_run !== false;
    const max = Math.min(Number(body.max ?? 300), 1000);
    const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });

    /* Every order to look at: tagged in Karkhana's copy, answered on WhatsApp
       (note lines), or closed by wa-auto-archive. */
    const want = new Map<string, { store: string; id: string; reopen: boolean }>();
    const { data: tagged } = await db.from("online_orders").select("store_code, shopify_order_id")
      .overlaps("tags", TAGS).not("shopify_order_id", "is", null).limit(5000);
    for (const r of tagged ?? []) want.set(`${r.store_code}:${r.shopify_order_id}`, { store: r.store_code, id: String(r.shopify_order_id), reopen: false });
    const { data: ev } = await db.from("online_wa_events").select("store_code, shopify_order_id, kind")
      .in("kind", ["reply", "auto_archived"]).not("shopify_order_id", "is", null).limit(20000);
    for (const r of ev ?? []) {
      const k = `${r.store_code}:${r.shopify_order_id}`;
      const cur = want.get(k) ?? { store: r.store_code, id: String(r.shopify_order_id), reopen: false };
      if (r.kind === "auto_archived") cur.reopen = true;
      want.set(k, cur);
    }

    const all = [...want.values()];
    let changed = 0, untouched = 0, failed = 0, tagsRemoved = 0, notesCleaned = 0, reopened = 0;
    const log: unknown[] = [];

    for (const o of all.slice(0, max)) {
      const c = await creds(o.store);
      if (!c) { failed++; log.push({ store: o.store, id: o.id, error: `no Shopify credentials for ${o.store}` }); continue; }
      const gid = `gid://shopify/Order/${o.id}`;
      try {
        const live = (await gql(c, Q, { id: gid }))?.order;
        if (!live) { untouched++; continue; }
        const drop = (live.tags as string[]).filter((t) => TAGS.includes(t));
        const note = String(live.note ?? "");
        const kept = note.split("\n").filter((l) => !WA_LINE.test(l.trim()));
        const newNote = kept.join("\n").trim();
        const noteChanges = newNote !== note.trim();
        const reopen = o.reopen && live.closed && !live.cancelledAt && live.displayFulfillmentStatus === "UNFULFILLED";
        if (!drop.length && !noteChanges && !reopen) { untouched++; continue; }

        const what = { order: live.name, store: o.store, remove_tags: drop, note_lines_removed: noteChanges ? note.split("\n").length - kept.length : 0, reopen };
        if (dryRun) { changed++; log.push({ ...what, dry_run: true }); continue; }

        if (drop.length) { ue(await gql(c, M_TAG_REM, { id: gid, tags: drop }), "tagsRemove"); tagsRemoved += drop.length; }
        if (noteChanges) { ue(await gql(c, M_NOTE, { input: { id: gid, note: newNote } }), "orderUpdate"); notesCleaned++; }
        if (reopen) { ue(await gql(c, M_OPEN, { input: { id: gid } }), "orderOpen"); reopened++; }

        /* keep Karkhana's copy in step without waiting for the next sync */
        const { data: row } = await db.from("online_orders").select("tags").eq("store_code", o.store).eq("shopify_order_id", o.id).maybeSingle();
        if (row) {
          const upd: Record<string, unknown> = { tags: ((row.tags ?? []) as string[]).filter((t) => !TAGS.includes(t)) };
          if (reopen) upd.closed_at = null;
          await db.from("online_orders").update(upd).eq("store_code", o.store).eq("shopify_order_id", o.id);
        }
        changed++;
        log.push(what);
      } catch (e) {
        failed++;
        log.push({ store: o.store, id: o.id, error: String((e as Error).message ?? e).slice(0, 300) });
      }
      await sleep(250);
    }

    return json({
      ok: true, dry_run: dryRun, orders_found: all.length, looked_at: Math.min(all.length, max),
      would_change_or_changed: changed, nothing_to_do: untouched, failed,
      tags_removed: tagsRemoved, notes_cleaned: notesCleaned, reopened,
      more_left: all.length > max, log: log.slice(0, 120),
    });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
