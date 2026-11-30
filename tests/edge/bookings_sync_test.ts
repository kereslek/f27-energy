// COLLECT_TEST=1 deno test --allow-env --allow-read tests/edge/bookings_sync_test.ts
// Naptárszinkron kímélete: 30 percen belül nem kér újra; 429-re 6 órát vár; üres naptár nem töröl; 304-nél csak frissít.
import { assert, assertEquals } from "jsr:@std/assert@1";

Deno.test("syncBookings: ritkítás, hátralépés, törlési védelem, ETag", async () => {
  for (const [k, v] of Object.entries({ SUPABASE_URL: "https://sb.test", SITE_SECRET: "sk", COLLECT_TEST: "1",
    AIRBNB_ICAL_URL: "https://cal.test/airbnb.ics", BOOKING_ICAL_URL: "https://cal.test/booking.ics" })) Deno.env.set(k, v);
  const ics = await Deno.readTextFile(new URL("./fixtures/sample.ics", import.meta.url));
  const db: Record<string, any[]> = { bookings: [{ id: "future-old", source: "booking", kind: "reservation", start_date: "2027-01-01", end_date: "2027-01-03" }], edge_state: [] };
  const calls: string[] = [];
  let mode: Record<string, number> = { airbnb: 200, booking: 200 };
  let body: Record<string, string> = { airbnb: ics, booking: ics };
  (globalThis as any).fetch = async (u: string, init: any = {}) => {
    const url = new URL(u), m = init.method || "GET";
    if (url.host === "cal.test") {
      const src = url.pathname.includes("airbnb") ? "airbnb" : "booking";
      calls.push(src + (init.headers?.["If-None-Match"] ? ":etag" : ""));
      const st = mode[src];
      return new Response(st === 200 ? body[src] : null, { status: st, headers: st === 200 ? { etag: `"v-${src}"` } : {} });
    }
    const table = url.pathname.replace("/rest/v1/", "");
    if (m === "GET") {
      if (table === "edge_state") return new Response(JSON.stringify(db.edge_state.filter((r) => `eq.${r.key}` === url.searchParams.get("key"))));
      const src = (url.searchParams.get("source") || "").replace("eq.", "");
      return new Response(JSON.stringify(db.bookings.filter((r) => r.source === src)));
    }
    if (m === "POST") {
      const rows = JSON.parse(init.body);
      const key = table.startsWith("edge_state") ? "key" : "id", t = table.split("?")[0];
      for (const r of rows) { db[t] = db[t].filter((x) => x[key] !== r[key]); db[t].push(r); }
    } else if (m === "DELETE") {
      const ids = (url.searchParams.get("id") || "").replace(/^in\.\(|\)$/g, "").split(",");
      db.bookings = db.bookings.filter((r) => !ids.includes(r.id));
    } else if (m === "PATCH") calls.push("patch");
    return new Response("", { status: 201 });
  };
  const { syncBookings } = await import("../../supabase/functions/collect/index.ts");
  const T = Date.parse("2026-11-30T17:00:00Z");
  let s = await syncBookings(T);
  assertEquals(s.book_sources, 2);
  assertEquals(s.book_deleted, 1);                               // a régi jövőbeli Booking-sor megszűnt
  assert(!db.bookings.some((r) => r.id === "future-old"));
  assertEquals(calls, ["airbnb", "booking"]);
  s = await syncBookings(T + 10 * 60000);                        // 10 perc múlva: nem kér
  assertEquals(s.book_skipped, 1); assertEquals(calls.length, 2);
  mode = { airbnb: 304, booking: 429 };
  s = await syncBookings(T + 31 * 60000);                        // 31 perc: ETag-gel kér; a Booking korlátoz
  assertEquals(s.book_unchanged, 1); assertEquals(s.book_errors, 1);
  assert(calls.includes("airbnb:etag") && calls.includes("patch"));
  const n = calls.filter((c) => c.startsWith("booking")).length;
  mode = { airbnb: 200, booking: 200 };
  s = await syncBookings(T + 62 * 60000);                        // a Booking 6 órán át pihen
  assertEquals(s.book_backoff, 1);
  assertEquals(calls.filter((c) => c.startsWith("booking")).length, n);
  body.airbnb = "BEGIN:VCALENDAR\nEND:VCALENDAR\n";              // üres naptár: nem töröl
  const before = db.bookings.filter((r) => r.source === "airbnb").length;
  s = await syncBookings(T + 93 * 60000);
  assertEquals(db.bookings.filter((r) => r.source === "airbnb").length, before);
  assert(s.book_errors >= 1);
});
