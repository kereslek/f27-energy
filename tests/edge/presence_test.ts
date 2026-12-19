// Jelenlét, őrkutya és a naptár gyökérjavítása (supabase/functions/collect, 2026.12.19).
import { assert, assertEquals } from "jsr:@std/assert@1";
import { keepStart, presenceFrom, stoveLate } from "../../supabase/functions/collect/index.ts";

const now = Date.parse("2026-12-19T09:00:00Z");
const at = (h: number) => new Date(now - h * 3600000).toISOString();
const meta = { X7: { cur_power: { scale: 1 } }, X8: { cur_power: { scale: 1 } } };

Deno.test("jelenlét: ajtó, zuhany, melegvíz, főzés", () => {
  const rows = [
    { pink: "5", ts: at(10.4), status: { doorcontact_state: true } },
    { pink: "4", ts: at(2.0), status: { va_humidity: 60 } },
    { pink: "4", ts: at(1.7), status: { va_humidity: 74 } },
    { pink: "X7", ts: at(1.6), status: { switch: true, cur_power: 18000 } },
    { pink: "X7", ts: at(1.2), status: { switch: true, cur_power: 20 } },
    { pink: "X8", ts: at(0.5), status: { switch: true, cur_power: 12000 } },
  ];
  const p = presenceFrom(rows, meta, now);
  assertEquals(p.state, "bent");
  assertEquals(p.last_kind, "főzés");
  const kinds = p.signals.map((s) => s.kind);
  for (const k of ["bejárati ajtó", "zuhany", "melegvíz", "főzés"]) assert(kinds.includes(k), k);
});
Deno.test("jelenlét: a bojler hőtartása és a hosszú felfűtés nem melegvíz", () => {
  const rows = [
    { pink: "X7", ts: at(5.0), status: { switch: true, cur_power: 18000 } },      // 3 perc hőtartás
    { pink: "X7", ts: at(4.95), status: { switch: true, cur_power: 20 } },
    { pink: "X7", ts: at(4.0), status: { switch: true, cur_power: 18000 } },      // 3 órás felfűtés BE után
    { pink: "X7", ts: at(1.0), status: { switch: true, cur_power: 20 } },
  ];
  const p = presenceFrom(rows, meta, now);
  assertEquals(p.signals.length, 0);
  assertEquals(p.state, "nincs_jel");
});
Deno.test("jelenlét: 12 óránál régebbi jel = nincs jel", () => {
  const p = presenceFrom([{ pink: "5", ts: at(13), status: { doorcontact_state: true } }], meta, now);
  assertEquals(p.state, "nincs_jel");
  assertEquals(p.last_kind, "bejárati ajtó");
});
Deno.test("őrkutya", () => {
  assert(stoveLate(now - 80 * 60000, "dontes", now));
  assert(!stoveLate(now - 40 * 60000, "dontes", now));
  assert(!stoveLate(now - 300 * 60000, "szaraz", now));
  assert(stoveLate(null, "dontes", now));
});
Deno.test("naptár: a megkezdett foglalás érkezése nem csúszik előre", () => {
  const old = [{ start_date: "2026-12-18", end_date: "2026-12-20" }];
  const rows = [{ id: "b", source: "booking", start_date: "2026-12-19", end_date: "2026-12-20" }];
  assertEquals(keepStart(rows, old, "2026-12-19")[0].start_date, "2026-12-18");
  // még meg nem kezdett (módosított) foglalás: az új dátum marad
  assertEquals(keepStart(rows, [{ start_date: "2026-12-20", end_date: "2026-12-20" }], "2026-12-19")[0].start_date, "2026-12-19");
  assertEquals(keepStart([{ ...rows[0], start_date: "2026-12-22", end_date: "2026-12-24" }],
    [{ start_date: "2026-12-21", end_date: "2026-12-24" }], "2026-12-19")[0].start_date, "2026-12-22");
});
