/* send-push — phone and desktop alerts (H290, finished 30 Nov 2026 by H335).
 *
 * Called by two database triggers through pg_net:
 *   { wa: { phone, name, store, kind, body, order } }   a customer wrote on WhatsApp
 *       → every user who can read the WhatsApp inbox and has turned alerts on
 *   { record: <hub_notifications row> }                  the bell
 *       → the one user that notification is for
 *
 * Each person's phones and computers come from hub_push_subscriptions; a
 * device the push service reports as gone (404/410) is deleted.
 *
 * NO KEYS TO HANDLE BY HAND. The VAPID key pair is made here on the first
 * call and kept in hub_push_config (service role only); the browser fetches
 * the public half through hub_push_public_key(). The triggers prove who they
 * are with the random secret in that same row (header x-push-secret).
 *
 * DEPLOY WITH VERIFY JWT OFF — the caller is the database, not a signed-in
 * person; the shared secret is the lock.
 */
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const admin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);
const SUBJECT = Deno.env.get("VAPID_SUBJECT") ?? "mailto:admin@grohub.com";
const STORE: Record<string, string> = { LM: "Little Minors", TS: "TopShop", TRZ: "Trenzee" };

let ready = false;
async function keys(): Promise<boolean> {
  if (ready) return true;
  const { data: c } = await admin.from("hub_push_config").select("public_key, private_key").eq("id", 1).maybeSingle();
  let pub = c?.public_key ?? "", priv = c?.private_key ?? "";
  if (!pub || !priv) {
    const k = webpush.generateVAPIDKeys();
    pub = k.publicKey; priv = k.privateKey;
    const { error } = await admin.from("hub_push_config")
      .update({ public_key: pub, private_key: priv, updated_at: new Date().toISOString() }).eq("id", 1);
    if (error) return false;
  }
  webpush.setVapidDetails(SUBJECT, pub, priv);
  ready = true;
  return true;
}

const pretty = (p: string) => (p.startsWith("92") ? "0" + p.slice(2) : p).replace(/^(\d{4})(\d{7})$/, "$1 $2");
const preview = (kind: string, body: string | null) =>
  body?.trim() ? body.trim()
  : ({ image: "📷 Photo", audio: "🎤 Voice message", video: "🎥 Video", document: "📄 Document", sticker: "Sticker", location: "📍 Location", contacts: "👤 Contact" } as Record<string, string>)[kind] ?? "New message";

async function sendTo(userIds: string[], payload: Record<string, unknown>) {
  if (!userIds.length) return { sent: 0, removed: 0 };
  const { data: subs } = await admin.from("hub_push_subscriptions")
    .select("user_id, endpoint, p256dh, auth").in("user_id", userIds);
  let sent = 0;
  const dead: string[] = [];
  await Promise.all((subs ?? []).map(async (s) => {
    try {
      const per = typeof payload.urlFor === "object" && payload.urlFor
        ? { ...payload, url: (payload.urlFor as Record<string, string>)[s.user_id] ?? payload.url, urlFor: undefined }
        : payload;
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        JSON.stringify(per), { TTL: 60 * 60 * 6, urgency: "high" });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) dead.push(s.endpoint);
    }
  }));
  if (dead.length) await admin.from("hub_push_subscriptions").delete().in("endpoint", dead);
  return { sent, removed: dead.length };
}

Deno.serve(async (req) => {
  try {
    const secret = req.headers.get("x-push-secret") ?? "";
    const { data: okSecret } = await admin.rpc("hub_push_secret_ok", { p: secret });
    if (okSecret !== true) return json({ ok: false, error: "not allowed" }, 401);
    if (!(await keys())) return json({ ok: false, error: "could not set up push keys" }, 200);

    const body = await req.json().catch(() => ({}));

    // ── a customer wrote on WhatsApp ───────────────────────────────────────
    if (body.wa) {
      const w = body.wa as { phone: string; name?: string | null; store?: string | null; kind?: string; body?: string | null; order?: string | null };
      const { data: targets } = await admin.rpc("hub_wa_push_targets");
      const list = (targets ?? []) as { user_id: string; portal: boolean }[];
      if (!list.length) return json({ ok: true, sent: 0 }, 200);
      const { data: unread } = await admin.rpc("hub_wa_unread_count");
      const who = w.name?.trim() ? `${w.name.trim()} · ${pretty(w.phone)}` : pretty(w.phone);
      const urlFor: Record<string, string> = {};
      for (const t of list) urlFor[t.user_id] = t.portal ? "/me?tab=whatsapp" : `/online/whatsapp?chat=${w.phone}`;
      const r = await sendTo(list.map((t) => t.user_id), {
        title: who,
        body: `${w.store && STORE[w.store] ? STORE[w.store] + (w.order ? " " + w.order : "") + " — " : ""}${preview(w.kind ?? "text", w.body ?? null)}`.slice(0, 300),
        tag: `wa-${w.phone}`,        // one alert per chat; a new message replaces it and rings again
        renotify: true,
        url: "/online/whatsapp",
        urlFor,
        badgeCount: typeof unread === "number" ? unread : undefined,
        kind: "wa",
      });
      return json({ ok: true, ...r }, 200);
    }

    // ── the bell ───────────────────────────────────────────────────────────
    const n = body.record ?? body;
    if (!n?.user_id) return json({ ok: false, error: "no user_id" }, 200);
    const r = await sendTo([n.user_id], {
      title: n.title ?? "Grohub Hub",
      body: String(n.body ?? "").slice(0, 300),
      tag: n.task_id ?? n.article_id ?? n.id ?? undefined,
      url: "/me",
    });
    return json({ ok: true, ...r }, 200);
  } catch (e) {
    return json({ ok: false, error: e instanceof Error ? e.message : "error" }, 200);
  }
});

function json(b: unknown, status: number) {
  return new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
}
