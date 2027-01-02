// "stove": a kályha-szabályzó a Supabase-ben (a tulaj kérése, 2026.12.19: ne függjön a munkamenettől).
//
// Az f27/stove_ctl.py egy az egyben átírva (a döntés: decide; a tesztek: tests/edge/stove_test.ts, a Python
// tesztjeivel azonos esetek). pg_cron félóránként hívja (x-cron-key fejléccel). Egy kör = egy döntés,
// legfeljebb EGY kapcsolási művelet, a 9. fejezet szabályaival:
//   * BE csak a Switch 1 (1 kW); a 2. és a 3. fokozatot SOHA nem kapcsolja be (a "be2" csak a tulaj kérésére,
//     külön hívással, a telepítő workflow-ból);
//   * KI: a BE álló fokozatokat egyenként (3, 2, 1), 3,5 mp-re;
//   * kímélés: KI után 3, BE után 4 óra, 24 órán belül legfeljebb 8 művelet; a vendég kézi kapcsolását tiszteli;
//   * célsáv (2026.12.26): nappal 21-21,5, éjjel 20-20,5 °C, a vendég gesztusai szerint -1 és +1,5 °C között (prefOf);
//   * szobaablak 15 perce nyitva: a kályha KI, bárki kapcsolta be; becsukás után 15 perccel újra dönt;
//   * kemény határok (2026.12.19): a vendég kézzel legfeljebb 23 °C-ig fűthet, a rendszer magától 22,5-ig (melegebbet kérő vendégnél a célsáv teteje + 0,3-ig),
//     és amíg vendég van bent, a nagy szoba nem mehet 20 °C alá; előre, a 6 órás előrejelzés szerint (forecast).
// Mód (edge_state "stove_mode"): "ki" = nem fut, "szaraz" = csak dönt és naplóz, "dontes" = kapcsol is.
// Állapot: edge_state "stove"; napló: stove_log tábla (csak titkos kulccsal). Kapcsolásról és hibáról push (ntfy).
// Titkok (a projektben már megvannak a "collect" miatt): TUYA_*, SITE_SECRET, NTFY_*, SITE_TAG; saját: STOVE_CRON_KEY.

const env = (k: string, d = "") => (globalThis as any).Deno?.env.get(k) ?? d;
const SB_URL = env("SUPABASE_URL");
const SB_KEY = env("SITE_SECRET") || env("SUPABASE_SERVICE_ROLE_KEY");
const TUYA_ID = env("TUYA_ACCESS_ID");
const TUYA_SECRET = env("TUYA_ACCESS_SECRET");
const TUYA_EP = (env("TUYA_ENDPOINT") || "https://openapi.tuyaeu.com").replace(/\/$/, "");
const CRON_KEY = env("STOVE_CRON_KEY");
const TAG = env("SITE_TAG") || "F27";

// ---- állandók (az f27/stove_ctl.py-val azonosak) ------------------------------------------------------
const H = 3600000;
export const GAP_MS = 3500;
const CHECKOUT_H = 10, CHECKIN_H = 15;
export const PREHEAT_H = 12;
const ARRIVAL_BAND: [number, number] = [20.5, 21.5];
const EMPTY_FLOOR_C = 19.0;
const MIN_OFF_H = 1.5, MIN_ON_H = 4.0;
const MAX_ACTIONS_24H = 8;
const OVERRIDE_H = 4.0, STAGE3_H = 3.0;
// Melegebbet kérő vendégnél (legalább +1 °C) az 1-es fokozat 7 és 23 óra között végig megy, hogy ne találja kikapcsolva
// a kályhát (a tulaj, 2026.12.28). Kivétel: 23 °C-os plafon, nyitott szobaablak, saját kikapcsolása, levezetés.
export const DAY_ON_PREF = 1.0, DAY_ON_FROM = 7, DAY_ON_TO = 23;
const WINDOWS = ["7", "8", "9", "10"];
export const ROOM_WINDOWS = ["8", "9", "10"];   // a konyhaablak (7) nem számít (a tulaj, 2026.12.26)
export const CHECK_GAP_H = 0.5;                 // félóránként fut
const PAUSE_HOURS = [22, 23, 0], PAUSE_RESUME_H = 2.5, PAUSE_T3 = 29.0, PAUSE_MIN_C = 20.5, PAUSE_NO_BELOW = -5.0;
const CHARGED_T3 = 31.0, FROST_C = 16.0;
const GAS_RISE = 0.8, GAS_GAP_RISE = 0.6, GAS_GAP_OVER = 1.0, GAS_SUN_W = 150.0, GAS_HOLD_H = 12.0;
const POWERED = new Set(["12"]);                // hálózati tápú hőmérő (config/devices.json "powered")
const SYNC_FRESH_MS = 3 * H;
// Határok a nagy szobára (a tulaj, 2026.12.19). Előre döntünk: a várható csúcs (késés, tárolt hő, időjárás,
// napsütés) számít, és a határ minden kímélő várakozást felülír.
//  * vendég kézi fűtése: legfeljebb 23 °C (plafon; 2026.12.26-ig 23,5); aki melegebbet akar, a gázkonvektort tekerje feljebb;
//  * a rendszer saját fűtése: legfeljebb 22,5 °C (felső határ);
//  * amíg vendég van bent: legalább 20 °C (alsó határ, előre: ha a következő ~3 órában alá menne, BE).
export const CAP_C = 23.0;
export const CAP_HARD_C = 23.5;                 // ide-oda védelem alatt is: ennél melegebben azonnal KI
export const OWN_MAX_C = 22.5;
/** A rendszer saját felső határa: 22,5 °C, melegebbet kérő vendégnél a nappali célsáv teteje + 0,3 (2026.12.28: +1-nél a
 *  sáv teteje és a határ egybeesett, ezért túl korán vettünk vissza), de legfeljebb a 23 °C-os plafon. */
export const ownMax = (pref = 0, ms = 0) => Math.min(capC(ms, pref), Math.max(OWN_MAX_C, 21.8 + pref + (warmStay(ms, pref) ? 0.5 : 0)));
export const LOW_C = 20.0;
/** A tulaj kérései (kézi módok) nem fogyasztják a termosztát napi 8 kapcsolását, a 12-es korlátba beleszámítanak (2026.12.26). */
export const OWNER_MODES = ["be2", "le1", "le2", "ures"];
export const autoCount = (modes: (string | null | undefined)[]) => modes.filter((m) => !OWNER_MODES.includes(m || "")).length;
const HARD_MAX_24H = 12;                        // a határok miatti kapcsolással együtt legfeljebb ennyi / 24 óra
const CAP_REARM_H = 1.0;                        // ha a vendég a plafon után újra bekapcsolja: 1 órát vár
const CAP_LAG_H = 4.0, CAP_TRANSIT_H = 1.5;     // a kályha hője 3-5 óra alatt ér a nagy szobába
export const CAP_TAG = "23 °C-os plafon";
export const HI_TAG = "saját felső határ";
export const LO_TAG = "20 °C-os alsó határ";
// Nyitott szobaablak (a tulaj, 2026.12.26: ne fűtsön egyszerre és szellőztessen)
export const WIN_TAG = "nyitott ablak";
export const WIN_OPEN_H = 0.25, WIN_BACK_H = 0.25;   // 15 perc nyitva: KI; 15 perccel a becsukás után dönt újra
export const WIN_MAX_OFFS = 2;                       // egy szellőztetés alatt legfeljebb kétszer kapcsoljuk le
const WIN_LONG_H = 2;                                // ennyi nyitott ablak után push (beragadt érzékelő is lehet)
// A vendég gesztusai: foglalásonként 0-ról indul az eltolás, jelenként fél fok, -1 és +1,5 °C között (a tulaj, 2026.12.28)
export const PREF_STEP = 0.5, PREF_MAX = 1.5, PREF_MIN = -1.0, PREF_GAP_H = 3, PREF_GAP_UP_H = 2, PREF_WARM_C = 22.5, PREF_BOOST_H = 12, MINE_H = 2;
export const AIRED_MIN = 5;   // ennyi percnél rövidebb ablaknyitás nem szellőztetés (a tulaj, 2026.12.27)

// Szellőztetés mint gyenge „melegem van” jel (a tulaj, 2026.12.28): a nagy szoba ablaka legalább 15 percig, legalább 22 °C-nál
export const AIR_MIN = 15, AIR_WARM_C = 22.0, AIR_PAIR_H = 24;
export const LOW_PUSH_H = 2;  // ennyi ideje a célsáv alatt az 1-es fokozattal: push a tulajnak a 2-esről

// ---- budapesti idő --------------------------------------------------------------------------------------
const FMT = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Budapest", year: "numeric", month: "2-digit",
  day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
export function bp(ms: number) {
  const p: Record<string, string> = {};
  for (const x of FMT.formatToParts(new Date(ms))) p[x.type] = x.value;
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, s: +p.second };
}
const pad = (n: number) => String(n).padStart(2, "0");
function offsetMs(ms: number) {
  const p = bp(ms);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
}
/** A budapesti "YYYY-MM-DD hh:00" pillanata (ms). */
export function bpAt(day: string, hour: number, minute = 0): number {
  const [y, m, d] = day.split("-").map(Number);
  const naive = Date.UTC(y, m - 1, d, hour, minute);
  let t = naive - offsetMs(naive);
  t = naive - offsetMs(t);
  return t;
}
export const bpDate = (ms: number) => { const p = bp(ms); return `${p.y}-${pad(p.m)}-${pad(p.d)}`; };
const bpHM = (ms: number) => { const p = bp(ms); return `${pad(p.h)}:${pad(p.mi)}`; };
const f1 = (x: number) => x.toFixed(1);

// ---- tiszta segédek (tesztelhetők) ----------------------------------------------------------------------
/** A 12.29-01.05-ös vendégnek szóló emelés (a tulaj, 2027.01.02., magától lejár): legalább +1-et kérő vendégnél a sáv
 *  éjjel-nappal fél fokkal feljebb (+1,5-nél nappal 23-23,5, éjjel 22-22,5 °C), és a plafon 23 helyett 23,5 °C. */
export const WARM_STAY = { from: Date.parse("2027-01-02T07:00:00Z"), to: Date.parse("2027-01-05T09:00:00Z") };
export function warmStay(ms: number, pref = 0) { return pref >= 1 && WARM_STAY.from <= ms && ms < WARM_STAY.to; }
/** A vendég kézi fűtésének plafonja az adott időpontban. */
export function capC(ms: number, pref = 0) { return CAP_C + (warmStay(ms, pref) ? 0.5 : 0); }
/** Célsáv az adott időpontra (a tulaj, 2026.12.26): nappal 21-21,5, éjjel (22-06) 20-20,5 °C, a vendég eltolásával
 *  (-1 és +1,5 °C között; a legmelegebb sáv nappal 22,5-23, éjjel 21,5-22 °C). */
export function band(ms: number, pref = 0): [number, number] {
  const h = bp(ms).h, night = h >= 22 || h < 6, up = warmStay(ms, pref);
  const lo = clamp((night ? 20.0 : 21.0) + (up ? 0.5 : 0) + pref, 20.0, up ? 23.0 : 22.5);
  return [lo, lo + 0.5];
}
/** Az érkezés napján 14:30 előtt még a takarító vagy a későn induló előző vendég kapcsol: abból az új vendégre nem tanulunk. */
export const beforeGuest = (stay: Stay, now: number) => stay.arrival != null && now < stay.arrival - 0.5 * H;
/** kind = "on" / "off": kézi kapcsolás, "air": szellőztetés a nagy szobában (min = perc, skip = miért nem számít).
 *  press = a kapcsolás ideje kb. 5 percre; left = a kikapcsolás körül nyílt a bejárati ajtó (elmentek).
 *  Egy kézi kapcsolás: pre = még az új vendég érkezése előtt (beforeGuest); win = szellőztetés közben vagy utána 1 órán belül (airedMin >= AIRED_MIN); timer = a tulaj időzítője vette le előtte a 3-ast. */
export type Gest = { at: number; kind: string; stage: number; from: number; t2: number | null; win?: boolean; timer?: boolean; pre?: boolean;
  press?: number; left?: boolean; own?: boolean; min?: number; skip?: string };
/** Kézi kapcsolás-e: az utoljára LÁTOTT álláshoz mérve (nem a saját utolsó beállításunkhoz: ha a vendég odakapcsol
    vissza, az is gesztus; 2026.12.28). A kiinduló fokozatot adja, vagy null-t. `seen` nélkül (régi állapot) a régi szabály. */
