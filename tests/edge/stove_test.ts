// A Supabase-es kályha-szabályzó (supabase/functions/stove) döntései: a tests/test_stove_ctl.py eseteivel
// azonosan, hogy a Python és a Deno változat ugyanúgy döntsön.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { capC, dayOn, airings, lowOnOne, ownMax, staffTime, warmAt, airedMin, autoCount, beforeGuest, gasPower, manualFrom, prefOf, timerBetween, nextTimer, WIN_TAG, winState, band, bpAt, CAP_TAG, Ctx, decide, forecast, minIn, ghostGuest, HI_TAG, LO_TAG, peakAt, gasSignal, keepStarted, leadH, mergeStays, Pt, series, stayInfo, tempOf, trend }
  from "../../supabase/functions/stove/index.ts";

const H = 3600000;
const B = (day: string, h: number, mi = 0) => bpAt(day, h, mi);
const T0 = B("2026-12-12", 10);
function ctx(kw: Partial<Ctx> = {}): Ctx {
  return { now: T0, t2: 22.0, tr2: 0.0, t3: 31.0, stage: 1, s3_on: false, windows_open: false, fresh: true,
    guest_key: "booking:2026-12-11:2026-12-13", checkout: B("2026-12-13", 10), next_arrival: null, t_out_min: 2.0,
    last_action: null, actions_24h: 0, override: null, ...kw };
}
const a = (c: Ctx) => decide(c)[0];

