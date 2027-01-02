// "collect": a gyors adatgyűjtés a Supabase-ben (a tulaj kérése, 2026.11.29; CLAUDE.md 20. fejezet).
//
// Miért: a GitHub az ütemezett Actions-futást órákra is visszafogja (2026.11.29: 9 órás szünetek), ezért a
// dashboard régi állapotot mutatott, és a "nyitott ablak fűtés közben" riasztás nem szólt időben. Ez a függvény
// 5 percenként fut (pg_cron + pg_net, x-cron-key fejléccel), és csak a gyors, könnyű részt végzi:
//   1. Tuya eszközlista (1 hívás; a token a táblában marad, kb. 2 óránként 1 hívás) -> device_status,
//      ugyanazzal a szabállyal, mint az f27/collect.py: csak változáskor vagy óránként új sor;
//   2. a nyitás- és mozgásérzékelők Tuya-naplója, ha jelentettek (pontos nyitás- és csukásidő, _src = "log");
//   3. (csak ha OPEN_HEAT=1, az F27-nél) az élő "nyitott ablak fűtés közben" szabály, pushsal (ntfy),
//      az f27/alerts.py állapotgépével azonos módon (alert_state, alert_log);
//   4. életjel: edge_state "collect" sora; ha friss, az Actions-os riasztás ezt a szabályt kihagyja.
// A nehéz munka (kismegszakító- és hőmérőnapló, órás és napi összesítő, időjárás, foglalások, elemek, esti levél,
// robotok) marad az Adatgyűjtés workflow-ban. Csak olvas a Tuyából, semmit nem kapcsol.
// Titkok (a "Gyors adatgyűjtés telepítése" workflow állítja be): TUYA_ACCESS_ID, TUYA_ACCESS_SECRET,
// TUYA_ENDPOINT, TUYA_UID (nem kötelező), SITE_SECRET (a projekt titkos kulcsa), COLLECT_CRON_KEY,
// NTFY_TOPIC, NTFY_URL, SITE_TAG, MAP_URL, OPEN_HEAT. Válaszban és naplóban kulcs, érték nem szerepel.

const env = (k: string, d = "") => (globalThis as any).Deno?.env.get(k) ?? d;
const SB_URL = env("SUPABASE_URL");
const SB_KEY = env("SITE_SECRET") || env("SUPABASE_SERVICE_ROLE_KEY");
const TUYA_ID = env("TUYA_ACCESS_ID");
const TUYA_SECRET = env("TUYA_ACCESS_SECRET");
const TUYA_EP = (env("TUYA_ENDPOINT") || "https://openapi.tuyaeu.com").replace(/\/$/, "");
const TUYA_UID = env("TUYA_UID");
const CRON_KEY = env("COLLECT_CRON_KEY");
const TAG = env("SITE_TAG") || "F27";
const MAP_URL = env("MAP_URL");
const OPEN_HEAT = env("OPEN_HEAT") === "1";

export const HEARTBEAT_MS = 60 * 60000;
export const POWER_DELTA_W = 25;
const SIG_IGNORE = new Set(["cur_voltage", "cur_current", "phase_a", "phase_b", "phase_c", "total_forward_energy",
  "forward_energy_total", "add_ele", "reverse_energy_total", "cur_power"]);
const DEFAULT_SCALE: Record<string, number> = { cur_power: 1 };
const CONTACT_CODES = ["doorcontact_state", "contact_state"];
const PIR_CODES = ["pir"];
const LOG_BACKFILL_MS = 24 * 3600000;
const LOG_MAX_PAGES = 3;

type Row = { pink: string; ts: string; online: boolean | null; status: Record<string, unknown> };
type Dev = { pink: string; role?: string; tuya_device_id: string; meta?: Record<string, any> | null };

// ---- tiszta segédek (tesztelhetők) ----------------------------------------------------------------
export function scaleOf(meta: any, code: string): number {
  const s = meta?.[code]?.scale;
  const n = Number(s);
  return s != null && Number.isFinite(n) ? n : (DEFAULT_SCALE[code] ?? 0);
}
export function signature(st: Record<string, unknown>): string {
  const keys = Object.keys(st || {}).filter((k) => !SIG_IGNORE.has(k) && !k.startsWith("_")).sort();
  return JSON.stringify(keys.map((k) => [k, st[k]]));
}
export function wattsOf(st: Record<string, unknown>, meta: any): number | null {
  const v = st?.cur_power;
  return typeof v === "number" ? v / 10 ** scaleOf(meta, "cur_power") : null;
}
export function needsWrite(prev: Row | undefined, st: Record<string, unknown>, online: boolean | null, now: number, meta: any): boolean {
  if (!prev) return true;
  if (prev.online !== online) return true;
  const old = prev.status || {};
  if (signature(old) !== signature(st)) return true;
  const a = wattsOf(old, meta), b = wattsOf(st, meta);
  if ((a == null) !== (b == null)) return true;
  if (a != null && b != null && Math.abs(a - b) >= POWER_DELTA_W) return true;
  const t = Date.parse(prev.ts);
  return !Number.isFinite(t) || now - t >= HEARTBEAT_MS;
}
/** Mikor változott utoljára ténylegesen az érték (epoch mp). A Tuya update_time-ja (_upd) sok eszköznél beragad,
 * miközben az érték frissül (2026.12.26: a 13-asé 3 napja, az 1-2-3-asé órákkal késett), ezért az "utolsó
 * jelentés" a kettő közül a frissebb. null: nem tudni (az első kör az előzményből pótolja: chgFromRows). */
export function chgOf(prev: Row | undefined, st: Record<string, unknown>, now: number): number | null {
  if (!prev) return null;
  if (signature(prev.status || {}) !== signature(st)) return Math.floor(now / 1000);
  const p = prev.status || {};
  if (typeof p._chg === "number") return p._chg;
  return p._src === "log" && typeof p._upd === "number" ? p._upd : null;     // naplósor: az esemény ideje
}
/** Az utolsó értékváltás ideje a (legújabbtól visszafelé rendezett) előzményből; 0, ha nincs benne váltás. */
export function chgFromRows(rows: { ts: string; status: Record<string, unknown> }[]): number {
  for (let i = 0; i + 1 < rows.length; i++) {
    if (signature(rows[i].status || {}) !== signature(rows[i + 1].status || {})) return Math.floor(Date.parse(rows[i].ts) / 1000);
  }
  return 0;
}
/** Hőmérőknél külön: mikor változott utoljára a mért hőfok vagy pára (_mch). Az elem szintje vagy az online jelző is
 * "változás", ezért a beragadt hőmérő (O2B T1: 12.17. óta 22,6) a _chg szerint élőnek látszott (2027.01.02). */
