// Robotporszívók olvasása a gyártói felhőkből, könyvtár nélkül (2026.12.29). Az f27/xiaomi_cloud.py, f27/robots.py,
// f27/robot_map.py és a python-roborock V1-protokolljának megfelelő része. Csak olvas: parancsot soha nem küld.
// deno-lint-ignore-file no-explicit-any
import { Buffer } from "node:buffer";
import * as C from "node:crypto";
import { gunzipSync, inflateSync } from "node:zlib";

type Json = Record<string, any>;
export type Pt = [number, number];
const b64 = (b: Uint8Array | Buffer) => Buffer.from(b).toString("base64");
const un64 = (s: string) => Buffer.from(s, "base64");
const hash = (alg: string, d: Uint8Array | string) => C.createHash(alg).update(d).digest();

// ---- R1: Xiaomi felhő (RC4-es kérés) -----------------------------------------------------------------
export function rc4(key: Uint8Array, data: Uint8Array): Buffer {
  const s = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 0, j = 0; i < 256; i++) { j = (j + s[i] + key[i % key.length]) & 255; [s[i], s[j]] = [s[j], s[i]]; }
  const out = Buffer.alloc(data.length);
  for (let n = 0, i = 0, j = 0; n < 1024 + data.length; n++) {          // az első 1024 bájtot eldobjuk
    i = (i + 1) & 255; j = (j + s[i]) & 255; [s[i], s[j]] = [s[j], s[i]];
    if (n >= 1024) out[n - 1024] = data[n - 1024] ^ s[(s[i] + s[j]) & 255];
  }
  return out;
}
export const signedNonce = (ss: string, nonce: string) => b64(hash("sha256", Buffer.concat([un64(ss), un64(nonce)])));
export function miNonce(now = Date.now(), rnd: Uint8Array = C.randomBytes(8)): string {
  let h = Math.floor(now / 60000).toString(16); if (h.length % 2) h = "0" + h;
  return b64(Buffer.concat([rnd, Buffer.from(h, "hex")]));
}
const encSig = (path: string, sn: string, p: Json) =>
  b64(hash("sha1", ["POST", path, ...Object.entries(p).map(([k, v]) => `${k}=${v}`), sn].join("&")));
export function miBody(auth: Json, path: string, data: string, nonce: string): Json {
  const sn = signedNonce(auth.ssecurity, nonce), key = un64(sn), p: Json = { data };
  p.rc4_hash__ = encSig(path, sn, p);
  for (const k of Object.keys(p)) p[k] = b64(rc4(key, Buffer.from(p[k])));
  p.signature = encSig(path, sn, p); p.ssecurity = auth.ssecurity; p._nonce = nonce;
  return p;
}
export async function mi(auth: Json, country: string, path: string, data: unknown): Promise<any> {
  const nonce = miNonce(), body = miBody(auth, path, typeof data === "string" ? data : JSON.stringify(data), nonce);
  const ck: Json = { userId: auth.user_id, yetAnotherServiceToken: auth.service_token, serviceToken: auth.service_token, locale: "en_US",
    timezone: "GMT+01:00", is_daylight: "0", dst_offset: "0", channel: "MI_APP_STORE" };
  const r = await fetch(`https://${country === "cn" ? "" : country + "."}api.io.mi.com/app${path}`, {
    method: "POST", body: new URLSearchParams(body).toString(), signal: AbortSignal.timeout(15000),
    headers: { Cookie: Object.entries(ck).map(([k, v]) => `${k}=${v}`).join("; "), "User-Agent": "Android-7.1.1-1.0.0-ONEPLUS A3010-136-ABCDEFABCDEFA APP/xiaomi.smarthome APPV/62830",
      "Accept-Encoding": "identity", "x-xiaomi-protocal-flag-cli": "PROTOCAL-HTTP2", "Content-Type": "application/x-www-form-urlencoded", "MIOT-ENCRYPT-ALGORITHM": "ENCRYPT-RC4" } });
  const t = await r.text();
  if (!r.ok) throw new Error(`Xiaomi HTTP ${r.status}`);
  const j = JSON.parse(rc4(un64(signedNonce(auth.ssecurity, nonce)), un64(t)).toString("utf8"));
  if (j.code) throw new Error(`Xiaomi ${j.code}`);
  return j.result;
}