export function manualFrom(stage: number, mine: number | null, seen: number | null, ov: number | null): number | null {
  if (mine == null) return null;
  if (seen != null) return stage !== seen ? seen : null;
  return stage !== mine && ov !== stage ? mine : null;
}
/** A gesztusokból a célsáv eltolása. Nem számít: a tulaj saját kapcsolása (own: „Én voltam” a dashboard kérdésére; mine: a régi gomb időpontjai),
 *  a szellőztetés közbeni kapcsolás, az időzítő utáni visszakapcsolás, a már meleg (22,5 °C) szoba feltekerése,
 *  a saját feltekerés visszavétele 1-2-es fokozatra, és ugyanaz a jel felfelé 2, lefelé 3 órán belül. */
export function prefOf(gs: Gest[], mine: number[] = []): { off: number; why: string[] } {
  let off = 0, up = -Infinity, dn = -Infinity, boost = -Infinity, air = -Infinity;
  const why: string[] = [];
  for (const g of gs) {
    let w: string;
    if (g.kind === "air") {
      // egy szellőztetés csak a legfelső lépcsőt zárja ki 24 óráig; a második (3 óránál később, 24 órán belül) fél fokkal le
      if (g.pre || g.skip) { why.push(g.pre ? "érkezés előtt" : g.skip as string); continue; }
      if (g.at - air >= PREF_GAP_H * H && g.at - air <= AIR_PAIR_H * H && g.at - dn >= PREF_GAP_H * H) { off -= PREF_STEP; dn = g.at; w = "-"; }
      else w = "szellőztetés";
      air = g.at;
      off = clamp(off, PREF_MIN, PREF_MAX);
      why.push(w);
      continue;
    }
    if (g.own || mine.some((m) => Math.abs(m - g.at) <= MINE_H * H)) { why.push("tulaj"); continue; }
    if (g.pre) { why.push("érkezés előtt"); continue; }
    if (g.kind === "on") {
      if (g.win) w = "ablak";
      else if (g.timer) w = "időzítő";
      else if (g.t2 != null && g.t2 >= PREF_WARM_C) w = "már meleg";
      else if (g.at - up < PREF_GAP_UP_H * H) w = "2 órán belül";
      else if (off >= 1 && g.at - air < AIR_PAIR_H * H) w = "szellőztetés után";
      else { off += PREF_STEP; up = g.at; w = "+"; }
      boost = g.at;
    } else if (g.stage === 0 && g.left) w = "elmentek";
    else if (g.win && !(g.stage === 0 && g.at - air < PREF_GAP_H * H)) w = "ablak";     // meleg szobában szellőztet és ki is kapcsol: egy jel
    else if (g.stage >= 1 && g.at - boost < PREF_BOOST_H * H) w = "visszavétel";
    else if (g.t2 != null && g.t2 < LOW_C) w = "hideg van";
    else if (g.at - dn < PREF_GAP_H * H) w = "3 órán belül";
    else { off -= PREF_STEP; dn = g.at; w = "-"; }
    off = clamp(off, PREF_MIN, PREF_MAX);
    why.push(w);
  }
  return { off, why };
}
/** A vendég utolsó „fázom” jele (feltekerés), ha azóta nem kapcsolta ki teljesen: 4 óráig legalább az 1-es marad. */
export function warmAt(gs: Gest[], mine: number[] = []): number | null {
  let at: number | null = null;
  for (const g of gs) {
    if (g.kind === "air" || g.pre || g.own || mine.some((m) => Math.abs(m - g.at) <= MINE_H * H)) continue;
    if (g.kind === "on") at = g.at;
    else if (g.stage === 0) at = null;
  }
  return at;
}
/** A nagy szoba ablakainak (9, 10) összevont szellőztetései: 15 percnél rövidebb szünet nem választja szét őket. */
export function airings(rows: { pink: string; t: number; open: boolean | null }[], now: number): { at: number; end: number; min: number }[] {
  const iv: [number, number][] = [];
  for (const p of ["9", "10"]) {
    let o: number | null = null;
    for (const r of rows.filter((x) => x.pink === p && x.open != null && x.t <= now + 60000).sort((x, y) => x.t - y.t)) {
      if (r.open) o = o ?? r.t;
      else if (o != null) { iv.push([o, r.t]); o = null; }
    }
    if (o != null) iv.push([o, now]);
  }
  iv.sort((x, y) => x[0] - y[0]);
  const out: { at: number; end: number; min: number }[] = [];
  let to = -Infinity;                                       // eddig számoltuk össze (a két ablak közös ideje csak egyszer)
  for (const [o, c] of iv) {
    const l = out[out.length - 1];
    const add = Math.max(0, c - Math.max(o, to)) / 60000;
    if (l && o - l.end < 15 * 60000) { l.end = Math.max(l.end, c); l.min += add; }
    else out.push({ at: o, end: c, min: add });
    to = Math.max(to, c);
  }
  return out.filter((x) => x.min >= AIR_MIN);
}
/** Takarítóidő-e (a tulaj, 2026.12.28): a kijelentkezés napján 10-16 óra, az érkezés napján 16 óráig, ha előző éjjel nem volt
 *  vendég, és minden vendég nélküli nap. */
export function staffTime(rows: { start_date: string; end_date: string }[], at: number): boolean {
  const d = bpDate(at), h = bp(at).h;
  if (rows.some((r) => r.start_date < d && r.end_date > d)) return false;
  if (rows.some((r) => r.end_date === d) && h < 16) return h >= 10;
  return rows.some((r) => r.start_date === d) ? h < 16 : true;
}
/** Legalább LOW_PUSH_H órája a célsáv alatt van-e a szoba, miközben végig az 1-es fokozat ment. */
export function lowOnOne(rows: { t: number; stage: number | null; t2: number | null; band: [number, number] | null; win?: boolean }[], now: number): boolean {
  const w = rows.filter((r) => r.t >= now - (LOW_PUSH_H + 0.2) * H && r.t <= now);
  return w.length >= 5 && now - w[0].t >= (LOW_PUSH_H - 0.1) * H &&
    w.every((r) => r.stage === 1 && r.t2 != null && !!r.band && r.t2 < r.band[0] && !r.win);
}
/** A tulaj napi időzítője (Smart Life: „Switch 3: OFF”), budapesti idő szerint. */
export const TIMERS_3: [number, number][] = [[4, 0], [8, 0], [12, 0], [16, 0], [20, 0], [22, 0], [23, 59]];
/** Lejárt-e az időzítő a két időpont között. */
export function timerBetween(from: number, to: number): boolean {
  for (const d of [bpDate(from), bpDate(to)])
    for (const [h, m] of TIMERS_3) {
      const t = bpAt(d, h, m);
      if (t > from - 60000 && t <= to) return true;
    }
  return false;
}
/** Mikor kapcsolja le legközelebb az időzítő a 3. fokozatot. */
export function nextTimer(now: number): number {
  return Math.min(...[bpDate(now), bpDate(now + 24 * H)].flatMap((d) => TIMERS_3.map(([h, m]) => bpAt(d, h, m))).filter((t) => t > now));
}
/** Szobaablakok a naplóból: since = mióta van nyitva (a legrégebbi), closed = az utolsó becsukás. */
export function winState(rows: { pink: string; t: number; open: boolean | null }[], now: number) {
  let since: number | null = null, closed: number | null = null;
  for (const p of ROOM_WINDOWS) {
    let o: number | null = null;
    for (const r of rows.filter((x) => x.pink === p && x.open != null && x.t <= now + 60000).sort((x, y) => x.t - y.t)) {
      if (r.open) o = o ?? r.t;
      else if (o != null) { closed = Math.max(closed ?? 0, r.t); o = null; }
    }
    if (o != null) since = Math.min(since ?? Infinity, o);
  }
  return { since, closed };
}
/** Hány percig szellőztettek egy kézi kapcsolás körül: a kapcsolás pillanatában vagy az előtte lévő 1 órában nyitva
 *  lévő szobaablakok nyitásainak teljes hossza összeadva (egy még tartó nyitás now-ig számít). */
export function airedMin(rows: { pink: string; t: number; open: boolean | null }[], at: number, now: number): number {
  let ms = 0;
  const add = (o: number, c: number) => { if (o <= at && c >= at - H) ms += c - o; };
  for (const p of ROOM_WINDOWS) {
    let o: number | null = null;
    for (const r of rows.filter((x) => x.pink === p && x.open != null && x.t <= now + 60000).sort((x, y) => x.t - y.t)) {
      if (r.open) o = o ?? r.t;
      else if (o != null) { add(o, r.t); o = null; }
    }
    if (o != null) add(o, now);
  }
  return ms / 60000;
}
// Levezetés az utolsó estén (a tulaj, 2027.01.02.): 22 órától KI, amint az előrejelzés szerint kályha nélkül is elég meleg
// marad reggel 7-kor és a 10 órás kijelentkezéskor; melegebbet kérő vendégnél (legalább +1) mindkettő fél fokkal több
export const EVE_FROM_H = 12, EVE_C7 = 21.0, EVE_C10 = 20.5, EVE_BACK = 0.2, EVE_ON_H = 2;
// a kijelentkezés előtti utolsó 3 órában már nem kapcsol BE: a kályha 3-5 óra múlva hat (a tulaj, 2027.01.02.)
export const LAST_ON_H = 3, WIND_LOW = 0.2;
// kijelentkezés után (10:00-tól 24 óráig): ha aki bent maradt, újra bekapcsolja, legfeljebb ennyi óráig megy
export const LEFT_H = 24, LEFT_ON_H = 1;
export const LEFT_TAG = "kijelentkezés után";
export function leadH(tOut: number | null | undefined): number {
  const t = tOut == null ? 3.0 : tOut;
  return Math.max(5.0, Math.min(9.0, 6.0 + 0.25 * t));
}
export type Pt = [number, number];       // [ms, érték]
export function trend(points: Pt[], now: number, hours = 3.0): number | null {
  const pts = points.filter(([t, v]) => now - t <= hours * H && v != null);
  if (pts.length < 2 || pts[pts.length - 1][0] - pts[0][0] < H) return null;
  const xs = pts.map(([t]) => (t - pts[0][0]) / H), ys = pts.map(([, v]) => v);
  const mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
  const den = xs.reduce((a, x) => a + (x - mx) ** 2, 0);
  return den === 0 ? null : xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / den;
}
export function series(hist: Pt[], anchor: number | null, now: number, t2: number | null, hours = 3.0): Pt[] {
  const pts = [...hist].sort((a, b) => a[0] - b[0]);
  const start = now - hours * H;
  if (anchor != null && (!pts.length || pts[0][0] > start)) pts.unshift([start, anchor]);
  if (t2 != null && (!pts.length || now - pts[pts.length - 1][0] > 60000)) pts.push([now, t2]);
  return pts;
}
type Bk = { source?: string; kind?: string; start_date: string; end_date: string };
// seen: mikor láttuk utoljára a naptárban (forrás:távozás). Csak azt a foglalást tartjuk bent, amely az
// érkezése napján vagy utána még a naptárban volt; az érkezés előtt eltűnt (lemondott) nem jön vissza
// (2026.12.25: egy 12.22-én eltűnt 12.24-26-os foglalás 12.25 éjjel "vendégként" visszajött).
export function keepStarted(rows: Bk[], known: Record<string, string>, today: string, seen?: Record<string, string>): Bk[] {
  const have = new Set(rows.map((r) => `${r.source}:${r.end_date}`));
  const out = [...rows];
  for (const [k, start] of Object.entries(known)) {
    const i = k.lastIndexOf(":"), src = k.slice(0, i), end = k.slice(i + 1);
    if (seen && !(seen[k] && seen[k] >= start)) continue;
    if (!have.has(k) && start < today && today <= end) out.push({ source: src, kind: "kept", start_date: start, end_date: end });
  }
  return out;
}
export function mergeStays(rows: Bk[], known: Record<string, string>, seen?: Record<string, string>, today?: string): Bk[] {
  return rows.map((r) => {
    const k = `${r.source}:${r.end_date}`, first = known[k];
    if (seen && today) seen[k] = today;
    // a Booking-export a letöltött éjszakákat elhagyja: ekkor az új érkezés legfeljebb ma. Ha a jövőbe csúszott
    // (a vendég később jön, rövidebb lett a foglalás), az új dátum érvényes, a régi nem tart fűtést
    if (first && first < r.start_date && (!today || r.start_date <= today)) return { ...r, start_date: first };
    known[k] = r.start_date;
    return r;
  });
}
// Naptár szerint vendég van bent, de az érkezés óta GHOST_H órája semmi jel (ajtó, víz, főzés, ablak):
// valószínűleg nincs vendég (lemondás, beragadt naptár). Csak jelez, nem kapcsol.
export const GHOST_H = 12;
export function ghostGuest(stay: { guest_key: string | null }, presT: number | null, now: number): boolean {
  if (!stay.guest_key) return false;
  const start = stay.guest_key.split(":")[1];
  const arr = bpAt(start, CHECKIN_H);
  if (now - arr < GHOST_H * H) return false;
  return presT == null || presT < arr - 2 * H;
}
export type Stay = { guest_key: string | null; checkout: number | null; next_arrival: number | null; arrival?: number; left?: number };
export function stayInfo(rows: Bk[], now: number): Stay {
  let cur: Bk | null = null, nxt: Bk | null = null;
  for (const r of [...rows].sort((a, b) => (a.start_date < b.start_date ? -1 : a.start_date > b.start_date ? 1 : 0))) {
    const a = bpAt(r.start_date, CHECKIN_H), b = bpAt(r.end_date, CHECKOUT_H);
    if (a - 5 * H <= now && now < b) cur = cur || r;
    else if (a > now && (nxt == null || a < bpAt(nxt.start_date, CHECKIN_H))) nxt = r;
  }
  const out: Stay = { guest_key: null, checkout: null, next_arrival: null };
  if (cur) {
    out.guest_key = `${cur.source}:${cur.start_date}:${cur.end_date}`;
    out.checkout = bpAt(cur.end_date, CHECKOUT_H);
    if (bpAt(cur.start_date, CHECKIN_H) > now) out.arrival = bpAt(cur.start_date, CHECKIN_H);
  }
  if (nxt) out.next_arrival = bpAt(nxt.start_date, CHECKIN_H);
  // 24 órán belüli kijelentkezés, ha azóta nincs új vendég: 10:00 után a kályha nem mehet (a tulaj, 2027.01.02.)
  const gone = rows.map((r) => bpAt(r.end_date, CHECKOUT_H)).filter((t) => t <= now && now - t < LEFT_H * H);
  if (!cur && gone.length) out.left = Math.max(...gone);
  return out;
}
function median(xs: number[]): number | null {
  const s = [...xs].sort((a, b) => a - b), n = s.length;
  return !n ? null : n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}
