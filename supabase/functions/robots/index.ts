// "robots" Supabase-függvény (O2B): percenként megnézi, takarít-e valamelyik robotporszívó (R1 Dreame, R2 Roborock), és
// takarítás közben a helyét és az útját is frissíti. A GitHub Actions ritkán fut (CLAUDE.md 20. fejezet), ezért van itt.
//   - device_status: csak érdemi változáskor, takarítás közben legfeljebb 2 percenként, különben óránként;
//   - robot_map: takarítás közben robot, path, pos_at (a kép és a szobák az f27/robot_map.py-ból jönnek);
//   - új hiba (elakadás) és a megszűnése: egy-egy push, mint az f27/robots.py-ban (az előző sorhoz mér, nem ismétel).
// Csak olvas: robotot nem indít, nem állít meg. A tokenek a robot_auth táblában; a válaszban és hibában csak rövid szöveg.
// deno-lint-ignore-file no-explicit-any
import { type Live, type Pt, r1Live, r1Status, r2Read, thin, toPx } from "./lib.ts";

const env = (k: string) => (globalThis as any).Deno?.env.get(k) || "";
const SB_URL = () => env("SUPABASE_URL").replace(/\/$/, ""), KEY = () => env("SITE_SECRET");
async function rest(method: string, path: string, body?: unknown, prefer = "") {
  const h: Record<string, string> = { apikey: KEY(), Authorization: `Bearer ${KEY()}`, Accept: "application/json" };
  if (body !== undefined) h["Content-Type"] = "application/json";
  if (prefer) h.Prefer = prefer;
  const r = await fetch(`${SB_URL()}/rest/v1/${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) }), t = await r.text();
  if (!r.ok) throw new Error(`adatbázis ${r.status}`);
  return t ? JSON.parse(t) : null;
}

export type Row = { pink: string; ts: string; online: boolean | null; status: any };
/** Kell-e új sor: állapot, hiba vagy online változás azonnal; takarítás közben 2 percenként; töltődő akku 5%-onként; különben óránként. */
export function needsWrite(prev: Row | undefined, s: any, online: boolean, now: number): boolean {
  if (!prev) return true;
  const o = prev.status || {}, age = now - Date.parse(prev.ts);
  if (o.state !== s.state || !!o.cleaning !== !!s.cleaning || (o.error_key || null) !== (s.error_key || null) || (prev.online !== false) !== online) return true;
  if (s.cleaning) return age >= 115000;
  return age >= 3600000 || (typeof s.battery === "number" && Math.abs((o.battery ?? -99) - s.battery) >= 5);
}
/** Az új sor: a szobák és a kopóalkatrészek a ritkább, teljes lekérésből (GitHub) jönnek, azokat visszük tovább. */
export function merged(prev: Row | undefined, s: any): any {
  const o = prev?.status || {}, out = { ...s };
  for (const k of ["rooms", "parts"]) if (o[k]) out[k] = o[k];
  if (s.state === "offline") for (const k of ["battery", "area_m2", "minutes"]) out[k] = o[k] ?? null;
  return out;
}
export function pushFor(pink: string, o: any, s: any): { title: string; body: string; high: boolean } | null {
  const nm = pink === "R1" ? "R1 (lent)" : "R2 (fent)", was = o?.error_key, is = s.error_key;
  if (is && is !== was) return { title: `O2B: a robotporszívó ${nm} ${s.error_text}`, high: true,
    body: `Teendő: ${s.error_fix}${typeof s.battery === "number" ? `\nAkku: ${s.battery}%` : ""}` };
  if (was && !is && !["offline", "unknown"].includes(s.state)) return { title: `O2B: a robotporszívó ${nm} újra rendben`, body: "A robot hibája megszűnt.", high: false };
  return null;
}
const hdr = (s: string) => /^[\x20-\x7e]*$/.test(s) ? s : "=?UTF-8?B?" + btoa(String.fromCharCode(...new TextEncoder().encode(s))) + "?=";
async function push(m: { title: string; body: string; high: boolean }) {
  const topic = env("NTFY_TOPIC").trim(); if (!topic) return;
  const cfg = (await rest("GET", "alert_settings?select=config&id=eq.1").catch(() => null))?.[0]?.config;
  if (cfg?.channels?.push === false) return;
  const r = await fetch((env("NTFY_URL").trim() || "https://ntfy.sh").replace(/\/$/, "") + "/" + encodeURIComponent(topic), { method: "POST",
    body: `${m.body}\n\nTérkép: ${env("MAP_URL")}`, headers: { Title: hdr(m.title), Priority: m.high ? "high" : "low", Tags: m.high ? "warning,robot" : "white_check_mark" } }).catch(() => null);
  await r?.text().catch(() => null);
}
/** A hely csak akkor friss, ha tényleg mozdult. A teljes térkép útjára rákerülnek a menet közben küldött helyek (add), a saját idejükkel. */
export function mapPatch(m: any, lv: Live, nowIso: string): any | null {
  if (!m?.charger || !(m.px_mm > 0)) return null;
  const now = Date.parse(nowIso) || Date.now(), since = Date.parse(m.pos_at || "") || 0, q = toPx(lv, m.charger as Pt, m.px_mm);
  let at = lv.at || (q.robot || q.path.length ? now : 0), robot: Pt | null = q.robot || q.path[q.path.length - 1] || null, path = q.path;
  if (lv.add?.length && at <= since) { at = since; robot = m.robot; path = m.path || []; }          // a teljes térkép régi: a már meglévő út folytatódik
  for (const e of lv.add || []) if (e.t > at && e.t <= now + 120000) {
    const p = toPx({ robot: e.p, path: [] }, m.charger as Pt, m.px_mm).robot!; at = e.t;
    if (!robot || robot[0] !== p[0] || robot[1] !== p[1]) { path = [...path, p]; robot = p; }
  }
  if (!robot || (JSON.stringify(robot) === JSON.stringify(m.robot) && path.length === (m.path || []).length)) return null;
  return { robot, path: thin(path), pos_at: new Date(Math.min(at, now)).toISOString() };
}

export async function run(force = false) {
  const now = Date.now(), nowIso = new Date(now).toISOString(), out: any = { written: 0, pos: 0, errors: 0 };
  const prev: Record<string, Row> = {};
  for (const r of (await rest("GET", "device_latest?select=pink,ts,online,status&pink=in.(R1,R2)")) || []) prev[r.pink] = r;
  // ha egyik sem dolgozik, elég 2 percenként kérdezni a gyártói felhőket
  const busy = Object.values(prev).some((r) => r.status?.cleaning);
  if (!force && !busy && new Date(now).getUTCMinutes() % 2) return { ...out, skipped: 1 };
  const auth: any = {}; for (const a of (await rest("GET", "robot_auth?select=id,data")) || []) auth[a.id] = a.data;
  const maps: any = {}; for (const m of (await rest("GET", "robot_map?select=pink,charger,robot,path,px_mm,pos_at")) || []) maps[m.pink] = m;
  const errs: Record<string, string> = {};
  const save = async (p: string, s: any, online: boolean) => {
    const st = merged(prev[p], s); out[p] = st.cleaning ? "takarít" : online ? "áll" : "offline";
    if (needsWrite(prev[p], st, online, now)) { await rest("POST", "device_status", [{ pink: p, online, status: st }], "return=minimal"); out.written++; }
    const m = prev[p] ? pushFor(p, prev[p].status, st) : null; if (m) await push(m);
  };
  const dg: any = {};
  const place = async (p: string, lv: Live | null) => {
    const b = lv && mapPatch(maps[p], lv, nowIso); dg.lepett = !!b; dg.kep = lv ? "van" : "nincs"; dg.robothely = !!lv?.robot;
    if (b) { await rest("PATCH", `robot_map?pink=eq.${p}`, b, "return=minimal"); out.pos++; }
  };
  const job = async (p: string, f: () => Promise<void>) => { try { await f(); } catch (e) { out.errors++; errs[p] = String((e as Error)?.message || "hiba").slice(0, 60); } };
  await Promise.all([
    job("R1", async () => {
      if (!auth.xiaomi?.service_token) throw new Error("nincs belépés");
      const c = env("XIAOMI_COUNTRY") || "de", r = await r1Status(auth.xiaomi, c); await save("R1", r.status, r.online);
      if (r.status.cleaning) await place("R1", await r1Live(auth.xiaomi, c, r.did, dg));
      else if (force) { const a = (await r1Live(auth.xiaomi, c, r.did, dg))?.add || []; dg.kulonbozo = new Set(a.map((e) => e.p.join())).size; }      // próbakör: csak ellenőrzi az olvasást, semmit nem ír
    }),
    job("R2", async () => {
      const a = auth.roborock; if (!a?.user_data?.rriot || !a.dev?.local_key) throw new Error("nincs belépés");
      const r = await r2Read(a.user_data.rriot, a.dev); await save("R2", r.status, r.online);
      if (r.status.cleaning) await place("R2", r.live);
    }),
  ]);
  await rest("POST", "edge_state?on_conflict=key", [{ key: "robots", value: { ...out, errs, dg }, updated_at: nowIso }], "resolution=merge-duplicates,return=minimal");
  return { ...out, errs, dg };
}
const reply = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
export const handler = async (req: Request) => {
  const k = env("ROBOTS_CRON_KEY");
  if (req.method !== "POST" || !k || req.headers.get("x-cron-key") !== k) return reply({ ok: false }, 401);
  const b = await req.json().catch(() => ({}));
  try { return reply({ ok: true, ...(await run(!!b.force)) }); } catch (e) { return reply({ ok: false, error: String((e as Error)?.message || e).slice(0, 80) }, 500); }
};
if ((globalThis as any).Deno?.serve && env("ROBOTS_TEST") !== "1") (globalThis as any).Deno.serve(handler);