const MEAS = ["va_temperature", "temp_current", "va_humidity", "humidity_value"];
// a hiányzó mező nem változás: a Tuya néha üres vagy csonka állapotot ad
const measDiff = (a: Record<string, unknown> | undefined, b: Record<string, unknown> | undefined) => MEAS.some((k) => a?.[k] != null && b?.[k] != null && a[k] !== b[k]);
export function measChg(prev: Row | undefined, st: Record<string, unknown>, now: number): number | null {
  if (!prev) return null;
  if (measDiff(prev.status, st)) return Math.floor(now / 1000);
  return typeof prev.status?._mch === "number" ? prev.status._mch as number : null;
}
/** Ugyanez az előzményből; ha végig ugyanaz az érték, a legrégebbi sor ideje (legalább azóta áll). */
export function measFromRows(rows: { ts: string; status: Record<string, unknown> }[]): number | null {
  for (let i = 0; i < rows.length; i++) {
    if (i + 1 === rows.length || measDiff(rows[i].status, rows[i + 1].status)) return Math.floor(Date.parse(rows[i].ts) / 1000);
  }
  return null;
}
export function updTime(t: any): number | null {
  for (const k of ["update_time", "active_time"]) {
    const v = t?.[k];
    if (typeof v === "number" && v > 0) return v > 1e11 ? Math.floor(v / 1000) : Math.floor(v);
  }
  return null;
}
function toBool(v: unknown): boolean | null {
  if (typeof v === "boolean") return v;
  if (typeof v === "string" && /^(true|false)$/i.test(v.trim())) return v.trim().toLowerCase() === "true";
  if (typeof v === "number") return v !== 0;
  return null;
}
/** A Tuya-napló eseményeiből device_status sorok (a mostani állapot, az érintett kóddal felülírva). */
export function logRows(pink: string, base: Record<string, unknown>, logs: any[], afterMs: number, nowMs: number): Row[] {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(base || {})) if (!k.startsWith("_")) clean[k] = v;
  const out: Row[] = [];
  for (const e of [...logs].sort((a, b) => Number(a.event_time) - Number(b.event_time))) {
    const t = Number(e.event_time || 0), code = String(e.code || "");
    let v: unknown = null;
    if (PIR_CODES.includes(code)) v = e.value === "pir" || e.value === "none" ? e.value : null;
    else if (CONTACT_CODES.includes(code)) v = toBool(e.value);
    if (v == null || t <= afterMs || t > nowMs) continue;
    out.push({ pink, online: true, ts: new Date(t).toISOString(), status: { ...clean, [code]: v, _upd: Math.floor(t / 1000), _src: "log" } });
  }
  return out;
}

// ---- a "nyitott ablak fűtés közben" szabály (az f27/alerts.py open_heat + step megfelelője) -------------
export const OPENINGS: Record<string, string> = { "5": "Bejárati ajtó", "7": "Konyha ablak", "8": "Kis szoba ablak",
  "9": "Nagy szoba bal ablak", "10": "Nagy szoba jobb ablak" };
const STOVE_ON_W = 300, AC_ON_W = 100, DEAD_BATTERY = 10, CONTACT_STALE_MS = 24 * 3600000;
type Snap = Record<string, { online: boolean | null; status: Record<string, any>; ts: string; meta?: any }>;
export type Cfg = { on: boolean; minutes: number; cooldownMin: number; resolvedMsg: boolean; push: boolean;
  skipDead: boolean; watchKitchen: boolean };