export function atOrBefore(pts: Pt[], t: number): number | null {
  let v: number | null = null;
  for (const [ts, x] of pts) { if (ts <= t) v = x; else break; }
  return v;
}
const r2 = (x: number) => Math.round(x * 100) / 100;
export function gasSignal(h12in: Pt[], h1in: Pt[], now: number, radiation: number | null = null, hours = 4.0) {
  const h12 = [...h12in].sort((a, b) => a[0] - b[0]), h1 = [...h1in].sort((a, b) => a[0] - b[0]);
  if (!h12.length || !h1.length) return { boost: false, why: "nincs adat" } as Record<string, any>;
  const t12 = h12[h12.length - 1][1], t1 = h1[h1.length - 1][1];
  const start = now - hours * H;
  const win = h12.filter(([t]) => t >= start);
  const before = atOrBefore(h12, start);
  if (before != null) win.unshift([start, before]);
  if (!win.length) return { boost: false, why: "nincs friss polc-adat" } as Record<string, any>;
  let [tmin, vmin] = win[0];
  for (const [t, v] of win) if (v < vmin) { tmin = t; vmin = v; }
  const rise = t12 - vmin;
  const o0 = atOrBefore(h1, tmin);
  const g0 = o0 == null ? null : vmin - o0;
  const gap = t12 - t1;
  const gapRise = g0 == null ? null : gap - g0;
  const gaps: number[] = [];
  for (const [t, v] of h12) {
    if (now - 28 * H <= t && t < start) { const o1 = atOrBefore(h1, t); if (o1 != null) gaps.push(v - o1); }
  }
  const base = median(gaps);
  const k = radiation != null && radiation >= GAS_SUN_W ? 1.5 : 1.0;
  const jump = rise >= GAS_RISE * k && gapRise != null && gapRise >= GAS_GAP_RISE * k;
  const high = base != null && gap >= base + GAS_GAP_OVER * k;
  return { boost: jump || high, rise: r2(rise), gap: r2(gap), gap_rise: gapRise == null ? null : r2(gapRise),
    base: base == null ? null : r2(base), sun: radiation, why: jump ? "ugrás" : high ? "magas különbség" : "nincs jel" } as Record<string, any>;
}

/** A gázkonvektor leadott hőjének BECSLÉSE (a tulaj, 2026.12.26): a polc (12) közvetlenül a konvektor fölött van, a
 *  kis szobához (1) képest annyival melegebb, amennyire a konvektor megy (elzárva 0,3-0,5 °C); a gyors felfűtést a
 *  kis szoba emelkedése adja hozzá. A GAS_KW a 11.28-12.13-i mérőfotókból és a kis szoba hőmérlegéből, kb. ±35%;
 *  új gázmérő-fotóval pontosítandó (tools/gas_fit.py). Csak napló és kijelzés, a döntést nem befolyásolja. */
export const GAS_KW = 0.7, GAS_GAP0 = 0.45, GAS_GAP_MIN = 0.6, GAS_RISE_KW = 1.0, GAS_MAX_KW = 4.5;
const GAS_EFF = 0.85, GAS_MJ = 34, GAS_FT_MJ = 2.87;
export function gasPower(h12in: Pt[], h1in: Pt[], now: number): { kw: number; m3h: number; fth: number } | null {
  const h12 = [...h12in].sort((a, b) => a[0] - b[0]), h1 = [...h1in].sort((a, b) => a[0] - b[0]);
  const gaps: number[] = [];
  for (const m of [0, 20, 40, 60]) {
    const a = atOrBefore(h12, now - m * 60000), b = atOrBefore(h1, now - m * 60000);
    if (a != null && b != null) gaps.push(a - b);
  }
  if (!gaps.length) return null;
  const gap = gaps.reduce((x, y) => x + y, 0) / gaps.length;
  const t1 = atOrBefore(h1, now), t1b = atOrBefore(h1, now - 2 * H);
  const rise = t1 != null && t1b != null ? Math.max(0, (t1 - t1b) / 2) : 0;
  const kw = gap < GAS_GAP_MIN ? 0 : Math.min(GAS_MAX_KW, GAS_KW * (gap - GAS_GAP0) + GAS_RISE_KW * rise);
  const mj = kw / GAS_EFF * 3.6;
  return { kw: r2(kw), m3h: Math.round(mj / GAS_MJ * 1000) / 1000, fth: Math.round(mj * GAS_FT_MJ * 10) / 10 };
}

// ---- előrejelzés a nagy szobára (a tulaj, 2026.12.26: „ne várjuk meg az esés tényét”) ------------------------
// Órás hőmérleg-modell, a 2026.11.06-12.26. közti 1 077 órára illesztve, kihagyott hetekkel ellenőrizve (tools/
// stove_fit.py): a változás = a kályhatest tárolt hője + a kis szobából átjövő hő + kinti hőfok + napsütés
// (napkelte és napnyugta az órás sugárzás-előrejelzésben) - nyitott ablak, plusz ami az elmúlt 3 órában a modellhez
// képest eltért (gáz, nyitott ajtó, emberek), lassan lecsengve. Átlagos hiba KI állásban 3 óra: 0,12, 6 óra: 0,17 °C.
export const FM = { kS: 0.0966, cS: 0.7199, loss: 0.1301, k12: 0.1185, kO: 0.0122, sun: 0.05, win: 0.1248,
  c: -0.0805, cy: 0.1023, mix: 0.9531, rr: 0.9622, r1: 0.3619 };
export const FC_H = 12;                         // ennyi órára számol előre
export const FLOOR_H = 6;                       // ennyi órán belül nem mehet a határ alá (a kályha 3-6 óra alatt hat)
export const PEAK_MARGIN = 0.2;                 // a várható csúcs ráhagyása 1-es fokozaton (tools/stove_fit.py)
export const FLOOR_ON = 0.1, FLOOR_OFF = 0.3;   // ráhagyás: visszakapcsoláshoz 20,1; lekapcsoláshoz 20,3 °C kell
export type HRow = { t: number; w: number | null; t1: number | null; t2: number | null; to: number | null; win: boolean };
export type Fc = { off: number[]; one: number[]; now: number[]; two?: number[]; three?: number[] };
/** hist: a stove_log sorai időrendben (kb. 48 óra), az utolsó a mostani; fut: órás előrejelzés [ms, °C, W/m²]. */
export function forecast(hist: HRow[], fut: [number, number, number][], now: number, watts: number): Fc | null {
  const rows = hist.filter((r) => r.t <= now + 1000);
  if (rows.length < 2 || !fut.length) return null;
  const N = Math.min(48, Math.floor((now - rows[0].t) / H));
  if (N < 12) return null;                      // kevés előzmény: marad a régi, trend szerinti szabály
  const at = (k: "t1" | "t2" | "to", ms: number): number | null => {
    let v: number | null = null;
    for (const r of rows) { if (r.t > ms + 1000 && v != null) break; if (r[k] != null) v = r[k]; }
    return v;
  };
  // j órával ezelőtti pillanatok; egy óra átlagos kW-ja a naplóból (hiányzó óra: az előző)
  const T1: number[] = [], T2: number[] = [], TO: number[] = [], P: number[] = [], W: number[] = [];
  let lastP = 0;
  for (let j = N; j >= 0; j--) {
    const ms = now - j * H, a = at("t1", ms), b = at("t2", ms), o = at("to", ms);
    if (a == null || b == null || o == null) return null;
    T1[j] = a; T2[j] = b; TO[j] = o;
    const inH = rows.filter((r) => r.t > ms - 60000 && r.t <= ms + H);
    const ws = inH.map((r) => r.w).filter((x) => x != null) as number[];
    if (ws.length) lastP = ws.reduce((x, y) => x + y, 0) / ws.length / 1000;
    P[j] = lastP;
    W[j] = inH.length ? inH.filter((r) => r.win).length / inH.length : 0;
  }
  const S: number[] = [];
  S[N] = T2[N] + Math.min(4, P[N] * FM.cS / FM.loss);
  for (let j = N; j > 0; j--) S[j - 1] = S[j] + FM.cS * P[j] - FM.loss * (S[j] - T2[j]);
  const flux = (s: number, a1: number, o: number, rad: number, wn: number, y: number) =>
    FM.kS * (s - y) + FM.k12 * (a1 - y) + FM.kO * (o - y) + FM.sun * rad / 1000 - FM.win * wn + FM.c - FM.cy * (y - 20);
  const slope = clamp((T2[0] - T2[3]) / 3, -0.6, 0.8);
  let md = 0;
  for (const j of [1, 2, 3]) md += flux(S[j], T1[j], TO[j], 0, W[j], T2[j]) / 3;
  const rest0 = FM.mix * clamp(slope - md, -0.4, 0.4);
  const d1 = clamp((T1[0] - T1[3]) / 3, -0.5, 0.8);
  const fx = (h: number) => {
    const ms = now + h * H; let b = fut[0];
    for (const f of fut) if (Math.abs(f[0] - ms) < Math.abs(b[0] - ms)) b = f;
    return b;
  };
  const sim = (kw: number) => {
    let s = S[0], y = T2[0], a1 = T1[0]; const out: number[] = [];
    for (let h = 0; h < FC_H; h++) {
      const [, o, rad] = fx(h);
      const y2 = y + flux(s, a1, o, rad, 0, y) + rest0 * FM.rr ** h;
      s = s + FM.cS * kw - FM.loss * (s - y);
      a1 += d1 * FM.r1 ** (h + 1); y = y2; out.push(Math.round(y * 100) / 100);
    }
    return out;
  };
  return { off: sim(0), one: sim(1.04), two: sim(2.08), three: sim(3.12), now: sim(Math.max(0, watts) / 1000) };
}
/** A legalacsonyabb várható hőfok a következő n órában. */
export const minIn = (xs: number[], n = FLOOR_H) => Math.min(...xs.slice(0, Math.max(1, Math.min(xs.length, Math.ceil(n)))));

export type Last = { kind: string; at: number; pause?: boolean; cap?: boolean; win?: boolean } | null;
export type Ctx = {
  now: number; t2: number | null; tr2: number | null; t3: number | null; t12?: number | null;
  stage: number; s3_on: boolean; windows_open: boolean; fresh: boolean; guest_key: string | null;
  checkout: number | null; next_arrival: number | null; arrival?: number | null; t_out_min: number | null;
  last_action: Last; actions_24h: number; auto_24h?: number;   // auto_24h: ebből a tulaj kérései nélkül
  override: { kind: string; at: number; guest_key: string | null; stage?: number } | null;
  gas_high?: boolean; check_gap_h?: number; presence_recent?: boolean;
  t_out_now?: number | null; t_out_mean12?: number | null; sun12?: number | null;
  pref?: number; warm_at?: number | null;                                // a célsáv eltolása a vendég gesztusaiból
  win_open_h?: number | null; win_closed_h?: number | null; win_offs?: number;
  left?: number | null;                         // a 24 órán belüli kijelentkezés ideje, ha azóta nincs új vendég
  fc?: Fc | null;                               // előrejelzés (forecast); ha nincs, a trend dönt
};

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
/** A nagy szoba várható csúcsa a következő órákban, ha a kályha k fokozaton marad (k = 0: most KI).
 *  Tagok: a már úton lévő hő (a trendből, lekapcsolva is megjön), a k fokozat további hatása a késés
 *  idejére, a kályhatest tárolt hője, a következő 12 óra időjárása a mostanihoz képest, és a várható napsütés
 *  (a lakás a tető alatt van). Első, óvatos együtthatók; a stove_log naplójából finomodnak. */
