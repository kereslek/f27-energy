// COLLECT_TEST=1 deno test --allow-env tests/edge/collect_test.ts  (a "collect" Supabase-függvény tiszta részei)
import { assert, assertEquals } from "jsr:@std/assert@1";
import { needsWrite, logRows, openHeatStep, mergeCfg, compose, updTime, chgOf, chgFromRows, lastReport, measChg, measFromRows } from "../../supabase/functions/collect/index.ts";

const T = Date.parse("2026-11-29T19:00:00Z");
const iso = (m: number) => new Date(T + m * 60000).toISOString();

Deno.test("needsWrite: változás, teljesítmény-küszöb, óránkénti életjel", () => {
  const prev = { pink: "X5", ts: iso(-10), online: true, status: { switch: true, cur_power: 10000, add_ele: 5, _upd: 1 } };
  assert(!needsWrite(prev, { switch: true, cur_power: 10200, add_ele: 9, _upd: 2 }, true, T, null));   // 20 W
  assert(needsWrite(prev, { switch: true, cur_power: 10300 }, true, T, null));                          // 30 W
  assert(needsWrite(prev, { switch: false, cur_power: 10000 }, true, T, null));
  assert(needsWrite(prev, { switch: true, cur_power: 10000 }, false, T, null));
  assert(needsWrite({ ...prev, ts: iso(-61) }, { switch: true, cur_power: 10000 }, true, T, null));
  assert(needsWrite(undefined, {}, true, T, null));
});

Deno.test("updTime: ms és mp", () => {
  assertEquals(updTime({ update_time: 1764442800000 }), 1764442800);
  assertEquals(updTime({ active_time: 1764442800 }), 1764442800);
  assertEquals(updTime({}), null);
});

Deno.test("logRows: csak az újak, időrendben, _src = log", () => {
  const logs = [{ event_time: T - 60000, code: "doorcontact_state", value: "false" },
    { event_time: T - 120000, code: "doorcontact_state", value: "true" },
    { event_time: T - 999999, code: "doorcontact_state", value: "true" },
    { event_time: T - 30000, code: "battery_percentage", value: 80 }];
  const r = logRows("9", { doorcontact_state: false, battery_percentage: 90, _upd: 5 }, logs, T - 500000, T);
  assertEquals(r.length, 2);
  assertEquals(r[0].status.doorcontact_state, true);
  assertEquals(r[1].status.doorcontact_state, false);
  assertEquals(r[1].status._src, "log");
  assertEquals(r[1].status.battery_percentage, 90);
});

function snap(open9: boolean, w5: number, upd = T / 1000) {
  return {
    "9": { online: true, ts: iso(0), status: { doorcontact_state: open9, battery_percentage: 80, _upd: upd } },
    "X5": { online: true, ts: iso(0), status: { switch: true, cur_power: w5 } },
    "P": { online: true, ts: iso(0), status: { switch_1: true, switch_2: true, switch_3: true } },
    "X9": { online: true, ts: iso(0), status: { switch: false, cur_power: 0 } },
  } as any;
}

Deno.test("open_heat: 10 perc után riaszt egyszer, csukáskor megszűnt", () => {
  const cfg = mergeCfg({});
  let state: any = {};
  let r = openHeatStep(cfg, snap(true, 30000), state, T);
  assertEquals(r.events.length, 0);
  state = { ...state, ...r.changed };
  assert(state["open_heat:9"].since);
  r = openHeatStep(cfg, snap(true, 30000), state, T + 11 * 60000);
  assertEquals(r.events.length, 1);
  assertEquals(r.events[0].kind, "fired");
  assert(/ablak nyitva fűtés közben: Nagy szoba bal ablak 11 perce, közben a kályha fűt \(3,0 kW\)/.test(r.events[0].text));
  state = { ...state, ...r.changed };
  state["open_heat:9"].last_sent = new Date(T + 11 * 60000).toISOString();
  r = openHeatStep(cfg, snap(true, 30000), state, T + 16 * 60000);
  assertEquals(r.events.length, 0);                          // türelmi idő, már ment
  r = openHeatStep(cfg, snap(false, 30000), state, T + 20 * 60000);
  assertEquals(r.events.map((e) => e.kind), ["resolved"]);
  assert(/becsukva/.test(r.events[0].text));
  assertEquals(r.changed["open_heat:9"].active, false);
});

