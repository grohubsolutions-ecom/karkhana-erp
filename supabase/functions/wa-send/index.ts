// Supabase Edge Function: wa-send
//
// The Hub inbox's only way out to WhatsApp. The browser never holds the Meta
// token: it calls this with the signed-in person's own session, this checks
// that person holds hub.whatsapp.reply (hub.whatsapp.view for read-only
// actions), then talks to Meta with the token kept in secrets.
//
// ACTIONS  (POST JSON { action, ... })
//   templates                         approved templates with their body text
//   text      { phone, text, reply_to? }
//   template  { phone, template, language, params[], preview }
//   media     { phone, base64, mime, filename, caption? }   image / video / audio / document
//   read      { phone }               blue ticks on the customer's side
//   typing    { phone }               "typing…" on the customer's phone (≤25 s, or until we send)   (30 Nov 2026)
//   react     { phone, wa_id, emoji } emoji reaction on one of the customer's messages ("" removes it)
//   location  { phone, latitude, longitude, name?, address? }   a pin they can open in Maps
//   location_request { phone, text }  a "Send location" button — their reply arrives as a location
//   contact   { phone, name, number, org? }  a contact card they can save in one tap
//   buttons   { phone, text, buttons[1-3], footer? }   up to 3 tap-to-answer buttons
//   link      { phone, text, label, url, footer? }    one button that opens a link
//   forward   { phone, message_id }   send a message already in the inbox on to another chat (15 Dec 2026)
//   profiles                          each store's real sending number, name, quality and public profile (from Meta)
//   profile_update { store, about?, description?, email?, address?, websites? }   needs hub.whatsapp.admin
//
// WhatsApp only lets a business write freely for 24 hours after the
// customer's last message. Outside that window only a template can open the
// conversation; text and media are refused here with window_closed so the
// inbox can offer a template instead.
//
// DEPLOY WITH VERIFY JWT ON.
//
// SECRETS  META_TOKEN (or META_WA_TOKEN), META_PHONE_ID_{LM|TS|TRZ}, META_WABA_ID (optional)

import { createClient } from "npm:@supabase/supabase-js@2";

const env = (k: string) => (Deno.env.get(k) ?? "").trim();
const GRAPH = "https://graph.facebook.com/v21.0";
const WABA = () => env("META_WABA_ID") || "1456865803269943";
const TOKEN = () => env("META_TOKEN") || env("META_WA_TOKEN");
const WINDOW_MS = 24 * 3600 * 1000;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "content-type": "application/json" } });

const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });

const phoneIdFor = (store: string | null | undefined) =>
  (store && env(`META_PHONE_ID_${store.toUpperCase()}`)) || env("META_PHONE_ID_LM");

const cleanPhone = (p: unknown) => {
  let d = String(p ?? "").replace(/\D/g, "");
  if (d.startsWith("0092")) d = d.slice(2);
  if (d.startsWith("0")) d = "92" + d.slice(1);
  return d.length >= 11 && d.length <= 15 ? d : null;
};