export function peakAt(c: Ctx, k: number): number {
  const t2 = c.t2 as number, stage = c.stage || 0;
  // 2026.12.26: ha van előrejelzés (forecast), abból: a legmelegebb a következő 6 órában a k fokozaton. A lenti régi
  // becslés csak tartalék (emelkedő szobánál átlagosan 0,6 °C-kal túl meleget jósolt). 1-esen +0,2 °C ráhagyás.
  if (k === 3 && c.fc) {
    // 2026.12.29 (a tulaj): a 3-ast a következő időzítő (TIMERS_3) úgyis lekapcsolja, onnan 2-esen megy tovább.
    // A modell lineáris: 2-es + a 3. fokozat addigi többletének hatása
    const { two, three } = c.fc, d = [0, ...three.map((x, i) => x - two[i])], r = (nextTimer(c.now) - c.now) / H;
    const dAt = (x: number) => { if (x <= 0) return 0; const i = Math.floor(x); return d[i] + (x - i) * ((d[i + 1] ?? d[i]) - d[i]); };
    return Math.max(t2, ...two.slice(0, FLOOR_H).map((x, i) => x + d[i + 1] - dAt(i + 1 - r)));
  }
  const fx = c.fc ? [c.fc.off, c.fc.one, c.fc.two, c.fc.three][Math.min(3, k)] : null;
  if (fx?.length) return Math.max(t2, Math.max(...fx.slice(0, FLOOR_H)) + (k === 1 ? PEAK_MARGIN : 0));
  const up = clamp(c.tr2 ?? 0, 0, 0.6);
  const share = stage > 0 ? clamp(k / stage, 0, 1) : 0;
  const transit = up * CAP_TRANSIT_H;
  const keep = up * (CAP_LAG_H - CAP_TRANSIT_H + (c.check_gap_h ?? 0.5)) * share;
  const stored = c.t3 == null ? 0 : Math.min(0.4, Math.max(0, c.t3 - 29) * 0.05) * (up > 0.05 ? 1 : 0.3);
  const wx = c.t_out_now != null && c.t_out_mean12 != null ? clamp((c.t_out_mean12 - c.t_out_now) * 0.05, -0.3, 0.3) : 0;
  const sun = c.sun12 != null ? Math.min(0.5, Math.max(0, c.sun12) * 0.25) : 0;
  return t2 + transit + keep + stored + wx + sun;
}

/** A jelenlét-jel (8 órán belüli ajtó, víz, főzés) csak akkor számít „bent van valaki”-nek, ha 24 órán belül nem volt
 *  kijelentkezés: a távozó vendég reggeli ajtónyitása és a takarító ne tartsa „lakottnak” az üres lakást (2026.12.20). */
/** 2026.12.20 (a tulaj): a jelenlét-jel egyelőre NEM teheti „lakottá” a lakást (a takarító, a tulaj, egy ajtózörgés is
 *  jelet ad). Csak a naptár dönt; a jelek gyűlnek, az okosabb felismerés a tulaj jóváhagyása után jön. */
export const PRESENCE_OCCUPIES = false;

export function presenceRecentOf(presT: number | null, rows: { end_date: string }[], now: number,
                                 enabled = PRESENCE_OCCUPIES): boolean {
  if (!enabled || presT == null || now - presT > 8 * H) return false;
  const cos = rows.map((r) => bpAt(r.end_date, CHECKOUT_H)).filter((t) => t <= now);
  const lastCo = cos.length ? Math.max(...cos) : null;
  return !(lastCo != null && now - lastCo < 24 * H);
}

/** A döntés: a szabályok (rules), és vendégnél egy utolsó ellenőrzés: a kályhát nem kapcsoljuk KI (éjszakai szünet,
 *  meleg szoba, gáz, levezetés), ha az előrejelzés szerint a nagy szoba emiatt 20 °C alá hűlne. */
export function decide(c: Ctx): [string, string] {
  const [act, why] = rules(c);
  if (act !== "off" && act !== "pause") return [act, why];
  if (!c.fc && dayOn(c) && ![CAP_TAG, HI_TAG, WIN_TAG, "levezetés"].some((x) => why.startsWith(x)))
    return ["none", "BE marad: a vendég melegebbet kér, nappal az 1-es végig megy"];
  if (!c.fc || c.t2 == null || !(c.guest_key || c.presence_recent)) return [act, why];
  if (why.startsWith(CAP_TAG) || why.startsWith(HI_TAG) || why.startsWith(WIN_TAG)) return [act, why];
  const left = c.checkout != null && c.now < c.checkout ? (c.checkout - c.now) / H : 99;
  const winding = why.startsWith("levezetés");
  if (!winding && warmFresh(c))
    return ["none", `BE marad: a vendég ${f1((c.now - (c.warm_at as number)) / H)} órája jelezte, hogy fázik (most ${f1(c.t2)} °C)`];
  if (!winding && dayOn(c)) return ["none", `BE marad: a vendég melegebbet kér, nappal az 1-es végig megy (most ${f1(c.t2)} °C)`];
  const n = Math.min(FLOOR_H, left), low = minIn(c.fc.off, n);
  if (low >= LOW_C + (winding ? 0 : FLOOR_OFF)) return [act, why];
  return ["none", `BE marad: ha most KI, ${f1(n)} órán belül ${f1(low)} °C-ig hűlne (alsó határ 20 °C); most ${f1(c.t2)} °C`];
}

/** Friss-e a vendég „fázom” jele: 4 órán belül tekerte fel, és azóta nem kapcsolta ki teljesen. */
export const warmFresh = (c: Ctx) => !!c.guest_key && c.warm_at != null && c.now - c.warm_at >= 0 && c.now - c.warm_at < OVERRIDE_H * H;

/** Nappal végig BE: a vendég legalább kétszer jelezte, hogy fázik (az eltolás legalább +1). */
export const dayOn = (c: Ctx) => { const h = bp(c.now).h; return !!c.guest_key && (c.pref ?? 0) >= DAY_ON_PREF && h >= DAY_ON_FROM && h < DAY_ON_TO; };