Deno.test("budapesti idő", () => {
  assertEquals(new Date(B("2026-12-12", 10)).toISOString(), "2026-12-12T09:00:00.000Z");
  assertEquals(new Date(B("2026-07-01", 10)).toISOString(), "2026-07-01T08:00:00.000Z");   // nyári idő
});
Deno.test("túl meleg: KI", () => {
  assertEquals(a(ctx({ t2: 22.9, tr2: 0.1, t3: 33 })), "off");
  assertEquals(a(ctx({ t2: 23.4, tr2: -0.1, t3: 25 })), "off");
});
Deno.test("kellemes: marad", () => assertEquals(a(ctx({ t2: 21.1, tr2: 0.05 })), "none"));
Deno.test("hűl: BE", () => {
  assertEquals(a(ctx({ stage: 0, t2: 21.4, tr2: -0.2, t3: 29 })), "on1");
  assertEquals(a(ctx({ stage: 0, t2: 21.4, tr2: 0.0, t3: 26.5 })), "on1");
});
Deno.test("kímélés és korlát", () => {
  assertEquals(a(ctx({ t2: 22.3, tr2: 0.0, t3: 31, last_action: { kind: "on", at: T0 - 2 * H } })), "none");
  assertEquals(a(ctx({ t2: 22.8, tr2: 0.0, t3: 31, last_action: { kind: "on", at: T0 - 2 * H } })), "off");
  assertEquals(a(ctx({ stage: 0, t2: 21.0, tr2: -0.3, last_action: { kind: "off", at: T0 - H } })), "none");
  assertEquals(a(ctx({ t2: 22.8, tr2: 0.0, t3: 31, actions_24h: 8 })), "off");
  assertEquals(a(ctx({ t2: 22.6, tr2: 0.0, t3: 31, actions_24h: 12 })), "none");
  assertEquals(a(ctx({ t2: 23.5, actions_24h: 12 })), "off");
});
Deno.test("nyitott ablaknál nincs BE", () => assertEquals(a(ctx({ stage: 0, t2: 21.0, tr2: -0.3, windows_open: true })), "none"));
Deno.test("vendég kézi kapcsolása", () => {
  const gk = "booking:2026-12-11:2026-12-13";
  let ov = { kind: "on", at: T0 - 2 * H, guest_key: gk };
  assertEquals(a(ctx({ t2: 22.4, tr2: 0.0, t3: 32, override: ov })), "none");
  assertEquals(a(ctx({ t2: 22.6, tr2: 0.2, t3: 34, override: ov })), "off");
  ov = { ...ov, at: T0 - 6 * H };
  assertEquals(a(ctx({ t2: 22.6, tr2: 0.0, t3: 31, override: ov })), "off");   // 4 óra után a termosztát dönt
  assertEquals(a(ctx({ t2: 21.2, tr2: 0.0, t3: 31, override: ov })), "none");
  assertEquals(a(ctx({ t2: 23.6, tr2: 0.2, t3: 34, override: ov })), "off");
  const off = { kind: "off", at: T0 - 6 * H, guest_key: gk };
  assertEquals(a(ctx({ stage: 0, t2: 20.5, tr2: -0.3, override: off })), "none");
  assertEquals(a(ctx({ stage: 0, t2: 19.8, tr2: -0.3, override: off })), "on1");
  assertEquals(a(ctx({ t2: 23.2, tr2: 0.2, t3: 34, override: { ...ov, guest_key: "airbnb:x:y" } })), "off");
});
Deno.test("3. fokozat 3 óra után le", () => {
  const ov = { kind: "on", at: T0 - 3.5 * H, guest_key: "booking:2026-12-11:2026-12-13" };
  assertEquals(a(ctx({ stage: 3, s3_on: true, t2: 22.0, override: ov })), "off3");
  assertEquals(a(ctx({ stage: 3, s3_on: true, t2: 22.0, override: { ...ov, at: T0 - 2 * H } })), "none");
});
Deno.test("levezetés kijelentkezés előtt", () => {
  const co = B("2026-12-13", 10), now = co - 5 * H;
  assertEquals(a(ctx({ now, checkout: co, t2: 21.5, t_out_min: 2.0 })), "off");
  assertEquals(a(ctx({ now, checkout: co, stage: 0, t2: 20.5, tr2: -0.3 })), "none");
  assertEquals(a(ctx({ now, checkout: co, stage: 0, t2: 19.2 })), "on1");
  const early = co - 10 * H;
  assertEquals(a(ctx({ now: early, checkout: co, t2: 20.7, tr2: 0.0, t3: 27.0 })), "none");
  assertEquals(a(ctx({ now: early, checkout: co, t2: 20.7, tr2: 0.0, t3: 31.0 })), "pause");
});
Deno.test("levezetési idő az időjárás szerint", () => {
  assertEquals([leadH(-6), leadH(2), leadH(8), leadH(20)], [5.0, 6.5, 8.0, 9.0]);
});
Deno.test("üres lakás", () => {
  const e = ctx({ guest_key: null, checkout: null, next_arrival: T0 + 60 * H });
  assertEquals(a(e), "off");
  assertEquals(a({ ...e, stage: 0, t2: 15.8 }), "on1");
  assertEquals(a({ ...e, stage: 0, t2: 16.5 }), "none");
  const far = { ...e, next_arrival: T0 + 20 * H, stage: 0, t2: 20.0, tr2: -0.2 };
  assertEquals(a(far), "none");
  assertEquals(a({ ...far, next_arrival: T0 + 13 * H }), "on1");
  // félórás ütemnél (check_gap_h 0,5) kb. 12 óra 15 perccel előtte
  assertEquals(a({ ...far, next_arrival: T0 + 13 * H, check_gap_h: 0.5 }), "none");
  assertEquals(a({ ...far, next_arrival: T0 + 12.2 * H, check_gap_h: 0.5 }), "on1");
});
Deno.test("éjszakai sáv", () => {
  assertEquals(band(B("2026-12-12", 23)), [20.0, 20.5]);
  assertEquals(band(B("2026-12-12", 18)), [21.0, 21.5]);
});
Deno.test("trend és foglalás", () => {
  const pts: Pt[] = [[T0 - 2 * H, 22.0], [T0 - H, 21.8], [T0, 21.6]];
  assert(Math.abs((trend(pts, T0) as number) + 0.2) < 1e-9);
  assertEquals(trend(pts.slice(-1), T0), null);
  const rows = [{ source: "booking", start_date: "2026-12-11", end_date: "2026-12-13" },
    { source: "airbnb", start_date: "2026-12-13", end_date: "2026-12-17" }];
  const s = stayInfo(rows, T0);
  assertEquals(s.guest_key, "booking:2026-12-11:2026-12-13");
  assertEquals(s.checkout, B("2026-12-13", 10));
  assertEquals(s.next_arrival, B("2026-12-13", 15));
});
Deno.test("ugyanaznapi vendégcsere: rövid levezetés", () => {
  const co = B("2026-12-13", 10), na = B("2026-12-13", 15);
  assertEquals(a(ctx({ now: co - 7 * H, checkout: co, next_arrival: na, t2: 21.3 })), "none");
  assertEquals(a(ctx({ now: co - 4 * H, checkout: co, next_arrival: na, t2: 21.8 })), "off");
  assertEquals(a(ctx({ now: co + 4 * H, checkout: null, next_arrival: na, guest_key: "airbnb:2026-12-13:2026-12-17",
    stage: 0, t2: 20.4, tr2: -0.2, t3: 24 })), "on1");
});
Deno.test("csendes hőmérő trendje", () => {
  let pts = series([], 21.6, T0, 21.1);
  assert((trend(pts, T0) as number) < 0);
  pts = series([[T0 - H, 21.3]], 21.5, T0, 21.1);
  assertEquals(pts.length, 3);
  assertEquals(series([], null, T0, null), []);
});
Deno.test("a Booking-export csúszó érkezése", () => {
  const known: Record<string, string> = {};
  mergeStays([{ source: "booking", start_date: "2026-12-11", end_date: "2026-12-13" }], known);
  const rows = mergeStays([{ source: "booking", start_date: "2026-12-12", end_date: "2026-12-13" }], known);
  assertEquals(rows[0].start_date, "2026-12-11");
  const s = stayInfo(rows, B("2026-12-12", 6, 53));
  assertEquals(s.guest_key, "booking:2026-12-11:2026-12-13");
});
Deno.test("2-es fokozatról vissza 1-esre éjjel", () => {
  const night = B("2026-12-12", 22, 52);
  const last = { kind: "on", at: night - 6 * H };
  assertEquals(a(ctx({ now: night, stage: 2, t2: 21.1, last_action: last, checkout: null, guest_key: "g" })), "down");
  assertEquals(a(ctx({ now: night, stage: 2, t2: 20.1, last_action: last, checkout: null, guest_key: "g" })), "none");
  assertEquals(a(ctx({ now: night, stage: 2, t2: 21.3, checkout: null, guest_key: "g", last_action: { kind: "on", at: night - 2 * H } })), "down");
  assertEquals(a(ctx({ now: night, stage: 2, t2: 21.3, checkout: null, guest_key: "g", last_action: { kind: "on", at: night - 0.5 * H } })), "none");
});
Deno.test("kijelentkezés napján a megkezdett foglalás marad", () => {
  const known = { "booking:2026-12-13": "2026-12-11", "airbnb:2026-12-17": "2026-12-13" };
  const rows = [{ source: "booking", start_date: "2026-12-18", end_date: "2026-12-20" }];
  const s = stayInfo(keepStarted(rows, known, "2026-12-13"), B("2026-12-13", 0, 23));
  assertEquals(s.guest_key, "booking:2026-12-11:2026-12-13");
  assertEquals(keepStarted(rows, { "airbnb:2026-12-17": "2026-12-14" }, "2026-12-13").length, 1);
  assertEquals(keepStarted(rows, { "airbnb:2026-12-17": "2026-12-13" }, "2026-12-13").length, 1);
});
Deno.test("az érkezés előtt eltűnt foglalás az érkezés után sem jön vissza", () => {
  const known = { "airbnb:2026-12-26": "2026-12-24" };
  const rows = [{ source: "airbnb", start_date: "2026-12-26", end_date: "2026-12-29" }];
  // utoljára 12.21-én láttuk (érkezés előtt): 12.25-én nem vendég
  assertEquals(keepStarted(rows, known, "2026-12-25", { "airbnb:2026-12-26": "2026-12-21" }).length, 1);
  // az érkezés napján még a naptárban volt: a távozás napjáig bent marad
  assertEquals(keepStarted(rows, known, "2026-12-25", { "airbnb:2026-12-26": "2026-12-24" }).length, 2);
  const seen: Record<string, string> = {};
  mergeStays([{ source: "booking", start_date: "2026-12-11", end_date: "2026-12-13" }], {}, seen, "2026-12-12");
  assertEquals(seen["booking:2026-12-13"], "2026-12-12");
});
Deno.test("előfűtés csak hideg lakásnál", () => {
  const e = ctx({ guest_key: null, checkout: null, next_arrival: T0 + 12 * H, stage: 0 });
  assertEquals(a({ ...e, t2: 19.0 }), "on1");
  assertEquals(a({ ...e, t2: 21.0 }), "none");
  assertEquals(a({ ...e, t2: 21.0, tr2: -0.1 }), "on1");
  assertEquals(a({ ...e, t2: 19.0, windows_open: true }), "none");
  const warm = { ...e, stage: 1, t2: 22.1, tr2: 0.1, last_action: { kind: "on", at: T0 - 6 * H } };
  assertEquals(a(warm), "off");
  assertEquals(a({ ...warm, t2: 21.0, tr2: 0.0 }), "none");
});
Deno.test("az érkezésig a fogadási sáv dönt", () => {
  assertEquals(a(ctx({ guest_key: "booking:2026-12-18:2026-12-20", checkout: T0 + 48 * H, arrival: T0 + 3 * H,
    next_arrival: null, stage: 1, t2: 21.9, tr2: 0.2, last_action: { kind: "on", at: T0 - 8 * H } })), "off");
});
Deno.test("éjszakai szünet", () => {
  const ev = B("2026-12-18", 22, 52);
  const last = { kind: "on", at: ev - 16 * H };
  assertEquals(a(ctx({ now: ev, t2: 20.8, tr2: 0.1, t3: 29.5, last_action: last })), "pause");
  assertEquals(a(ctx({ now: ev, t2: 20.2, tr2: 0.1, t3: 29.5, last_action: last })), "none");
  assertEquals(a(ctx({ now: ev, t2: 20.8, tr2: 0.1, t3: 27.0, last_action: last })), "none");
  assertEquals(a(ctx({ now: ev, t2: 20.8, tr2: 0.1, t3: 29.5, t_out_min: -2.0, last_action: last })), "none");
  assertEquals(a(ctx({ now: ev, t2: 21.1, tr2: 0.1, t3: 29.5, t_out_min: -2.0, last_action: last })), "pause");
  assertEquals(a(ctx({ now: ev, t2: 21.2, tr2: 0.0, t3: 29.5, t_out_min: -6.0, last_action: last })), "none");
  assertEquals(a(ctx({ t2: 21.0, tr2: 0.1, t3: 29.5, last_action: last })), "none");
  const dawn = B("2026-12-19", 2, 52);
  assertEquals(a(ctx({ now: dawn, stage: 0, t2: 20.6, tr2: -0.1, t3: 27.5, last_action: { kind: "off", at: ev, pause: true } })), "on1");
  assertEquals(a(ctx({ now: B("2026-12-18", 21, 30), t2: 20.8, tr2: 0.1, t3: 29.5, last_action: last })), "none");
  const p22 = { kind: "off", at: B("2026-12-18", 22), pause: true };
  assertEquals(a(ctx({ now: B("2026-12-19", 1, 30), stage: 0, t2: 20.4, tr2: -0.05, t3: 28.0, last_action: p22 })), "none");
  assertEquals(a(ctx({ now: B("2026-12-19", 1, 30), stage: 0, t2: 20.4, tr2: -0.2, t3: 28.0, last_action: p22 })), "on1");
  assertEquals(a(ctx({ now: B("2026-12-19", 1, 30), stage: 0, t2: 19.3, tr2: -0.2, t3: 28.0, last_action: p22 })), "on1");
});
Deno.test("feltöltött kályha: KI a túlfűtés előtt", () => {
  const last = { kind: "on", at: T0 - 8 * H };
  assertEquals(a(ctx({ t2: 21.1, tr2: 0.15, t3: 32.0, last_action: last })), "off");
  assertEquals(a(ctx({ t2: 21.1, tr2: 0.08, t3: 32.0, last_action: last })), "off");
  assertEquals(a(ctx({ t2: 21.1, tr2: 0.08, t3: 29.0, last_action: last })), "none");
  assertEquals(a(ctx({ t2: 21.1, tr2: -0.05, t3: 32.0, last_action: last })), "none");
});
const hs = (start: number, vals: number[]): Pt[] => vals.map((v, i) => [start + i * H, v]);
const rep = (v: number[], n: number) => Array.from({ length: n }, () => v).flat();
Deno.test("gázkonvektor-jel (a 12.13-i valódi minta)", () => {
  const now = B("2026-12-13", 16), s0 = now - 27 * H;
  const g = gasSignal(hs(s0, [...rep([18.6], 25), 18.7, 19.8, 19.9]), hs(s0, [...rep([18.4], 25), 18.4, 18.2, 18.2]), now);
  assert(g.boost && g.why === "ugrás");
  const now2 = B("2026-12-17", 18), s1 = now2 - 27 * H;
  assert(!gasSignal(hs(s1, rep([20.8, 20.9, 20.8, 20.7], 7)), hs(s1, rep([18.4, 18.5], 14)), now2).boost);
  const sun12 = hs(s1, [...rep([20.2], 23), 20.5, 20.8, 21.0, 21.2, 21.3]);
  const sun1 = hs(s1, [...rep([18.4], 23), 18.5, 18.6, 18.7, 18.8, 18.9]);
  assert(!gasSignal(sun12, sun1, now2, 250).boost);
});
Deno.test("feltekert gáz a döntésekben", () => {
  const last = { kind: "on", at: T0 - 6 * H };
  assertEquals(a(ctx({ t2: 21.35, tr2: 0.05, t3: 29.0, last_action: last, gas_high: true })), "off");
  assertEquals(a(ctx({ t2: 21.35, tr2: 0.05, t3: 29.0, last_action: last })), "none");
  const off = { kind: "off", at: T0 - 5 * H };
  assertEquals(a(ctx({ stage: 0, t2: 21.2, tr2: -0.1, t3: 26.0, last_action: off, gas_high: true })), "none");
  assertEquals(a(ctx({ stage: 0, t2: 21.2, tr2: -0.1, t3: 26.0, last_action: off })), "on1");
  assertEquals(a(ctx({ stage: 0, t2: 20.5, tr2: -0.2, t3: 26.0, last_action: off, gas_high: true })), "on1");
});
Deno.test("hőfok a skálával", () => {
  assertEquals(tempOf({ va_temperature: 215 }, { va_temperature: { scale: 1 } }), 21.5);
  assertEquals(tempOf({ va_temperature: 215 }, null), 21.5);
  assertEquals(tempOf({ va_temperature: 20 }, null), 20);
});
Deno.test("jelenlét: friss jelnél nem üres a lakás", () => {
  const e = ctx({ guest_key: null, checkout: null, next_arrival: T0 + 60 * H });
  assertEquals(a(e), "off");
  assertEquals(a({ ...e, presence_recent: true, t2: 21.2 }), "none");
});