export function mergeCfg(c: any): Cfg {
  const num = (v: any, lo: number, hi: number, d: number) => (typeof v === "number" && v >= lo && v <= hi ? v : d);
  const bool = (v: any, d: boolean) => (typeof v === "boolean" ? v : d);
  return { on: bool(c?.openHeat?.on, true), minutes: num(c?.openHeat?.minutes, 0, 240, 10),
    cooldownMin: num(c?.cooldownMin, 5, 1440, 60), resolvedMsg: bool(c?.resolvedMsg, true),
    push: bool(c?.channels?.push, true), skipDead: bool(c?.skipDeadContacts, true), watchKitchen: bool(c?.watchKitchen, false) };
}
const fmtW = (w: number) => (w >= 1000 ? `${(w / 1000).toFixed(1).replace(".", ",")} kW` : `${Math.round(w)} W`);
function battery(st: Record<string, any>): number | null {
  for (const c of ["battery_percentage", "va_battery", "battery_value"]) if (typeof st[c] === "number") return st[c];
  return ({ low: 12, middle: 55, high: 90 } as Record<string, number>)[st.battery_state] ?? null;
}
export function lastReport(d: { status: Record<string, any>; ts: string }): number | null {
  const u = Math.max(Number(d.status?._upd) || 0, Number(d.status?._chg) || 0);
  if (u > 0) return u * 1000;
  const t = Date.parse(d.ts);
  return Number.isFinite(t) ? t : null;
}
export function contactOpen(snap: Snap, pink: string, now: number, skipDead: boolean): boolean | null {
  const d = snap[pink];
  if (!d) return null;
  if (skipDead) {
    if (d.online === false) return null;
    const b = battery(d.status);
    if (b != null && b < DEAD_BATTERY) return null;
    const t = lastReport(d);
    if (t == null || now - t > CONTACT_STALE_MS) return null;
  }
  const v = d.status?.doorcontact_state ?? d.status?.contact_state;
  return v == null ? null : !!v;
}
export function heatSources(snap: Snap): { descs: string[]; stove: boolean } | null {
  const p = snap["P"], x5 = snap["X5"], x9 = snap["X9"];
  const sw = (s: any) => ["switch_1", "switch_2", "switch_3"].filter((c) => c in (s || {}));
  const stage = p && p.online !== false && sw(p.status).length ? sw(p.status).filter((c) => p.status[c] === true).length : null;
  const w5 = x5 && x5.online !== false ? (x5.status.switch === false ? 0 : wattsOf(x5.status, x5.meta)) : null;
  const w9 = x9 && x9.online !== false ? (x9.status.switch === false ? 0 : wattsOf(x9.status, x9.meta)) : null;
  if (stage == null && w5 == null && w9 == null) return null;
  const descs: string[] = [];
  const heating = w5 != null ? w5 > STOVE_ON_W : (stage ?? 0) > 0;
  if (heating) descs.push(w5 != null ? `a kályha fűt (${fmtW(w5)})` : `a kályhakapcsoló ${stage}/3 fokozaton (a kör most nem mér)`);
  if (w9 != null && w9 > AC_ON_W) descs.push(`a klíma megy (${fmtW(w9)})`);
  return { descs, stove: heating };
}
type St = { rule_key: string; active: boolean; since: string | null; last_sent: string | null; last_text: string | null };
export type Ev = { key: string; kind: "fired" | "reminder" | "resolved"; title: string; short: string; text: string; send: boolean };
export function openHeatStep(cfg: Cfg, snap: Snap, state: Record<string, St>, now: number): { changed: Record<string, St>; events: Ev[] } {
  const changed: Record<string, St> = {}, events: Ev[] = [];
  const iso = (t: number) => new Date(t).toISOString();
  const hs = heatSources(snap);
  for (const [pink, name] of Object.entries(OPENINGS)) {
    const key = `open_heat:${pink}`;
    const old: St = state[key] || { rule_key: key, active: false, since: null, last_sent: null, last_text: null };
    const row: St = { ...old };
    const enabled = cfg.on && (cfg.watchKitchen || pink !== "7");
    const o = contactOpen(snap, pink, now, cfg.skipDead);
    if (enabled && (hs == null || (o == null && hs.stove))) continue;    // nem tudni: az állapot marad
    const on = enabled && !!o && hs != null && hs.descs.length > 0;
    const what = pink === "5" ? "ajtó" : "ablak", verb = hs?.stove ? "fűtés" : "klímázás";
    const rtext = !enabled ? `${TAG}: megszűnt: a szabály ki van kapcsolva.`
      : o ? `${TAG}: megszűnt: a fűtés és a klíma leállt (${name} még nyitva).`
      : o == null ? `${TAG}: megszűnt: a fűtés és a klíma leállt.` : `${TAG}: megszűnt: ${name} becsukva.`;
    let since = row.since ? Date.parse(row.since) : null;
    const last = row.last_sent ? Date.parse(row.last_sent) : null;
    if (on) {
      if (since == null) since = now;
      row.since = iso(since);
      const ageMin = Math.floor((now - since) / 60000);
      if (ageMin >= cfg.minutes) {
        const first = !row.active;
        row.active = true;
        let text = `${TAG}: ${what} nyitva ${verb} közben: ${name} ${ageMin} perce, közben ${hs!.descs.join(" és ")}.`;
        row.last_text = text;
        const notified = last != null && last >= since;
        const kind = notified ? "reminder" : "fired";
        if (notified) text = text.replace(`${TAG}:`, `${TAG} (még fennáll):`);
        const send = !(last != null && now - last < cfg.cooldownMin * 60000);
        if (send || (first && kind === "fired"))
          events.push({ key, kind, title: `${TAG}: ${what} nyitva ${verb} közben`, short: `${name} nyitva`, text, send });
      }
    } else if (since != null || row.active) {
      const notified = row.active && last != null && since != null && last >= since;
      if (notified && cfg.resolvedMsg && enabled)
        events.push({ key, kind: "resolved", title: `${TAG}: megszűnt`, short: `${name} nyitva`, text: rtext, send: true });
      row.active = false; row.since = null; row.last_text = rtext;
    }
    if (JSON.stringify(row) !== JSON.stringify(old)) changed[key] = row;
  }
  return { changed, events };
}
// Üres lakás (az f27/bookings.py vacant megfelelője, 2026.12.13): mindkét naptár 3 órán belül olvasva,
// ma éjjelre nincs esemény, ma 11 előtt nem távozik senki, a következő érkezés (15:00) 24 órán túl van.
// Ilyenkor a nyitott ablak csak egy óra után riaszt (a takarító szellőztet).
export const VACANT_OPEN_MIN = 60;
export function vacantNow(rows: { start_date: string; end_date: string }[], sync: { source: string; synced_at: string }[], now: number): boolean {
  const got: Record<string, number> = {};
  for (const r of sync || []) { const t = Date.parse(r.synced_at); if (Number.isFinite(t)) got[r.source] = t; }
  if (!["airbnb", "booking"].every((s) => got[s] != null && now - got[s] >= 0 && now - got[s] < 3 * 3600000)) return false;
  const day = (t: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Budapest" }).format(new Date(t));
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Budapest", hour: "2-digit", hourCycle: "h23" }).format(new Date(now)));
  const today = day(now), yest = day(now - 86400000);
  const night = (d: string) => rows.some((r) => r.start_date <= d && d < r.end_date);
  if (night(today)) return false;
  if (hour < 11 && night(yest)) return false;
  const next = rows.map((r) => r.start_date).filter((d) => d > today).sort()[0];
  if (next) {
    // az érkezés 15:00 budapesti idő; a 24 órás határhoz elég a napok és órák közelítése (DST-tűrés 1 óra)
    const days = (Date.parse(next + "T00:00:00Z") - Date.parse(today + "T00:00:00Z")) / 86400000;
    const hoursLeft = days * 24 + 15 - hour;
    if (hoursLeft < 24) return false;
  }
  return true;
}
function hdr(v: string) {
  return /^[\x20-\x7e]*$/.test(v) ? v : "=?UTF-8?B?" + btoa(String.fromCharCode(...new TextEncoder().encode(v))) + "?=";
}
// ---- jelenlét a lakásban (a tulaj kérése, 2026.12.19): nem csak a naptárból ---------------------------
// A Booking-export a már eltelt éjszakát kihagyja, ezért a naptár szerint a bent lévő vendég "ma érkezik".
// A mért jelekből: bejárati ajtó, ablaknyitás, zuhany (a fürdő párája gyorsan nő), melegvíz-használat (a bojler
// a hőtartó 2-3 perces ütemén túl, 10-90 percig fűt), főzés. Az utolsó jel 12 órán belül = "bent".
export type PRow = { pink: string; ts: string; status: Record<string, any> };
export const PRESENCE_RECENT_H = 12;
export const LAUNDRY_RISE = 6, LAUNDRY_WIN_MIN = 180, LAUNDRY_ATTACH_H = 6;
export function presenceFrom(rows: PRow[], meta: Record<string, any>, now: number) {
  const sig = presenceSignals(rows, meta, now).filter((x) => x.kind !== "teregetés");   // a száradó ruha nem ember
  const last = sig[0];
  return { state: last && now - last.at <= PRESENCE_RECENT_H * 3600000 ? "bent" : "nincs_jel",
    last_at: last ? new Date(last.at).toISOString() : null, last_kind: last?.kind ?? null,
    signals: sig.slice(0, 12).map((x) => ({ kind: x.kind, at: new Date(x.at).toISOString() })) };
}
/** Az összes jel (a legfrissebb elöl): ajtó, ablak, zuhany, melegvíz, főzés. */
export function presenceSignals(rows: PRow[], meta: Record<string, any>, now: number): { kind: string; at: number }[] {
  const by: Record<string, PRow[]> = {};
  for (const r of [...rows].sort((a, b) => Date.parse(a.ts) - Date.parse(b.ts))) (by[r.pink] ||= []).push(r);
  const sig: { kind: string; at: number }[] = [];
  const add = (kind: string, at: number) => {
    if (!Number.isFinite(at) || at > now) return;
    if (sig.some((x) => x.kind === kind && Math.abs(x.at - at) < 30 * 60000)) return;
    sig.push({ kind, at });
  };
  for (const r of by["5"] || []) if (r.status?.doorcontact_state === true) add("bejárati ajtó", Date.parse(r.ts));
  for (const p of ["7", "8", "9", "10"]) for (const r of by[p] || []) if (r.status?.doorcontact_state === true) add("ablaknyitás", Date.parse(r.ts));
  const hum = (by["4"] || []).map((r) => [Date.parse(r.ts), Number(r.status?.va_humidity ?? r.status?.humidity_value)] as [number, number])
    .filter(([t, v]) => Number.isFinite(t) && Number.isFinite(v));
  for (let i = 1; i < hum.length; i++) {
    for (let j = i - 1; j >= 0 && hum[i][0] - hum[j][0] <= 60 * 60000; j--) {
      if (hum[i][1] - hum[j][1] >= 8) { add("zuhany", hum[i][0]); break; }
    }
  }
  const heat = (by["X7"] || []).map((r) => [Date.parse(r.ts), wattsOf(r.status || {}, meta["X7"]) ?? 0] as [number, number]);
  for (let i = 0; i < heat.length; i++) {
    if (heat[i][1] < 1000 || (i > 0 && heat[i - 1][1] >= 1000)) continue;
    let j = i;
    while (j + 1 < heat.length && heat[j + 1][1] >= 1000) j++;
    const end = j + 1 < heat.length ? heat[j + 1][0] : now;
    const dur = (end - heat[i][0]) / 60000;
    if (dur >= 10 && dur <= 90) add("melegvíz", heat[i][0]);
  }
  for (const r of by["X8"] || []) if ((wattsOf(r.status || {}, meta["X8"]) ?? 0) >= 300) add("főzés", Date.parse(r.ts));
  // teregetés (a tulaj, 2026.12.20: a takarító a vendég távozása után mos, és a kis szobában teregel): a kis szoba (1)
  // vagy a polc (12) párája 3 órán belül legalább 6 ponttal nő (2026.12.14: 34-35 -> 44-46 % 1-2 óra alatt).
  for (const p of ["1", "12"]) {
    const hs = (by[p] || []).map((r) => [Date.parse(r.ts), Number(r.status?.va_humidity ?? r.status?.humidity_value)] as [number, number])
      .filter(([t, v]) => Number.isFinite(t) && Number.isFinite(v));
    for (let i = 1; i < hs.length; i++) {
      let lo = Infinity;
      for (let j = i - 1; j >= 0 && hs[i][0] - hs[j][0] <= LAUNDRY_WIN_MIN * 60000; j--) lo = Math.min(lo, hs[j][1]);
      if (hs[i][1] - lo >= LAUNDRY_RISE) add("teregetés", hs[i][0]);
    }
  }
  sig.sort((a, b) => b.at - a.at);
  return sig;
}

// ---- ki van bent? (a tulaj, 2026.12.20: „ha a naptár szerint üres a lakás, de valaki jön, az szinte mindig a
// takarító, én vagy a karbantartó; a takarító több részletben is jöhet: mos, ruhát szárít”) ----------------------
// A naptár dönt. Egy foglalás vendég-ablaka: az érkezés napján az első ajtónyitástól 14:30 után (ha nincs, 14:30-tól)
// a távozás napján az első ajtónyitásig 06:00 és 12:00 között (ha nincs, 10:30-ig). Ami ezen kívül esik, az a
// személyzet látogatása (90 percnél nagyobb szünet új látogatás). Fűtést soha nem indít, push nem megy.
const BUD = "Europe/Budapest";
/** Budapesti helyi idő (nap + óra:perc) -> epoch ms (a téli/nyári időt az Intl adja). */
export function budAt(day: string, h: number, m = 0): number {
  const guess = Date.parse(`${day}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00Z`);
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: BUD, hourCycle: "h23", year: "numeric",
    month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(guess)).map((x) => [x.type, x.value]));
  const shown = Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`);
  return guess - (shown - guess);
}
export const VISIT_GAP_MIN = 90;
export type VBook = { source: string; kind?: string; start_date: string; end_date: string };
export function guestWindows(books: VBook[], sig: { kind: string; at: number }[]) {
  const doors = sig.filter((x) => x.kind === "bejárati ajtó").map((x) => x.at).sort((a, b) => a - b);
  const addD = (d: string, n: number) => new Date(Date.parse(d + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);
  return books.map((b) => {
    const a0 = budAt(b.start_date, 14, 30), a1 = budAt(addD(b.start_date, 1), 12);
    const d0 = budAt(b.end_date, 6), d1 = budAt(b.end_date, 12);
    const arr = doors.find((t) => t >= a0 && t <= a1) ?? null;
    const dep = doors.find((t) => t >= d0 && t <= d1) ?? null;
    return { book: b, from: arr ?? a0, to: dep ?? budAt(b.end_date, 10, 30), arrived: arr, left: dep };
  });
}
export function visitsFrom(sig: { kind: string; at: number }[], books: VBook[]) {
  const win = guestWindows(books, sig);
  const inGuest = (t: number) => win.some((w) => t >= w.from && t <= w.to);
  const wash = sig.filter((x) => x.kind === "teregetés" && !inGuest(x.at)).map((x) => x.at).sort((a, b) => a - b);
  const out = sig.filter((x) => x.kind !== "teregetés" && !inGuest(x.at)).sort((a, b) => a.at - b.at);
  // a távozás ajtaja egyben a takarító érkezése is lehet: ha utána 6 órán belül teregetés jön, és közben nincs más
  // jel, a látogatás a távozás ajtajától indul (2026.12.20: a vendég és a takarító egyszerre az ajtóban)
  for (const w of win) {
    if (w.left == null) continue;
    const t = wash.find((x) => x > w.left! && x - w.left! <= LAUNDRY_ATTACH_H * 3600000);
    if (t != null && !out.some((x) => x.at > w.left! && x.at < t)) out.unshift({ kind: "bejárati ajtó", at: w.left });
  }
  out.sort((a, b) => a.at - b.at);
  const visits: { start_at: string; end_at: string; who: string; kinds: Record<string, number>; tags: string[] }[] = [];
  let cur: { s: number; e: number; k: Record<string, number> } | null = null;
  const flush = () => {
    if (!cur) return;
    const k = cur.k, tags: string[] = [];
    if (k["ablaknyitás"]) tags.push("szellőztetés");
    if (k["zuhany"]) tags.push("zuhany");
    if (k["melegvíz"]) tags.push("melegvíz");
    if (k["főzés"]) tags.push("főzés");
    const end = cur.e;
    if (wash.some((t) => t >= cur!.s && t <= end + LAUNDRY_ATTACH_H * 3600000)) tags.push("mosás, teregetés");
    const hr = Number(new Intl.DateTimeFormat("en-GB", { timeZone: BUD, hour: "2-digit", hourCycle: "h23" }).format(new Date(cur.s)));
    const onlyDoor = Object.keys(k).every((x) => x === "bejárati ajtó");
    if (onlyDoor && (hr >= 22 || hr < 6)) tags.push("éjszakai ajtójel");
    visits.push({ start_at: new Date(cur.s).toISOString(), end_at: new Date(cur.e).toISOString(), who: "szemelyzet", kinds: k, tags });
    cur = null;
  };
  for (const x of out) {
    if (cur && x.at - cur.e > VISIT_GAP_MIN * 60000) flush();
    if (!cur) cur = { s: x.at, e: x.at, k: {} };
    cur.e = x.at; cur.k[x.kind] = (cur.k[x.kind] || 0) + 1;
  }
  flush();
  // teregetés ajtójel nélkül (az ajtóérzékelő kihagyhat): akkor is volt bent valaki, a takarító
  for (const t of wash) {
    const covered = visits.some((v) => t >= Date.parse(v.start_at) && t <= Date.parse(v.end_at) + LAUNDRY_ATTACH_H * 3600000);
    if (!covered) visits.push({ start_at: new Date(t).toISOString(), end_at: new Date(t).toISOString(), who: "szemelyzet",
      kinds: { "teregetés": 1 }, tags: ["mosás, teregetés", "ajtójel nélkül"] });
  }
  visits.sort((a, b) => a.start_at.localeCompare(b.start_at));
  return { visits, windows: win };
}

// ---- őrkutya: fut-e a kályha-szabályzó (supabase/functions/stove), 2026.12.19 ---------------------------
export const STOVE_LATE_MIN = 75;
export function stoveLate(lastT: number | null, mode: string | null, now: number): boolean {
  return mode === "dontes" && (lastT == null || now - lastT > STOVE_LATE_MIN * 60000);
}

// ---- a naptár gyökérjavítása (2026.12.19): a már megkezdett foglalás érkezési napja nem csúszhat előre ------
// A Booking-export a letöltött éjszakákat elhagyja; ugyanannak a foglalásnak (forrás + távozás napja) a korábban
// látott, ma vagy korábban kezdődött érkezése marad. Lemondott, még meg nem kezdett foglalást nem hoz vissza.
export function keepStart(rows: any[], old: { source?: string; start_date: string; end_date: string }[], today: string): any[] {
  return rows.map((r) => {
    const o = old.filter((x) => (x.source == null || x.source === r.source) && x.end_date === r.end_date &&
      x.start_date < r.start_date && x.start_date <= today).sort((a, b) => (a.start_date < b.start_date ? -1 : 1))[0];
    return o ? { ...r, start_date: o.start_date } : r;
  });
}

export function compose(events: Ev[]) {
  const fired = events.some((e) => e.kind !== "resolved");
  const title = events.length === 1 ? (events[0].kind !== "resolved" ? events[0].title : `${TAG}: megszűnt: ${events[0].short}`)
    : `${TAG} riasztás: ${events.length} esemény`;
  return { title, body: events.map((e) => e.text).join("\n") + (MAP_URL ? "\n\nTérkép: " + MAP_URL : ""),
    priority: fired ? "high" : "default", tags: fired ? "rotating_light" : "white_check_mark" };
}

// ---- Supabase REST ---------------------------------------------------------------------------------
async function rest(method: string, path: string, body?: unknown, prefer = "") {
  const h: Record<string, string> = { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, Accept: "application/json" };
  if (body !== undefined) h["Content-Type"] = "application/json";
  if (prefer) h["Prefer"] = prefer;
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  if (!r.ok) throw new Error(`adatbázis ${r.status}`);
  return t ? JSON.parse(t) : null;
}
const getState = async (key: string) => (await rest("GET", `edge_state?select=value&key=eq.${key}`))?.[0]?.value ?? null;
const setState = (key: string, value: unknown) =>
  rest("POST", "edge_state?on_conflict=key", [{ key, value, updated_at: new Date().toISOString() }], "resolution=merge-duplicates,return=minimal");

async function pushMsg(title: string, body: string, high: boolean) {
  const topic = env("NTFY_TOPIC").trim();
  if (!topic) return;
  const r = await fetch((env("NTFY_URL").trim() || "https://ntfy.sh").replace(/\/$/, "") + "/" + encodeURIComponent(topic), {
    method: "POST", body, headers: { Title: hdr(title), Priority: high ? "high" : "default", Tags: high ? "warning" : "white_check_mark",
      "Content-Type": "text/plain; charset=utf-8" } }).catch(() => null);
  await r?.text().catch(() => null);
}

// ---- Tuya ------------------------------------------------------------------------------------------
const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha256 = async (s: string) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
async function hmac(s: string) {
  const k = await crypto.subtle.importKey("raw", enc.encode(TUYA_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, enc.encode(s))).toUpperCase();
}
let token = "", tokenExp = 0, calls = 0;
async function tuya(path: string, params: Record<string, string | number> = {}, withToken = true) {
  const q = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join("&");
  const url = q ? `${path}?${q}` : path;
  const t = String(Date.now()), nonce = crypto.randomUUID().replace(/-/g, "");
  const sts = ["GET", await sha256(""), "", url].join("\n");
  const sign = await hmac(TUYA_ID + (withToken ? token : "") + t + nonce + sts);
  const h: Record<string, string> = { client_id: TUYA_ID, t, nonce, sign_method: "HMAC-SHA256", sign };
  if (withToken) h.access_token = token;
  calls++;
  const r = await fetch(TUYA_EP + url, { headers: h });
  const p = await r.json();
  if (!p.success) throw new Error(`Tuya ${p.code ?? r.status}`);
  return p.result;
}
async function ensureToken() {
  if (!token) {
    const s = await getState("tuya_token").catch(() => null);
    if (s?.token && Number(s.exp) > Date.now() + 120000) { token = s.token; tokenExp = Number(s.exp); }
  }
  if (token && Date.now() < tokenExp - 120000) return;
  token = "";
  const res = await tuya("/v1.0/token", { grant_type: 1 }, false);
  token = res.access_token; tokenExp = Date.now() + Number(res.expire_time || 7200) * 1000;
  await setState("tuya_token", { token, exp: tokenExp });
}
async function listDevices(): Promise<any[]> {
  if (TUYA_UID) return (await tuya(`/v1.0/users/${TUYA_UID}/devices`)) || [];
  const out: any[] = [];
  let key = "";
  for (let i = 0; i < 20; i++) {
    const res = await tuya("/v1.0/iot-01/associated-users/devices", key ? { size: 100, last_row_key: key } : { size: 100 });
    out.push(...(res?.devices || []));
    if (!res?.has_more) break;
    key = res.last_row_key;
  }
  return out;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function fetchLogs(id: string, start: number, end: number): Promise<any[]> {
  const logs: any[] = [];
  let key = "";
  for (let p = 0; p < LOG_MAX_PAGES; p++) {
    const params: Record<string, string | number> = { type: "7", start_time: start, end_time: end, size: 100, query_type: 1 };
    if (key) params.start_row_key = key;
    const res = (await tuya(`/v1.0/devices/${id}/logs`, params)) || {};
    logs.push(...(res.logs || []));
    await sleep(400);                                   // a Tuya: "The log query is too frequent"
    if (!res.has_next || !res.next_row_key || res.next_row_key === key) break;
    key = res.next_row_key;
  }
  return logs;
}

// ---- egy kör ---------------------------------------------------------------------------------------
async function run() {
  const now = Date.now(), nowIso = new Date(now).toISOString();
  const stats = { devices: 0, received: 0, written: 0, log_checked: 0, log_events: 0, log_errors: 0, alerts: 0, pushed: 0, push_errors: 0, tuya_calls: 0, vacant: false };
  const devs: Dev[] = ((await rest("GET", "devices?select=pink,role,tuya_device_id,meta")) || []).filter((d: Dev) => d.tuya_device_id);
  stats.devices = devs.length;
  const latest: Record<string, Row> = {};
  for (const r of (await rest("GET", "device_latest?select=pink,ts,online,status")) || []) latest[r.pink] = r;
  await ensureToken();
  const byId: Record<string, any> = {};
  for (const d of await listDevices()) byId[d.id] = d;
  const rows: Row[] = [];
  const cur: Record<string, Row> = {};
  for (const d of devs) {
    const t = byId[d.tuya_device_id];
    if (!t) continue;                                   // a hiányzót az Actions-os gyűjtő pótolja (status_batch)
    stats.received++;
    const st: Record<string, unknown> = {};
    for (const s of t.status || []) if (s && "code" in s) st[s.code] = s.value;
    const upd = updTime(t);
    if (upd != null) st._upd = upd;
    const row: Row = { pink: d.pink, online: t.online ?? null, status: st, ts: nowIso };
    cur[d.pink] = row;
    let chg = chgOf(latest[d.pink], st, now), seeded = false;
    if (chg == null && latest[d.pink]) {               // egyszeri pótlás az előzményből (utána a sorok viszik tovább)
      try {
        chg = chgFromRows((await rest("GET", `device_status?select=ts,status&pink=eq.${encodeURIComponent(d.pink)}&order=ts.desc&limit=100`)) || []);
        seeded = true;
      } catch (_) { /* a következő kör újra próbálja */ }
    }
    if (chg != null) st._chg = chg;
    let mch = measChg(latest[d.pink], st, now);
    if (mch == null && latest[d.pink] && MEAS.some((k) => k in st)) {
      try {
        mch = measFromRows((await rest("GET", `device_status?select=ts,status&pink=eq.${encodeURIComponent(d.pink)}&order=ts.desc&limit=100`)) || []);
        seeded = mch != null || seeded;
      } catch (_) { /* a következő kör újra próbálja */ }
    }
    if (mch != null) st._mch = mch;
    if (seeded || needsWrite(latest[d.pink], st, row.online, now, d.meta)) rows.push(row);
  }
  // nyitás- és mozgásérzékelők: a pontos események a naplóból. Az eszközlista update_time-ja a Zigbee-
  // érzékelőknél nyitáskor nem mindig nő (2026.11.29, első éles kör), ezért lekérjük, ha (a) nőtt, (b) az
  // állapot változott, vagy (c) körbejáró sorrendben ő jön (körönként egy érzékelő: mind legalább félóránként)
  const sensors = devs.filter((d) => cur[d.pink] && [...CONTACT_CODES, ...PIR_CODES].some((k) => k in cur[d.pink].status))
    .sort((a, b) => a.pink.localeCompare(b.pink));
  const turn = sensors.length ? sensors[Math.floor(now / 300000) % sensors.length].pink : "";
  for (const d of sensors) {
    const c = cur[d.pink], prev = latest[d.pink]?.status || {};
    const prevUpd = Number(prev._upd || 0), upd = Number(c.status._upd || 0);
    const changed = [...CONTACT_CODES, ...PIR_CODES].some((k) => k in c.status && c.status[k] !== prev[k]);
    if (!(upd > prevUpd || changed || d.pink === turn)) continue;
    stats.log_checked++;
    try {
      const hw = await rest("GET", `device_status?select=ts&pink=eq.${encodeURIComponent(d.pink)}&status->>_src=eq.log&order=ts.desc&limit=1`);
      const after = Math.max(hw?.[0]?.ts ? Date.parse(hw[0].ts) : 0, now - LOG_BACKFILL_MS);
      const ev = logRows(d.pink, c.status, await fetchLogs(d.tuya_device_id, after + 1, now), after, now);
      rows.push(...ev);
      stats.log_events += ev.length;
    } catch (_) { stats.log_errors++; }
  }
  rows.sort((a, b) => a.ts.localeCompare(b.ts));
  if (rows.length) await rest("POST", "device_status", rows, "return=minimal");
  stats.written = rows.length;

  if (OPEN_HEAT) {
    const meta: Record<string, any> = {};
    for (const d of devs) meta[d.pink] = d.meta;
    const snap: Snap = {};
    for (const [p, r] of Object.entries(latest)) snap[p] = { ...r, meta: meta[p] };
    for (const r of rows) if (!snap[r.pink] || r.ts >= snap[r.pink].ts) snap[r.pink] = { ...r, meta: meta[r.pink] };
    const srow = await rest("GET", "alert_settings?select=config&id=eq.1").catch(() => null);
    const cfg = mergeCfg(srow?.[0]?.config);
    // jelenlét (ajtó, ablak, zuhany, melegvíz, főzés az utolsó 24 órából)
    let presentRecent = false;
    let prows: PRow[] = [];
    try {
      prows = (await rest("GET", `device_status?select=pink,ts,status&pink=in.(1,4,5,7,8,9,10,12,X7,X8)&ts=gte.${new Date(now - 24 * 3600000).toISOString()}&order=ts.asc&limit=5000`)) || [];
      const pr = presenceFrom(prows, meta, now);
      presentRecent = pr.state === "bent";
      await rest("POST", "presence?on_conflict=id", [{ id: 1, ...pr, updated_at: nowIso }], "resolution=merge-duplicates,return=minimal");
      (stats as any).presence = pr.state;
    } catch (_) { /* a tábla még nincs: csendben kimarad */ }
    // látogatások és a valódi érkezés, távozás (026): a naptár dönt, a jel csak felír
    try {
      const sig = presenceSignals(prows, meta, now);
      const books = (await rest("GET", `bookings?select=source,kind,start_date,end_date&end_date=gte.${budDate(now - 2 * 86400000)}&start_date=lte.${budDate(now + 86400000)}`)) || [];
      const { visits, windows } = visitsFrom(sig, books);
      if (visits.length) await rest("POST", "rpc/presence_visits_put", { p_rows: visits });
      for (const w of windows) {
        const src = w.book.source === "manual" ? "kezi" : w.book.source;
        const q = `booking_hist?source=eq.${src}&end_date=eq.${w.book.end_date}&status=eq.aktiv`;
        if (w.arrived) await rest("PATCH", `${q}&arrived_at=is.null`, { arrived_at: new Date(w.arrived).toISOString(), arrived_src: "ajto" }, "return=minimal");
        if (w.left) await rest("PATCH", `${q}&left_at=is.null`, { left_at: new Date(w.left).toISOString(), left_src: "ajto" }, "return=minimal");
      }
      (stats as any).visits = visits.length;
    } catch (_) { /* a 026 még nincs: csendben kimarad */ }
    // őrkutya: a kályha-szabályzó utolsó köre
    try {
      const mode = (await getState("stove_mode"))?.mode ?? null;
      const last = (await rest("GET", "stove_log?select=t&order=t.desc&limit=1"))?.[0]?.t ?? null;
      const lastT = last ? Date.parse(last) : null;
      const late = stoveLate(lastT, mode, now);
      const w = (await getState("stove_watch")) || {};
      const mins = lastT == null ? null : Math.round((now - lastT) / 60000);
      if (late && (!w.late || now - Date.parse(w.pushed_at || 0) > 6 * 3600000)) {
        await pushMsg(`${TAG} kályha-szabályzó ÁLL`, `A kályha-szabályzó ${mins == null ? "még nem" : mins + " perce nem"} futott (félóránként kellene). ` +
          "A kályha a mostani állásában maradt. Teendő: Actions, Kályha-szabályzó telepítése (Supabase), allapot.", true);
        await setState("stove_watch", { late: true, pushed_at: nowIso });
      } else if (!late && w.late) {
        await pushMsg(`${TAG} kályha-szabályzó újra fut`, "A kályha-szabályzó újra rendben fut.", false);
        await setState("stove_watch", { late: false });
      }
      (stats as any).stove_late = late;
    } catch (_) { /* nincs napló vagy tábla: kimarad */ }
    try {
      const sync = await rest("GET", "calendar_sync?select=source,synced_at");
      const books = await rest("GET", `bookings?select=start_date,end_date&end_date=gte.${budDate(now - 86400000)}`);
      stats.vacant = vacantNow(books || [], sync || [], now) && !presentRecent;
    } catch (_) { stats.vacant = false; }
    if (stats.vacant) cfg.minutes = Math.max(cfg.minutes, VACANT_OPEN_MIN);
    const state: Record<string, St> = {};
    for (const s of (await rest("GET", "alert_state?select=rule_key,active,since,last_sent,last_text&rule_key=like.open_heat:*")) || [])
      state[s.rule_key] = s;
    const { changed, events } = openHeatStep(cfg, snap, state, now);
    const toSend = events.filter((e) => e.send);
    let label = "";
    const topic = env("NTFY_TOPIC").trim();
    if (toSend.length) {
      if (cfg.push && topic) {
        const m = compose(toSend);
        try {
          const r = await fetch((env("NTFY_URL").trim() || "https://ntfy.sh").replace(/\/$/, "") + "/" + encodeURIComponent(topic), {
            method: "POST", body: m.body,
            headers: { Title: hdr(m.title), Priority: m.priority, Tags: m.tags, ...(MAP_URL ? { Click: MAP_URL } : {}), "Content-Type": "text/plain; charset=utf-8" },
          });
          await r.text();
          label = r.ok ? "push" : "hiba";
        } catch (_) { label = "hiba"; }
      } else label = "nincs beállított csatorna";
      if (label !== "hiba") for (const e of toSend) (changed[e.key] ||= { ...(state[e.key] as St) }).last_sent = nowIso;
      stats.pushed = label === "push" ? 1 : 0;
      if (label === "hiba") stats.push_errors = 1;
    }
    // teljes küldési hibánál nem naplózunk (a következő kör újra próbál, a napló ne teljen meg 5 percenként)
    const logs = (label === "hiba" ? [] : events).map((e) => ({
      rule_key: e.key, kind: e.kind === "resolved" ? "resolved" : "fired", text: e.text.slice(0, 1000),
      channels: (e.send ? label : "visszatartva: türelmi idő").slice(0, 200), ts: nowIso }));
    const ch = Object.values(changed).map((r) => ({ rule_key: r.rule_key, active: !!r.active, since: r.since,
      last_sent: r.last_sent, last_text: r.last_text ? r.last_text.slice(0, 500) : null }));
    if (ch.length) await rest("POST", "alert_state?on_conflict=rule_key", ch, "resolution=merge-duplicates,return=minimal");
    if (logs.length) await rest("POST", "alert_log", logs, "return=minimal");
    stats.alerts = toSend.length;
  }
  stats.tuya_calls = calls;
  await setState("collect", { ts: nowIso, ...stats });
  return stats;
}


// ---- foglalási naptárak (iCal), a tulaj kérése 2026.11.30 ------------------------------------------------
// Az f27/bookings.py megfelelője (ugyanaz az azonosító, fajta, ablak és törlési védelem), de csak
// BOOKINGS_EVERY_MIN percenként (alapból 30: ennyi időnként olvassa az Airbnb is a Booking naptárát).
// Kímélet: forrásonként egy kérés körönként, 20 mp-es időkorlát, ETag (ha a szolgáltató adja, változatlan
// naptárnál nem jön le újra), és ha a szolgáltató korlátoz (429, 403) 6 órát, szerverhibánál 1 órát vár.
// A linkek titkok (AIRBNB_ICAL_URL, BOOKING_ICAL_URL); a válaszban és a naplóban csak darabszám van.
const bookEveryMs = () => Math.max(15, Number(env("BOOKINGS_EVERY_MIN") || "30")) * 60000;
const icalSources = (): [string, string][] => ([["airbnb", env("AIRBNB_ICAL_URL")], ["booking", env("BOOKING_ICAL_URL")]] as [string, string][])
  .filter((x) => x[1].trim());
const PAST_DAYS = 30, FUTURE_DAYS = 400;
const BLOCKED_WORDS = ["not available", "unavailable", "blocked", "closed"];
const RESERVED_WORDS = ["reserved", "reservation", "booked"];
const budDate = (t: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Budapest" }).format(new Date(t));
const addDays = (d: string, n: number) => new Date(Date.parse(d + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10);

export function icalDay(params: Record<string, string>, value: string): string | null {
  const v = value.trim();
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2}))?/.exec(v);
  if (!m) return null;
  if ((params.VALUE || "").toUpperCase() === "DATE" || v.length === 8 || !m[4]) return `${m[1]}-${m[2]}-${m[3]}`;
  if (v.endsWith("Z")) return budDate(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
  return `${m[1]}-${m[2]}-${m[3]}`;                       // helyi (lebegő vagy TZID) idő: a naptári nap
}
export function parseIcal(text: string): { uid: string; summary: string; start: string; end: string }[] {
  if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error("nem iCal válasz");
  const lines: string[] = [];
  for (const raw of text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n")) {
    if ((raw[0] === " " || raw[0] === "\t") && lines.length) lines[lines.length - 1] += raw.slice(1);
    else if (raw) lines.push(raw);
  }
  const out: { uid: string; summary: string; start: string; end: string }[] = [];
  let cur: { uid: string; summary: string; start: string | null; end: string | null } | null = null;
  for (const line of lines) {
    const i = line.indexOf(":");
    const head = i < 0 ? line : line.slice(0, i), value = i < 0 ? "" : line.slice(i + 1);
    const parts = head.split(";"), name = parts[0].toUpperCase(), params: Record<string, string> = {};
    for (const p of parts.slice(1)) { const j = p.indexOf("="); params[p.slice(0, j < 0 ? p.length : j).toUpperCase()] = j < 0 ? "" : p.slice(j + 1).replace(/^"|"$/g, ""); }
    if (name === "BEGIN" && value.trim().toUpperCase() === "VEVENT") cur = { uid: "", summary: "", start: null, end: null };
    else if (name === "END" && value.trim().toUpperCase() === "VEVENT") {
      if (cur && cur.start) {
        const end = cur.end == null || cur.end <= cur.start ? addDays(cur.start, 1) : cur.end;
        out.push({ uid: cur.uid, summary: cur.summary, start: cur.start, end });
      }
      cur = null;
    } else if (!cur) continue;
    else if (name === "UID") cur.uid = value.trim();
    else if (name === "SUMMARY") cur.summary = value.trim();
    else if (name === "DTSTART") cur.start = icalDay(params, value);
    else if (name === "DTEND") cur.end = icalDay(params, value);
  }
  return out;
}
export function kindOf(source: string, summary: string): "reservation" | "blocked" {
  const s = (summary || "").toLowerCase();
  if (source === "booking") return "reservation";
  if (BLOCKED_WORDS.some((w) => s.includes(w))) return "blocked";
  if (RESERVED_WORDS.some((w) => s.includes(w))) return "reservation";
  return "blocked";
}
export async function bookingRows(source: string, text: string, now: number) {
  const today = budDate(now), lo = addDays(today, -PAST_DAYS), hi = addDays(today, FUTURE_DAYS);
  const stamp = new Date(Math.floor(now / 1000) * 1000).toISOString().replace(".000Z", "+00:00");
  const rows: Record<string, any> = {};
  for (const ev of parseIcal(text)) {
    if (ev.end < lo || ev.start > hi) continue;
    const key = ev.uid || `nouid:${ev.start}:${ev.end}:${ev.summary}`;
    const id = await sha256(`${source}:${key}`);          // ugyanaz, mint a Python row_id-ja
    rows[id] = { id, source, kind: kindOf(source, ev.summary), start_date: ev.start, end_date: ev.end, seen_at: stamp };
  }
  return Object.values(rows);
}

// a naptár frissességének jele (021_calendar_sync.sql); ha a tábla még nincs, csendben kimarad
const markSynced = (src: string, now: number) =>
  rest("POST", "calendar_sync?on_conflict=source", [{ source: src, synced_at: new Date(now).toISOString() }],
    "resolution=merge-duplicates,return=minimal").catch(() => null);

export async function syncBookings(now: number) {
  const ICAL = icalSources(), BOOK_EVERY_MS = bookEveryMs();
  const st = { book_sources: 0, book_reservations: 0, book_blocked: 0, book_deleted: 0, book_unchanged: 0,
    book_errors: 0, book_backoff: 0, book_skipped: 0 };
  if (!ICAL.length) return st;
  const state = (await getState("bookings_sync").catch(() => null)) || {};
  if (state.ts && now - Date.parse(state.ts) < BOOK_EVERY_MS - 60000) { st.book_skipped = 1; return st; }
  const etag: Record<string, string> = state.etag || {}, backoff: Record<string, string> = state.backoff || {};
  const today = budDate(now);
  for (const [src, url] of ICAL) {
    if (backoff[src] && Date.parse(backoff[src]) > now) { st.book_backoff++; continue; }
    let r: Response;
    try {
      r = await fetch(url.trim(), { headers: { Accept: "text/calendar", "User-Agent": "f27-energy-calendar/1.0",
        ...(etag[src] ? { "If-None-Match": etag[src] } : {}) }, signal: AbortSignal.timeout(20000) });
    } catch (_) { st.book_errors++; continue; }
    if (r.status === 304) {                                // változatlan: csak a frissesség jelét állítjuk
      await r.body?.cancel();
      await rest("PATCH", `bookings?source=eq.${src}&end_date=gte.${today}`, { seen_at: new Date(now).toISOString() }, "return=minimal");
      await markSynced(src, now);
      st.book_unchanged++; st.book_sources++; continue;
    }
    if (!r.ok) {
      await r.body?.cancel();
      st.book_errors++;
      if (r.status === 429 || r.status === 403) backoff[src] = new Date(now + 6 * 3600000).toISOString();
      else if (r.status >= 500) backoff[src] = new Date(now + 3600000).toISOString();
      continue;
    }
    let rows: any[];
    try { rows = await bookingRows(src, await r.text(), now); } catch (_) { st.book_errors++; continue; }
    const et = r.headers.get("etag");
    if (et) etag[src] = et; else delete etag[src];
    delete backoff[src];
    const old = (await rest("GET", `bookings?select=id,start_date,end_date&source=eq.${src}&end_date=gte.${today}`)) || [];
    rows = keepStart(rows, old, today);
    if (rows.length) await rest("POST", "bookings?on_conflict=id", rows, "resolution=merge-duplicates,return=minimal");
    const keep = new Set(rows.map((x) => x.id));
    // a már megkezdett, még tartó foglalást nem töröljük: a Booking-export a kijelentkezés napján már nem
    // mutatja, pedig a vendég 10:00-ig bent van (a távozás napja után magától kiesik a lekérdezésből)
    let gone = old.filter((x: any) => !keep.has(x.id) && !(x.start_date && x.start_date <= today)).map((x: any) => x.id);
    // üres (de érvényes) naptár, miközben nálunk vannak jövőbeli foglalások: szinte biztosan a szolgáltató
    // hibája, nem minden foglalás lemondása. Nem törlünk; a következő kör újra próbálja.
    if (!rows.length && gone.length) { gone = []; st.book_errors++; }
    // előzmény (026): a lemondott foglalás ott megmarad 'lemondva' jellel; minden látott esemény felíródik
    if (gone.length) await rest("POST", "rpc/booking_hist_gone", { p_source: src, p_ids: gone }).catch(() => null);
    if (rows.length) await rest("POST", "rpc/booking_hist_sync", { p_rows: rows }).catch(() => null);
    for (let i = 0; i < gone.length; i += 50)
      await rest("DELETE", `bookings?source=eq.${src}&id=in.(${gone.slice(i, i + 50).join(",")})`, undefined, "return=minimal");
    if (rows.length || !gone.length) await markSynced(src, now);   // üres-gyanús válasz nem számít frissnek
    st.book_sources++;
    st.book_reservations += rows.filter((x) => x.kind === "reservation").length;
    st.book_blocked += rows.filter((x) => x.kind === "blocked").length;
    st.book_deleted += gone.length;
  }
  await setState("bookings_sync", { ts: new Date(now).toISOString(), etag, backoff, last: st });
  return st;
}

const handler = async (req: Request) => {
  if (req.method !== "POST" || !CRON_KEY || req.headers.get("x-cron-key") !== CRON_KEY)
    return new Response(JSON.stringify({ ok: false }), { status: 401, headers: { "Content-Type": "application/json" } });
  // a naptár a Tuyától függetlenül fut: egyik hibája sem viszi el a másikat
  let book: Record<string, number> = {};
  try { book = await syncBookings(Date.now()); } catch (_) { book = { book_errors: 1 }; }
  try {
    const s = await run();
    return new Response(JSON.stringify({ ok: true, ...s, ...book }), { headers: { "Content-Type": "application/json" } });
  } catch (e) {
    // csak a hiba rövid szövege (pl. "Tuya 1010", "adatbázis 404"), kulcs vagy érték nélkül
    const msg = String((e as Error)?.message || e).slice(0, 80);
    await setState("collect_error", { ts: new Date().toISOString(), msg }).catch(() => {});
    return new Response(JSON.stringify({ ok: false, error: msg, ...book }), { status: 500, headers: { "Content-Type": "application/json" } });
  }
};
if ((globalThis as any).Deno?.serve && env("COLLECT_TEST") !== "1") (globalThis as any).Deno.serve(handler);
export { handler, run };
