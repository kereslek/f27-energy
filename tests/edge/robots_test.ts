// ROBOTS_TEST=1 deno test --no-check -A tests/edge/robots_test.ts
// A minták (fixtures/robots.json) a Python-könyvtárakkal készültek, kitalált kulcsokkal.
// deno-lint-ignore-file no-explicit-any
import { Buffer } from "node:buffer";
import * as C from "node:crypto";
import { gzipSync } from "node:zlib";
import * as L from "../../supabase/functions/robots/lib.ts";
import { handler, mapPatch, merged, needsWrite, pushFor } from "../../supabase/functions/robots/index.ts";
const F = JSON.parse(Deno.readTextFileSync(new URL("./fixtures/robots.json", import.meta.url)));
const eq = (a: any, b: any, m = "") => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${m} ${JSON.stringify(a)} != ${JSON.stringify(b)}`); };
const un = (s: string) => Buffer.from(s, "base64");

Deno.test("Xiaomi: a kérés bitre egyezik a Pythonéval", () => {
  eq(L.miBody({ ssecurity: F.mi.ss }, "/miotspec/prop/get", '{"params":[{"did":"1"}]}', F.mi.nonce), F.mi.body);
});
Deno.test("Roborock: üzenet oda-vissza, bitre egyezik", () => {
  const b = L.rrEncode(F.rr.lk, 101, '{"dps":{}}', 1767000000, 123456, 54321);
  eq(b.toString("base64"), F.rr.b); eq(L.rrDecode(F.rr.lk, b)!.payload.toString(), '{"dps":{}}');
});
const close = (a: any, b: any, tol: number) => a.forEach((v: number, i: number) => { if (Math.abs(v - b[i]) > tol) throw new Error(`${a} != ${b}`); });
Deno.test("a robot helye és útja a tárolt képre: egyezik a Python térképpel", () => {
  for (const [lv, r] of [[L.dreameLive(L.unpackDreame(F.dr.raw)), F.dr.row], [L.roborockLive(L.rrMap(un(F.rm.parts), un(F.rm.nonce))), F.rm.row]] as any) {
    const q = L.toPx(lv, r.charger, r.px_mm); close(q.robot, r.robot, 0.21); eq(q.path.length, r.path.length); q.path.forEach((p: any, i: number) => close(p, r.path[i], 0.21));
  }
});
Deno.test("mikor kell új sor", () => {
  const now = Date.now(), at = (s: number, st: any) => ({ pink: "R1", ts: new Date(now - s * 1000).toISOString(), online: true, status: st });
  const c = { state: "cleaning", cleaning: true, battery: 80 }, i = { state: "charged", cleaning: false, battery: 100 };
  eq(needsWrite(at(30, i), c, true, now), true); eq(needsWrite(at(30, c), c, true, now), false); eq(needsWrite(at(120, c), c, true, now), true);
  eq(needsWrite(at(600, i), i, true, now), false); eq(needsWrite(at(3700, i), i, true, now), true); eq(needsWrite(at(30, c), { ...c, error_key: "stuck" }, true, now), true);
  eq(merged(at(1, { rooms: [1], parts: { a: 1 } }) as any, c).rooms, [1]);
});
Deno.test("elakadás: egy push, és egy, ha megszűnt; offline nem számít megszűnésnek", () => {
  const e = { state: "error", ...L.errInfo("roborock", 8, "error") };
  eq(pushFor("R2", {}, e)!.high, true); eq(pushFor("R2", e, e), null); eq(pushFor("R2", e, { state: "cleaning" })!.high, false); eq(pushFor("R2", e, { state: "offline" }), null);
  eq(L.errInfo("xiaomi", 0, "cleaning"), {}); eq(L.errInfo("xiaomi", 77).error_key, "code77");
});
Deno.test("a hely csak valódi mozgásnál friss", () => {
  const m: any = { charger: [100, 100], px_mm: 0.04, robot: [140, 100], path: [] };
  eq(mapPatch(m, { robot: [1000, 0], path: [] }, "x"), null); eq(mapPatch(m, { robot: [0, 1000], path: [] }, "x").robot, [100, 60]); eq(mapPatch({ charger: null }, { robot: [1, 1], path: [] }, "x"), null);
});
Deno.test("kulcs nélkül 401", async () => { eq((await handler(new Request("http://x", { method: "POST" }))).status, 401); });

// egy pici MQTT-szerver a robot szerepében: több csomagra tördelt válasz, kétrészes térkép
async function broker(state: number) {
  const ln = Deno.listen({ hostname: "127.0.0.1", port: 0 }), lk = F.rr.lk, seen: string[] = [];
  const pub = (t: string, m: Buffer) => { const l = Buffer.alloc(2); l.writeUInt16BE(t.length); return L.mqttPacket(0x30, Buffer.concat([l, Buffer.from(t), m])); };
  const done = (async () => {
    const c = await ln.accept(); let buf: Buffer = Buffer.alloc(0), out = ""; const ch = new Uint8Array(4096);
    const w = async (b: Buffer) => { for (let i = 0; i < b.length; i += 700) await c.write(b.subarray(i, i + 700)); };
    while (true) {
      const n = await c.read(ch).catch(() => null); if (n === null) break; buf = Buffer.concat([buf, Buffer.from(ch.subarray(0, n))]);
      for (let f; (f = L.mqttRead(buf));) {
        buf = f.rest;
        if (f.type === 1) await w(Buffer.from([0x20, 2, 0, 0]));
        if (f.type === 8) { out = f.body.subarray(4, 4 + f.body.readUInt16BE(2)).toString(); await w(Buffer.from([0x90, 3, 0, 1, 0])); }
        if (f.type === 3) {
          const tl = f.body.readUInt16BE(0), q = JSON.parse(JSON.parse(L.rrDecode(lk, f.body.subarray(2 + tl))!.payload.toString()).dps["101"]); seen.push(q.method);
          if (q.method === "get_status") await w(pub(out, L.rrEncode(lk, 102, JSON.stringify({ dps: { "102": JSON.stringify({ id: q.id, result: [{ state, battery: 71, clean_time: 750, clean_area: 12340000, error_code: 0 }] }) } }), 1767000000, 1, 1)));
          else {
            const h = Buffer.alloc(24); h.write(q.security.endpoint, 0); h.writeUInt16LE(q.id, 16);
            const k = C.createCipheriv("aes-128-cbc", Buffer.from(q.security.nonce, "hex"), Buffer.alloc(16)), all = Buffer.concat([h, k.update(gzipSync(un(F.rm.raw))), k.final()]);
            const enc = (p: number, s: number, d: Buffer) => { const e = L.rrEncode(lk, p, "", 1767000001, s, 9), key = C.createHash("md5").update(Buffer.concat([Buffer.from([5, 6, 3, 7, 1, 2, 0, 4].map((i) => (1767000001).toString(16)[i]).join("")), Buffer.from(lk), Buffer.from("TXdfu$jyZ#TZHsg4")])).digest();
              const a = C.createCipheriv("aes-128-ecb", key, null), x = Buffer.concat([a.update(d), a.final()]), b = Buffer.concat([e.subarray(0, 17), Buffer.alloc(2), x, Buffer.alloc(4)]); b.writeUInt16BE(x.length, 17); return b; };
            await w(pub(out, enc(301, 2, all.subarray(100)))); await w(pub(out, enc(300, 1, all.subarray(0, 100))));
          }
        }
      }
    }
    try { c.close(); } catch { /* */ } ln.close();
  })();
  return { port: (ln.addr as any).port, seen, done };
}
for (const [state, live] of [[18, true], [8, false]] as any) Deno.test(`Roborock MQTT teljes kör, állapot ${state}`, async () => {
  const b = await broker(state), r = await L.r2Read({ u: "uu", s: "ss", k: "kk", r: { m: `tcp://127.0.0.1:${b.port}` } }, { duid: "d1", local_key: F.rr.lk }, 5000); await b.done;
  eq([r.status.cleaning, r.status.battery, r.status.area_m2, r.status.minutes, r.online], [live, 71, 12.34, 13, true]); eq(!!r.live, live); eq(b.seen, live ? ["get_status", "get_map_v1"] : ["get_status"]);
  if (live) eq(r.live!.robot, [500, -600]);
});