const GK = "booking:2026-12-11:2026-12-13";
Deno.test("23 °C-os plafon: előre és fokozatonként", () => {
  const ov = { kind: "on", at: T0 - 0.5 * H, guest_key: GK };
  const [act, why] = decide(ctx({ stage: 3, s3_on: true, t2: 21.3, tr2: 0.4, t3: 33, override: ov }));
  assertEquals(act, "off3"); assert(why.startsWith(CAP_TAG));
  assertEquals(a(ctx({ stage: 3, s3_on: true, t2: 21.3, tr2: 0.5, t3: 33, override: ov })), "down");
  assertEquals(a(ctx({ stage: 3, s3_on: true, t2: 21.4, tr2: 0.6, t3: 33, override: ov })), "off");
  assertEquals(a(ctx({ stage: 3, s3_on: true, t2: 23.6, tr2: 0.0, t3: 33, override: ov })), "off");
  assertEquals(a(ctx({ stage: 1, t2: 22.6, tr2: 0.0, t3: 33, override: ov })), "none");
  const c = ctx({ stage: 3, s3_on: true, t2: 21.3, tr2: 0.3, t3: 33 });
  assert(peakAt(c, 3) > peakAt(c, 2) && peakAt(c, 2) > peakAt(c, 1) && peakAt(c, 1) > peakAt(c, 0));
});
Deno.test("23 °C-os plafon: újrabekapcsolás után egy órát vár", () => {
  const last = { kind: "off", at: T0 - H, cap: true };
  let ov = { kind: "on", at: T0 - 0.5 * H, guest_key: GK };
  const [act, why] = decide(ctx({ t2: 22.0, tr2: 0.3, t3: 33, last_action: last, override: ov }));
  assertEquals(act, "none"); assert(why.startsWith(CAP_TAG));
  assertEquals(a(ctx({ t2: 24.1, tr2: 0.3, t3: 33, last_action: last, override: ov })), "off");
  ov = { ...ov, at: T0 - 1.5 * H };
  assertEquals(a(ctx({ t2: 22.0, tr2: 0.3, t3: 33, last_action: last, override: ov })), "off");
});
Deno.test("23 °C-os plafon: időjárás és napsütés", () => {
  const ov = { kind: "on", at: T0 - 3.5 * H, guest_key: GK };
  const base = { t2: 22.45, tr2: 0.1, t3: 30, override: ov };
  assertEquals(a(ctx(base)), "none");
  const [act, why] = decide(ctx({ ...base, sun12: 1.0 }));
  assertEquals(act, "off"); assert(why.startsWith(CAP_TAG));
  assertEquals(a(ctx({ ...base, t_out_now: 5.0, t_out_mean12: 10.0 })), "off");
  assertEquals(a(ctx({ ...base, sun12: 1.0, t_out_now: 5.0, t_out_mean12: 0.0 })), "none");
});
Deno.test("22,5 °C-os felső határ (a saját fűtésünk)", () => {
  const [act, why] = decide(ctx({ t2: 22.2, tr2: 0.1, t3: 31 }));
  assertEquals(act, "off"); assert(why.startsWith(HI_TAG));
  assertEquals(a(ctx({ t2: 21.1, tr2: 0.05, t3: 31 })), "none");
  const young = { kind: "on", at: T0 - 0.5 * H };
  assertEquals(a(ctx({ t2: 22.6, tr2: 0.0, t3: 31, last_action: young })), "none");
  assertEquals(a(ctx({ t2: 22.9, tr2: 0.0, t3: 31, last_action: young })), "off");
  const [a2, w2] = decide(ctx({ stage: 2, t2: 22.0, tr2: 0.12, t3: 31 }));
  assertEquals(a2, "down"); assert(w2.startsWith(HI_TAG));
});
Deno.test("20 °C-os alsó határ vendéggel", () => {
  const off = { kind: "off", at: T0 - 1.2 * H };
  const [act, why] = decide(ctx({ stage: 0, t2: 20.6, tr2: -0.3, t3: 28, last_action: off }));
  assertEquals(act, "on1"); assert(why.startsWith(LO_TAG));
  assertEquals(a(ctx({ stage: 0, t2: 20.6, tr2: -0.1, t3: 28, last_action: off })), "none");
  assertEquals(a(ctx({ stage: 0, t2: 20.6, tr2: -0.3, t3: 28, last_action: off, windows_open: true })), "none");
  assertEquals(a(ctx({ stage: 0, t2: 19.8, t3: 28, last_action: { kind: "off", at: T0 - 0.5 * H } })), "none");
  const gov = { kind: "off", at: T0 - H, guest_key: GK };
  assertEquals(a(ctx({ stage: 0, t2: 20.3, tr2: -0.3, t3: 28, override: gov })), "none");
  assertEquals(a(ctx({ stage: 0, t2: 19.9, tr2: -0.3, t3: 28, override: gov })), "on1");
  assertEquals(a(ctx({ stage: 0, t2: 19.5, tr2: -0.3, t3: 28, guest_key: null, next_arrival: null, checkout: null, last_action: off })), "none");
  const co = B("2026-12-13", 10), now = co - 5 * H;
  assertEquals(a(ctx({ now, checkout: co, stage: 0, t2: 20.4, tr2: -0.3, last_action: off })), "none");
  assertEquals(a(ctx({ now, checkout: co, stage: 0, t2: 19.9, tr2: -0.3, last_action: off })), "on1");
  assertEquals(a(ctx({ now, checkout: co, stage: 1, t2: 20.1, tr2: -0.1 })), "none");
});
Deno.test("jelenlét: kijelentkezés után 24 óráig nem számít", async () => {
  const { presenceRecentOf } = await import("../../supabase/functions/stove/index.ts");
  const now = B("2026-12-20", 11, 7), pt = B("2026-12-20", 9, 55);
  assert(!presenceRecentOf(pt, [{ end_date: "2026-12-20" }, { end_date: "2026-12-29" }], now, true));
  assert(presenceRecentOf(pt, [{ end_date: "2026-12-18" }], now, true));
  assert(presenceRecentOf(pt, [], now, true));
  assert(!presenceRecentOf(now - 9 * H, [], now, true));
  assert(!presenceRecentOf(pt, [], now));          // 2026.12.20 óta kikapcsolva: csak a naptár dönt
});