function rules(c: Ctx): [string, string] {
  const now = c.now, t2 = c.t2, tr = c.tr2, t3 = c.t3;
  const stage = c.stage || 0, on = stage > 0, gapH = c.check_gap_h ?? 4.0;
  // kijelentkezés után a kályha KI: a napi korlátok, a régi naptár és a kézi kapcsolás 4 órás türelme sem tartja vissza
  const after = c.left != null && !c.guest_key && (c.next_arrival == null || (c.next_arrival - now) / H > PREHEAT_H + gapH / 2);
  if (after && on) {
    const o = c.override, age = o && o.kind === "on" && o.at >= (c.left as number) ? (now - o.at) / H : null;
    if (age == null) return ["off", `${LEFT_TAG} (${bpHM(c.left as number)}): a kályha KI`];
    if (age >= LEFT_ON_H - 0.05) return ["off", `${LEFT_TAG} (${bpHM(c.left as number)}) valaki ${f1(age)} órája újra bekapcsolta: a kályha KI`];
    return ["none", `${LEFT_TAG} valaki bekapcsolta ${f1(age)} órája: legfeljebb ${LEFT_ON_H} óráig mehet`];
  }
  // nyitott szobaablaknál nem fűtünk, akkor sem, ha a vendég kapcsolta be (a tulaj, 2026.12.26)
  if (on && (c.win_open_h ?? 0) >= WIN_OPEN_H && (c.win_offs ?? 0) < WIN_MAX_OFFS && (c.actions_24h || 0) < HARD_MAX_24H)
    return ["off", `${WIN_TAG} ${Math.round((c.win_open_h as number) * 60)} perce: a kályha KI, becsukás után újra döntök`];
  if (t2 == null) return ["none", "nincs friss nagyszoba-hőfok, nem döntök"];
  const pf = c.pref ?? 0;
  let [lo, hi] = band(now + 5 * H, pf);
  const pred = t2 + Math.max(-0.4, Math.min(0.4, tr ?? 0)) * 3;
  const ov = c.override, last = c.last_action;
  const sinceLast = last?.at ? (now - last.at) / H : 99;
  const nAuto = c.auto_24h ?? (c.actions_24h || 0), capped = nAuto >= MAX_ACTIONS_24H;   // a tulaj kérései nem számítanak bele
  // szellőztetés: nyitott ablak, vagy az ablak miatti KI után a becsukás óta még nem telt el 15 perc
  const airing = c.windows_open || (!!last?.win && c.win_closed_h != null && c.win_closed_h < WIN_BACK_H);
  const resting = last?.kind === "off" && !last.win && sinceLast < MIN_OFF_H;   // az ablak miatti KI után nem kell pihenő

  // 0. kemény határok: minden kímélő várakozást felülírnak (a napi 8-as korlátot is, de legfeljebb 12 / 24 óra)
  const inside = !!c.guest_key || !!c.presence_recent;
  const byHand = !!ov && ov.kind === "on" && ov.guest_key === c.guest_key;
  // friss „fázom” jel (4 órán belüli feltekerés): a saját határunk helyett a 23 °C-os plafon él, akkor is, ha azóta
  // mi vettük le a 3. fokozatot, vagy ő maga vette vissza 1-esre (2026.12.28. 19:37 esete)
  const guestOn = byHand || warmFresh(c) || dayOn(c);
  const hardOk = (c.actions_24h || 0) < HARD_MAX_24H;
  if (on) {
    // felül: a vendég kézi fűtése 23 °C-ig mehet, a miénk 22,5-ig; fokozatonként csak annyit veszünk le, amennyi kell
    const cap = capC(now, pf), own = ownMax(pf, now), lim = guestOn ? cap : own;
    const tag = guestOn ? CAP_TAG + (cap > CAP_C ? " (most 23,5)" : "") : `${HI_TAG} (${f1(own)} °C)`;
    const pk = peakAt(c, stage);
    const reOn = byHand && !!last?.cap && ov!.at > last!.at && (now - ov!.at) / H < CAP_REARM_H;
    const young = !guestOn && last?.kind === "on" && sinceLast < 1;
    const hard = guestOn ? t2 >= CAP_HARD_C + cap - CAP_C : t2 >= lim + 0.3;
    if ((guestOn || hardOk || hard) && (hard || (!reOn && !young && (t2 >= lim || pk >= lim)))) {
      let k = stage - 1;
      while (k >= 1 && peakAt(c, k) >= lim) k--;
      if (t2 >= lim) k = 0;
      const why = `${tag}: most ${f1(t2)} °C, várható csúcs ${f1(pk)} °C`;
      const gas = guestOn ? " (melegebbet a gázkonvektor ad)" : "";
      if (k >= 2 && c.s3_on) return ["off3", `${why}: a 3. fokozat KI${gas}`];
      if (k >= 1 && stage >= 2) return ["down", `${why}: vissza 1-esre${gas}`];
      return ["off", `${why}: a kályha KI${gas}`];
    }
    if (reOn && pk >= lim)
      return ["none", `${CAP_TAG}: a vendég ${f1((now - ov!.at) / H)} órája újra bekapcsolta, egy órát várok (most ${f1(t2)}, várható csúcs ${f1(pk)} °C)`];
  } else if (inside && hardOk && !airing && (sinceLast >= 1 || !!last?.win)) {
    // alul: amíg vendég van bent, 20 °C; előre, mert a kályha 3-5 óra késéssel hat. Kijelentkezés előtt 3 órán
    // belül (LAST_ON_H) már nem éri meg; ha a vendég maga kapcsolta KI, csak a tényleges 20 °C alatt
    const left = c.checkout != null && now < c.checkout ? (c.checkout - now) / H : 99;
    // a levezetés idején is az előrejelzés dönt (a tulaj, 2027.01.02.), de csak 19,8 °C alatti jóslatra kapcsol
    const winding = left <= leadH(c.t_out_min) + gapH / 2;
    if (left >= LAST_ON_H) {
      const h = Math.min(3, left);
      const guestOff = !!ov && ov.kind === "off" && !ov.stage && ov.guest_key === c.guest_key;   // a visszavétel (3-ról 1-re) nem az
      const actual = guestOff || (winding && !c.fc), lim = winding ? LOW_C - WIND_LOW : LOW_C + FLOOR_ON;
      if (!actual && c.fc) {
        // előre, az előrejelzésből: a kályha 3-6 óra alatt hat, ezért 6 órára nézünk előre
        const low = minIn(c.fc.off, Math.min(FLOOR_H, left));
        if (Math.min(t2, low) < lim) {
          const i = c.fc.off.findIndex((x) => x < lim);
          return ["on1", `${LO_TAG}, előre: most ${f1(t2)} °C, kályha nélkül ${i + 1} óra múlva ${f1(c.fc.off[Math.max(0, i)])}, ${FLOOR_H} órán belül ${f1(low)} °C lenne: BE`];
        }
      }
      const low = actual ? t2 : t2 + clamp(tr ?? 0, -0.4, 0) * h;
      if (low < LOW_C && (actual || !c.fc))
        return ["on1", `${LO_TAG}: most ${f1(t2)} °C, ${actual ? "kevés," : `${f1(h)} óra múlva kb. ${f1(low)} °C lenne:`} BE`];
    }
  }

  // 1. kézi beavatkozás tisztelete
  if (ov && ov.guest_key === c.guest_key) {
    const age = (now - ov.at) / H;
    if (ov.kind === "on") {
      if (c.s3_on && age >= STAGE3_H && t2 >= lo && !capped)
        return ["off3", `a vendég 3 fokozatra tette ${f1(age)} órája; a 3. fokozat lejjebb (a szoba ${f1(t2)} °C)`];
      if (age < OVERRIDE_H) return ["none", `a vendég kézzel BE-kapcsolta ${f1(age)} órája: 4 óráig nem nyúlok hozzá`];
      // 4 óra után a termosztát dönt, a kérése szerint megemelt célsávval (prefOf)
    } else if (ov.kind === "off") {
      if (age < OVERRIDE_H) return ["none", `a vendég kézzel KI-kapcsolta ${f1(age)} órája: 4 óráig nem nyúlok hozzá`];
      if (!on && !ov.stage && t2 >= 20.0) return ["none", `a vendég nem kért fűtést; ${f1(t2)} °C mellett nem kapcsolom vissza (20 °C alatt igen)`];
    }
  }
  if (capped) return ["none", `24 órán belül már ${nAuto} kapcsolás volt, kímélem a kapcsolót`];

  // 2. üres lakás
  if ((c.fresh || after) && !c.guest_key && (!c.presence_recent || after)) {
    const na = c.next_arrival;
    if (na == null || (na - now) / H > PREHEAT_H + gapH / 2) {
      if (on) return ["off", `üres lakás, ${PREHEAT_H} órán belül nincs érkezés`];
      if (t2 < FROST_C) return ["on1", `üres lakás, de ${f1(t2)} °C: fagyvédő temperálás (${FROST_C} °C alatt)`];
      return ["none", "üres lakás, a kályha KI marad"];
    }
  }

  // 3. távozás előtti levezetés
  const co = c.checkout;
  if (co && now < co) {
    let lh = leadH(c.t_out_min);
    const na = c.next_arrival;
    if (na != null && (na - co) / H <= 8) lh = Math.min(lh, 3.0);
    if ((co - now) / H <= lh + gapH / 2) {
      if (on && sinceLast >= 1 && t2 >= LOW_C + 0.3) return ["off", `levezetés: kijelentkezés ${bpHM(co)}, ${f1(lh)} órával előtte KI (kint min. ${c.t_out_min})`];
      if (!on && t2 < 19.5 && (co - now) / H >= LAST_ON_H) return ["on1", `levezetés közben ${f1(t2)} °C, túl hideg: BE`];
      return ["none", `levezetés: kijelentkezésig KI marad (${bpHM(co)})`];
    }
    const left = (co - now) / H, i10 = Math.ceil(left), i7 = Math.max(1, Math.ceil(left - 3));
    if (left <= EVE_FROM_H && lh > 3.0 && c.fc && c.fc.off.length >= i10) {
      const up = pf >= 1 ? 0.5 : 0, a7 = c.fc.off[i7 - 1], a10 = c.fc.off[i10 - 1];
      const miss = Math.max(EVE_C7 + up - a7, EVE_C10 + up - a10);           // ennyi fok hiányzik (negatív: ráhagyás)
      const say = `levezetés: kályha nélkül 7:00-kor kb. ${f1(a7)}, ${bpHM(co)}-kor kb. ${f1(a10)} °C lesz`;
      if (on && miss <= 0 && sinceLast >= (last?.kind === "on" ? EVE_ON_H : 1)) return ["off", `${say}, ez elég: KI`];
      if (!on && miss <= EVE_BACK) return ["none", `${say}: KI marad`];
      if (!on && !airing && sinceLast >= 1) return ["on1", `${say}, ez kevés (cél ${f1(EVE_C7 + up)} és ${f1(EVE_C10 + up)}): BE`];
    }
  }

  // 4. érkezés előtti előfűtés
  const arr = c.arrival || (c.guest_key ? null : c.next_arrival);
  if (arr != null && now < arr && (arr - now) / H <= PREHEAT_H + gapH / 2) {
    [lo, hi] = ARRIVAL_BAND;
    const h = (arr - now) / H;
    let pArr = t2 + Math.max(-0.3, Math.min(0.3, tr ?? 0)) * h;
    if (t2 >= EMPTY_FLOOR_C) pArr = Math.max(pArr, EMPTY_FLOOR_C);
    if (c.gas_high) pArr += 0.5;
    const when = bpHM(arr);
    if (on) {
      if (stage >= 2 && sinceLast >= 1 && !c.s3_on && (pred >= (lo + hi) / 2 || t2 >= lo + 0.3))
        return ["down", `érkezés ${when}: ${stage} fokozat, most ${f1(t2)} °C, cél ${lo}-${hi}: vissza 1-esre`];
      if (last?.kind === "on" && sinceLast < MIN_ON_H)
        return ["none", `érkezés ${when}: előfűtés ${f1(sinceLast)} órája, legalább ${MIN_ON_H} óráig marad`];
      if ((pred >= hi + 0.3 && pArr >= hi) || t2 >= hi + 0.5)
        return ["off", `érkezés ${when}: most ${f1(t2)}, várható ${f1(pred)} °C, cél ${lo}-${hi}: elég meleg, KI`];
      return ["none", `érkezés ${when}: előfűtés BE marad (most ${f1(t2)}, cél ${lo}-${hi})`];
    }
    if (resting)
      return ["none", `érkezés ${when}: KI ${f1(sinceLast)} órája, legalább ${MIN_OFF_H} óráig marad`];
    if (airing) return ["none", `érkezés ${when}: nyitott ablak, most nem kapcsolok BE`];
    if (pArr < lo) return ["on1", `érkezés ${when}: most ${f1(t2)} °C, érkezéskor kb. ${f1(pArr)} lenne, cél ${lo}-${hi}: előfűtés 1-es fokozattal`];
    return ["none", `érkezés ${when}: most ${f1(t2)} °C, érkezéskor kb. ${f1(pArr)}, cél ${lo}-${hi}: nem kell előfűtés`];
  }

  // nappal végig BE a melegebbet kérő vendégnél; a plafon miatti KI után a teljes pihenőt megvárjuk, hogy ne ingázzon
  if (!on && dayOn(c) && !airing && sinceLast >= 0.98 && !(last?.cap && resting) && peakAt(c, 1) < capC(now, pf) - 0.2)
    return ["on1", `a vendég melegebbet kér (+${f1(pf)} °C), nappal az 1-es végig megy: most ${f1(t2)} °C, BE`];

  // 5. termosztát az előrejelzésből (2026.12.26): nem a mostani hőfok számít, hanem hogy hova érkezik. A kályha 3-5
  // óra késéssel hat: BE, ha nélküle 3-5 óra múlva a sáv alá érne; KI, ha nélküle is a sávban marad, vagy túlmenne.
  if (c.fc) {
    const fc = c.fc, bd = (i: number) => band(now + i * H, pf), gasOff = c.gas_high ? 0.5 : 0;
    const low = (xs: number[], a: number, b: number, d: number) => { for (let i = a; i <= Math.min(b, xs.length); i++) if (xs[i - 1] < bd(i)[0] + d) return i; return 0; };
    const cel = pf ? `, a vendég kérése ${pf > 0 ? "+" : ""}${pf.toFixed(1)}` : "";
    const at = (i: number) => `${bpHM(now + i * H)}-kor kb. ${f1(fc.off[i - 1])}`;
    if (on) {
      const hiN = band(now, pf)[1];
      const held = !!ov && ov.kind === "on" && ov.guest_key === c.guest_key;            // a 4 órás türelem már letelt
      if (stage >= 2 && sinceLast >= 1 && (!c.s3_on || held) && (t2 >= hiN || !low(fc.one, 1, FLOOR_H, 0)))
        return ["down", `${stage} fokozat: 1-esen is a sávban marad (most ${f1(t2)}, ${FLOOR_H} óra múlva kb. ${f1(fc.one[FLOOR_H - 1])} °C${cel}): vissza 1-esre`];
      if (last?.kind === "on" && sinceLast < MIN_ON_H) return ["none", `BE ${f1(sinceLast)} órája, legalább ${MIN_ON_H} óráig marad`];
      const n = c.gas_high ? 4 : FLOOR_H;
      if (!low(fc.off, 2, n, 0.1))
        return ["off", `a kályha nélkül is a célsávban marad: most ${f1(t2)}, ${at(n)} °C (sáv ${bd(n)[0]}-${bd(n)[1]}${cel}): KI`];
      const over = t2 >= hiN + 0.3 ? 0 : fc.one.findIndex((x, i) => i < 4 && x >= bd(i + 1)[1] + 0.3) + 1 || -1;
      if (over >= 0 && !low(fc.off, 2, 3, 0))
        return ["off", `${over ? `${over} óra múlva` : "most"} a célsáv fölött lenne (${f1(over ? fc.one[over - 1] : t2)} °C${cel}): KI, a tárolt hő kitart`];
      return ["none", `BE marad: most ${f1(t2)}, nélküle ${at(4)} °C lenne (sáv ${bd(4)[0]}-${bd(4)[1]}${cel})`];
    }
    // friss jel, és a szoba még a célsáv alatt: a 3 órás pihenőt nem várjuk ki (1 órát igen), ha a plafon alatt marad
    if (warmFresh(c) && !airing && sinceLast >= 0.98 && t2 < band(now, pf)[0] && peakAt(c, 1) < capC(now, pf) - 0.2)
      return ["on1", `a vendég ${f1((now - (c.warm_at as number)) / H)} órája jelezte, hogy fázik, és a szoba ${f1(t2)} °C, a célsáv ${band(now, pf).join("-")}${cel}: BE`];
    if (resting) return ["none", `KI ${f1(sinceLast)} órája, legalább ${MIN_OFF_H} óráig marad`];
    if (airing) return ["none", "nyitott ablak: most nem kapcsolok BE"];
    const i = low(fc.off, 3, 5, -gasOff);
    if (i) return ["on1", `előre: most ${f1(t2)} °C, kályha nélkül ${at(i)} °C lenne, a célsáv akkor ${bd(i)[0]}-${bd(i)[1]}${cel}: BE`];
    if (gasOff && low(fc.off, 3, 5, 0)) return ["none", `a gázkonvektort feljebb tekerték (polc ${c.t12} °C): a kályha vár, most ${f1(t2)}`];
    return ["none", `KI marad: most ${f1(t2)}, ${at(5)} °C, sáv ${bd(5)[0]}-${bd(5)[1]}${cel}`];
  }

  // tartalék, ha nincs előrejelzés (kevés előzmény): a régi, trend szerinti termosztát
  if (on) {
    if (stage >= 2 && sinceLast >= 1 && !c.s3_on && (pred >= (lo + hi) / 2 || t2 >= lo + 0.3))
      return ["down", `${stage} fokozat: várható ${f1(pred)} °C (most ${f1(t2)}), sáv ${lo}-${hi}: vissza 1-esre`];
    if (last?.kind === "on" && sinceLast < MIN_ON_H) return ["none", `BE ${f1(sinceLast)} órája, legalább ${MIN_ON_H} óráig marad`];
    if ((pred >= hi + 0.3 && (t3 == null || t3 >= 30)) || t2 >= hi + 0.8)
      return ["off", `várható ${f1(pred)} °C 3 óra múlva (most ${f1(t2)}, trend ${tr == null ? tr : r2(tr)}), sáv ${lo}-${hi}, kályha mögött ${t3}`];
    if (t3 != null && t3 >= CHARGED_T3 && (tr ?? 0) > 0 && pred >= hi - 0.2)
      return ["off", `feltöltött kályha (mögötte ${f1(t3)} °C), a szoba emelkedik: most ${f1(t2)}, várható ${f1(pred)}, sáv ${lo}-${hi}: KI, a tárolt hő kitart`];
    if (c.gas_high && t3 != null && t3 >= 28 && pred >= lo + 0.3 && sinceLast >= MIN_ON_H)
      return ["off", `a gázkonvektort feljebb tekerték (polc ${c.t12} °C), a szoba ${f1(t2)}, várható ${f1(pred)}, sáv ${lo}-${hi}: a kályha KI, a gáz fűt`];
    const tmin = c.t_out_min;
    if (stage === 1 && PAUSE_HOURS.includes(bp(now).h) && t3 != null && t3 >= PAUSE_T3 && (tmin == null || tmin > PAUSE_NO_BELOW)) {
      const need = PAUSE_MIN_C + (tmin != null && tmin < 0 ? 0.5 : 0) - (c.gas_high ? 0.3 : 0);
      if (t2 >= need)
        return ["pause", `éjszakai szünet: kályha mögött ${f1(t3)} °C (tárolt hő), nagy szoba ${f1(t2)} °C, kint min. ${tmin}: KI, hajnalban újra döntök`];
    }
    return ["none", `BE marad: most ${f1(t2)}, várható ${f1(pred)}, sáv ${lo}-${hi}`];
  }
  if (resting) return ["none", `KI ${f1(sinceLast)} órája, legalább ${MIN_OFF_H} óráig marad`];
  const loc = bp(now);
  const inNight = loc.h >= 22 || loc.h + loc.mi / 60 < PAUSE_RESUME_H;
  if (last?.pause && inNight && sinceLast < 6 && t2 >= LOW_C) return ["none", `éjszakai szünet tart (02:30-ig), a nagy szoba ${f1(t2)} °C`];
  if (airing) return ["none", "nyitott ablak: most nem kapcsolok BE"];
  if (c.gas_high && t2 >= lo - 0.5) return ["none", `a gázkonvektort feljebb tekerték (polc ${c.t12} °C): a kályha vár, most ${f1(t2)}, sáv ${lo}-${hi}`];
  if (pred <= lo || (t3 != null && t3 <= 27 && t2 <= hi))
    return ["on1", `várható ${f1(pred)} °C 3 óra múlva (most ${f1(t2)}), sáv ${lo}-${hi}, kályha mögött ${t3}`];
  return ["none", `KI marad: most ${f1(t2)}, várható ${f1(pred)}, sáv ${lo}-${hi}`];
}

