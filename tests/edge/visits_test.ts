// Ki van bent? A naptár dönt, a jel csak felír (026, a tulaj 2026.12.20). Valós minták az ajtónaplóból.
import { assert, assertEquals } from "jsr:@std/assert@1";
import { budAt, guestWindows, visitsFrom } from "../../supabase/functions/collect/index.ts";

const at = (d: string, h: number, m: number) => budAt(d, h, m);
const door = (d: string, h: number, m: number) => ({ kind: "bejárati ajtó", at: at(d, h, m) });
const hhmm = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Budapest", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));

Deno.test("budAt: télen +1, nyáron +2 óra", () => {
  assertEquals(new Date(budAt("2026-12-20", 15)).toISOString(), "2026-12-20T14:00:00.000Z");
  assertEquals(new Date(budAt("2026-07-01", 15)).toISOString(), "2026-07-01T13:00:00.000Z");
});

Deno.test("12.18-20: a reggeli takarító személyzet, az érkezés 22:38, a távozás 09:19", () => {
  const sig = [door("2026-12-18", 7, 20), door("2026-12-18", 7, 34), door("2026-12-18", 22, 38),
    door("2026-12-19", 11, 13), { kind: "zuhany", at: at("2026-12-19", 22, 55) }, door("2026-12-20", 9, 19)];
  const books = [{ source: "booking", kind: "reservation", start_date: "2026-12-18", end_date: "2026-12-20" }];
  const [w] = guestWindows(books, sig);
  assertEquals(new Date(w.arrived!).toISOString(), new Date(at("2026-12-18", 22, 38)).toISOString());
  assertEquals(new Date(w.left!).toISOString(), new Date(at("2026-12-20", 9, 19)).toISOString());
  const { visits } = visitsFrom(sig, books);
  assertEquals(visits.length, 1);
  assertEquals(hhmm(visits[0].start_at), "07:20");
  assertEquals(hhmm(visits[0].end_at), "07:34");
  assertEquals(visits[0].who, "szemelyzet");
});

Deno.test("üres lakás, éjfél utáni magányos ajtójelek: egy látogatás, éjszakai ajtójel", () => {
  const { visits } = visitsFrom([door("2026-12-16", 0, 18), door("2026-12-16", 1, 4)], []);
  assertEquals(visits.length, 1);
  assert(visits[0].tags.includes("éjszakai ajtójel"));
});

Deno.test("vendégcsere 12.11: a takarító (13:01-14:18, szellőztet) külön, az új vendég 15:01", () => {
  const sig = [door("2026-12-11", 9, 49), door("2026-12-11", 13, 1), { kind: "ablaknyitás", at: at("2026-12-11", 13, 7) },
    door("2026-12-11", 14, 18), door("2026-12-11", 15, 1), door("2026-12-11", 16, 32)];
  const books = [{ source: "booking", kind: "reservation", start_date: "2026-12-09", end_date: "2026-12-11" },
    { source: "booking", kind: "reservation", start_date: "2026-12-11", end_date: "2026-12-13" }];
  const { visits, windows } = visitsFrom(sig, books);
  assertEquals(visits.length, 1);
  assertEquals(hhmm(visits[0].start_at), "13:01");
  assertEquals(hhmm(visits[0].end_at), "14:18");
  assert(visits[0].tags.includes("szellőztetés"));
  assertEquals(hhmm(new Date(windows[0].left!).toISOString()), "09:49");
  assertEquals(hhmm(new Date(windows[1].arrived!).toISOString()), "15:01");
});

Deno.test("a takarító több részletben (mosás, szárítás): 90 percnél nagyobb szünet új látogatás", () => {
  const sig = [door("2026-12-14", 9, 7), door("2026-12-14", 10, 11), door("2026-12-14", 10, 52), door("2026-12-14", 15, 30)];
  const { visits } = visitsFrom(sig, []);
  assertEquals(visits.length, 2);
  assertEquals(hhmm(visits[0].end_at), "10:52");
});

import { presenceSignals } from "../../supabase/functions/collect/index.ts";
const hum = (p: string, d: string, h: number, m: number, v: number) =>
  ({ pink: p, ts: new Date(at(d, h, m)).toISOString(), status: p === "12" ? { humidity_value: v } : { va_humidity: v } });

Deno.test("teregetés 12.14: a polc és a kis szoba párája +9-10, a látogatás címkét kap, a jelenlét nem", () => {
  const rows = [hum("12", "2026-12-14", 9, 0, 35), hum("12", "2026-12-14", 10, 0, 44), hum("1", "2026-12-14", 9, 0, 34),
    hum("1", "2026-12-14", 11, 0, 41), { pink: "5", ts: new Date(at("2026-12-14", 9, 7)).toISOString(), status: { doorcontact_state: true } }];
  const sig = presenceSignals(rows as any, {}, at("2026-12-14", 12, 0));
  assert(sig.some((x) => x.kind === "teregetés"));
  const { visits } = visitsFrom(sig, []);
  assertEquals(visits.length, 1);
  assert(visits[0].tags.includes("mosás, teregetés"));
});

Deno.test("a távozás ajtaja egyben a takarító: utána teregetés -> látogatás a távozástól", () => {
  const sig = [door("2026-12-20", 9, 19), { kind: "teregetés", at: at("2026-12-20", 11, 0) }];
  const books = [{ source: "booking", kind: "reservation", start_date: "2026-12-18", end_date: "2026-12-20" }];
  const { visits, windows } = visitsFrom(sig, books);
  assertEquals(hhmm(new Date(windows[0].left!).toISOString()), "09:19");
  assertEquals(visits.length, 1);
  assertEquals(hhmm(visits[0].start_at), "09:19");
  assert(visits[0].tags.includes("mosás, teregetés"));
});

Deno.test("teregetés ajtójel nélkül is látogatás (az érzékelő kihagyhat)", () => {
  const { visits } = visitsFrom([{ kind: "teregetés", at: at("2026-12-21", 10, 0) }, { kind: "teregetés", at: at("2026-12-21", 10, 30) }], []);
  assertEquals(visits.length, 1);
  assert(visits[0].tags.includes("ajtójel nélkül"));
});