Deno.test("a jövőbe csúszott érkezés (rövidebb foglalás) nem tart fűtést a régi dátumtól", () => {
  const known: Record<string, string> = { "airbnb:2026-12-29": "2026-12-26" };
  const r = mergeStays([{ source: "airbnb", start_date: "2026-12-27", end_date: "2026-12-29" }], known, {}, "2026-12-25");
  assertEquals(r[0].start_date, "2026-12-27");
  // a letöltött éjszaka miatti csúszás (az új érkezés ma): a régi marad
  const k2: Record<string, string> = { "booking:2026-12-13": "2026-12-11" };
  const r2 = mergeStays([{ source: "booking", start_date: "2026-12-12", end_date: "2026-12-13" }], k2, {}, "2026-12-12");
  assertEquals(r2[0].start_date, "2026-12-11");
});
Deno.test("fantomvendég: 12 órája bent a naptár szerint, de semmi jel", () => {
  const g = { guest_key: "airbnb:2026-12-24:2026-12-26" };
  const arr = bpAt("2026-12-24", 15);
  assertEquals(ghostGuest(g, null, arr + 13 * H), true);
  assertEquals(ghostGuest(g, null, arr + 6 * H), false);
  assertEquals(ghostGuest(g, arr + 1 * H, arr + 13 * H), false);
  assertEquals(ghostGuest(g, arr - 30 * H, arr + 13 * H), true);
  assertEquals(ghostGuest({ guest_key: null }, null, arr + 13 * H), false);
});
// ---- előrejelzés (2026.12.26): nem várjuk meg az esést -------------------------------------------------
const fcOff = (xs: number[]) => ({ off: xs, one: xs.map((x, i) => x + 0.1 * i), now: xs });
Deno.test("alsó határ előre: BE, ha 6 órán belül 20 °C alá hűlne, a szünet alatt is", () => {
  const night = B("2026-12-11", 23, 37), pause = { kind: "off", at: night - 1.5 * H, pause: true };
  const cool = fcOff([20.6, 20.5, 20.4, 20.2, 20.05, 19.9, 19.8]);
  const [act, why] = decide(ctx({ now: night, stage: 0, t2: 20.7, tr2: 0.0, t3: 29, last_action: pause, fc: cool }));
  assertEquals(act, "on1"); assert(why.startsWith(LO_TAG)); assert(why.includes("előre"));
  assertEquals(a(ctx({ now: night, stage: 0, t2: 20.7, tr2: -0.1, t3: 29, last_action: pause, fc: fcOff([20.7, 20.6, 20.6, 20.5, 20.5, 20.4, 19.9]) })), "none");
  assertEquals(a(ctx({ now: night, stage: 0, t2: 20.7, t3: 29, last_action: pause, fc: cool, windows_open: true })), "none");
  assertEquals(a(ctx({ now: night, stage: 0, t2: 20.7, t3: 29, last_action: pause, fc: cool, actions_24h: 11 })), "on1");
  assertEquals(a(ctx({ now: night, stage: 0, t2: 20.7, t3: 29, last_action: pause, fc: cool, actions_24h: 12 })), "none");
  assertEquals(a(ctx({ now: night, stage: 0, t2: 20.7, t3: 29, fc: cool, override: { kind: "off", at: night - H, guest_key: GK } })), "none");
  assertEquals(a(ctx({ now: night, stage: 0, t2: 20.7, t3: 29, fc: cool, guest_key: null, checkout: null })), "none");
});
Deno.test("alsó határ előre: nincs szünet és nincs KI, ha emiatt 20 °C alá hűlne", () => {
  const ev = B("2026-12-11", 22, 7), last = { kind: "on", at: ev - 6 * H };
  const base = { now: ev, t2: 20.8, tr2: 0.1, t3: 30.0, last_action: last };
  assertEquals(a(ctx({ ...base, fc: fcOff([20.8, 20.8, 20.7, 20.6, 20.5, 20.4]) })), "off");
  const [act, why] = decide(ctx({ ...base, fc: fcOff([20.8, 20.7, 20.5, 20.4, 20.3, 20.2]) }));
  assertEquals(act, "none"); assert(why.includes("hűlne"));
  // a 22,5 °C-os felső határt nem írja felül
  assertEquals(a(ctx({ t2: 22.9, tr2: 0.1, t3: 33, fc: fcOff([19, 19, 19, 19, 19, 19]) })), "off");
  // levezetés: csak a kijelentkezésig hátralévő órák számítanak
  const co = B("2026-12-13", 10), now = co - 3 * H;
  assertEquals(a(ctx({ now, checkout: co, t2: 20.8, fc: fcOff([20.6, 20.4, 20.1, 19.8, 19.5, 19.3]) })), "off");
  assertEquals(a(ctx({ now, checkout: co, t2: 20.4, fc: fcOff([20.2, 20.0, 19.8, 19.6, 19.4, 19.2]) })), "none");
});
Deno.test("előrejelzés: kályha, kinti hideg, másik szoba, napsütés jó irányba hat", () => {
  const mk = (o: Partial<{ w: number; t1: number; to: number; n: number }> = {}) =>
    Array.from({ length: (o.n ?? 48) * 2 + 1 }, (_, i) => ({ t: T0 - ((o.n ?? 48) * 2 - i) * H / 2, w: o.w ?? 0, t1: o.t1 ?? 19.5, t2: 20.5, to: o.to ?? 3, win: false }));
  const fut = (c: number, r = 0) => Array.from({ length: 20 }, (_, i) => [T0 + i * H, c, r] as [number, number, number]);
  const f = forecast(mk(), fut(3), T0, 0)!;
  assertEquals(f.off.length, 12);
  assert(f.one[5] > f.off[5] + 0.4 && f.one[0] === f.off[0]);              // késve hat
  assert(forecast(mk(), fut(-7), T0, 0)!.off[5] < f.off[5] - 0.2);          // hidegebb éjszaka
  assert(forecast(mk(), fut(3, 300), T0, 0)!.off[5] > f.off[5]);            // süt a nap
  const warm = mk(); for (const r of warm.slice(-5)) r.t1 = 19.5 + (r.t - (T0 - 2 * H)) / H;   // most melegszik a kis szoba
  assert(forecast(warm, fut(3), T0, 0)!.off[5] > f.off[5]);
  assertEquals(forecast(mk({ n: 6 }), fut(3), T0, 0), null);                // kevés előzmény: a trend dönt
  assertEquals(forecast(mk(), [], T0, 0), null);
  assertEquals(minIn([3, 2, 1], 1.5), 2);
});
Deno.test("felső határ az előrejelzésből (2026.12.26. 19:37 esete: nem kapcsol le korán)", () => {
  const f = (one: number[], extra = {}) => ({ off: [21.3, 21.4, 21.3, 21.3, 21.2, 21.1], one, now: one, ...extra });
  const base = { t2: 21.1, tr2: 0.45, t3: 35.9 };
  assertEquals(a(ctx(base)), "off");                                        // a régi becslés lekapcsolna
  assertEquals(a(ctx({ ...base, fc: f([21.3, 21.5, 21.6, 21.7, 21.8, 21.8]), last_action: { kind: "on", at: T0 - 2 * H } })), "none");
  const [act, why] = decide(ctx({ ...base, fc: f([21.4, 21.7, 22.0, 22.2, 22.3, 22.35]) }));
  assertEquals(act, "off"); assert(why.startsWith(HI_TAG));
  // vendég 3 fokozaton: csak annyit veszünk le, amennyi kell
  const ov = { kind: "on", at: T0 - H, guest_key: GK };
  const g = { t2: 22.4, tr2: 0.3, t3: 33, stage: 3, s3_on: true, override: ov };
  assertEquals(a(ctx({ ...g, fc: f([22.6, 22.7], { two: [22.6, 22.9], three: [22.8, 23.7] }) })), "off3");
  assertEquals(a(ctx({ ...g, fc: f([22.6, 22.7], { two: [22.6, 23.6], three: [22.8, 23.9] }) })), "down");
  assertEquals(a(ctx({ ...g, fc: f([22.6, 22.7], { two: [22.6, 22.7], three: [22.8, 22.9] }) })), "none");
});