// ---- eszközadatok (az f27/alerts.py megfelelői) ------------------------------------------------------
function scale(meta: any, code: string): number | null {
  const s = meta?.[code]?.scale;
  const n = Number(s);
  return s != null && Number.isFinite(n) ? Math.trunc(n) : null;
}
export function tempOf(st: Record<string, any>, meta: any): number | null {
  for (const code of ["va_temperature", "temp_current", "temperature"]) {
    const v = st?.[code];
    if (typeof v !== "number") continue;
    const sc = scale(meta, code);
    if (sc != null) return v / 10 ** sc;
    return Number.isInteger(v) && Math.abs(v) > 60 ? v / 10 : v;
  }
  return null;
}
export function wattsOf(st: Record<string, any>, meta: any): number | null {
  if (st?.switch === false) return 0;
  const v = st?.cur_power;
  if (typeof v !== "number") return null;
  const sc = scale(meta, "cur_power");
  return v / 10 ** (sc == null ? 1 : sc);
}
const openOf = (st: Record<string, any>) => { const v = st?.doorcontact_state ?? st?.contact_state; return v == null ? null : !!v; };
const parseTs = (s: any) => { const t = Date.parse(String(s || "")); return Number.isFinite(t) ? t : null; };
export function lastReport(d: { pink?: string; status?: Record<string, any>; ts?: string }): number | null {
  // _chg: az utolsó valódi értékváltás (a collect írja), mert a Tuya update_time-ja (_upd) beragadhat
  const u = Math.max(Number(d.status?._upd) || 0, Number(d.status?._chg) || 0), ts = parseTs(d.ts);
  if (u > 0) {
    const t = u * 1000;
    return d.pink && POWERED.has(d.pink) && ts != null && ts > t ? ts : t;
  }
  return ts;
}