// ---- állapotok és hibák (f27/robots.py-val azonos) ------------------------------------------------------
export const DREAME_STATE: Record<number, string> = { 1: "cleaning", 2: "idle", 3: "paused", 4: "error", 5: "returning", 6: "charging", 7: "mopping", 8: "drying",
  9: "washing", 10: "returning", 11: "building_map", 12: "cleaning", 13: "charged", 14: "upgrading", 15: "dust_collecting", 16: "remote", 17: "smart_charging" };
export const CLEANING = new Set(["cleaning", "mopping", "returning", "building_map", "remote"]);
const RR_STATE: Record<number, string> = { 1: "starting", 2: "idle", 3: "idle", 4: "remote", 5: "cleaning", 6: "returning", 7: "remote", 8: "charging", 9: "charging",
  10: "paused", 11: "cleaning", 12: "error", 14: "upgrading", 15: "docked", 16: "cleaning", 17: "cleaning", 18: "cleaning", 22: "dust_collecting", 23: "cleaning",
  26: "cleaning", 29: "building_map", 100: "charged", 101: "offline" };
const DREAME_ERR: Record<number, string> = { 1: "drop", 2: "cliff", 3: "bumper", 4: "tilted", 5: "bumper", 6: "drop", 7: "sensor", 8: "bin", 9: "tank", 10: "tank",
  11: "bin_full", 12: "brush", 13: "side_brush", 14: "fan", 15: "wheel", 16: "wheel", 17: "stuck", 18: "stuck", 19: "dock", 20: "battery", 21: "dock" };
const RR_ERR: Record<number, string> = { 1: "stuck", 2: "stuck", 3: "drop", 4: "cliff", 5: "brush", 6: "side_brush", 7: "wheel", 8: "stuck", 9: "bin", 10: "bin",
  12: "battery", 13: "dock", 14: "battery", 15: "sensor", 16: "tilted", 17: "side_brush", 18: "fan", 19: "dock", 20: "sensor", 21: "bumper", 22: "dock", 23: "dock",
  24: "nogo", 25: "sensor", 29: "bin" };
const ERR: Record<string, [string, string]> = {
  stuck: ["elakadt, nem tud továbbmenni", "Nézd meg, hol áll (Hol vagy? = hangjelzés), szabadítsd ki, és tedd vissza a padlóra vagy a dokkba."],
  drop: ["a kerekei a levegőben (felemelték vagy beakadt)", "Tedd le sík padlóra, utána indítsd újra vagy küldd haza."],
  wheel: ["a kereke beakadt", "Nézd meg a kerekeket (haj, kábel, zokni), tisztítsd meg, utána indítsd újra."],
  side_brush: ["az oldalkefe beakadt", "Vedd le az oldalkefét, szedd le róla a hajat, tedd vissza."],
  brush: ["a főkefe beakadt", "Vedd ki a főkefét, tisztítsd meg (haj, macskaszőr), tedd vissza."],
  cliff: ["a szakadékérzékelő jelez", "Töröld le az alsó érzékelőket, és tedd a robotot távolabb a lépcsőtől."],
  bumper: ["az ütköző beragadt", "Nyomkodd meg körben az ütközőt, nézd meg, nem szorult-e be valami."],
  tilted: ["megdőlt, nem áll vízszintesen", "Tedd le sík padlóra."],
  sensor: ["a lézertorony vagy egy érzékelő hibát jelez", "Töröld le a lézertornyot és az érzékelőket, nézd meg, nem akadt-e meg a torony."],
  bin_full: ["tele a portartály", "Ürítsd ki a portartályt."],
  bin: ["a portartály vagy a szűrő nincs a helyén", "Tedd vissza rendesen a portartályt és a szűrőt."],
  tank: ["víztartály vagy mop gond", "Nézd meg a víztartályt és a mopot."],
  fan: ["a ventilátor hibát jelez", "Ürítsd a tartályt, tisztítsd a szűrőt; ha marad, az app ír többet."],
  battery: ["lemerült az akkuja", "Tedd a dokkra töltődni."],
  dock: ["nem találja a dokkot vagy nem tölt", "Nézd meg, áll-e a dokk, van-e áram, és nincs-e előtte akadály; tedd rá kézzel."],
  nogo: ["tiltott zónába került", "Tedd ki a tiltott zónából, vagy nézd meg a zónákat az appban."],
};
export function errInfo(src: "xiaomi" | "roborock", code: unknown, state?: string): Json {
  const n = Number(code) || 0;
  if (n <= 0 && state !== "error") return {};
  const k = (src === "xiaomi" ? DREAME_ERR : RR_ERR)[n], app = src === "xiaomi" ? "a Xiaomi Home app" : "a Roborock app";
  if (k) return { error_key: k, error_text: ERR[k][0], error_fix: ERR[k][1] };
  return { error_key: n > 0 ? `code${n}` : "error", error_text: "hibát jelez" + (n > 0 ? ` (hibakód ${n})` : ""), error_fix: `Nézd meg a robotot; ${app} pontosan kiírja, mi a gond.` };
}