// ---- célsáv a vendég gesztusaiból, nyitott ablak, előrejelzéses termosztát (2026.12.26) ----------------------
const G = (h: number, kind: string, stage: number, from: number, t2 = 20.8, x = {}) => ({ at: T0 + h * H, kind, stage, from, t2, ...x });
Deno.test("gesztusok: fél fok jelenként, felfelé legfeljebb másfél, lefelé egy fok", () => {
  assertEquals(prefOf([]).off, 0);
  assertEquals(prefOf([G(0, "on", 1, 0)]).off, 0.5);
  assertEquals(prefOf([G(0, "on", 1, 0), G(1, "on", 3, 1)]).off, 0.5);                       // egy jel
  assertEquals(prefOf([G(0, "on", 1, 0), G(5, "on", 2, 1), G(10, "on", 3, 2)]).off, 1.5);
  assertEquals(prefOf([G(0, "off", 0, 1, 21.3)]).off, -0.5);
  assertEquals(prefOf([G(0, "on", 3, 1), G(4, "off", 1, 3)]).off, 0.5);                      // a saját feltekerés visszavétele
  assertEquals(prefOf([G(0, "on", 3, 1), G(4, "off", 0, 3, 21.5)]).off, 0);                  // teljes KI: meggondolta magát
  assertEquals(prefOf([G(0, "on", 3, 1, 20.8, { win: true }), G(5, "on", 3, 2, 20.8, { timer: true }), G(9, "on", 3, 1, 23.9)]).off, 0);
  assertEquals(prefOf([{ ...G(0, "on", 1, 0), own: true }, G(1, "on", 2, 1)]).why, ["tulaj", "+"]);       // „Én voltam”: csak az az egy
  assertEquals(prefOf([G(0, "on", 1, 0)], [T0 + 1.5 * H]).off, 0);                           // „Én kapcsoltam”
  assertEquals(band(T0, 1), [22, 22.5]); assertEquals(band(B("2026-12-12", 23), -1), [20, 20.5]);
});
Deno.test("vendégcsere: a takarító kapcsolásából az új vendégre nem tanulunk", () => {
  const rows = [{ source: "airbnb", start_date: "2026-12-26", end_date: "2026-12-29" }, { source: "airbnb", start_date: "2026-12-29", end_date: "2027-01-05" }] as any;
  const at = (h: number, mi = 0) => stayInfo(rows, B("2026-12-29", h, mi)), old = at(9, 37), neu = at(10, 7);
  assertEquals(old.guest_key, "airbnb:2026-12-26:2026-12-29"); assertEquals(neu.guest_key, "airbnb:2026-12-29:2027-01-05");   // itt nullázódik az eltolás
  assert(!beforeGuest(old, B("2026-12-29", 9, 37)));
  assert(beforeGuest(neu, B("2026-12-29", 10, 7))); assert(beforeGuest(at(14, 7), B("2026-12-29", 14, 7)));
  assert(!beforeGuest(at(14, 37), B("2026-12-29", 14, 37))); assert(!beforeGuest(at(16), B("2026-12-29", 16)));
  assertEquals(prefOf([G(0, "on", 3, 0, 20.8, { pre: true }), G(1, "off", 0, 3, 21.5, { pre: true })]), { off: 0, why: ["érkezés előtt", "érkezés előtt"] });
  assertEquals(prefOf([G(0, "on", 3, 0, 20.8, { pre: true }), G(1, "on", 1, 0)]).off, 0.5);
});
Deno.test("kézi kapcsolás az utoljára látott álláshoz mérve", () => {
  assertEquals(manualFrom(2, 2, 1, 1), 1);          // 2026.12.28 08:07: mi 2-n hagytuk, a vendég 1-re, aztán vissza 2-re
  assertEquals(manualFrom(2, 2, null, 1), null);    // a régi szabály ezt nem látta
  assertEquals(manualFrom(1, 2, 1, null), null);    // vendégcsere után a régi eltérés nem új gesztus
  assertEquals(manualFrom(2, 2, 2, 3), null);       // a 3. fokozat általunk KI
  assertEquals(manualFrom(3, 1, 1, null), 1); assertEquals(manualFrom(0, 1, 1, null), 1);
  assertEquals(manualFrom(1, null, null, null), null);
  assertEquals(manualFrom(3, 1, null, null), 1); assertEquals(manualFrom(3, 1, null, 3), null);
});
Deno.test("a tulaj időzítője", () => {
  assert(timerBetween(B("2026-12-12", 11, 37), B("2026-12-12", 12, 7)));
  assert(timerBetween(B("2026-12-12", 15, 37), B("2026-12-12", 16, 7)));   // 2026.12.26: a tulaj felvette a 16:00-t is
  assert(!timerBetween(B("2026-12-12", 16, 7), B("2026-12-12", 16, 37)));
  assert(!timerBetween(B("2026-12-12", 12, 7), B("2026-12-12", 12, 37)));
  assert(timerBetween(B("2026-12-12", 23, 37), B("2026-12-13", 0, 7)));
});
Deno.test("szobaablak a naplóból, a konyha nem számít", () => {
  const r = (pink: string, h: number, open: boolean) => ({ pink, t: T0 + h * H, open });
  assertEquals(winState([r("7", -1, true)], T0), { since: null, closed: null });
  assertEquals(winState([r("9", -2, true), r("9", -1.5, true), r("10", -1, true), r("10", -0.5, false)], T0), { since: T0 - 2 * H, closed: T0 - 0.5 * H });
  assertEquals(winState([r("8", -2, true), r("8", -1, false)], T0), { since: null, closed: T0 - H });
});
Deno.test("rövid ablaknyitás nem szellőztetés (airedMin)", () => {
  const r = (pink: string, min: number, open: boolean) => ({ pink, t: T0 + min * 60000, open });
  const m = (rows: any[], at = 0, now = 0) => Math.round(airedMin(rows, T0 + at * 60000, T0 + now * 60000) * 100) / 100;
  assertEquals(m([r("9", -30, true), r("9", -29.38, false)]), 0.62);                                   // 2026.12.27: 37 mp
  assertEquals(m([r("9", -40, true), r("9", -38, false), r("10", -20, true), r("10", -16, false)]), 6);  // összeadódik
  assertEquals(m([r("9", -90, true), r("9", -59, false)]), 31);                                        // hosszú, 1 órán belül csukták
  assertEquals(m([r("9", -90, true), r("9", -61, false)]), 0);
  assertEquals(m([r("9", -1, true)]), 1);                                                              // még tart
  assertEquals(m([r("9", -1, true), r("9", 20, false)], 0, 30), 21);                                   // utólag szellőztetés lett
  assertEquals(m([r("9", 5, true), r("9", 20, false)], 0, 30), 0);                                     // a kapcsolás után nyitották
  assertEquals(m([r("7", -30, true), r("7", -5, false)]), 0);                                          // konyha
});
Deno.test("nyitott ablak: 15 perc után KI, a vendég bekapcsolása mellett is", () => {
  const ov = { kind: "on", at: T0 - 0.5 * H, guest_key: GK };
  const w = { windows_open: true, stage: 3, s3_on: true, t2: 21.0, override: ov };
  const [act, why] = decide(ctx({ ...w, win_open_h: 0.26, fc: fcOff([20.5, 20.0, 19.8, 19.5, 19.3, 19.0]) }));
  assertEquals(act, "off"); assert(why.startsWith(WIN_TAG));
  assertEquals(a(ctx({ ...w, win_open_h: 0.2 })), "none");
  assertEquals(a(ctx({ ...w, win_open_h: 1, win_offs: 1 })), "off");
  assertEquals(a(ctx({ ...w, win_open_h: 1, win_offs: 2 })), "none");
  assertEquals(a(ctx({ ...w, win_open_h: 1, actions_24h: 12 })), "none");
  // becsukás után 15 percig vár, utána 3 óra pihenő nélkül visszakapcsolhat
  const cold = { stage: 0, t2: 20.4, t3: 28, last_action: { kind: "off", at: T0 - 0.5 * H, win: true }, fc: fcOff([20.3, 20.1, 19.9, 19.8, 19.7, 19.6]) };
  assertEquals(a(ctx({ ...cold, win_closed_h: 0.1 })), "none");
  assertEquals(a(ctx({ ...cold, win_closed_h: 0.3 })), "on1");
});
Deno.test("előrejelzéses termosztát: nem a mostani hőfok, hanem hogy hova érkezik", () => {
  const on = { stage: 1, last_action: { kind: "on", at: T0 - 6 * H } };
  // most 21,3, de nélküle 3-5 óra múlva 21 alá érne: már most BE; ha kitart, nem
  assertEquals(a(ctx({ stage: 0, t2: 21.3, fc: fcOff([21.3, 21.2, 21.1, 21.0, 20.8, 20.7]) })), "on1");
  assertEquals(a(ctx({ stage: 0, t2: 21.1, fc: fcOff([21.1, 21.2, 21.2, 21.1, 21.1, 21.0]) })), "none");
  // most 20,8, de a tárolt hő magától a sávba viszi
  assertEquals(a(ctx({ stage: 0, t2: 20.8, fc: fcOff([20.9, 21.0, 21.1, 21.2, 21.1, 21.0]) })), "none");
  assertEquals(a(ctx({ ...on, t2: 21.3, fc: fcOff([21.4, 21.4, 21.4, 21.3, 21.3, 21.2]) })), "off");
  assertEquals(a(ctx({ ...on, t2: 21.3, fc: fcOff([21.3, 21.2, 21.0, 20.9, 20.8, 20.7]) })), "none");
  // a vendég melegebbet kért: ugyanott tovább fűt; hűvösebbet: ugyanott nem kapcsol BE
  assertEquals(a(ctx({ ...on, t2: 21.3, pref: 0.5, fc: fcOff([21.4, 21.4, 21.4, 21.3, 21.3, 21.2]) })), "none");
  assertEquals(a(ctx({ stage: 0, t2: 21.3, pref: -0.5, fc: fcOff([21.3, 21.2, 21.1, 21.0, 20.8, 20.7]) })), "none");
  // éjjel a sáv 20-20,5: este 21 °C-ról hagyja hűlni; hajnalban már a 6 órai 21 °C-ra készül
  assertEquals(a(ctx({ now: B("2026-12-11", 22), stage: 0, t2: 21.0, fc: fcOff([20.9, 20.8, 20.7, 20.6, 20.5, 20.4]) })), "none");
  assertEquals(a(ctx({ now: B("2026-12-12", 3), stage: 0, t2: 20.6, fc: fcOff([20.6, 20.5, 20.5, 20.4, 20.4, 20.3]) })), "on1");
});
Deno.test("visszavétel 1-esre nem „nem kér fűtést”", () => {
  const low = fcOff([20.6, 20.4, 20.2, 20.0, 19.9, 19.8]);
  const o = (stage: number) => ({ kind: "off", at: T0 - 5 * H, guest_key: GK, stage });
  assertEquals(a(ctx({ stage: 0, t2: 20.8, fc: low, override: o(0) })), "none");
  assertEquals(a(ctx({ stage: 0, t2: 20.8, fc: low, override: o(1) })), "on1");
});