// ---- Supabase REST, Tuya, push -------------------------------------------------------------------------
async function rest(method: string, path: string, body?: unknown, prefer = "") {
  const h: Record<string, string> = { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, Accept: "application/json" };
  if (body !== undefined) h["Content-Type"] = "application/json";
  if (prefer) h["Prefer"] = prefer;
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  if (!r.ok) throw new Error(`adatbázis ${r.status}`);
  return t ? JSON.parse(t) : null;
}
const getState = async (key: string) => (await rest("GET", `edge_state?select=value&key=eq.${key}`))?.[0]?.value ?? null;
const setState = (key: string, value: unknown) =>
  rest("POST", "edge_state?on_conflict=key", [{ key, value, updated_at: new Date().toISOString() }], "resolution=merge-duplicates,return=minimal");

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha256 = async (s: string) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
async function hmac(s: string) {
  const k = await crypto.subtle.importKey("raw", enc.encode(TUYA_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, enc.encode(s))).toUpperCase();
}
let token = "", tokenExp = 0;
async function tuya(method: string, url: string, body?: unknown, withToken = true) {
  const data = body === undefined ? "" : JSON.stringify(body);
  const t = String(Date.now()), nonce = crypto.randomUUID().replace(/-/g, "");
  const sts = [method, await sha256(data), "", url].join("\n");
  const sign = await hmac(TUYA_ID + (withToken ? token : "") + t + nonce + sts);
  const h: Record<string, string> = { client_id: TUYA_ID, t, nonce, sign_method: "HMAC-SHA256", sign, "Content-Type": "application/json" };
  if (withToken) h.access_token = token;
  const r = await fetch(TUYA_EP + url, { method, headers: h, body: data || undefined });
  const p = await r.json();
  if (!p.success) throw new Error(`Tuya ${p.code ?? r.status}`);
  return p.result;
}
async function ensureToken() {
  if (!token) {                                        // a "collect" függvény tokenje közös (edge_state)
    const s = await getState("tuya_token").catch(() => null);
    if (s?.token && Number(s.exp) > Date.now() + 120000) { token = s.token; tokenExp = Number(s.exp); }
  }
  if (token && Date.now() < tokenExp - 120000) return;
  token = "";
  const res = await tuya("GET", "/v1.0/token?grant_type=1", undefined, false);
  token = res.access_token; tokenExp = Date.now() + Number(res.expire_time || 7200) * 1000;
  await setState("tuya_token", { token, exp: tokenExp });
}
const statusOf = async (id: string) => {
  const out: Record<string, any> = {};
  for (const s of (await tuya("GET", `/v1.0/iot-03/devices/${id}/status`)) || []) out[s.code] = s.value;
  return out;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function push(title: string, msg: string, high = false) {
  const topic = env("NTFY_TOPIC").trim();
  if (!topic) return;
  const b64 = btoa(String.fromCharCode(...enc.encode(title)));
  await fetch((env("NTFY_URL").trim() || "https://ntfy.sh").replace(/\/$/, "") + "/" + encodeURIComponent(topic), {
    method: "POST", body: msg,
    headers: { Title: /^[\x20-\x7e]*$/.test(title) ? title : `=?UTF-8?B?${b64}?=`, Priority: high ? "high" : "default",
      Tags: high ? "warning" : "fire", "Content-Type": "text/plain; charset=utf-8" },
  }).then((r) => r.text()).catch(() => {});
}

// ---- egy kör --------------------------------------------------------------------------------------------
type State = Record<string, any>;
export async function run(mode: string) {
  const now = Date.now();
  const iso = (ms: number | null | undefined) => (ms == null ? null : new Date(ms).toISOString());
  const state: State = (await getState("stove")) || {};
  state.guests ||= {}; state.stays ||= {}; state.ignore ||= {}; state.seen ||= {};
  const entry: Record<string, any> = { t: new Date(now).toISOString(), mode, src: "edge" };
  try {
    const devs: any[] = await rest("GET", "devices?select=pink,tuya_device_id,meta");
    const dev: Record<string, any> = Object.fromEntries(devs.map((d) => [d.pink, d]));
    const latest: any[] = await rest("GET", "device_latest?select=pink,ts,online,status");
    const snap: Record<string, any> = {};
    for (const r of latest) snap[r.pink] = { ...r, meta: dev[r.pink]?.meta };
    const tval = (p: string) => {
      const d = snap[p];
      if (!d || d.online === false) return null;
      const lr = lastReport(d), ts = parseTs(d.ts);
      const t = Math.max(lr ?? -Infinity, ts ?? -Infinity);
      const maxH = p === "12" || p === "13" ? 24 : 12;
      return !Number.isFinite(t) || now - t > maxH * H ? null : tempOf(d.status || {}, d.meta);
    };
    // a nagy szoba trendje
    const since4 = new Date(now - 4 * H).toISOString(), since3 = new Date(now - 3 * H).toISOString();
    const hist: any[] = await rest("GET", `device_status?select=pink,ts,status&pink=eq.2&ts=gte.${since4}&order=ts.asc&limit=500`);
    const meta2 = dev["2"]?.meta;
    const hpts: Pt[] = [];
    for (const r of hist) {
      const v = tempOf(r.status || {}, meta2), t = lastReport({ ...r });
      if (v != null && t != null && now - t <= 3 * H) hpts.push([t, v]);
    }
    const prev: any[] = await rest("GET", `device_status?select=pink,ts,status&pink=eq.2&ts=lt.${since3}&order=ts.desc&limit=1`);
    let anchor = prev.length ? tempOf(prev[0].status || {}, meta2) : null;
    if (hist.length && anchor == null) {
      const older = hist.filter((r) => (lastReport({ ...r }) ?? now) < now - 3 * H).map((r) => tempOf(r.status || {}, meta2)).filter((v) => v != null) as number[];
      anchor = older.length ? older[older.length - 1] : null;
    }
    const t2 = tval("2");
    const pts = series(hpts, anchor, now, t2);
    // időjárás
    const wx: any[] = await rest("GET", `weather_hourly?select=ts,temp,radiation&ts=gte.${new Date(now - H).toISOString()}&order=ts.asc&limit=24`);
    const temps = wx.map((w) => w.temp).filter((v) => v != null) as number[];
    const rad = wx.find((w) => w.radiation != null)?.radiation ?? null;
    // a következő 12 óra előrejelzése a plafonhoz: átlagos kinti hőfok és várható napsütés (kWh/m²)
    const fut = wx.filter((w) => Date.parse(w.ts) >= now - 0.5 * H).slice(0, 12);
    const ft = fut.map((w) => w.temp).filter((v) => v != null) as number[];
    const fr = fut.map((w) => w.radiation).filter((v) => v != null) as number[];
    const tOutMean12 = ft.length ? ft.reduce((x, y) => x + y, 0) / ft.length : null;
    const sun12 = fr.length ? fr.reduce((x, y) => x + y, 0) / 1000 : null;
    // gázkonvektor-jel
    const gh: any[] = await rest("GET", `device_status?select=pink,ts,status&pink=in.(1,12)&ts=gte.${new Date(now - 28 * H).toISOString()}&order=ts.asc&limit=1000`);
    const gser: Record<string, Pt[]> = { "1": [], "12": [] };
    for (const r of gh) {
      const v = tempOf(r.status || {}, dev[r.pink]?.meta), t = parseTs(r.ts);
      if (v != null && t != null) gser[r.pink].push([t, v]);
    }
    // foglalások
    const today = bpDate(now);
    const yday = bpDate(now - 24 * H);
    let rows: Bk[] = await rest("GET", `bookings?select=source,kind,start_date,end_date&end_date=gte.${yday}&order=start_date.asc&limit=200`);
    const known: Record<string, string> = state.stays;
    const seen: Record<string, string> = state.seen;
    rows = mergeStays(rows, known, seen, today);
    rows = keepStarted(rows, known, today, seen);
    const cut = bpDate(now - 14 * 24 * H);
    for (const k of Object.keys(known)) if (k.slice(k.lastIndexOf(":") + 1) < cut) delete known[k];
    for (const k of Object.keys(seen)) if (k.slice(k.lastIndexOf(":") + 1) < cut) delete seen[k];
    // a tulaj szerint nem valódi vendég (pl. lemondás után beragadt naptár): "ures" mód jelöli meg a mostanit
    const ign: Record<string, string> = state.ignore;
    if (mode === "ures") {
      const cur = stayInfo(rows, now).guest_key;
      if (cur) ign[cur] = new Date(now).toISOString();
      entry.ignored = cur || null;
    }
    for (const k of Object.keys(ign)) if (k.slice(k.lastIndexOf(":") + 1) < cut) delete ign[k];
    rows = rows.filter((r) => !ign[`${r.source}:${r.start_date}:${r.end_date}`]);
    const stay = stayInfo(rows, now);
    if (stay.checkout != null) state.co = iso(stay.checkout);      // ebből tudja az 5 perces figyelő, mikor van 10:00
    const sync: any[] = await rest("GET", "calendar_sync?select=source,synced_at").catch(() => []);
    const got: Record<string, number> = {};
    for (const r of sync || []) { const t = parseTs(r.synced_at); if (t != null) got[r.source] = t; }
    const fresh = ["airbnb", "booking"].every((s) => got[s] != null && now - got[s] >= 0 && now - got[s] < SYNC_FRESH_MS);
    // élő kapcsolóállás és mért W a Tuyából
    await ensureToken();
    const pid = dev["P"]?.tuya_device_id, xid = dev["X5"]?.tuya_device_id;
    const st = await statusOf(pid);
    const sw: Record<string, any> = { switch_1: st.switch_1, switch_2: st.switch_2, switch_3: st.switch_3 };
    const stage = Object.values(sw).filter((v) => v === true).length;
    const xs = xid ? await statusOf(xid) : null;
    const w = xs ? wattsOf(xs, dev["X5"]?.meta) : null;
    const win: Record<string, boolean | null> = {};
    for (const p of WINDOWS) win[p] = openOf(snap[p]?.status || {});
    // szobaablakok a naplóból (percre pontos nyitás, csukás); az offline érzékelő nem számít nyitottnak
    const wrows: any[] = await rest("GET", `device_status?select=pink,ts,status&pink=in.(${ROOM_WINDOWS})&ts=gte.${new Date(now - 26 * H).toISOString()}&order=ts.asc&limit=1000`);
    const wr = [...wrows, ...ROOM_WINDOWS.map((p) => snap[p]).filter(Boolean)]
      .filter((r) => snap[r.pink]?.online !== false).map((r) => ({ pink: r.pink, t: parseTs(r.ts) ?? 0, open: openOf(r.status || {}) }));
    const ws = winState(wr, now);
    if (ws.since == null) state.win = null;
    else state.win ||= { since: iso(ws.since), offs: 0 };
    // kézi beavatkozás
    const mine = state.set;
    let ov = state.override;
    // a tulaj időzítője (Switch 3 OFF) nem a vendég gesztusa
    const psw = state.sw;
    if (psw?.s?.switch_3 === true && sw.switch_3 === false && sw.switch_1 === psw.s.switch_1 && sw.switch_2 === psw.s.switch_2 &&
        timerBetween(Date.parse(psw.at), now)) {
      state.timer_at = new Date(now).toISOString();
      if (mine) mine.stage = stage;
      if (ov) ov.stage = stage;
      state.last_stage = stage;
      entry.timer = true;
    }
    state.sw = { s: sw, at: new Date(now).toISOString() };
    // a vendég gesztusai foglalásonként; új vendégnél üres lappal indul
    if (state.pref?.guest_key !== stay.guest_key) state.pref = { guest_key: stay.guest_key, g: [] };
    const from = manualFrom(stage, mine ? mine.stage || 0 : null, state.last_stage ?? null, ov ? ov.stage : null);
    state.last_stage = stage;
    if (from != null) {
      const kind = stage > from ? "on" : "off";
      ov = { kind, at: new Date(now).toISOString(), stage, from, t2, guest_key: stay.guest_key };
      state.override = ov;
      const g = (state.guests[stay.guest_key || "?"] ||= { on_at: [], off_at: [] });
      const pre = beforeGuest(stay, now);
      if (!pre) g[kind === "on" ? "on_at" : "off_at"].push({ t: ov.at, t2, stage, from, t1: tval("1"), t3: tval("3"), band: band(now, state.pref.off ?? 0) });   // örökre megmarad: ebből tanulunk
      entry.override_detected = ov;
      if (stay.guest_key) state.pref.g.push({ at: now, kind, stage, from, t2, win: false, pre,
        timer: kind === "on" && !!state.timer_at && now - Date.parse(state.timer_at) < H,
        press: await pressedAt(sw, now) });
    }
    if (ov && ov.guest_key !== stay.guest_key) { delete state.override; ov = null; }
    // „Te voltál?” (040): amire a tulaj azt felelte, hogy ő kapcsolt, az nem a vendég kérése (pontosan arra az egyre)
    const mv = await getState("stove_mine").catch(() => null);
    for (const g of state.pref.g) if ((mv?.own || []).includes(g.at)) g.own = true;
    const mineAt = (mv?.at || []).map((x: string) => Date.parse(x)).filter(Number.isFinite);
    // szellőztetés közbeni kapcsolás-e: minden körben újraszámolva, mert a nyitás hossza csak a becsukáskor derül ki
    if (wrows.length) for (const g of state.pref.g) if (now - g.at < 24 * H) g.win = airedMin(wr, g.at, now) >= AIRED_MIN;
    // szellőztetés mint gyenge „melegem van” jel; és elmentek-e a kikapcsoláskor (bejárati ajtó)
    const pres = (await rest("GET", "presence?select=state,last_at,last_kind,signals&id=eq.1").catch(() => []))?.[0];
    try {
      const G: Gest[] = state.pref.g;
      if (stay.guest_key) for (const x of airings(wr, now)) {
        let g = G.find((y) => y.kind === "air" && Math.abs(y.at - x.at) < 60000);
        if (!g) {
          if (now - x.at > 4 * H) continue;                 // a szoba akkori hőfoka 4 óráig van kéznél
          const h2 = hist.map((r) => [parseTs(r.ts) ?? 0, tempOf(r.status || {}, meta2)] as [number, number | null]).filter((p) => p[1] != null) as Pt[];
          g = { at: x.at, kind: "air", stage, from: stage, t2: atOrBefore(h2, x.at) ?? anchor ?? t2, pre: beforeGuest(stay, x.at) };
          if (g.t2 == null || g.t2 < AIR_WARM_C) g.skip = "nem volt meleg";
          else if (staffTime(rows, x.at)) g.skip = "takarító";
          else if ((pres?.signals || []).some((s: any) => ["főzés", "zuhany"].includes(s.kind) && Date.parse(s.at) > x.at - H && Date.parse(s.at) < x.at + 0.25 * H)) g.skip = "főzés, zuhany";
          G.push(g);
        }
        g.min = Math.round(x.min);
        if (!g.skip && G.some((y) => y.kind === "on" && (y.press ?? y.at) > x.at - H && (y.press ?? y.at) < x.end + 0.5 * H)) g.skip = "közben feltekerte";
      }
      G.sort((x, y) => x.at - y.at);
      const offs = G.filter((g) => g.kind === "off" && g.stage === 0 && !g.left && now - g.at < 2 * H);
      if (offs.length) {
        const door: any[] = await rest("GET", `device_status?select=ts,status&pink=eq.5&ts=gte.${new Date(now - 3 * H).toISOString()}&order=ts.asc&limit=200`);
        const op = door.filter((r) => openOf(r.status || {})).map((r) => parseTs(r.ts) ?? 0);
        for (const g of offs) { const p = g.press ?? g.at; if (op.some((t) => t > p - 5 * 60000 && t < p + 30 * 60000)) g.left = true; }
      }
    } catch (e) { entry.air_error = String((e as Error)?.message || e).slice(0, 60); }
    const pr = prefOf(state.pref.g, mineAt), prevOff = state.pref.off ?? 0;
    state.pref.off = pr.off; state.pref.why = pr.why;
    entry.pref = { off: pr.off, why: pr.why };
    // gáz
    const gs = gasSignal(gser["12"], gser["1"], now, rad);
    gs.est = gasPower(gser["12"], gser["1"], now);
    let gst = state.gas || {};
    if (gs.boost) gst = { since: gst.since || new Date(now).toISOString(), seen: new Date(now).toISOString(), sig: gs };
    else if (gst.seen && (now - Date.parse(gst.seen) > GAS_HOLD_H * H || (gs.base != null && gs.gap != null && gs.gap < gs.base + 0.4))) gst = {};
    state.gas = gst;
    entry.gas = gs;
    // jelenlét (a "collect" függvény írja): ha 8 órán belül volt jel, nem vesszük üresnek a lakást
    const presT = pres?.last_at ? Date.parse(pres.last_at) : null;
    const presenceRecent = presenceRecentOf(presT, rows, now);
    entry.presence = pres ? { last_at: pres.last_at, last_kind: pres.last_kind } : null;
    // az utolsó 24 óra műveletei
    const acts: any[] = await rest("GET", `stove_log?select=t,mode:entry->>mode&done=eq.true&t=gte.${new Date(now - 24 * H).toISOString()}`).catch(() => []);
    const auto = autoCount(acts.map((a) => a.mode));
    const last = state.last_action;
    const ctx: Ctx = {
      now, t2, tr2: trend(pts, now), t3: tval("3"), t12: tval("12"), stage, s3_on: sw.switch_3 === true,
      windows_open: ws.since != null, fresh, guest_key: stay.guest_key,
      checkout: stay.checkout, next_arrival: stay.next_arrival, arrival: stay.arrival ?? null, left: stay.left ?? null,
      t_out_min: temps.length ? Math.min(...temps.slice(0, 12)) : null,
      last_action: last ? { kind: last.kind, at: Date.parse(last.at), pause: !!last.pause, cap: !!last.cap, win: !!last.win } : null,
      pref: pr.off, warm_at: warmAt(state.pref.g, mineAt), win_open_h: ws.since == null ? null : (now - ws.since) / H,
      win_closed_h: ws.closed == null ? null : (now - ws.closed) / H, win_offs: state.win?.offs ?? 0,
      actions_24h: acts.length, auto_24h: auto, gas_high: Object.keys(gst).length > 0, check_gap_h: CHECK_GAP_H, presence_recent: presenceRecent,
      override: ov ? { kind: ov.kind, at: Date.parse(ov.at), guest_key: ov.guest_key, stage: ov.stage } : null,
      t_out_now: temps.length ? temps[0] : null, t_out_mean12: tOutMean12, sun12,
    };
    let lowRows: Parameters<typeof lowOnOne>[0] = [];
    // előrejelzés: a saját napló utolsó 2 napja (mért W, hőfokok, kint, ablak) és az órás időjárás-előrejelzés
    try {
      const lg: any[] = await rest("GET", `stove_log?select=t,w:entry->w,t1:entry->t1,t2:entry->t2,to:entry->t_out_now,win:entry->windows_open,stage:entry->stage,band:entry->band&t=gte.${new Date(now - 49 * H).toISOString()}&order=t.asc&limit=400`);
      const num = (x: any) => (typeof x === "number" ? x : null);
      lowRows = lg.map((r) => ({ t: Date.parse(r.t), stage: num(r.stage), t2: num(r.t2), band: r.band ?? null, win: r.win === true }));
      const hr: HRow[] = lg.map((r) => ({ t: Date.parse(r.t), w: num(r.w), t1: num(r.t1), t2: num(r.t2), to: num(r.to), win: r.win === true }));
      hr.push({ t: now, w, t1: tval("1"), t2, to: ctx.t_out_now ?? null, win: ctx.windows_open });
      const fu = wx.filter((x) => x.temp != null).map((x) => [Date.parse(x.ts), x.temp, x.radiation ?? 0] as [number, number, number]);
      ctx.fc = t2 == null ? null : forecast(hr, fu, now, w ?? stage * 1040);
    } catch (e) { ctx.fc = null; entry.fc_error = String((e as Error)?.message || e).slice(0, 60); }
    entry.fc = ctx.fc;
    let action: string, reason: string;
    if (mode === "be2") [action, reason] = stage < 2 ? ["on2", "a tulaj kérése: 2 fokozat"] : ["none", "már legalább 2 fokozaton"];
    else if (mode === "le1") [action, reason] = stage >= 2 ? ["down", "a tulaj kérése: vissza 1-esre"] : ["none", "nincs 1-esnél feljebb"];
    else if (mode === "le2") [action, reason] = ctx.s3_on ? ["off3", "a tulaj kérése: vissza 2-esre"] : ["none", "a 3. fokozat nem megy"];
    else [action, reason] = decide(ctx);
    Object.assign(entry, {
      t2, tr2: ctx.tr2, t3: ctx.t3, t1: tval("1"), t4: tval("4"), t12: ctx.t12, t13: tval("13"), stage, s3_on: ctx.s3_on, w,
      windows_open: ctx.windows_open, fresh, guest_key: stay.guest_key, checkout: iso(stay.checkout),
      next_arrival: iso(stay.next_arrival), arrival: iso(stay.arrival), t_out_now: temps.length ? temps[0] : null,
      check_gap_h: CHECK_GAP_H, t_out_min: ctx.t_out_min, actions_24h: acts.length, auto_24h: auto, gas_high: ctx.gas_high,
      switches: sw, windows: win, action, reason, done: false,
      t_out_mean12: tOutMean12, sun12, peak: t2 != null && stage > 0 ? Math.round(peakAt(ctx, stage) * 100) / 100 : null,
    });
    if ((mode === "dontes" || mode === "be2" || mode === "le1" || mode === "le2" || mode === "ures") && action !== "none") {
      const offCodes = ["switch_3", "switch_2", "switch_1"].filter((c) => sw[c] === true).map((c) => [c, false]);
      const codes: [string, boolean][] = ({
        on1: [["switch_1", true]], off3: [["switch_3", false]], off: offCodes, pause: offCodes,
        on2: ["switch_1", "switch_2"].filter((c) => sw[c] !== true).map((c) => [c, true]),
        down: ["switch_3", "switch_2"].filter((c) => sw[c] === true).map((c) => [c, false]),
      } as Record<string, any>)[action] || [];
      for (let i = 0; i < codes.length; i++) {
        if (i) await sleep(GAP_MS);
        await tuya("POST", `/v1.0/iot-03/devices/${pid}/commands`, { commands: [{ code: codes[i][0], value: codes[i][1] }] });
      }
      await sleep(5000);
      const st2 = await statusOf(pid);
      const stage2 = ["switch_1", "switch_2", "switch_3"].filter((c) => st2[c] === true).length;
      Object.assign(entry, { done: true, stage_after: stage2 });
      const kind = mode === "le2" ? "down" : ({ on1: "on", on2: "on", down: "down" } as Record<string, string>)[action] || "off";
      const cap = reason.startsWith(CAP_TAG);
      const hardWord = cap ? (reason.includes("most 23,5") ? "23,5 °C-os plafon" : "23 °C-os plafon") : reason.startsWith(WIN_TAG) ? WIN_TAG : reason.startsWith(HI_TAG) ? HI_TAG : reason.startsWith(LO_TAG) ? "20 °C-os alsó határ" : "";
      state.last_action = { kind, at: new Date(now).toISOString(), pause: action === "pause", cap, win: reason.startsWith(WIN_TAG) };
      if (reason.startsWith(WIN_TAG) && state.win) state.win.offs++;
      state.set = { stage: stage2, at: new Date(now).toISOString() };
      state.last_stage = stage2;
      if (action !== "off3" || mode === "le2") delete state.override;
      const word = ({ on1: "BE (1-es fokozat)", on2: "2-es fokozat", off: "KI", pause: "KI (éjszakai szünet)", down: "vissza 1-esre", off3: "3. fokozat KI" } as Record<string, string>)[action];
      await push(hardWord ? `${TAG} kályha: ${hardWord}, ${word}` : `${TAG} kályha: ${word}`, `${reason}\nNagy szoba ${t2 == null ? "?" : f1(t2)} °C, kályha mögött ${ctx.t3 == null ? "?" : f1(ctx.t3)} °C. Most ${stage2} fokozat.`);
    } else if (!mine) {
      state.set = { stage, at: new Date(now).toISOString() };
    }
    entry.band = band(now, pr.off);
    if (mode === "dontes") {
      if (pr.off !== prevOff && stay.guest_key) {
        const [l, h] = band(now, pr.off);
        await push(`${TAG} kályha: a vendég ${pr.off > prevOff ? "melegebbet" : "hűvösebbet"} szeretne`,
          `A célsáv most ${f1(l)}-${f1(h)} °C (eltolás ${pr.off > 0 ? "+" : ""}${f1(pr.off)}). Ha te kapcsoltál: a dashboard 2 óráig megkérdezi, ott tartsd nyomva az „Én voltam” gombot.`);
      }
      // nyitott ablak: ha kétszer lekapcsoltuk és megint fűt, vagy 2 órája nyitva: egyszer szólunk
      if (state.win && !state.win.told && stage > 0 && action === "none" && state.win.offs >= WIN_MAX_OFFS) {
        state.win.told = true;
        await push(`${TAG} kályha: nyitott ablaknál fűt`, "Kétszer lekapcsoltam, a vendég újra bekapcsolta. Többször nem kapcsolok, amíg az ablak nyitva van.", true);
      }
      if (state.win && !state.win.long && now - Date.parse(state.win.since) > WIN_LONG_H * H && (ctx.t_out_now ?? 0) < 15) {
        state.win.long = true;
        await push(`${TAG}: 2 órája nyitva egy szobaablak`, `Kint ${ctx.t_out_now ?? "?"} °C. A kályha addig nem fűt. Ha az ablak csukva van, az érzékelő ragadt be.`, true);
      }
    }
    // fantomvendég: a naptár szerint bent van, de az érkezés óta semmi jel; foglalásonként egyszer szól
    entry.ghost = ghostGuest(stay, presT, now);
    state.ghost ||= {};
    for (const k of Object.keys(state.ghost)) if (k.slice(k.lastIndexOf(":") + 1) < cut) delete state.ghost[k];
    if (mode === "dontes" && entry.ghost && stay.guest_key && !state.ghost[stay.guest_key]) {
      state.ghost[stay.guest_key] = new Date(now).toISOString();
      await push(`${TAG} kályha: vendég a naptárban, de semmi jel`,
        `A naptár szerint vendég van bent (${stay.guest_key.split(":")[1]} óta), de az érkezés óta ${GHOST_H}+ órája nem volt ajtónyitás, melegvíz, főzés vagy ablaknyitás. Ha nincs vendég: Kályha-szabályzó telepítése (Supabase) > ures. A kályha most ${entry.stage_after ?? stage} fokozaton.`, true);
    }
    // hideg vendéggel: javaslat a tulajnak a 2-es fokozatra (azt csak ő kapcsolhatja), 6 óránként legfeljebb egyszer
    if (mode === "dontes" && t2 != null && (t2 < 19.5 || (ctx.fc != null && minIn(ctx.fc.one) < 19.7)) && (stay.guest_key || presenceRecent) && (entry.stage_after ?? stage) <= 1) {
      const prevCold = await getState("stove_cold").catch(() => null);
      if (!prevCold || now - Date.parse(prevCold.ts) > 6 * H) {
        await push(`${TAG} kályha: hideg van, 2-es fokozat?`, `A nagy szoba ${f1(t2)} °C, ${ctx.fc ? `1-es fokozattal ${FLOOR_H} órán belül a legalacsonyabb kb. ${f1(minIn(ctx.fc.one))} °C, ` : ""}vendég van bent, az 1-es fokozat kevés lehet (olcsóbb a gázkonvektort feljebb venni). A 2-es fokozat: Kályha-szabályzó telepítése (Supabase) > be2.`, true);
        await setState("stove_cold", { ts: new Date(now).toISOString(), t2 });
      }
    }
    // az 1-es fokozat LOW_PUSH_H órája nem éri el a célsávot: 2-est csak a tulaj kapcsolhat, 6 óránként legfeljebb egyszer kérdezünk
    lowRows.push({ t: now, stage: entry.stage_after ?? stage, t2, band: entry.band, win: ctx.windows_open });
    entry.low3 = lowOnOne(lowRows, now);
    const leftH = stay.checkout != null ? (stay.checkout - now) / H : 99;
    if (mode === "dontes" && entry.low3 && stay.guest_key && !stay.arrival && leftH > 6 && ctx.fc && ctx.fc.one[1] < entry.band[0]
        && !(state.low_push && now - Date.parse(state.low_push) < 6 * H)) {
      state.low_push = new Date(now).toISOString();
      await push(`${TAG} kályha: kell-e 2-es fokozat?`, `A nagy szoba ${LOW_PUSH_H} órája a célsáv alatt van: most ${f1(t2 as number)} °C, a cél ${f1(entry.band[0])}-${f1(entry.band[1])} °C, 1-esen 6 óra múlva kb. ${f1(ctx.fc.one[FLOOR_H - 1])} °C lenne. A gázkonvektor feltekerése olcsóbb. A 2-es: Kályha-szabályzó telepítése (Supabase) > be2.`);
    }
  } catch (e) {
    const msg = String((e as Error)?.message || e).slice(0, 120);
    Object.assign(entry, { error: "hiba", msg, action: entry.action || "none" });
    const prevErr = await getState("stove_error").catch(() => null);
    if (!prevErr || now - Date.parse(prevErr.ts) > 6 * H) await push(`${TAG} kályha-szabályzó: HIBA`, msg + (msg.includes("28841002") ? "\nA Tuya-előfizetés lejárt: hosszabbítás kell." : ""), true);
    await setState("stove_error", { ts: new Date(now).toISOString(), msg }).catch(() => {});
  }
  // a napló örökre megmarad (a tulaj, 2027.01.02.), kb. 30 MB/év
  await rest("POST", "stove_log", [{ t: entry.t, done: !!entry.done, action: entry.action || "none", entry }], "return=minimal");
  await setState("stove", state);
  return entry;
}

/** A mostani kapcsolóállás kezdete kb. 5 percre (a gyors gyűjtő sorai), hogy ne a félórás kör ideje számítson. */
async function pressedAt(sw: Record<string, any>, now: number): Promise<number> {
  try {
    const rs: any[] = await rest("GET", `device_status?select=ts,status&pink=eq.P&ts=gte.${new Date(now - 45 * 60000).toISOString()}&order=ts.desc&limit=50`);
    let at = now;
    for (const r of rs) {
      if (!["switch_1", "switch_2", "switch_3"].every((k) => r.status?.[k] === sw[k])) break;
      at = parseTs(r.ts) ?? at;
    }
    return at;
  } catch (_) { return now; }
}

/** Kell-e az ablakfigyelőnek kapcsolnia (csak az adatbázist olvassa, Tuya-hívás nélkül). */
async function windowDue(now: number): Promise<boolean> {
  const lt: any[] = await rest("GET", `device_latest?select=pink,ts,online,status&pink=in.(P,${ROOM_WINDOWS})`);
  const by: Record<string, any> = Object.fromEntries(lt.map((r) => [r.pink, r]));
  const s = by.P?.status || {};
  if (![s.switch_1, s.switch_2, s.switch_3].some((v) => v === true)) return false;
  const open = ROOM_WINDOWS.filter((p) => by[p] && by[p].online !== false && openOf(by[p].status || {}) === true);
  if (!open.length) return false;
  const rows: any[] = await rest("GET", `device_status?select=pink,ts,status&pink=in.(${open})&ts=gte.${new Date(now - 26 * H).toISOString()}&order=ts.asc&limit=1000`);
  const w = winState([...rows, ...open.map((p) => by[p])].map((r) => ({ pink: r.pink, t: parseTs(r.ts) ?? 0, open: openOf(r.status || {}) })), now);
  if (w.since == null || now - w.since < WIN_OPEN_H * H) return false;
  return ((await getState("stove"))?.win?.offs ?? 0) < WIN_MAX_OFFS;
}

/** A kijelentkezés utáni első negyedórában megy-e még a kályha: ilyenkor nem várjuk meg a félórás kört (csak az adatbázist olvassa). */
async function checkoutDue(now: number): Promise<boolean> {
  const co = Date.parse((await getState("stove"))?.co || "");
  if (!(now >= co && now - co < 0.26 * H)) return false;
  const s = (await rest("GET", "device_latest?select=pink,status&pink=eq.P"))?.find((r: any) => r.pink === "P")?.status || {};
  return [s.switch_1, s.switch_2, s.switch_3].some((v) => v === true);
}

const handler = async (req: Request) => {
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
  if (req.method !== "POST" || !CRON_KEY || req.headers.get("x-cron-key") !== CRON_KEY) return json({ ok: false }, 401);
  let body: any = {};
  try { body = await req.json(); } catch (_) { body = {}; }
  try {
    const cfg = (await getState("stove_mode")) || { mode: "szaraz" };
    // a hívás kérhet egyszeri módot (szaraz, vagy a tulaj kérésére be2); a "ki" mód mindent tilt
    let mode = cfg.mode || "szaraz";
    if (mode === "ki") return json({ ok: true, mode, skipped: true });
    // 5 percenkénti figyelő, a kijelentkezés (10:00) pillanatában is: csak akkor fut le egy teljes kör, ha szobaablak 15 perce nyitva van és a kályha megy
    if (body.mode === "ablak") {
      if (mode !== "dontes" || !(await windowDue(Date.now()) || await checkoutDue(Date.now()))) return json({ ok: true, mode, skipped: true });
    }
    if (body.mode === "szaraz") mode = "szaraz";
    if (body.mode === "be2" && body.confirm === "IGEN") mode = "be2";
    if (body.mode === "le1" && body.confirm === "IGEN") mode = "le1";
    if (body.mode === "le2" && body.confirm === "IGEN") mode = "le2";      // csak a 3. fokozat KI
    if (body.mode === "ures" && body.confirm === "IGEN") mode = "ures";
    const e = await run(mode);
    // csak a döntés szava és darabszámok (a válasz a workflow publikus logjába kerülhet)
    return json({ ok: !e.error, mode, action: e.action, done: !!e.done, error: e.error ? String(e.msg || "").slice(0, 40) : undefined });
  } catch (e) {
    return json({ ok: false, error: String((e as Error)?.message || e).slice(0, 60) }, 500);
  }
};
if ((globalThis as any).Deno?.serve && env("STOVE_TEST") !== "1") (globalThis as any).Deno.serve(handler);
export { handler };