Deno.test("open_heat: feltöltött kályha (nem vesz fel áramot) nem riaszt; konyhaablak alapból nem", () => {
  const cfg = mergeCfg({ openHeat: { on: true, minutes: 0 } });
  assertEquals(openHeatStep(cfg, snap(true, 70), {}, T).events.length, 0);
  const s = snap(false, 30000);
  s["7"] = { online: true, ts: iso(0), status: { doorcontact_state: true, _upd: T / 1000 } };
  assertEquals(openHeatStep(cfg, s, {}, T).events.length, 0);
  assertEquals(openHeatStep(mergeCfg({ watchKitchen: true, openHeat: { minutes: 0 } }), s, {}, T).events.length, 1);
});

Deno.test("open_heat: régi jelzésű (24 óránál régebbi) érzékelő nem számít", () => {
  const cfg = mergeCfg({ openHeat: { minutes: 0 } });
  assertEquals(openHeatStep(cfg, snap(true, 30000, T / 1000 - 25 * 3600), {}, T).events.length, 0);
});

Deno.test("compose: egy esemény címe", () => {
  const m = compose([{ key: "k", kind: "fired", title: "F27: ablak nyitva fűtés közben", short: "x", text: "t", send: true }]);
  assertEquals(m.title, "F27: ablak nyitva fűtés közben");
  assertEquals(m.priority, "high");
});
Deno.test("utolsó értékváltás: beragadt Tuya-idő mellett is friss (13-as hőmérő, 2026.12.26)", () => {
  const stuck = Math.floor(T / 1000) - 3 * 86400;
  const row = (h: number, chg?: number) => ({ pink: "13", online: true, ts: iso(-60), status: { va_temperature: 20, humidity_value: h, _upd: stuck, ...(chg ? { _chg: chg } : {}) } });
  assert(chgOf(row(35) as any, { va_temperature: 20, humidity_value: 36, _upd: stuck }, T) === Math.floor(T / 1000));
  assert(chgOf(row(35, 777) as any, { va_temperature: 20, humidity_value: 35, _upd: stuck }, T) === 777);
  assert(chgOf(row(35) as any, { va_temperature: 20, humidity_value: 35, _upd: stuck }, T) === null);
  const back = chgFromRows([{ ...row(35), ts: iso(-60) }, { ...row(35), ts: iso(-120) }, { ...row(36), ts: iso(-180) }]);
  assert(back === Math.floor(Date.parse(iso(-120)) / 1000));
  assert(chgFromRows([row(35), row(35)]) === 0);
  assert(lastReport({ ts: iso(0), status: { _upd: stuck, _chg: back } } as any) === back * 1000);
  assert(lastReport({ ts: iso(0), status: { _upd: stuck, _chg: 0 } } as any) === stuck * 1000);   // valóban néma eszköz: marad réginek
});

Deno.test("measChg: az elem szintje nem számít mérésnek (beragadt hőmérő)", () => {
  const r = (t: number, bat: string, mch?: number, m = 0) => ({ pink: "T1", ts: iso(m), online: true, status: { va_temperature: t, va_humidity: 33, battery_state: bat, ...(mch ? { _mch: mch } : {}) } });
  assert(measChg(r(226, "middle", 777) as any, r(226, "low").status, T) === 777);
  assert(measChg(r(226, "low", 777) as any, r(227, "low").status, T) === Math.floor(T / 1000));
  assert(measChg(r(226, "low") as any, r(226, "low").status, T) === null);
  assert(measChg(undefined, r(226, "low").status, T) === null);
  assert(measChg(r(226, "low", 777) as any, {}, T) === 777);                                    // csonka állapot: marad
  assert(measChg({ pink: "T1", ts: iso(0), status: { _mch: 777 } } as any, r(226, "low").status, T) === 777);
  assert(measChg({ pink: "X", ts: iso(0), status: { switch: true } } as any, { switch: false }, T) === null);
  assert(measFromRows([r(226, "low", 0, -60), r(226, "middle", 0, -120), r(220, "middle", 0, -180)] as any) === Math.floor(Date.parse(iso(-120)) / 1000));
  assert(measFromRows([r(226, "low", 0, -60), r(226, "low", 0, -120)] as any) === Math.floor(Date.parse(iso(-120)) / 1000));
});