Deno.test("a tulaj kérései nem fogyasztják a napi 8 kapcsolást, a 12-t igen", () => {
  assertEquals(autoCount(["dontes", "dontes", "be2", "le2", "dontes"]), 3);
  const w = { t2: 20.6, tr2: 0, t3: 29, stage: 0 };
  assert(decide(ctx({ ...w, actions_24h: 11 }))[1].includes("kímélem"));
  assert(!decide(ctx({ ...w, actions_24h: 11, auto_24h: 3 }))[1].includes("kímélem"));
});

Deno.test("gázkonvektor becslése a polc és a kis szoba különbségéből", () => {
  const p = (v: number, v0 = v): Pt[] => [[T0 - 3 * H, v0], [T0 - 90 * 60000, v0], [T0 - H, v], [T0, v]];
  assertEquals(gasPower(p(18.4), p(18.0), T0)!.kw, 0);                    // elzárva: 0,4 °C
  const lo = gasPower(p(20.6), p(19.0), T0)!, hi = gasPower(p(21.5), p(19.0), T0)!;
  assert(lo.kw > 0.6 && lo.kw < 1.0 && hi.kw > lo.kw && hi.kw < 1.7, `${lo.kw} ${hi.kw}`);
  assert(gasPower(p(23, 19), p(21, 19), T0)!.kw > 1.8);                   // gyors felfűtés
  assert(Math.abs(hi.m3h * 24 - 4.3) < 0.3 && hi.fth > 12 && hi.fth < 22);
  assertEquals(gasPower([], p(19), T0), null);
});

// ---- 2026.12.28: másfél fokos sáv, friss jel védelme, szellőztetés mint gyenge jel ---------------------------
Deno.test("harmadik jel: +1,5, többet nem; 22,5 °C fölött nem számít", () => {
  const three = [G(0, "on", 1, 0), G(5, "on", 2, 1), G(10, "on", 3, 2, 22.1)];
  assertEquals(prefOf(three).off, 1.5);
  assertEquals(prefOf([...three, G(15, "on", 3, 1)]).off, 1.5);
  assertEquals(prefOf([...three.slice(0, 2), G(10, "on", 3, 2, 22.5)]).off, 1);
  assertEquals(prefOf([G(0, "off", 0, 1, 21), G(5, "off", 0, 1, 21), G(10, "off", 0, 1, 21)]).off, -1);
  assertEquals(band(T0, 1.5), [22.5, 23]); assertEquals(band(B("2026-12-12", 23), 1.5), [21.5, 22]);
  assertEquals([0, 0.5, 1, 1.5, -1].map((x) => Math.round(ownMax(x) * 10) / 10), [22.5, 22.5, 22.8, 23, 22.5]);
});
Deno.test("a mostani vendég valódi gesztusai (12.27-28): +1,5", () => {
  const g = (d: string, h: number, mi: number, kind: string, from: number, stage: number, t2: number) => ({ at: B(d, h, mi), kind, from, stage, t2, win: false });
  const r = [g("2026-12-27", 9, 37, "on", 1, 3, 20.4), g("2026-12-27", 17, 7, "on", 1, 3, 21.9), g("2026-12-28", 0, 37, "on", 0, 3, 22.1),
    g("2026-12-28", 1, 7, "off", 2, 1, 22.1), g("2026-12-28", 16, 7, "on", 1, 2, 21.4), g("2026-12-28", 19, 6, "on", 2, 3, 21.7), g("2026-12-28", 19, 37, "off", 2, 1, 21.7)];
  assertEquals(prefOf(r), { off: 1.5, why: ["+", "+", "+", "visszavétel", "+", "+", "visszavétel"] });
  assertEquals(warmAt(r), B("2026-12-28", 19, 6));
});
Deno.test("friss jel: 4 óráig legalább az 1-es marad", () => {
  const f = (one: number[], off = one) => ({ off, one, now: one, two: one.map((x) => x + 0.5), three: one.map((x) => x + 1) });
  // 2026.12.28. 19:37: 21,7 °C, a vendég visszavette 1-esre, a várható csúcs 22,6: eddig KI, most marad
  const now = B("2026-12-28", 19, 37), base = { now, checkout: B("2026-12-29", 10), t2: 21.7, t3: 35.2, pref: 1,
    last_action: { kind: "off", at: now - 0.5 * H, cap: true }, override: { kind: "off", at: now, guest_key: GK, stage: 1 },
    fc: f([21.99, 22.18, 22.28, 22.35, 22.39, 22.41]) };
  assertEquals(a(ctx({ ...base, warm_at: now - 0.5 * H })), "none");
  assertEquals(a(ctx({ ...base, warm_at: now - 0.5 * H, override: null, fc: f([22.4, 22.6, 22.7, 22.7, 22.7, 22.7]) })), "none");
  assertEquals(a(ctx({ ...base, warm_at: now - 0.5 * H, fc: f([22.4, 22.6, 22.8, 22.9, 22.9, 22.9]) })), "off");      // a 23-as plafon erősebb
  assertEquals(a(ctx({ ...base, warm_at: now - 0.5 * H, win_open_h: 0.3 })), "off");                                   // a nyitott ablak is
  assertEquals(a(ctx({ ...base, warm_at: now - 5 * H, t2: 22.4, override: null, pref: 0 })), "off");                    // 4 óra után nem véd
  // mi kapcsoltuk KI, a szoba a sáv alatt: 1 óra után vissza BE; ablaknál, pihenő elején, meleg szobánál nem
  const off = { ...base, stage: 0, t2: 21.3, pref: 0.5, override: null, warm_at: now - H, last_action: { kind: "off", at: now - 1.5 * H } };
  assertEquals(a(ctx(off)), "on1");
  assertEquals(a(ctx({ ...off, windows_open: true })), "none");
  assertEquals(a(ctx({ ...off, last_action: { kind: "off", at: now - 0.5 * H } })), "none");
  assertEquals(a(ctx({ ...off, t2: 21.6 })), "none");
  assertEquals(a(ctx({ ...off, warm_at: null })), "none");
  // levezetés: a jel nem tartja bekapcsolva
  const m = B("2026-12-27", 7, 7);      // (12.29-én a tulaj próbája miatt más a levezetés)
  assertEquals(a(ctx({ ...base, now: m, checkout: B("2026-12-27", 10), next_arrival: B("2026-12-27", 15), override: null, last_action: null, warm_at: m - H, fc: f([21.8, 21.7, 21.6, 21.5, 21.4, 21.3]) })), "off");
  assertEquals(warmAt([G(0, "on", 2, 1), G(1, "off", 1, 2)]), T0); assertEquals(warmAt([G(0, "on", 2, 1), G(1, "off", 0, 2)]), null);
});
Deno.test("szellőztetés: egy nem visz le, kettő igen; a kikapcsolással együtt egy jel", () => {
  const A = (h: number, x = {}) => G(h, "air", 1, 1, 22.6, { min: 20, ...x });
  assertEquals(prefOf([A(0)]).off, 0);
  assertEquals(prefOf([A(0), A(2)]).off, 0);
  assertEquals(prefOf([A(0), A(5)]).off, -0.5);
  assertEquals(prefOf([A(0), A(25)]).off, 0);
  assertEquals(prefOf([A(0, { skip: "takarító" }), A(5)]), { off: 0, why: ["takarító", "szellőztetés"] });
  assertEquals(prefOf([A(0), G(1, "off", 0, 1, 22.4, { win: true })]).off, -0.5);
  assertEquals(prefOf([A(0), A(5), G(6, "off", 0, 1, 22.4)]).off, -0.5);
  assertEquals(prefOf([G(0, "off", 0, 1, 22, { left: true })]), { off: 0, why: ["elmentek"] });
  assertEquals(prefOf([G(0, "on", 1, 0), G(4, "on", 2, 1), A(6), G(12, "on", 3, 1)]).off, 1);       // friss szellőztetés: nincs +1,5
  assertEquals(prefOf([G(0, "on", 1, 0), G(4, "on", 2, 1), A(6), G(31, "on", 3, 1)]).off, 1.5);
});
Deno.test("szellőztetések a naplóból és a takarítóidő", () => {
  const r = (pink: string, min: number, open: boolean) => ({ pink, t: T0 + min * 60000, open });
  assertEquals(airings([r("9", 0, true), r("9", 13, false)], T0 + H), []);
  assertEquals(airings([r("9", 0, true), r("9", 10, false), r("9", 15, true), r("9", 25, false)], T0 + H).map((x) => x.min), [20]);
  assertEquals(airings([r("9", 0, true), r("10", 0, true), r("9", 19, false), r("10", 19, false)], T0 + H).map((x) => x.min), [19]);
  assertEquals(airings([r("8", 0, true), r("7", 0, true)], T0 + H), []);
  assertEquals(airings([r("9", 0, true)], T0 + H).map((x) => x.min), [60]);
  const b = [{ start_date: "2026-12-18", end_date: "2026-12-20" }, { start_date: "2026-12-26", end_date: "2026-12-29" }, { start_date: "2026-12-29", end_date: "2027-01-05" }];
  const s = (d: string, h: number) => staffTime(b, B(d, h));
  assert(s("2026-12-20", 15)); assert(s("2026-12-20", 17)); assert(!s("2026-12-20", 8)); assert(!s("2026-12-19", 12));
  assert(s("2026-12-26", 14)); assert(!s("2026-12-26", 16)); assert(s("2026-12-29", 12)); assert(!s("2026-12-29", 17)); assert(!s("2026-12-29", 9));
  assert(s("2026-12-22", 12)); assert(!s("2026-12-30", 12));
});
Deno.test("2 órája a célsáv alatt az 1-essel: kérdezzük a tulajt", () => {
  const rows = (o = {}) => Array.from({ length: 7 }, (_, i) => ({ t: T0 - (6 - i) * H / 2, stage: 1, t2: 21.5, band: [22, 22.5] as [number, number], win: false, ...(i === 3 ? o : {}) }));
  assert(lowOnOne(rows(), T0)); assert(!lowOnOne(rows({ t2: 22 }), T0)); assert(!lowOnOne(rows({ stage: 2 }), T0));
  assert(!lowOnOne(rows({ win: true }), T0)); assert(lowOnOne(rows().slice(2), T0)); assert(!lowOnOne(rows().slice(3), T0)); assert(!lowOnOne([], T0));
});

