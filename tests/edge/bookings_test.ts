// COLLECT_TEST=1 deno test --allow-env --allow-read tests/edge/bookings_test.ts
// A Supabase-függvény naptárfeldolgozása bitre ugyanazt adja, mint az f27/bookings.py
// (az elvárt sorokat a Python rows_from állította elő ugyanebből a mintából).
import { assertEquals } from "jsr:@std/assert@1";
import { bookingRows } from "../../supabase/functions/collect/index.ts";

Deno.test("iCal -> bookings sorok: azonos a Python-változattal", async () => {
  const text = await Deno.readTextFile(new URL("./fixtures/sample.ics", import.meta.url));
  const expect = JSON.parse(await Deno.readTextFile(new URL("./fixtures/sample_expect.json", import.meta.url)));
  const now = Date.parse("2026-11-30T17:00:00Z");
  for (const src of ["airbnb", "booking"]) {
    const rows = (await bookingRows(src, text, now)).map((r: any) => [r.id, r.kind, r.start_date, r.end_date, r.seen_at]).sort();
    assertEquals(rows, expect[src].sort(), src);
  }
});
