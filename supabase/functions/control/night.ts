// O2B éjszakai mód: a tiszta döntés (tesztelhető, tests/edge/night_test.ts). A végrehajtás a control/index.ts-ben.
//
// A tulaj szabálya (2026.12.19): éjfél után, ha a lépcső tetején lévő mozgásérzékelő legalább 70 perce nem jelzett
// (és senki nem kapcsolt kézzel), mindenki alszik: minden égő lámpa KI és a bojler KI. A tartályban maradó meleg víz
// éjjel és kora reggel elég (egy hajmosásra 06:30 körül is); a bojler reggel magától vissza BE, a tanult kelés előtt
// 60 perccel (05:00-06:30), amíg kevés az adat, 05:30-kor.

export type NightCfg = { mode: string; quiet_min: number; start_min: number; end_min: number; boiler_on_min: number };
export type NightLog = { night: string; off_at?: string | null; boiler_off?: boolean; on_at?: string | null } | null;

const M = 60000;

/** Melyik estéhez tartozik a pillanat: déli 12 előtt az előző naphoz. */
export function nightOf(date: string, min: number): string {
  if (min >= 720) return date;
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** A reggel (a bekapcsolás napja) hétvége-e: a ISO hét napja 6 vagy 7. */
export function morningWeekend(night: string): boolean {
  const d = new Date(night + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + 1);
  const wd = d.getUTCDay();
  return wd === 0 || wd === 6;
}

/** Lekapcsolhat-e most: az ablakban vagyunk, ma éjjel még nem kapcsolt, és csend van elég ideje. */
export function shouldSleep(c: NightCfg, log: NightLog, min: number, now: number, lastMotion: number | null,
  lastUser: number | null): { ok: boolean; why: string } {
  if (c.mode === "ki") return { ok: false, why: "ki van kapcsolva" };
  if (log?.off_at) return { ok: false, why: "ma éjjel már lefutott" };
  if (min < c.start_min || min >= c.end_min) return { ok: false, why: "nem az éjszakai ablak" };
  const quiet = c.quiet_min * M;
  if (lastMotion != null && now - lastMotion < quiet) return { ok: false, why: `mozgás ${Math.round((now - lastMotion) / M)} perce` };
  if (lastUser != null && now - lastUser < quiet) return { ok: false, why: `kézi kapcsolás ${Math.round((now - lastUser) / M)} perce` };
  return { ok: true, why: `csend: ${lastMotion == null ? "nincs mozgás az adatban" : Math.round((now - lastMotion) / M) + " perce nincs mozgás"}` };
}

/** Mit kapcsoljon le: előbb a lámpák (a sorrend a konfig szerint), a végén a bojler. */
export function offPlan(onNow: string[], boiler = "C1"): string[] {
  const lights = onNow.filter((p) => p !== boiler);
  return onNow.includes(boiler) ? [...lights, boiler] : lights;
}

/** Kell-e most visszakapcsolni a bojlert: ma éjjel mi kapcsoltuk le, még nem kapcsoltuk vissza, és elérkezett az idő. */
export function shouldWake(c: NightCfg, log: NightLog, min: number, onMin: number): boolean {
  if (c.mode !== "eles" || !log?.boiler_off || log.on_at) return false;
  return min >= onMin && min < 720;
}

/** Mennyit várjon a jelenet ezen kapcsolás előtt (mp). Alapból 3. 2 mp csak akkor, ha a kérés 2-t kér (Lefekvés,
 *  Ébredés, Elmegyek; a tulaj, 2026.12.20), és az előző és a mostani kapcsolás is lámpa, és nem ugyanaz az eszköz.
 *  A bojler (és minden megerősítést kérő eszköz) előtt és után marad a 3 mp (CLAUDE.md 9. fejezet). */
export function sceneGap(prev: string | null, cur: string, asked: unknown, confirm: string[]): number {
  if (Number(asked) !== 2 || prev == null || prev === cur) return 3;
  return confirm.includes(prev) || confirm.includes(cur) ? 3 : 2;
}

export type Rule = { pink: string; action: string; days: number; last_fired?: string | null; until?: string | null };

/** Ünnepi díszek: ha a ház üres (Elmegyek, ismert hazaérkezéssel), nem gyulladnak ki maguktól. */
export const DECOR = ["C6", "C7", "C8"];

/** Esedékes-e a szabály most: jó nap, ma még nem futott, nem járt le (until: az utolsó nap), a cél perc és 15 perc
 *  türelem között. target: a nap perce. away: az Elmegyek szerint még üres a ház. */
export function ruleDue(r: Rule, l: { date: string; min: number; bit: number }, target: number, away: boolean): boolean {
  if (!(r.days & l.bit) || r.last_fired === l.date) return false;
  if (r.until && l.date > r.until) return false;
  if (l.min < target || l.min - target > 15) return false;
  return !(away && r.action === "on" && DECOR.includes(r.pink));
}