Deno.test("melegebbet kérő vendég: 7 és 23 óra között az 1-es végig megy", () => {
  const f = (one: number[]) => ({ off: one.map((x, i) => x - 0.05 * i), one, now: one });
  const warm = f([22.4, 22.4, 22.4, 22.4, 22.4, 22.4]), day = B("2026-12-11", 13), co = B("2026-12-13", 10);
  const on = { now: day, checkout: co, t2: 22.4, t3: 33, stage: 1, last_action: { kind: "on", at: day - 9 * H }, fc: warm };
  assertEquals(a(ctx({ ...on, pref: 0.5 })), "off");                         // egy jel még nem elég
  assertEquals(a(ctx({ ...on, pref: 1 })), "none");
  assertEquals(a(ctx({ ...on, pref: 1, gas_high: true })), "none");
  assertEquals(a(ctx({ ...on, pref: 1, win_open_h: 0.3 })), "off");
  assertEquals(a(ctx({ ...on, pref: 1, t2: 22.9, fc: f([23, 23, 23, 23, 23, 23]) })), "off");
  assertEquals(a(ctx({ ...on, pref: 1, checkout: day + 3 * H })), "off");    // levezetés
  assertEquals(a(ctx({ ...on, pref: 1, guest_key: null, checkout: null })), "off");
  const off = { ...on, stage: 0, pref: 1, last_action: { kind: "off", at: day - 1.2 * H } };
  assertEquals(a(ctx(off)), "on1");
  assertEquals(a(ctx({ ...off, last_action: { kind: "off", at: day - 0.5 * H } })), "none");
  assertEquals(a(ctx({ ...off, last_action: { kind: "off", at: day - 1.2 * H, cap: true } })), "none");
  assertEquals(a(ctx({ ...off, fc: f([22.7, 22.7, 22.7, 22.7, 22.7, 22.7]) })), "none");
  assertEquals(a(ctx({ ...off, windows_open: true })), "none");
  assertEquals(a(ctx({ ...off, override: { kind: "off", at: day - 6 * H, guest_key: GK, stage: 0 } })), "none");   // ő kapcsolta KI
  assertEquals(a(ctx({ ...off, auto_24h: 8 })), "none");
  for (const [h, w] of [[6, false], [7, true], [22, true], [23, false]] as [number, boolean][]) assertEquals(dayOn(ctx({ now: B("2026-12-11", h), pref: 1 })), w);
});

Deno.test("rövidebb várakozások (2026.12.28): két jel között 2 óra, a saját KI után 1,5 óra", () => {
  assertEquals(prefOf([G(0, "on", 1, 0), G(1.9, "on", 2, 1)]).why, ["+", "2 órán belül"]);
  assertEquals(prefOf([G(0, "on", 1, 0), G(2, "on", 2, 1)]).off, 1);
  assertEquals(prefOf([G(0, "off", 0, 1, 21), G(2.5, "off", 0, 1, 21)]).off, -0.5);            // lefelé marad 3 óra
  const cold = (h: number) => a(ctx({ stage: 0, t2: 21.1, fc: fcOff([21.1, 21, 20.9, 20.8, 20.7, 20.6]), last_action: { kind: "off", at: T0 - h * H } }));
  assertEquals([cold(1.4), cold(1.6)], ["none", "on1"]);
});

