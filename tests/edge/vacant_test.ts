// Üres lakás a riasztásokhoz (vacantNow, 2026.12.13): az f27/bookings.py vacant megfelelője.
import { assertEquals } from "jsr:@std/assert@1";
import { vacantNow } from "../../supabase/functions/collect/index.ts";

const now = Date.parse("2026-12-13T19:00:00Z");            // 20:00 Budapest
const fresh = [{ source: "airbnb", synced_at: "2026-12-13T18:30:00Z" }, { source: "booking", synced_at: "2026-12-13T18:40:00Z" }];

Deno.test("vacantNow: friss naptár, érkezés 5 nap múlva = üres", () => {
  assertEquals(vacantNow([{ start_date: "2026-12-18", end_date: "2026-12-20" }], fresh, now), true);
});
Deno.test("vacantNow: régi naptár = nem üres (védőszabály)", () => {
  assertEquals(vacantNow([], [fresh[0], { source: "booking", synced_at: "2026-12-13T10:00:00Z" }], now), false);
});
Deno.test("vacantNow: ma éjjel foglalt, vagy holnap 15:00-kor érkezik = nem üres", () => {
  assertEquals(vacantNow([{ start_date: "2026-12-13", end_date: "2026-12-15" }], fresh, now), false);
  assertEquals(vacantNow([{ start_date: "2026-12-14", end_date: "2026-12-15" }], fresh, now), false);
});
Deno.test("vacantNow: távozás napján 11 előtt még nem üres", () => {
  const morning = Date.parse("2026-12-13T08:00:00Z");      // 09:00 Budapest
  const sync = [{ source: "airbnb", synced_at: "2026-12-13T07:30:00Z" }, { source: "booking", synced_at: "2026-12-13T07:40:00Z" }];
  assertEquals(vacantNow([{ start_date: "2026-12-11", end_date: "2026-12-13" }], sync, morning), false);
  assertEquals(vacantNow([{ start_date: "2026-12-11", end_date: "2026-12-13" }], sync, morning + 3 * 3600000), false); // a szinkron már régi
});
