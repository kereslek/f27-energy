// STOVE_TEST=1 deno test -A tests/edge/stove_run_test.ts  (egy teljes kályha-kör utánzott Supabase-zel és Tuyával)
import { assert, assertEquals } from "jsr:@std/assert@1";

Deno.test("run: szellőztetés, harmadik jel, 2-es fokozatot kérdező push, kapcsolás", async () => {
  for (const [k, v] of Object.entries({ SUPABASE_URL: "https://sb.test", SITE_SECRET: "sk", TUYA_ACCESS_ID: "id", TUYA_ACCESS_SECRET: "sec",
    STOVE_CRON_KEY: "ck", STOVE_TEST: "1", NTFY_TOPIC: "topic", SITE_TAG: "F27" })) Deno.env.set(k, v);
  const mod = await import("../../supabase/functions/stove/index.ts?run");
  const H = 3600000, NOW = mod.bpAt("2026-12-28", 14, 7), real = Date.now, realFetch = globalThis.fetch, realTimer = globalThis.setTimeout;
  const iso = (h: number) => new Date(NOW + h * H).toISOString();
  Date.now = () => NOW;
  (globalThis as any).setTimeout = (f: () => void) => { queueMicrotask(f); return 0; };       // a 3,5 mp-es szüneteket nem várjuk ki
  const gk = "airbnb:2026-12-26:2026-12-29";
  const log = (stage: number, t2: number) => Array.from({ length: 97 }, (_, i) => ({ t: iso(-48.5 + i / 2), w: stage * 1040, t1: 22, t2, to: 4, win: false, stage, band: [22, 22.5] }));
  const world = (o: Record<string, any>) => {
    const sw: Record<string, boolean> = { switch_1: o.stage > 0, switch_2: o.stage > 1, switch_3: o.stage > 2 }, pushes: string[] = [], cmds: any[] = [];
    const temp = (pink: string, v: number) => ({ pink, ts: iso(-0.1), online: true, status: { va_temperature: v * 10, _upd: Math.floor((NOW - 0.2 * H) / 1000) } });
    const db: Record<string, any[]> = {
      devices: ["1", "2", "3", "4", "12", "13", "P", "X5"].map((pink) => ({ pink, tuya_device_id: "d" + pink, meta: pink === "X5" ? { cur_power: { scale: 1 } } : { va_temperature: { scale: 1 } } })),
      device_latest: [temp("1", 22), temp("2", o.t2), temp("3", 33), temp("12", 23.5), { pink: "9", ts: iso(-0.5), online: true, status: { doorcontact_state: false } }],
      weather_hourly: Array.from({ length: 24 }, (_, i) => ({ ts: iso(i - 0.9), temp: 4, radiation: 0 })),
      bookings: [{ source: "airbnb", kind: "reservation", start_date: "2026-12-26", end_date: "2026-12-29" }],
      calendar_sync: ["airbnb", "booking"].map((source) => ({ source, synced_at: iso(-0.2) })),
      presence: [{ state: "bent", last_at: iso(-1), last_kind: "ablaknyitás", signals: o.signals || [] }],
      edge_state: [{ key: "stove", value: o.state }, { key: "tuya_token", value: { token: "t", exp: NOW + 5 * H } }],
      stove_log: log(o.stage, o.t2), device_status: o.ds || [],
    };
    (globalThis as any).fetch = async (u: string, init: any = {}) => {
      const url = new URL(u), m = init.method || "GET", ok = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
      if (url.host === "ntfy.sh") { pushes.push(init.body); return new Response("{}"); }
      if (url.host.startsWith("openapi")) {
        if (m === "POST") { const c = JSON.parse(init.body).commands; assertEquals(c.length, 1); cmds.push(c[0]); sw[c[0].code] = c[0].value; return ok({ success: true, result: true }); }
        return ok({ success: true, result: url.pathname.includes("dX5") ? [{ code: "switch", value: true }, { code: "cur_power", value: o.stage * 10400 }] : Object.entries(sw).map(([code, value]) => ({ code, value })) });
      }
      const table = url.pathname.replace("/rest/v1/", ""), q = url.searchParams;
      if (m === "DELETE") return new Response("", { status: 200 });
      if (m === "GET") {
        let r = db[table] ?? [];
        if (table === "edge_state") r = r.filter((x) => "eq." + x.key === q.get("key"));
        if (table === "stove_log" && q.get("done")) r = [];
        if (table === "device_status") {
          const p = q.get("pink")!, set = p.startsWith("eq.") ? [p.slice(3)] : p.slice(4, -1).split(",");
          const gte = q.getAll("ts").filter((x) => x.startsWith("gte.")).map((x) => Date.parse(x.slice(4)))[0] ?? -Infinity, lt = q.getAll("ts").filter((x) => x.startsWith("lt.")).map((x) => Date.parse(x.slice(3)))[0] ?? Infinity;
          r = r.filter((x) => set.includes(x.pink) && Date.parse(x.ts) >= gte && Date.parse(x.ts) < lt).sort((a, b) => (q.get("order")?.includes("desc") ? -1 : 1) * (Date.parse(a.ts) - Date.parse(b.ts)));
        }
        return ok(r);
      }
      for (const r of JSON.parse(init.body)) { if (table === "edge_state") db[table] = db[table].filter((x) => x.key !== r.key); db[table].push(r); }
      return new Response("", { status: 201 });
    };
    return { pushes, cmds, db, state: () => db.edge_state.find((x) => x.key === "stove")!.value };
  };
  const G = (h: number, kind: string, from: number, stage: number, t2: number) => ({ at: NOW + h * H, kind, from, stage, t2, win: false });
  const st = (o = {}) => ({ set: { stage: 1, at: iso(-5) }, last_stage: 1, stays: { "airbnb:2026-12-29": "2026-12-26" }, seen: { "airbnb:2026-12-29": "2026-12-28" }, pref: { guest_key: gk, off: 1, g: [G(-28, "on", 1, 3, 20.4), G(-21, "on", 1, 3, 21.9)] }, ...o });
  const win = (h: number, open: boolean) => ({ pink: "9", ts: iso(h), status: { doorcontact_state: open } });
  try {
    // 1. a szoba 3 órája a célsáv alatt az 1-essel: kérdez, nem kapcsol; a másodiknál 6 óráig hallgat
    let w = world({ stage: 1, t2: 21.4, state: st() }), e = await mod.run("dontes");
    assertEquals(e.error, undefined, e.msg); assertEquals([e.action, e.done, e.low3], ["none", false, true]);
    assertEquals(w.cmds, []); assert(w.pushes.some((p) => p.includes("be2")), w.pushes.join("|"));
    const n = w.pushes.length; e = await mod.run("dontes"); assertEquals(w.pushes.length, n);
    // 2. a vendég feltekeri 2-esre: a harmadik jel +1,5
    w = world({ stage: 2, t2: 21.4, state: st(), ds: [{ pink: "P", ts: iso(-0.4), status: { switch_1: true, switch_2: false, switch_3: false } }, { pink: "P", ts: iso(-0.2), status: { switch_1: true, switch_2: true, switch_3: false } }] });
    e = await mod.run("dontes");
    assertEquals([e.error, e.pref.off, e.band], [undefined, 1.5, [22.5, 23]]); assertEquals(w.state().pref.g.at(-1).press, NOW - 0.2 * H);
    // 3. a saját KI után, friss jellel, a sáv alatt: egyetlen parancs, 1-es BE
    w = world({ stage: 0, t2: 21.9, state: st({ set: { stage: 0, at: iso(-1.5) }, last_stage: 0, last_action: { kind: "off", at: iso(-1.5) }, pref: { guest_key: gk, off: 1, g: [G(-28, "on", 1, 3, 20.4), G(-2, "on", 2, 3, 21.7)] } }) });
    e = await mod.run("dontes");
    assertEquals([e.error, e.action, e.done, e.stage_after], [undefined, "on1", true, 1], e.reason); assertEquals(w.cmds, [{ code: "switch_1", value: true }]);
    // 4. két hosszú szellőztetés meleg szobában: -0,5; főzés utáni nem számít
    const ds = [{ pink: "2", ts: iso(-3.9), status: { va_temperature: 224 } }, win(-1, true), win(-0.6, false)];
    const old = { at: NOW - 6 * H, kind: "air", from: 1, stage: 1, t2: 22.4, min: 20 };
    w = world({ stage: 1, t2: 22.4, ds, state: st({ pref: { guest_key: gk, off: 0, g: [old] } }) }); e = await mod.run("szaraz");
    assertEquals([e.error, e.air_error, e.pref.off, w.state().pref.g.at(-1).min], [undefined, undefined, -0.5, 24]); assertEquals(w.cmds, []);
    w = world({ stage: 1, t2: 22.4, ds, signals: [{ at: iso(-1.3), kind: "főzés" }], state: st({ pref: { guest_key: gk, off: 0, g: [old] } }) }); e = await mod.run("szaraz");
    assertEquals([e.pref.off, e.pref.why.at(-1)], [0, "főzés, zuhany"]);
    // 5. kikapcsolás, majd bejárati ajtó: elmentek
    w = world({ stage: 0, t2: 21.5, ds: [{ pink: "5", ts: iso(-0.05), status: { doorcontact_state: true } }, { pink: "P", ts: iso(-0.2), status: { switch_1: false, switch_2: false, switch_3: false } }], state: st() }); e = await mod.run("szaraz");
    assertEquals([e.pref.off, e.pref.why.at(-1), e.air_error], [1, "elmentek", undefined]);
    // 6. „Te voltál?”: a tulaj válasza után a harmadik jel nem számít
    const own = st(); w = world({ stage: 1, t2: 21.9, state: own }); w.db.edge_state.push({ key: "stove_mine", value: { own: [NOW - 21 * H], guest: [NOW - 28 * H] } });
    e = await mod.run("szaraz"); assertEquals([e.error, e.pref.off, e.pref.why.slice(0, 2)], [undefined, 0.5, ["+", "tulaj"]]);
    // 7. kijelentkezés 10:00-kor: az 5 perces figyelő indítja a kört; hőmérő nélkül, régi naptárral, friss kézi BE mellett is KI
    const CO = mod.bpAt("2026-12-29", 10), hit = async () => (await (await mod.handler(new Request("https://x", { method: "POST", headers: { "x-cron-key": "ck" }, body: JSON.stringify({ mode: "ablak" }) }))).json());
    const end = (t: number, o: any = {}) => {
      Date.now = () => t;
      const w = world({ stage: 2, t2: 22, state: st({ set: { stage: 1, at: iso(-5) }, last_stage: 2, co: new Date(CO).toISOString(), override: { kind: "on", at: new Date(t - 0.4 * H).toISOString(), guest_key: gk, stage: 2 }, ...o }) });
      w.db.edge_state = w.db.edge_state.map((x) => x.key === "tuya_token" ? { ...x, value: { token: "t", exp: t + 5 * H } } : x);
      w.db.edge_state.push({ key: "stove_mode", value: { mode: "dontes" } });
      w.db.device_latest.push({ pink: "P", ts: new Date(t - 60000).toISOString(), online: true, status: { switch_1: true, switch_2: true, switch_3: false } });
      return w;
    };
    w = end(CO - 5 * 60000); assertEquals((await hit()).skipped, true); assertEquals(w.cmds, []);          // 9:55: még nem
    w = end(CO + 800); let r = await hit();
    assertEquals([r.ok, r.action, r.done], [true, "off", true]); assertEquals(w.cmds.map((c) => [c.code, c.value]), [["switch_2", false], ["switch_1", false]]);
    assert(w.pushes.some((p) => p.includes("kijelentkezés után")), w.pushes.join("|"));
    // túlmaradó: 11:07-kor látjuk, hogy újra bekapcsolta: egy óráig mehet, utána KI
    w = end(CO + 1.1 * H, { last_stage: 0, set: { stage: 0, at: new Date(CO).toISOString() }, override: null }); e = await mod.run("dontes");
    assertEquals([e.error, e.action, e.done, e.override_detected?.kind], [undefined, "none", false, "on"], e.reason); assertEquals(w.cmds, []);
    w = end(CO + 2.1 * H, { last_stage: 2, set: { stage: 0, at: new Date(CO).toISOString() }, override: { kind: "on", at: new Date(CO + 1.1 * H).toISOString(), guest_key: null, stage: 2 } }); e = await mod.run("dontes");
    assertEquals([e.error, e.action, e.done, e.stage_after], [undefined, "off", true, 0], e.reason);
  } finally { Date.now = real; globalThis.fetch = realFetch; globalThis.setTimeout = realTimer; }
});
