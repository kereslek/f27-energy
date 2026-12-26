// "control": lámpák és konnektorok távkapcsolása és időzítése (O2B). Supabase Edge Function (Deno).
//
// Hívások (POST, JSON):
//   { action: "switch", pink: "C3", on: true, confirm?: true }   a belépett felhasználó (Authorization: Bearer <JWT>)
//   { action: "scene", items: [["C3", true], ["C2", false]] }     egymás után, 3 mp-enként
//   { action: "scene", items: [...], gap: 2, confirm: true }      Lefekvés, Ébredés, Elmegyek: lámpáról lámpára 2 mp-enként
//        (a bojler előtt és után 3 mp marad); a confirm a bojlerre vonatkozik (a dashboard előbb megkérdezi)
//   { action: "tick" }                                            percenként a Supabase ütemezője (x-cron-key fejléc)
//
// Kapcsolási szabály (CLAUDE.md 9. fejezet): egyszerre egy parancs, két kapcsolás között legalább 3 mp:
// minden kapcsolás előtt a control_slot() adatbázis-függvény foglal helyet (sorzár, várakozással).
// Csak a CONTROL_PINKS listán lévő eszköz kapcsolható; a CONTROL_CONFIRM listán lévő (bojler) csak confirm: true-val.
// Titkok (a "Kapcsolás telepítése" workflow állítja be a GitHub Secretsből): TUYA_ACCESS_ID, TUYA_ACCESS_SECRET,
// TUYA_ENDPOINT, O2B_SECRET (a projekt titkos kulcsa), CONTROL_CRON_KEY. Válaszban és naplóban kulcs nem szerepel.

const SB_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SB_KEY = Deno.env.get("O2B_SECRET") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const TUYA_ID = Deno.env.get("TUYA_ACCESS_ID") ?? "";
const TUYA_SECRET = Deno.env.get("TUYA_ACCESS_SECRET") ?? "";
const TUYA_EP = (Deno.env.get("TUYA_ENDPOINT") || "https://openapi.tuyaeu.com").replace(/\/$/, "");
const CRON_KEY = Deno.env.get("CONTROL_CRON_KEY") ?? "";
const PINKS: string[] = JSON.parse(Deno.env.get("CONTROL_PINKS") || "[]");
const CONFIRM: string[] = JSON.parse(Deno.env.get("CONTROL_CONFIRM") || "[]");
const LAT = Number(Deno.env.get("SITE_LAT") || "47.48"), LON = Number(Deno.env.get("SITE_LON") || "19.04");
const TZ = "Europe/Budapest";
const NTFY_TOPIC = (Deno.env.get("NTFY_TOPIC") ?? "").trim(), NTFY_URL = (Deno.env.get("NTFY_URL") || "https://ntfy.sh").trim().replace(/\/$/, "");
import { morningWeekend, nightOf, offPlan, ruleDue, sceneGap, shouldSleep, shouldWake, type NightCfg } from "./night.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });

// ---- Supabase REST (titkos kulccsal) ---------------------------------------------------------------
async function rest(method: string, path: string, body?: unknown, prefer = "") {
  const h: Record<string, string> = { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, Accept: "application/json" };
  if (body !== undefined) h["Content-Type"] = "application/json";
  if (prefer) h["Prefer"] = prefer;
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  if (!r.ok) throw new Error(`adatbázis ${r.status}`);
  return t ? JSON.parse(t) : null;
}

async function whoIs(req: Request): Promise<{ id: string; role: string } | null> {
  const auth = req.headers.get("authorization") || "";
  const tok = auth.replace(/^Bearer\s+/i, "");
  if (!tok || tok === SB_KEY) return null;
  const r = await fetch(`${SB_URL}/auth/v1/user`, { headers: { apikey: SB_KEY, Authorization: `Bearer ${tok}` } });
  if (!r.ok) return null;
  const u = await r.json();
  if (!u?.id) return null;
  const rows = await rest("GET", `app_users?select=role&user_id=eq.${u.id}`);
  const role = rows?.[0]?.role;
  // kapcsolni csak a tulaj és a családtag tud; a megtekintő, a takarító és a bemutató link nem
  return role && ["owner", "member"].includes(role) ? { id: u.id, role } : null;
}