export async function r1Status(auth: Json, country: string): Promise<{ did: string; status: Json; online: boolean }> {
  const list = (await mi(auth, country, "/home/device_list", '{"getVirtualModel":true,"getHuamiDevices":1,"get_split_device":false,"support_smart_home":true}'))?.list || [];
  const d = list.find((x: any) => String(x.model || "").startsWith("dreame.vacuum"));
  if (!d) throw new Error("nincs Dreame robot");
  const P: Record<string, [number, number]> = { state: [2, 1], error: [2, 2], battery: [3, 1], charging: [3, 2], minutes: [4, 2], area_m2: [4, 3] };
  const res = (await mi(auth, country, "/miotspec/prop/get", { params: Object.values(P).map(([siid, piid]) => ({ did: d.did, siid, piid })) })) || [];
  const v = (k: string) => res.find((r: any) => r.siid === P[k][0] && r.piid === P[k][1] && r.code === 0)?.value;
  const online = d.isOnline !== false, state = online ? DREAME_STATE[v("state")] || "unknown" : "offline";
  return { did: String(d.did), online, status: { state, cleaning: CLEANING.has(state), battery: v("battery") ?? null, charging: [1, 5].includes(v("charging")),
    area_m2: v("area_m2") ?? null, minutes: v("minutes") ?? null, error: v("error") || null, src: "xiaomi", ...errInfo("xiaomi", v("error"), state) } };
}