async function meta(path: string, body: unknown) {
  const r = await fetch(`${GRAPH}/${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN()}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.error_data?.details ?? j?.error?.message ?? `Meta ${r.status}`);
  return j;
}

function b64ToBytes(b64: string) {
  const s = atob(b64.replace(/^data:[^,]+,/, ""));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/* Hand a file to Meta under the number that will send it; a media id only
   works for the number it was uploaded to. */
async function uploadToMeta(phoneId: string, bytes: Uint8Array, mime: string, filename: string): Promise<string> {
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", mime);
  form.append("file", new Blob([bytes], { type: mime }), filename);
  const up = await fetch(`${GRAPH}/${phoneId}/media`, { method: "POST", headers: { Authorization: `Bearer ${TOKEN()}` }, body: form });
  const uj = await up.json().catch(() => ({}));
  if (!up.ok || !uj.id) throw new Error(uj?.error?.message ?? "upload to WhatsApp failed");
  return String(uj.id);
}

const mediaKind = (mime: string) =>
  mime.startsWith("image/") ? "image" : mime.startsWith("video/") ? "video" : mime.startsWith("audio/") ? "audio" : "document";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, error: "POST only" }, 405);

  // ── who is asking ──────────────────────────────────────────────────────
  const auth = req.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return json({ ok: false, error: "sign in first" }, 401);
  const userDb = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"), {
    global: { headers: { Authorization: auth } }, auth: { persistSession: false },
  });
  const { data: who } = await userDb.auth.getUser();
  if (!who?.user) return json({ ok: false, error: "sign in first" }, 401);

  const body = await req.json().catch(() => ({}));
  const action = String(body.action ?? "");
  const need = action === "templates" || action === "read" || action === "typing" || action === "profiles" ? "hub.whatsapp.view"
    : action === "profile_update" ? "hub.whatsapp.admin" : "hub.whatsapp.reply";
  const { data: allowed } = await userDb.rpc("has_permission", { p_permission_code: need });
  if (allowed !== true) return json({ ok: false, error: "You don't have permission to do this on WhatsApp." }, 403);
  if (!TOKEN()) return json({ ok: false, error: "WhatsApp token is not set (META_TOKEN)." }, 500);

  try {
    // ── templates ────────────────────────────────────────────────────────
    if (action === "templates") {
      const r = await fetch(`${GRAPH}/${WABA()}/message_templates?fields=name,status,category,language,components&limit=100`, {
        headers: { Authorization: `Bearer ${TOKEN()}` },
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j?.error?.message ?? "could not load templates");
      const list = (j.data ?? []).filter((t: any) => t.status === "APPROVED").map((t: any) => {
        const bodyC = (t.components ?? []).find((c: any) => c.type === "BODY");
        const headC = (t.components ?? []).find((c: any) => c.type === "HEADER");
        const footC = (t.components ?? []).find((c: any) => c.type === "FOOTER");
        const btnC = (t.components ?? []).find((c: any) => c.type === "BUTTONS");
        const text = String(bodyC?.text ?? "");
        const n = new Set((text.match(/\{\{(\d+)\}\}/g) ?? [])).size;
        return {
          name: t.name, language: t.language, category: t.category, body: text, params: n,
          header: headC?.format === "TEXT" ? headC.text : null, footer: footC?.text ?? null,
          headerNeedsParam: headC?.format === "TEXT" && /\{\{\d+\}\}/.test(headC.text ?? ""),
          headerMedia: headC && headC.format !== "TEXT" ? headC.format : null,
          buttons: (btnC?.buttons ?? []).map((b: any) => ({ type: b.type, text: b.text })),
          examples: bodyC?.example?.body_text?.[0] ?? [],
        };
      });
      return json({ ok: true, templates: list });
    }

    // ── the numbers we send from, as Meta sees them ──────────────────────
    if (action === "profiles") {
      const get = async (path: string) => {
        const r = await fetch(`${GRAPH}/${path}`, { headers: { Authorization: `Bearer ${TOKEN()}` } });
        const j = await r.json().catch(() => ({}));
        return r.ok ? j : { error: j?.error?.message ?? `Meta ${r.status}` };
      };
      const out = [];
      for (const st of ["LM", "TS", "TRZ"]) {
        const id = env(`META_PHONE_ID_${st}`);
        if (!id) { out.push({ store: st, phone_id: null, fallback: "LM" }); continue; }
        const [num, prof] = await Promise.all([
          get(`${id}?fields=display_phone_number,verified_name,quality_rating,name_status,code_verification_status,messaging_limit_tier,platform_type,status`),
          get(`${id}/whatsapp_business_profile?fields=about,address,description,email,profile_picture_url,websites,vertical`),
        ]);
        out.push({ store: st, phone_id: id, number: num, profile: prof?.data?.[0] ?? prof });
      }
      return json({ ok: true, waba: WABA(), profiles: out });
    }

    if (action === "profile_update") {
      const st = String(body.store ?? "").toUpperCase();
      const id = env(`META_PHONE_ID_${st}`);
      if (!id) return json({ ok: false, error: `no WhatsApp number set for ${st}` }, 400);
      const upd: Record<string, unknown> = { messaging_product: "whatsapp" };
      for (const [k, max] of [["about", 139], ["description", 512], ["email", 128], ["address", 256]] as const) {
        if (typeof body[k] === "string") upd[k] = String(body[k]).trim().slice(0, max);
      }
      if (Array.isArray(body.websites)) upd.websites = body.websites.map(String).filter(Boolean).slice(0, 2);
      await meta(`${id}/whatsapp_business_profile`, upd);
      return json({ ok: true });
    }

    const phone = cleanPhone(body.phone);
    if (!phone) return json({ ok: false, error: "bad phone number" }, 400);

    const { data: chat } = await admin.from("online_wa_chats").select("*").eq("phone", phone).maybeSingle();
    const store = (body.store as string) || chat?.store_code || "LM";
    /* A brand-new chat has no row yet; the inbox passes the order it was
       started from, so the template's buttons can still tag Shopify. */
    const orderId: string | null = chat?.order_id ?? (body.order_id ? String(body.order_id) : null);
    const orderName: string | null = chat?.order_name ?? (body.order_name ? String(body.order_name) : null);
    const phoneId = phoneIdFor(store);
    if (!phoneId) return json({ ok: false, error: `no WhatsApp number set for ${store}` }, 500);
    const windowOpen = !!chat?.last_in_at && Date.now() - new Date(chat.last_in_at).getTime() < WINDOW_MS;

    const { data: me } = await admin.from("app_users").select("full_name, email").eq("id", who.user.id).maybeSingle();
    const myName = me?.full_name || me?.email || who.user.email || "Staff";

    const record = async (row: Record<string, unknown>) => {
      const { data, error } = await admin.from("online_wa_messages").insert({
        phone, store_code: store, dir: "out", status: "sent", sent_by: who.user.id, sent_by_name: myName,
        order_id: orderId, order_name: orderName, ...row,
      }).select("*").single();
      if (error) throw new Error(error.message);
      return data;
    };

    // ── read receipts ────────────────────────────────────────────────────
    if (action === "read") {
      const { data: last } = await admin.from("online_wa_messages").select("wa_id")
        .eq("phone", phone).eq("dir", "in").not("wa_id", "is", null)
        .order("at", { ascending: false }).limit(1).maybeSingle();
      await admin.from("online_wa_chats").update({ unread: 0 }).eq("phone", phone);
      if (last?.wa_id && windowOpen) {
        await meta(`${phoneId}/messages`, { messaging_product: "whatsapp", status: "read", message_id: last.wa_id }).catch(() => null);
      }
      return json({ ok: true });
    }

    // ── "typing…" (30 Nov 2026) ──────────────────────────────────────────
    // Meta shows it on the customer's phone until we send, or for 25 s.
    // It is tied to their last message and also marks it read.
    if (action === "typing") {
      if (!windowOpen) return json({ ok: true, skipped: "window_closed" });
      const { data: last } = await admin.from("online_wa_messages").select("wa_id")
        .eq("phone", phone).eq("dir", "in").not("wa_id", "is", null)
        .order("at", { ascending: false }).limit(1).maybeSingle();
      if (!last?.wa_id) return json({ ok: true, skipped: "no message" });
      await meta(`${phoneId}/messages`, {
        messaging_product: "whatsapp", status: "read", message_id: last.wa_id, typing_indicator: { type: "text" },
      }).catch(() => null);
      return json({ ok: true });
    }

    // Everything below writes to the customer, so the 24-hour rule applies.
    const send = async (type: string, obj: Record<string, unknown>, row: Record<string, unknown>) => {
      if (!windowOpen) return json({ ok: false, error: "window_closed" }, 409);
      const r = await meta(`${phoneId}/messages`, { messaging_product: "whatsapp", recipient_type: "individual", to: phone, type, [type]: obj });
      const saved = await record({ ...row, wa_id: r?.messages?.[0]?.id ?? null });
      return json({ ok: true, message: saved });
    };
    const clip = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);

    // ── emoji reaction on a customer's message ───────────────────────────
    if (action === "react") {
      const target = clip(body.wa_id, 200);
      if (!target) return json({ ok: false, error: "which message?" }, 400);
      const emoji = clip(body.emoji, 16);
      return send("reaction", { message_id: target, emoji }, { kind: "reaction", body: emoji || null, reply_to: target });
    }

    // ── a pin on the map ─────────────────────────────────────────────────
    if (action === "location") {
      const lat = Number(body.latitude), lng = Number(body.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return json({ ok: false, error: "no location" }, 400);
      const name = clip(body.name, 100), address = clip(body.address, 300);
      const obj: Record<string, unknown> = { latitude: lat, longitude: lng };
      if (name) obj.name = name;
      if (address) obj.address = address;
      return send("location", obj, { kind: "location", body: [name, address, `${lat},${lng}`].filter(Boolean).join(" · ") });
    }

    // ── ask for their location ───────────────────────────────────────────
    if (action === "location_request") {
      const text = clip(body.text, 1024) || "Please share your location so the rider can find you.";
      return send("interactive", { type: "location_request_message", body: { text }, action: { name: "send_location" } },
        { kind: "interactive", body: text, buttons: ["📍 Send location"] });
    }

    // ── a contact card ───────────────────────────────────────────────────
    if (action === "contact") {
      const name = clip(body.name, 100);
      const num = cleanPhone(body.number);
      if (!name || !num) return json({ ok: false, error: "name and number are needed" }, 400);
      const parts = name.split(/\s+/);
      const c: Record<string, unknown> = {
        name: { formatted_name: name, first_name: parts[0], ...(parts.length > 1 ? { last_name: parts.slice(1).join(" ") } : {}) },
        phones: [{ phone: "+" + num, type: "WORK", wa_id: num }],
      };
      if (body.org) c.org = { company: clip(body.org, 100) };
      return send("contacts", [c] as unknown as Record<string, unknown>, { kind: "contacts", body: `👤 ${name}\n+${num}` });
    }

    // ── up to three answer buttons ───────────────────────────────────────
    if (action === "buttons") {
      const text = clip(body.text, 1024);
      const labels = (Array.isArray(body.buttons) ? body.buttons : []).map((b: unknown) => clip(b, 20)).filter(Boolean).slice(0, 3);
      if (!text || !labels.length) return json({ ok: false, error: "write the question and at least one button" }, 400);
      const obj: Record<string, unknown> = {
        type: "button", body: { text },
        action: { buttons: labels.map((t: string, i: number) => ({ type: "reply", reply: { id: `btn_${i}_${Date.now()}`, title: t } })) },
      };
      const footer = clip(body.footer, 60);
      if (footer) obj.footer = { text: footer };
      return send("interactive", obj, { kind: "interactive", body: text, buttons: labels });
    }

    // ── one link button ──────────────────────────────────────────────────
    if (action === "link") {
      const text = clip(body.text, 1024), label = clip(body.label, 20), url = clip(body.url, 2000);
      if (!text || !label || !/^https?:\/\//.test(url)) return json({ ok: false, error: "text, button name and a full https:// link are needed" }, 400);
      const obj: Record<string, unknown> = { type: "cta_url", body: { text }, action: { name: "cta_url", parameters: { display_text: label, url } } };
      const footer = clip(body.footer, 60);
      if (footer) obj.footer = { text: footer };
      return send("interactive", obj, { kind: "interactive", body: `${text}\n${url}`, buttons: [`🔗 ${label}`] });
    }

    // ── forward a message from the inbox to this chat (15 Dec 2026) ──────
    // The copy is rebuilt here from our own stored row, so the browser never
    // re-uploads the file. WhatsApp's API has no "Forwarded" label for
    // businesses; the customer sees an ordinary message from us.
    if (action === "forward") {
      if (!windowOpen) return json({ ok: false, error: "window_closed" }, 409);
      const srcId = Number(body.message_id);
      if (!Number.isFinite(srcId) || srcId <= 0) return json({ ok: false, error: "which message?" }, 400);
      const { data: src } = await admin.from("online_wa_messages").select("*").eq("id", srcId).is("hidden_at", null).maybeSingle();
      if (!src) return json({ ok: false, error: "that message is no longer in the inbox" }, 404);
      const text = String(src.body ?? "").trim();

      if (["image", "video", "audio", "document", "sticker"].includes(src.kind)) {
        if (!src.media_path) return json({ ok: false, error: "this file was not stored, so it cannot be forwarded" }, 400);
        const dl = await admin.storage.from("wa-media").download(src.media_path);
        if (dl.error || !dl.data) throw new Error("could not read the stored file");
        const bytes = new Uint8Array(await dl.data.arrayBuffer());
        if (!bytes.length) return json({ ok: false, error: "the stored file is empty" }, 400);
        const mime = String(src.media_mime || dl.data.type || "application/octet-stream").split(";")[0].trim();
        const filename = String(src.media_name || src.media_path.split("/").pop() || "file").slice(0, 120);
        const kind = src.kind === "sticker" ? "sticker" : mediaKind(mime);
        const mediaId = await uploadToMeta(phoneId, bytes, mime, filename);
        const obj: Record<string, unknown> = { id: mediaId };
        const caption = kind === "audio" || kind === "sticker" ? "" : text.slice(0, 1024);
        if (caption) obj.caption = caption;
        if (kind === "document") obj.filename = filename;
        const r = await meta(`${phoneId}/messages`, { messaging_product: "whatsapp", recipient_type: "individual", to: phone, type: kind, [kind]: obj });
        /* the file is already in wa-media; the new row points at the same object */
        const row = await record({ kind: src.kind, body: caption || null, media_path: src.media_path, media_mime: src.media_mime, media_name: src.media_name, wa_id: r?.messages?.[0]?.id ?? null });
        return json({ ok: true, message: row });
      }

      if (src.kind === "location") {
        const parts = text.split(" · ");
        const m = (parts.pop() ?? "").match(/^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/);
        if (!m) return json({ ok: false, error: "this location has no coordinates" }, 400);
        const obj: Record<string, unknown> = { latitude: Number(m[1]), longitude: Number(m[2]) };
        if (parts[0]) obj.name = clip(parts[0], 100);
        if (parts[1]) obj.address = clip(parts.slice(1).join(" · "), 300);
        return send("location", obj, { kind: "location", body: text });
      }

      if (src.kind === "contacts") {
        const lines = text.split("\n").map((l: string) => l.trim()).filter(Boolean);
        const name = clip((lines[0] ?? "").replace(/^👤\s*/, ""), 100);
        const num = cleanPhone(lines[1]);
        if (!name || !num) return json({ ok: false, error: "this contact has no number to forward" }, 400);
        const p = name.split(/\s+/);
        const c = {
          name: { formatted_name: name, first_name: p[0], ...(p.length > 1 ? { last_name: p.slice(1).join(" ") } : {}) },
          phones: [{ phone: "+" + num, type: "WORK", wa_id: num }],
        };
        return send("contacts", [c] as unknown as Record<string, unknown>, { kind: "contacts", body: text });
      }

      if (src.kind === "reaction" || src.kind === "unsupported" || !text) return json({ ok: false, error: "this kind of message cannot be forwarded" }, 400);
      /* text, and the wording of a template / button message */
      const out = text.slice(0, 4096);
      return send("text", { body: out, preview_url: /https?:\/\//.test(out) }, { kind: "text", body: out });
    }

    // ── free text ────────────────────────────────────────────────────────
    if (action === "text") {
      const text = String(body.text ?? "").trim();
      if (!text) return json({ ok: false, error: "empty message" }, 400);
      if (text.length > 4096) return json({ ok: false, error: "message is too long (4096 max)" }, 400);
      if (!windowOpen) return json({ ok: false, error: "window_closed" }, 409);
      const payload: Record<string, unknown> = {
        messaging_product: "whatsapp", recipient_type: "individual", to: phone, type: "text",
        text: { body: text, preview_url: /https?:\/\//.test(text) },
      };
      if (body.reply_to) payload.context = { message_id: String(body.reply_to) };
      const r = await meta(`${phoneId}/messages`, payload);
      const row = await record({ kind: "text", body: text, wa_id: r?.messages?.[0]?.id ?? null, reply_to: body.reply_to ?? null });
      return json({ ok: true, message: row });
    }

    // ── template ─────────────────────────────────────────────────────────
    if (action === "template") {
      const name = String(body.template ?? "");
      const lang = String(body.language ?? "en");
      const params: string[] = Array.isArray(body.params) ? body.params.map((x: unknown) => String(x ?? "").trim()) : [];
      if (!name) return json({ ok: false, error: "choose a template" }, 400);
      if (params.some((x) => !x)) return json({ ok: false, error: "fill every {{ }} field" }, 400);
      const components: unknown[] = [];
      if (params.length) components.push({ type: "body", parameters: params.map((t) => ({ type: "text", text: t })) });
      /* Confirm / Cancel on the order template must carry the order, or a tap
         from the inbox-sent copy could not be tied back to Shopify. */
      const buttons: string[] = Array.isArray(body.buttons) ? body.buttons.map(String) : [];
      if (name === "order_confirmation" && orderId) {
        ["confirm", "cancel"].forEach((verb, i) => components.push({
          type: "button", sub_type: "quick_reply", index: String(i),
          parameters: [{ type: "payload", payload: `${verb}:${store}:${orderId}` }],
        }));
      }
      const template: Record<string, unknown> = { name, language: { code: lang } };
      if (components.length) template.components = components;
      const r = await meta(`${phoneId}/messages`, { messaging_product: "whatsapp", recipient_type: "individual", to: phone, type: "template", template });
      const row = await record({
        kind: "template", template: name, body: String(body.preview ?? "").slice(0, 4096) || name,
        buttons: buttons.length ? buttons : null, wa_id: r?.messages?.[0]?.id ?? null,
      });
      return json({ ok: true, message: row });
    }

    // ── picture / file / voice ───────────────────────────────────────────
    if (action === "media") {
      if (!windowOpen) return json({ ok: false, error: "window_closed" }, 409);
      const mime = String(body.mime ?? "application/octet-stream").split(";")[0];
      const filename = String(body.filename ?? "file").slice(0, 120);
      const bytes = b64ToBytes(String(body.base64 ?? ""));
      if (!bytes.length) return json({ ok: false, error: "empty file" }, 400);
      if (bytes.length > 16 * 1024 * 1024) return json({ ok: false, error: "file is larger than 16 MB" }, 400);
      const kind = mediaKind(mime);

      const mediaId = await uploadToMeta(phoneId, bytes, mime, filename);

      const caption = String(body.caption ?? "").trim();
      const obj: Record<string, unknown> = { id: mediaId };
      if (caption && kind !== "audio") obj.caption = caption;
      if (kind === "document") obj.filename = filename;
      const r = await meta(`${phoneId}/messages`, { messaging_product: "whatsapp", recipient_type: "individual", to: phone, type: kind, [kind]: obj });
      const wid = r?.messages?.[0]?.id ?? null;

      const ext = (filename.split(".").pop() ?? "bin").toLowerCase().replace(/[^a-z0-9]/g, "") || "bin";
      const path = `${phone}/out-${Date.now()}.${ext}`;
      await admin.storage.from("wa-media").upload(path, bytes, { contentType: mime, upsert: true });
      const row = await record({ kind, body: caption || null, media_path: path, media_mime: mime, media_name: filename, wa_id: wid });
      return json({ ok: true, message: row });
    }

    return json({ ok: false, error: "unknown action" }, 400);
  } catch (e) {
    return json({ ok: false, error: String((e as Error).message ?? e) }, 502);
  }
});