// ---- Tuya ----------------------------------------------------------------------------------------
const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
async function sha256(s: string) { return hex(await crypto.subtle.digest("SHA-256", enc.encode(s))); }
async function hmac(s: string) {
  const k = await crypto.subtle.importKey("raw", enc.encode(TUYA_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, enc.encode(s))).toUpperCase();
}
let token = "", tokenExp = 0;
async function tuya(method: string, url: string, body?: unknown, withToken = true) {
  const data = body === undefined ? "" : JSON.stringify(body);
  const t = String(Date.now()), nonce = crypto.randomUUID().replace(/-/g, "");
  const sts = [method, await sha256(data), "", url].join("\n");
  const sign = await hmac(TUYA_ID + (withToken ? token : "") + t + nonce + sts);
  const h: Record<string, string> = { client_id: TUYA_ID, t, nonce, sign_method: "HMAC-SHA256", sign, "Content-Type": "application/json" };
  if (withToken) h.access_token = token;
  const r = await fetch(TUYA_EP + url, { method, headers: h, body: data || undefined });
  const p = await r.json();
  if (!p.success) throw new Error(`Tuya ${p.code ?? r.status}`);
  return p.result;
}
async function ensureToken() {
  if (token && Date.now() < tokenExp - 60000) return;
  token = "";
  const res = await tuya("GET", "/v1.0/token?grant_type=1", undefined, false);
  token = res.access_token; tokenExp = Date.now() + Number(res.expire_time || 3600) * 1000;
}

// ---- egy kapcsolás ---------------------------------------------------------------------------------
async function doSwitch(pink: string, on: boolean, source: string, userId: string | null, confirm = false, gap = 3) {
  if (!PINKS.includes(pink)) throw new Error("ez az eszköz nem kapcsolható");
  if (CONFIRM.includes(pink) && !confirm && (source === "user" || source === "scene")) throw new Error("megerősítés kell");
  const dev = (await rest("GET", `devices?select=tuya_device_id&pink=eq.${encodeURIComponent(pink)}`))?.[0];
  if (!dev?.tuya_device_id) throw new Error("az eszköz nincs párosítva");
  const latest = (await rest("GET", `device_latest?select=status&pink=eq.${encodeURIComponent(pink)}`))?.[0];
  const st = latest?.status || {};
  const code = "switch_1" in st ? "switch_1" : "switch" in st ? "switch" : "switch_1";
  let ok = false, note = "";
  try {
    // 3 mp-es szünet, egyszerre egy parancs; lámpáról lámpára 2 mp (027_control_gap.sql, sceneGap)
    await rest("POST", "rpc/control_slot", gap < 3 ? { p_gap: gap } : {});
    await ensureToken();
    await tuya("POST", `/v1.0/devices/${dev.tuya_device_id}/commands`, { commands: [{ code, value: on }] });
    ok = true;
    await rest("PATCH", `device_latest?pink=eq.${encodeURIComponent(pink)}`, { status: { ...st, [code]: on }, ts: new Date().toISOString() }, "return=minimal").catch(() => {});
  } catch (e) {
    note = String((e as Error).message || e).slice(0, 180);
  }
  await rest("POST", "control_log", [{ pink, action: on ? "on" : "off", source, user_id: userId, ok, note: note || null }], "return=minimal").catch(() => {});
  if (!ok) throw new Error(note || "a kapcsolás nem sikerült");
}

// ---- napkelte, napnyugta (NOAA-közelítés), budapesti idő -------------------------------------------
function sunMinutes(d: Date, kind: "sunrise" | "sunset"): number | null {
  const RAD = Math.PI / 180, day0 = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12);
  const T = (day0 / 864e5 + 2440587.5 - 2451545) / 36525;
  const L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360, M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const C = Math.sin(M * RAD) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(2 * M * RAD) * (0.019993 - 0.000101 * T) + Math.sin(3 * M * RAD) * 0.000289;
  const lam = L0 + C - 0.00569 - 0.00478 * Math.sin((125.04 - 1934.136 * T) * RAD);
  const eps = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60 + 0.00256 * Math.cos((125.04 - 1934.136 * T) * RAD);
  const dec = Math.asin(Math.sin(eps * RAD) * Math.sin(lam * RAD));
  const y = Math.tan(eps * RAD / 2) ** 2;
  const eqt = 4 / RAD * (y * Math.sin(2 * L0 * RAD) - 2 * e * Math.sin(M * RAD) + 4 * e * y * Math.sin(M * RAD) * Math.cos(2 * L0 * RAD) - 0.5 * y * y * Math.sin(4 * L0 * RAD) - 1.25 * e * e * Math.sin(2 * M * RAD));
  const cosH = (Math.cos(90.833 * RAD) - Math.sin(LAT * RAD) * Math.sin(dec)) / (Math.cos(LAT * RAD) * Math.cos(dec));
  if (cosH > 1 || cosH < -1) return null;
  const H = Math.acos(cosH) / RAD, noon = 720 - 4 * LON - eqt;
  const utcMin = kind === "sunrise" ? noon - 4 * H : noon + 4 * H;
  const at = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + utcMin * 60000);
  return local(at).min;
}
function local(d: Date) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23" })
    .formatToParts(d).map((x) => [x.type, x.value]));
  const wd = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(p.weekday);
  return { date: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute), bit: 1 << wd };
}