// ---- a robot helye és útja a dokkhoz képest, milliméterben -------------------------------------------------
export type Live = { robot: Pt | null; path: Pt[]; at?: number; add?: { t: number; p: Pt }[] };          // at: a térkép valódi ideje (ms), ha ismert
const rel = (c: Pt, p: Pt): Pt => [p[0] - c[0], p[1] - c[1]];
export function dreameLive(raw: Uint8Array): Live | null {
  const b = Buffer.from(raw);
  if (b.length < 27 || b.readInt8(4) !== 73) return null;                 // csak a teljes (I) képkocka
  const i16 = (o: number) => b.readInt16LE(o), robot: Pt = [i16(5), i16(7)], ch: Pt = [i16(11), i16(13)];
  if (ch[0] === 32767 || ch[1] === 32767) return null;
  const js = JSON.parse(b.subarray(27 + i16(19) * i16(21)).toString("utf8")), path: Pt[] = [];
  let x = 0, y = 0;
  for (const m of String(js.tr || "").matchAll(/([SL])(-?\d+),(-?\d+)/g)) {
    if (m[1] === "S") { x = +m[2]; y = +m[3]; } else { x += +m[2]; y += +m[3]; }
    path.push(rel(ch, [x, y]));
  }
  return { robot: robot[0] === 32767 ? null : rel(ch, robot), path };
}
/** Csak a fejléc: a robot helye a dokkhoz mérve; a menet közbeni különbség-képkockákban (P) is benne van. */
export function dreameHead(raw: Uint8Array): { type: string; p: Pt | null } {
  const b = Buffer.from(raw); if (b.length < 27) return { type: "?", p: null };
  const i16 = (o: number) => b.readInt16LE(o), ok = i16(5) !== 32767 && i16(11) !== 32767;
  return { type: String.fromCharCode(b.readUInt8(4)), p: ok ? rel([i16(11), i16(13)], [i16(5), i16(7)]) : null };
}
export function unpackDreame(raw: string): Buffer {
  return inflateSync(un64(raw.trim().replace(/_/g, "/").replace(/-/g, "+")));
}
/** A térképkérés válasza: piid 1 = maga a térkép, 3 = a feltöltött térkép neve; a felhő gyakran csak a puszta értékeket adja, sorrendben. */
export function mapReply(r: any): { raw: string | null; obj: string | null } {
  const o: any[] = Array.isArray(r?.out) ? r.out : []; let raw: string | null = null, obj: string | null = null;
  for (const q of o) {
    const v = typeof q === "string" ? q : q?.value; if (typeof v !== "string" || !v) continue;
    if (q?.piid === 1 || (q?.piid == null && v.length > 300)) raw = v; else if (q?.piid === 3 || (q?.piid == null && v.length > 8 && !/^[\[{]/.test(v))) obj = v;
  }
  return { raw, obj };
}
export async function r1Live(auth: Json, country: string, did: string, dg: Json = {}): Promise<Live | null> {
  // a robot csak kérésre tölt fel új térképet (a gyári app is így kéri); a mozgását ez nem érinti
  const rq = await mi(auth, country, "/miotspec/action", { params: { did, siid: 6, aiid: 1, in: [{ piid: 2, value: JSON.stringify({ req_type: 1, frame_type: "I", force_type: 1 }) }] } }).catch((e) => { dg.keres = String(e?.message || "hiba").slice(0, 30); return null; });
  const got = mapReply(rq); dg.keres ??= `kod ${rq?.code ?? "?"}, mezo ${(rq?.out || []).map((q: any) => typeof q === "string" ? "s" + q.length : q?.piid ?? typeof q).join("+") || "nincs"}`;
  if (got.raw) { try { const lv = dreameLive(unpackDreame(got.raw)); dg.ut = "valasz"; return lv; } catch (e) { dg.valaszhiba = String((e as Error)?.message || "hiba").slice(0, 40); } }
  // a felhő esemény-előzménye: 6.1 = maga a térkép, 6.3 = a feltöltött fájl neve; a legfrissebb nyer
  const now = Math.floor(Date.now() / 1000), hist = async (key: string) => {
    const q = (await mi(auth, country, "/user/get_user_device_data", { uid: String(auth.user_id), did, time_end: now + 60, time_start: now - 7 * 86400, limit: 20, key, type: "prop" }).catch(() => null)) || [];
    return (q as any[]).map((e) => { let v = e?.value; if (typeof v === "string" && v.trim().startsWith("[")) try { v = JSON.parse(v); } catch { /* marad */ } return { t: +e?.time || 0, v: String(Array.isArray(v) ? v[0] ?? "" : v ?? "") }; }).filter((e) => e.v);
  };
  const [h1, h3, pg] = await Promise.all([hist("6.1"), hist("6.3"), mi(auth, country, "/miotspec/prop/get", { params: [{ did, siid: 6, piid: 3 }] }).catch(() => null)]);
  const age = (t: number) => t ? Math.round((now - t) / 60) : null;
  dg.h1 = h1.length; dg.h1_perce = age(h1[0]?.t || 0); dg.h3 = h3.length; dg.h3_perce = age(h3[0]?.t || 0);
  const add: { t: number; p: Pt }[] = []; let ty = "", bad = 0;
  for (const e of h1.sort((a, b) => a.t - b.t)) try { const h = dreameHead(unpackDreame(e.v)); ty += h.type; if (h.p) add.push({ t: e.t * 1000, p: h.p }); } catch { bad++; }
  dg.kockak = ty; dg.rossz = bad; dg.pontok = add.length;
  let best: Live | null = null; const names = [...new Set([got.obj, h3[0]?.v, String((Array.isArray(pg?.[0]?.value) ? pg[0].value[0] : pg?.[0]?.value) ?? "")].filter(Boolean) as string[])]; dg.nevek = names.length;
  for (const val of names) for (const obj_name of [val, `${auth.user_id}/${val}`]) {
    const url = (await mi(auth, country, "/v2/home/get_interim_file_url", { obj_name }).catch(() => null))?.url;
    if (!url) continue;
    const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) { await r.body?.cancel(); continue; }
    const at = Date.parse(r.headers.get("last-modified") || "") || 0, lv = dreameLive(unpackDreame(await r.text()));
    if (lv && (!best || at > (best.at || 0))) { best = { ...lv, at }; dg.ut = "fajl"; dg.fajl_perce = age(at / 1000); }
    break;
  }
  if (!best) return add.length ? { robot: null, path: [], at: 0, add } : null;
  best.add = add; return best;
}
export function roborockLive(raw: Uint8Array): Live | null {
  const b = Buffer.from(raw); let p = b.readUInt16LE(2), robot: Pt | null = null, ch: Pt | null = null; const path: Pt[] = [];
  while (p + 8 <= b.length) {
    const type = b.readUInt16LE(p), hl = b.readUInt16LE(p + 2), dl = b.readUInt32LE(p + 4), d = p + hl;
    if (hl < 8 || d + dl > b.length) break;
    if (type === 1 && dl >= 8) ch = [b.readInt32LE(d), b.readInt32LE(d + 4)];
    if (type === 8 && dl >= 8) robot = [b.readInt32LE(d), b.readInt32LE(d + 4)];
    if (type === 3) for (let i = 0; i + 4 <= dl; i += 4) path.push([b.readUInt16LE(d + i), b.readUInt16LE(d + i + 2)]);
    p = d + dl;
  }
  return ch ? { robot: robot && rel(ch, robot), path: path.map((q) => rel(ch!, q)) } : null;
}
export function thin<T>(a: T[], n = 400): T[] {
  if (a.length <= n) return a;
  return Array.from({ length: n }, (_, i) => a[Math.round(i * (a.length - 1) / (n - 1))]);
}
/** A dokkhoz mért mm-ből a tárolt térképkép képpontjai (a kép y-tengelye lefelé nő). */
export function toPx(lv: Live, charger: Pt, k: number): { robot: Pt | null; path: Pt[] } {
  const f = (q: Pt): Pt => [Math.round((charger[0] + q[0] * k) * 10) / 10, Math.round((charger[1] - q[1] * k) * 10) / 10];
  const path: Pt[] = [];
  for (const q of lv.path) { const z = f(q), l = path[path.length - 1]; if (!l || l[0] !== z[0] || l[1] !== z[1]) path.push(z); }
  return { robot: lv.robot && f(lv.robot), path: thin(path) };
}

// ---- R2: Roborock V1 üzenetek MQTT-n ----------------------------------------------------------------------
const SALT = Buffer.from("TXdfu$jyZ#TZHsg4");
const md5hex = (s: string) => hash("md5", s).toString("hex");
const CRC = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc32 = (b: Uint8Array) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function msgKey(ts: number, lk: string) {
  const h = ts.toString(16).padStart(8, "0");
  return hash("md5", Buffer.concat([Buffer.from([5, 6, 3, 7, 1, 2, 0, 4].map((i) => h[i]).join("")), Buffer.from(lk), SALT]));
}
// AES-128-ECB kizárólag CBC-ből: a Supabase futtatója az IV nélküli módot nem ismeri.
function ecb(key: Buffer, data: Buffer, enc: boolean): Buffer {
  const Z = Buffer.alloc(16), one = (b: Buffer) => { const c = enc ? C.createCipheriv("aes-128-cbc", key, Z) : C.createDecipheriv("aes-128-cbc", key, Z); c.setAutoPadding(false); return Buffer.concat([c.update(b), c.final()]); };
  if (enc) {
    const n = 16 - data.length % 16, p = Buffer.concat([data, Buffer.alloc(n, n)]), out: Buffer[] = [];
    for (let i = 0; i < p.length; i += 16) out.push(one(p.subarray(i, i + 16)));
    return Buffer.concat(out);
  }
  const p = one(data); for (let i = 16; i < p.length; i++) p[i] ^= data[i - 16];      // a CBC láncolását visszavesszük
  return p.subarray(0, p.length - p[p.length - 1]);
}
export function rrEncode(lk: string, proto: number, payload: string, ts: number, seq: number, rnd: number): Buffer {
  const enc = ecb(msgKey(ts, lk), Buffer.from(payload), true), b = Buffer.alloc(19 + enc.length);
  b.write("1.0", 0); b.writeUInt32BE(seq, 3); b.writeUInt32BE(rnd, 7); b.writeUInt32BE(ts, 11); b.writeUInt16BE(proto, 15); b.writeUInt16BE(enc.length, 17); enc.copy(b, 19);
  const e = Buffer.alloc(4); e.writeUInt32BE(crc32(b)); return Buffer.concat([b, e]);
}
export function rrDecode(lk: string, b: Buffer): { proto: number; seq: number; key: string; payload: Buffer } | null {
  if (b.length < 19 || b.toString("latin1", 0, 3) !== "1.0") return null;
  const ts = b.readUInt32BE(11), n = b.readUInt16BE(17); let payload: Buffer = Buffer.alloc(0);
  if (n) payload = ecb(msgKey(ts, lk), b.subarray(19, 19 + n), false);
  return { proto: b.readUInt16BE(15), seq: b.readUInt32BE(3), key: b.readUInt32BE(7) + ":" + ts, payload };
}
export function rrMap(parts: Buffer, nonce: Buffer): Buffer {
  const d = C.createDecipheriv("aes-128-cbc", nonce, Buffer.alloc(16));
  return gunzipSync(Buffer.concat([d.update(parts.subarray(24)), d.final()]));
}
const str = (s: string) => { const b = Buffer.from(s), l = Buffer.alloc(2); l.writeUInt16BE(b.length); return Buffer.concat([l, b]); };
export function mqttPacket(head: number, body: Buffer): Buffer {
  const l: number[] = []; let n = body.length;
  do { let d = n % 128; n = Math.floor(n / 128); if (n) d |= 128; l.push(d); } while (n);
  return Buffer.concat([Buffer.from([head, ...l]), body]);
}
export function mqttRead(b: Buffer): { type: number; flags: number; body: Buffer; rest: Buffer } | null {
  let n = 0, m = 1, i = 1;
  for (;; i++) { if (i >= b.length || i > 4) return null; n += (b[i] & 127) * m; m *= 128; if (!(b[i] & 128)) break; }
  const s = i + 1; return b.length < s + n ? null : { type: b[0] >> 4, flags: b[0] & 15, body: b.subarray(s, s + n), rest: b.subarray(s + n) };
}
/** Egy rövid MQTT-kapcsolat: állapot, és ha takarít, a térkép is. rr = user_data.rriot, dev = {duid, local_key}. */
export async function r2Read(rr: Json, dev: Json, timeoutMs = 20000): Promise<{ status: Json; online: boolean; live: Live | null }> {
  const u = new URL(String(rr.r.m).replace(/^ssl:/, "https:").replace(/^tcp:/, "http:")), user = md5hex(`${rr.u}:${rr.k}`).slice(2, 10), pass = md5hex(`${rr.s}:${rr.k}`).slice(16);
  const o = { hostname: u.hostname, port: Number(u.port) || 443 }, D = (globalThis as any).Deno;
  const conn = u.protocol === "https:" ? await D.connectTls(o) : await D.connect(o);
  let closed = false; const kill = () => { if (!closed) { closed = true; try { conn.close(); } catch { /* már zárva */ } } };
  const timer = setTimeout(kill, timeoutMs);
  const send = async (b: Buffer) => { let i = 0; while (i < b.length) i += await conn.write(b.subarray(i)); };
  const inT = `rr/m/i/${rr.u}/${user}/${dev.duid}`, outT = `rr/m/o/${rr.u}/${user}/${dev.duid}`;
  const nonce = C.randomBytes(16), endpoint = b64(hash("md5", String(rr.k)).subarray(8, 14));
  const call = async (id: number, method: string, sec = false) => {
    const t = Math.floor(Date.now() / 1000), inner: Json = { id, method, params: [] };
    if (sec) inner.security = { endpoint, nonce: nonce.toString("hex") };
    const m = rrEncode(dev.local_key, 101, JSON.stringify({ dps: { "101": JSON.stringify(inner) }, t }), t, C.randomInt(100000, 999999), C.randomInt(10000, 99999));
    await send(mqttPacket(0x30, Buffer.concat([str(inT), m])));
  };
  const id1 = C.randomInt(10000, 21000), id2 = id1 + 1; let raw: any = null, st: any = null, parts = new Map<string, Map<number, [boolean, Buffer]>>(), live: Live | null = null;
  try {
    await send(mqttPacket(0x10, Buffer.concat([str("MQTT"), Buffer.from([4, 0xc2, 0, 45]), str("f27" + C.randomBytes(8).toString("hex")), str(user), str(pass)])));
    let buf: Buffer = Buffer.alloc(0); const chunk = new Uint8Array(65536);
    loop: while (true) {
      const n = await conn.read(chunk).catch(() => null); if (n === null) break;
      buf = Buffer.concat([buf, Buffer.from(chunk.subarray(0, n))]);
      for (let f; (f = mqttRead(buf));) {
        buf = f.rest;
        if (f.type === 2) { if (f.body[1]) throw new Error(`Roborock belépés ${f.body[1]}`); await send(mqttPacket(0x82, Buffer.concat([Buffer.from([0, 1]), str(outT), Buffer.from([0])]))); }
        else if (f.type === 9) await call(id1, "get_status");
        else if (f.type === 3) {
          const tl = f.body.readUInt16BE(0), m = rrDecode(dev.local_key, f.body.subarray(2 + tl + ((f.flags >> 1) & 3 ? 2 : 0)));
          if (!m) continue;
          if (m.proto === 102 && !st) {
            let j: any = null; try { j = JSON.parse(JSON.parse(m.payload.toString("utf8")).dps?.["102"] ?? "null"); } catch { /* más üzenet */ }
            if (j?.id !== id1) continue;
            raw = Array.isArray(j.result) ? j.result[0] : j.result; if (!raw || typeof raw !== "object") throw new Error("Roborock állapot hibás");
            const state = RR_STATE[raw.state] || "unknown";
            st = { state, cleaning: CLEANING.has(state), battery: raw.battery ?? null, charging: state === "charging" || state === "charged",
              area_m2: raw.clean_area != null ? Math.round(raw.clean_area / 10000) / 100 : null, minutes: raw.clean_time != null ? Math.round(raw.clean_time / 60) : null,
              error: raw.error_code || null, src: "roborock", ...errInfo("roborock", raw.error_code, state) };
            if (!st.cleaning) break loop;
            await call(id2, "get_map_v1", true);
          } else if (m.proto === 300 || m.proto === 301) {
            const g = parts.get(m.key) || new Map(); parts.set(m.key, g); g.set(m.seq, [m.proto === 301, m.payload]);
            const ks = [...g.keys()].sort((a, b) => a - b), first = g.get(ks[0])![1], last = g.get(ks[ks.length - 1])![0];
            if (!last || ks[ks.length - 1] - ks[0] !== ks.length - 1 || first.toString("latin1", 0, 8) !== endpoint.slice(0, 8)) continue;
            const all = Buffer.concat(ks.map((k) => g.get(k)![1])); if (all.readUInt16LE(16) !== id2) continue;
            live = roborockLive(rrMap(all, nonce)); break loop;
          }
        }
      }
    }
  } finally { clearTimeout(timer); kill(); }
  if (!st) return { status: { state: "offline", cleaning: false, battery: null, charging: false, area_m2: null, minutes: null, error: null, src: "roborock" }, online: false, live: null };
  return { status: st, online: st.state !== "offline", live };
}
