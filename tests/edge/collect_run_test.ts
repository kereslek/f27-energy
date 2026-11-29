// COLLECT_TEST=1 deno test --allow-env tests/edge/collect_run_test.ts  (egy teljes kör utánzott Supabase-zel és Tuyával)
import { assert, assertEquals } from "jsr:@std/assert@1";

Deno.test("run: eszközlista -> device_status, ablaknapló, élő riasztás pushsal, életjel", async () => {
  for (const [k, v] of Object.entries({ SUPABASE_URL: "https://sb.test", SITE_SECRET: "sk", TUYA_ACCESS_ID: "id",
    TUYA_ACCESS_SECRET: "sec", COLLECT_CRON_KEY: "ck", NTFY_TOPIC: "topic", OPEN_HEAT: "1", SITE_TAG: "F27" })) Deno.env.set(k, v);
  const now = Date.now(), old = new Date(now - 20 * 60000).toISOString();
  const db: Record<string, any[]> = {
    devices: [{ pink: "9", role: "contact", tuya_device_id: "d9", meta: null }, { pink: "X5", role: "breaker", tuya_device_id: "d5", meta: { cur_power: { scale: 1 } } }],
    device_latest: [{ pink: "9", ts: old, online: true, status: { doorcontact_state: false, battery_percentage: 80, _upd: Math.floor((now - 3600000) / 1000) } },
      { pink: "X5", ts: old, online: true, status: { switch: true, cur_power: 30000 } }],
    alert_state: [{ rule_key: "open_heat:9", active: false, since: new Date(now - 15 * 60000).toISOString(), last_sent: null, last_text: null }],
    alert_settings: [{ config: {} }], edge_state: [], device_status: [], alert_log: [],
  };
  const pushes: any[] = [];
  (globalThis as any).fetch = async (u: string, init: any = {}) => {
    const url = new URL(u), m = init.method || "GET";
    const ok = (b: unknown) => new Response(JSON.stringify(b), { status: 200 });
    if (url.host === "ntfy.sh") { pushes.push({ title: init.headers.Title, body: init.body }); return new Response("{}"); }
    if (url.host.startsWith("openapi")) {
      if (url.pathname === "/v1.0/token") return ok({ success: true, result: { access_token: "tok", expire_time: 7200 } });
      if (url.pathname.endsWith("/devices")) return ok({ success: true, result: { has_more: false, devices: [
        { id: "d9", online: true, update_time: now - 3600000, status: [{ code: "doorcontact_state", value: true }, { code: "battery_percentage", value: 80 }] },
        { id: "d5", online: true, update_time: now - 60000, status: [{ code: "switch", value: true }, { code: "cur_power", value: 30480 }] }] } });
      if (url.pathname.endsWith("/logs")) return ok({ success: true, result: { has_next: false, logs: [{ event_time: now - 12 * 60000, code: "doorcontact_state", value: "true" }] } });
      throw new Error("ismeretlen Tuya " + url.pathname);
    }
    const table = url.pathname.replace("/rest/v1/", "");
    if (m === "GET") return ok(db[table] ?? []);
    const body = JSON.parse(init.body);
    if (table === "edge_state" || table === "alert_state") {
      const k = table === "edge_state" ? "key" : "rule_key";
      for (const r of body) { db[table] = db[table].filter((x) => x[k] !== r[k]); db[table].push(r); }
    } else db[table].push(...body);
    return new Response("", { status: 201 });
  };
  const mod = await import("../../supabase/functions/collect/index.ts");
  const bad = await mod.handler(new Request("https://x/", { method: "POST" }));
  assertEquals(bad.status, 401);
  const res = await mod.handler(new Request("https://x/", { method: "POST", headers: { "x-cron-key": "ck" } }));
  const j = await res.json();
  assertEquals(res.status, 200, JSON.stringify(j));
  assertEquals(j.received, 2);
  assertEquals(j.log_events, 1);                     // az update_time nem nőtt, az állapot igen
  assert(j.log_checked >= 1);
  assert(db.device_status.some((r) => r.pink === "9" && r.status._src === "log"));
  assert(db.device_status.some((r) => r.pink === "9" && r.status.doorcontact_state === true && !r.status._src));
  assertEquals(pushes.length, 1);
  assert(/ablak nyitva fűtés közben/.test(pushes[0].body), pushes[0].body);
  assert(db.alert_log.some((r) => r.rule_key === "open_heat:9" && r.kind === "fired" && r.channels === "push"));
  assert(db.alert_state.find((r) => r.rule_key === "open_heat:9").active);
  assert(db.edge_state.find((r) => r.key === "collect").value.ts);
  assert(db.edge_state.find((r) => r.key === "tuya_token").value.token === "tok");
});