// ---- éjszakai mód (025_o2b_night.sql, night.ts): éjfél után csendben minden lámpa és a bojler KI, reggel a bojler BE ----
function hdr(v: string) { return /^[\x20-\x7e]*$/.test(v) ? v : "=?UTF-8?B?" + btoa(String.fromCharCode(...new TextEncoder().encode(v))) + "?="; }
async function push(title: string, body: string) {
  if (!NTFY_TOPIC) return;
  // halk értesítés (éjjel ne ébresszen): Priority low
  const r = await fetch(NTFY_URL + "/" + encodeURIComponent(NTFY_TOPIC), { method: "POST", body,
    headers: { Title: hdr(title), Priority: "low", Tags: "crescent_moon", "Content-Type": "text/plain; charset=utf-8" } }).catch(() => null);
  await r?.text().catch(() => null);
}
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
async function nightTick(now: Date, L: { date: string; min: number }) {
  if (!(L.min < 480 || L.min >= 1380)) return;                     // csak 23:00 és 08:00 között dolgozik
  const cfg: NightCfg | undefined = (await rest("GET", "night_cfg?select=mode,quiet_min,start_min,end_min,boiler_on_min&id=eq.1").catch(() => null))?.[0];
  if (!cfg || cfg.mode === "ki") return;
  const night = nightOf(L.date, L.min);
  const log = (await rest("GET", `night_log?select=night,off_at,boiler_off,on_at,on_min&night=eq.${night}`))?.[0] || null;
  // 1. lekapcsolás
  if (!log?.off_at && L.min >= cfg.start_min && L.min < cfg.end_min) {
    const pir = (await rest("GET", "device_latest?select=online&pink=eq.M1"))?.[0];
    if (!pir || pir.online === false) return;                       // a mozgásérzékelő nélkül nem tudjuk, alszik-e mindenki
    const lm = (await rest("GET", "device_status?select=ts&pink=eq.M1&status->>pir=eq.pir&order=ts.desc&limit=1"))?.[0];
    const lu = (await rest("GET", "control_log?select=ts&source=in.(user,scene)&order=ts.desc&limit=1"))?.[0];
    const lastMotion = lm ? Date.parse(lm.ts) : null, lastUser = lu ? Date.parse(lu.ts) : null;
    const d = shouldSleep(cfg, log, L.min, now.getTime(), lastMotion, lastUser);
    if (!d.ok) return;
    const latest: any[] = await rest("GET", `device_latest?select=pink,online,status&pink=in.(${PINKS.join(",")})`) || [];
    const onNow = PINKS.filter((p) => { const r = latest.find((x) => x.pink === p); const s = r?.status || {}; return r && r.online !== false && (s.switch_1 === true || s.switch === true); });
    const plan = offPlan(onNow);
    const items: [string, boolean][] = [];
    if (cfg.mode === "eles") for (const p of plan) { try { await doSwitch(p, false, "night", null); items.push([p, true]); } catch (_) { items.push([p, false]); } }
    const boilerOff = items.some(([p, ok]) => p === "C1" && ok);
    const onMin = boilerOff ? await rest("POST", "rpc/night_boiler_on_min", { p_weekend: morningWeekend(night), p_default: cfg.boiler_on_min }).catch(() => cfg.boiler_on_min) : null;
    await rest("POST", "night_log", [{ night, off_at: now.toISOString(), off_items: cfg.mode === "eles" ? items : plan.map((p) => [p, null]), boiler_off: boilerOff,
      on_min: onMin, last_motion: lastMotion ? new Date(lastMotion).toISOString() : null, mode: cfg.mode, reason: d.why, updated_at: now.toISOString() }],
      "resolution=merge-duplicates,return=minimal");
    if (cfg.mode === "eles" && plan.length) {
      const ok = items.filter((x) => x[1]).length;
      await push("O2B éjszakai mód", `${ok}/${plan.length} eszköz KI (${plan.join(", ")}). ${d.why}.` + (boilerOff ? ` A bojler ${hhmm(onMin)}-kor vissza BE.` : ""));
    }
    return;
  }
  // 2. reggel a bojler vissza BE (csak ha éjjel mi kapcsoltuk le)
  const onMin = log?.on_min ?? cfg.boiler_on_min;
  if (shouldWake(cfg, log, L.min, onMin)) {
    const got = await rest("PATCH", `night_log?night=eq.${night}&on_at=is.null`, { on_at: now.toISOString(), updated_at: now.toISOString() }, "return=representation").catch(() => []);
    if (!got || !got.length) return;                                 // egy párhuzamos kör már visszakapcsolta
    try { await doSwitch("C1", true, "night", null); } catch (_) { /* naplózva */ }
  }
}