Deno.test("térképkérés válasza: maga a térkép vagy a neve, üres válasznál semmi", () => {
  if (L.mapReply({ code: 0, out: [{ piid: 3, value: "a/b/0" }] }).obj !== "a/b/0") throw new Error("név");
  if (L.mapReply({ out: [{ piid: 1, value: "xyz" }] }).raw !== "xyz") throw new Error("térkép");
  const b = L.mapReply({ out: ["m".repeat(400), "", "ali/x/123/0"] }); if (b.raw?.length !== 400 || b.obj !== "ali/x/123/0") throw new Error("puszta értékek");
  for (const r of [null, {}, { code: 0, out: [{ piid: 1, value: "" }] }]) { const m = L.mapReply(r); if (m.raw || m.obj) throw new Error("üres"); }
});

Deno.test("menet közbeni helyek: a meglévő út folytatódik, régi térkép nem frissít", () => {
  const t = Date.parse("2026-12-29T22:00:00Z"), m = { charger: [100, 100], px_mm: 0.02, robot: [100, 90], path: [[100, 95], [100, 90]], pos_at: new Date(t - 60000).toISOString() };
  const old = { robot: [0, 500], path: [[0, 250], [0, 500]], at: t - 2000000 } as L.Live;
  const a = mapPatch(m, { ...old, add: [{ t: t - 90000, p: [0, 9000] }, { t: t - 30000, p: [500, 1000] }, { t: t - 10000, p: [1000, 1000] }] }, new Date(t).toISOString());
  if (JSON.stringify(a) !== JSON.stringify({ robot: [120, 80], path: [[100, 95], [100, 90], [110, 80], [120, 80]], pos_at: new Date(t - 10000).toISOString() })) throw new Error(JSON.stringify(a));
  if (mapPatch(m, { ...old, add: [] , robot: [0, 500], path: [[0, 250], [0, 500]] }, new Date(t).toISOString())) throw new Error("régi térkép");
  const b = new Uint8Array(27), d = new DataView(b.buffer); b[4] = 80; d.setInt16(5, 700, true); d.setInt16(7, -300, true); d.setInt16(11, 100, true); d.setInt16(13, 100, true);
  const h = L.dreameHead(b); if (h.type !== "P" || h.p?.[0] !== 600 || h.p?.[1] !== -400) throw new Error("fejléc");
});
