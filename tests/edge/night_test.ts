// Az O2B éjszakai mód döntései (supabase/functions/control/night.ts).
import { assert, assertEquals } from "jsr:@std/assert@1";
import { morningWeekend, nightOf, offPlan, sceneGap, shouldSleep, shouldWake, type NightCfg } from "../../supabase/functions/control/night.ts";

const C: NightCfg = { mode: "eles", quiet_min: 70, start_min: 0, end_min: 300, boiler_on_min: 330 };
const M = 60000, NOW = Date.parse("2026-12-20T00:30:00Z");

Deno.test("az éj napja és a reggel", () => {
  assertEquals(nightOf("2026-12-20", 30), "2026-12-19");
  assertEquals(nightOf("2026-12-19", 1390), "2026-12-19");
  assert(morningWeekend("2026-12-19"));            // szombat este: vasárnap reggel
  assert(!morningWeekend("2026-12-21"));           // hétfő este: kedd reggel
});
Deno.test("lekapcsolás: csend kell, éjfél után, egyszer", () => {
  assert(shouldSleep(C, null, 30, NOW, NOW - 75 * M, null).ok);
  assert(!shouldSleep(C, null, 30, NOW, NOW - 40 * M, null).ok);               // 40 perce mozgás
  assert(!shouldSleep(C, null, 30, NOW, NOW - 90 * M, NOW - 20 * M).ok);      // kézzel kapcsoltak
  assert(!shouldSleep(C, null, 1400, NOW, NOW - 90 * M, null).ok);            // még nincs éjfél
  assert(!shouldSleep(C, null, 310, NOW, NOW - 90 * M, null).ok);             // 05:10 után már nem
  assert(!shouldSleep(C, { night: "x", off_at: "y" }, 30, NOW, NOW - 90 * M, null).ok);   // ma már lefutott
  assert(!shouldSleep({ ...C, mode: "ki" }, null, 30, NOW, NOW - 90 * M, null).ok);
});
Deno.test("mit kapcsol: lámpák, a végén a bojler", () => {
  assertEquals(offPlan(["C1", "C3", "C2"]), ["C3", "C2", "C1"]);
  assertEquals(offPlan(["C4"]), ["C4"]);
  assertEquals(offPlan([]), []);
});
Deno.test("reggel a bojler vissza, csak ha mi kapcsoltuk le", () => {
  const log = { night: "2026-12-19", off_at: "x", boiler_off: true, on_at: null };
  assert(shouldWake(C, log, 331, 330));
  assert(!shouldWake(C, log, 320, 330));
  assert(!shouldWake(C, { ...log, on_at: "y" }, 331, 330));
  assert(!shouldWake(C, { ...log, boiler_off: false }, 331, 330));
  assert(!shouldWake({ ...C, mode: "szaraz" }, log, 331, 330));
});

Deno.test("jelenet-ütem: lámpáról lámpára 2 mp, a bojler körül és alapból 3 mp", () => {
  const C = ["C1"];
  assertEquals(sceneGap(null, "C3", 2, C), 3);          // az első kapcsolás: az előző (bármi) óta 3 mp
  assertEquals(sceneGap("C3", "C2", 2, C), 2);
  assertEquals(sceneGap("C3", "C2", undefined, C), 3);  // régi jelenetek: változatlanul 3 mp
  assertEquals(sceneGap("C3", "C2", 1, C), 3);          // 2 mp-nél rövidebbet nem kérhet
  assertEquals(sceneGap("C2", "C1", 2, C), 3);          // a bojler előtt
  assertEquals(sceneGap("C1", "C2", 2, C), 3);          // a bojler után
  assertEquals(sceneGap("C2", "C2", 2, C), 3);          // ugyanaz az eszköz kétszer
});