async function tick() {
  const now = new Date(), L = local(now), done: string[] = [];
  await nightTick(now, L).catch(() => {});
  const timers = await rest("GET", `control_timers?select=id,pink,action&due_at=lte.${now.toISOString()}&order=due_at.asc&limit=20`) || [];
  for (const t of timers) {
    // atomikus lefoglalás: csak az kapcsol, aki ténylegesen törölte (két egymásra futó ütemezés ne kapcsoljon kétszer)
    const got = await rest("DELETE", `control_timers?id=eq.${t.id}`, undefined, "return=representation").catch(() => []);
    if (!got || !got.length) continue;
    try { await doSwitch(t.pink, t.action === "on", "timer", null); done.push(t.pink); } catch (_) { /* naplózva */ }
  }
  const rules = await rest("GET", "control_rules?select=id,pink,action,kind,minute,days,last_fired,until&enabled=is.true") || [];
  // Elmegyek ismert hazaérkezéssel: a bojler visszakapcsoló időzítője még vár, tehát üres a ház (a karácsonyfa ne gyulladjon ki)
  const away = !!(await rest("GET", `control_timers?select=id&pink=eq.C1&action=eq.on&label=like.Elmegyek*&due_at=gt.${now.toISOString()}&limit=1`).catch(() => []))?.length;
  for (const r of rules) {
    let target = r.minute;
    if (r.kind !== "time") { const s = sunMinutes(now, r.kind); if (s == null) continue; target = s + r.minute; }
    if (!ruleDue(r, L, target, away)) continue;                    // 15 perces türelmi ablak (kimaradt perc)
    const got = await rest("PATCH", `control_rules?id=eq.${r.id}&or=(last_fired.is.null,last_fired.neq.${L.date})`, { last_fired: L.date }, "return=representation").catch(() => []);
    if (!got || !got.length) continue;                             // egy párhuzamos futás már elsütötte
    try { await doSwitch(r.pink, r.action === "on", "rule", null); done.push(r.pink); } catch (_) { /* naplózva */ }
  }
  return done;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "csak POST" }, 405);
  let b: any = {};
  try { b = await req.json(); } catch (_) { /* üres */ }
  try {
    if (b.action === "tick") {
      if (!CRON_KEY || req.headers.get("x-cron-key") !== CRON_KEY) return json({ ok: false, error: "tiltott" }, 403);
      return json({ ok: true, done: (await tick()).length });
    }
    const who = await whoIs(req);
    if (!who) return json({ ok: false, error: "Kapcsolni csak a tulaj és a családtag tud (lépj be)." }, 401);
    if (b.action === "switch") {
      await doSwitch(String(b.pink), !!b.on, "user", who.id, !!b.confirm);
      return json({ ok: true, pink: b.pink, on: !!b.on });
    }
    if (b.action === "scene" && Array.isArray(b.items)) {
      const res: unknown[] = [];
      let prev: string | null = null;
      for (const [pink, on] of b.items.slice(0, 12)) {
        const p = String(pink), gap = sceneGap(prev, p, b.gap, CONFIRM);
        try { await doSwitch(p, !!on, "scene", who.id, b.confirm === true, gap); res.push([pink, true]); } catch (e) { res.push([pink, false, String((e as Error).message)]); }
        prev = p;
      }
      return json({ ok: true, results: res });
    }
    return json({ ok: false, error: "ismeretlen kérés" }, 400);
  } catch (e) {
    return json({ ok: false, error: String((e as Error).message || e) }, 400);
  }
});