Deno.test("emelés csak a 12.29-01.05-ös vendégnek: éjjel 22-22,5, nappal 23-23,5, plafon 23,5 °C, magától lejár", () => {
  const night = (d: string, h: number, p: number) => band(B(d, h), p);
  assertEquals(night("2027-01-02", 23, 1.5), [22, 22.5]); assertEquals(night("2027-01-05", 3, 1.5), [22, 22.5]);
  assertEquals(night("2027-01-03", 2, 1), [21.5, 22]); assertEquals(night("2027-01-03", 2, 0.5), [20.5, 21]);
  assertEquals([night("2027-01-03", 12, 1.5), night("2027-01-03", 12, 0.5), night("2027-01-05", 12, 1.5)], [[23, 23.5], [21.5, 22], [22.5, 23]]);
  const at = B("2027-01-03", 12), late = B("2027-01-05", 12);
  assertEquals([ownMax(1.5, at), ownMax(1.5, late), capC(at, 1.5), capC(at, 0.5), capC(late, 1.5)], [23.5, 23, 23.5, 23, 23]);
  // 01.02. 08:37: 22,4 °C, 1-esen 23,1-es csúcs: a 23-as plafonnal KI, a 23,5-össel marad; 23,6-os csúcsnál ugyanúgy KI
  const w = [22.5, 22.6, 22.7, 22.8, 22.9, 22.9], k = (now: number, up = 0) => ctx({ now, checkout: null, guest_key: "x:2026-12-29:2027-01-05", stage: 1, t2: 22.4, pref: 1.5,
    override: { kind: "on", at: now - 2 * H, guest_key: "x:2026-12-29:2027-01-05", stage: 1 }, check_gap_h: 0.5,
    fc: { off: w, one: w.map((x) => x + up), two: w, three: w, now: w } });
  assertEquals([a(k(late)), a(k(at)), a(k(at, 0.5))], ["off", "none", "off"]);
  assertEquals(night("2027-01-05", 23, 1.5), [21.5, 22]); assertEquals(night("2027-01-01", 23, 1.5), [21.5, 22]);
  // a 01.01-i este: 21,8-ra hűlne, a régi sáv (21,5) KI-t hagyott, az új előre bekapcsol
  const f = [22.6, 22.4, 22.2, 22, 21.9, 21.8], c = (d: string) => ctx({ now: B(d, 23), checkout: B("2027-01-05", 10), guest_key: "x:2026-12-29:2027-01-05",
    stage: 0, t2: 22.9, pref: 1.5, last_action: { kind: "off", at: B(d, 17) }, check_gap_h: 0.5,
    fc: { off: f, one: f.map((x, i) => x + 0.1 * i), two: f, three: f, now: f } });
  assertEquals([a(c("2027-01-01")), a(c("2027-01-02"))], ["none", "on1"]);
});
Deno.test("23 °C-os plafon: a 3-ast a tulaj időzítője úgyis lekapcsolja, a csúcs ezzel számol (2026.12.29. esete)", () => {
  const B2 = (h: number, m: number) => bpAt("2026-12-12", h, m);
  assertEquals(nextTimer(B2(18, 37)), B2(20, 0));
  assertEquals(nextTimer(B2(22, 0)), B2(23, 59));
  assertEquals(nextTimer(B2(23, 59)), bpAt("2026-12-13", 4, 0));
  const fc = { off: [21.59, 21.66, 21.67, 21.63, 21.56, 21.47], one: [21.59, 21.73, 21.85, 21.95, 22.01, 22.06],
    two: [21.59, 21.8, 22.03, 22.26, 22.46, 22.65], three: [21.59, 21.88, 22.22, 22.57, 22.92, 23.24], now: [] };
  const at = (h: number, m: number) => ctx({ now: B2(h, m), stage: 3, s3_on: true, t2: 21.4, t3: 26.7, fc,
    override: { kind: "on", at: B2(h, m) - H, guest_key: GK } });
  assert(peakAt(at(18, 37), 3) < 22.95 && peakAt(at(18, 37), 3) > 22.65);
  assertEquals(a(at(18, 37)), "none");      // 20:00-kor úgyis 2-es lesz
  assert(peakAt(at(0, 10), 3) > 23.0);      // 4:00-ig nincs időzítő: marad a plafon
  assertEquals(a(at(0, 10)), "off3");
});

Deno.test("levezetés az utolsó estén: 22 órától KI, ha az előrejelzés szerint elég meleg marad", () => {
  const co = B("2026-12-13", 10), eve = B("2026-12-12", 23), fc = (x: number, d = 0.1) => { const o = Array.from({ length: 12 }, (_, i) => x - d * i); return { off: o, one: o.map((v, i) => v + 0.1 * i), two: o, three: o, now: o }; };
  const k = (kw: Partial<Ctx>) => decide(ctx({ now: eve, checkout: co, t2: 22, check_gap_h: 0.5, ...kw }));
  let r = k({ fc: fc(22), warm_at: null }); assertEquals(r[0], "off"); assert(r[1].startsWith("levezetés"));      // 7:00-kor 21,3, 10:00-kor 21,0
  assertEquals(k({ fc: fc(21.6) })[1].startsWith("levezetés"), false);                                              // 20,9: még a termosztát dönt
  r = k({ fc: fc(22), pref: 1 }); assertEquals(r[1].startsWith("levezetés"), false);                                // melegebbet kér: 21,5 kell
  assertEquals(k({ fc: fc(22.3), pref: 1 })[0], "off");
  assertEquals(k({ stage: 0, fc: fc(21.55), last_action: { kind: "off", at: eve - H } })[0], "none");              // 0,2 fokon belül KI marad
  assertEquals(k({ stage: 0, fc: fc(21.3), last_action: { kind: "off", at: eve - 2 * H } })[0], "on1");
  assertEquals(k({ fc: fc(22), last_action: { kind: "on", at: eve - H } })[0], "none");                             // a saját BE után legalább 2 óra
  assertEquals(k({ fc: fc(22), override: { kind: "on", at: eve - H, guest_key: GK } })[0], "none");                 // a vendég kapcsolása 4 óráig él
  assertEquals(k({ fc: fc(22), next_arrival: co + 5 * H })[1].startsWith("levezetés"), false);                      // vendégcsere: rövid levezetés
  assertEquals(k({ now: B("2026-12-12", 21), fc: fc(22) })[1].startsWith("levezetés"), false);                      // 22 óra előtt nem
});
Deno.test("kijelentkezés után a kályha KI, aki bent marad, egy óráig fűthet", () => {
  const co = B("2026-12-13", 10), rows = [{ source: "booking", start_date: "2026-12-11", end_date: "2026-12-13" }] as any[];
  assertEquals(stayInfo(rows, co - 1).left, undefined); assertEquals(stayInfo(rows, co).left, co); assertEquals(stayInfo(rows, co + 24 * H).left, undefined);
  const nxt = [...rows, { source: "airbnb", start_date: "2026-12-13", end_date: "2026-12-15" }] as any[];
  assertEquals(stayInfo(nxt, co).left, undefined);                                                                   // aznapi új vendég: előfűtés
  const k = (kw: Partial<Ctx>) => a(ctx({ now: co, checkout: null, guest_key: null, left: co, next_arrival: null, stage: 1, ...kw }));
  for (const kw of [{}, { t2: null }, { fresh: false }, { actions_24h: 12, auto_24h: 8 }, { stage: 3, s3_on: true }, { presence_recent: true }]) assertEquals(k(kw), "off");
  const ov = { kind: "on", at: co + H, guest_key: null };
  assertEquals([k({ now: co + 1.5 * H, override: ov }), k({ now: co + 2 * H, override: ov }), k({ now: co + 2 * H, override: ov, t2: null, fresh: false })], ["none", "off", "off"]);
  assertEquals(k({ stage: 0, fresh: false, t2: 20.5, now: co + 3 * H }), "none");                                   // régi naptárnál sem fűt vissza
  assertEquals(k({ now: co + 12 * H, next_arrival: co + 20 * H, t2: 19 }), "none");                                 // másnapi vendég előfűtése marad
});

Deno.test("a kijelentkezés előtti utolsó 3 órában magától már nem kapcsol BE", () => {
  const co = B("2026-12-13", 10), off = { kind: "off", at: co - 11 * H }, k = (h: number, t2: number) => a(ctx({ now: co - h * H, checkout: co, stage: 0, t2, tr2: -0.3, last_action: off, check_gap_h: 0.5 }));
  assertEquals([k(3.5, 19.4), k(2.9, 19.4), k(2, 18.5), k(0.5, 19)], ["on1", "none", "none", "none"]);
});

Deno.test("levezetés alatt is előre, az előrejelzésből kapcsol vissza, nem a mért esésre vár", () => {
  const co = B("2026-12-13", 10), fc = (x: number) => { const o = Array.from({ length: 12 }, (_, i) => x - 0.1 * i); return { off: o, one: o, two: o, three: o, now: o }; };
  const k = (h: number, x: number) => a(ctx({ now: co - h * H, checkout: co, stage: 0, t2: 20.5, last_action: { kind: "off", at: co - 11 * H }, check_gap_h: 0.5, fc: fc(x) }));
  assertEquals([k(6, 20.2), k(6, 20.4), k(4, 20), k(2.9, 19)], ["on1", "none", "on1", "none"]);
});
