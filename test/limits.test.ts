import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { SingleFlight } from "../src/limits.js";
import { buildApp, DATABASE_URL } from "../src/app.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const admin = new pg.Pool({ connectionString: DATABASE_URL, max: 2 });
before(async () => { await admin.query(`create table if not exists events (id bigserial primary key, user_id int, day date, amount numeric)`);
  await admin.query(`insert into events (user_id, day, amount) select i, current_date - (i % 30), 1 from generate_series(1, 20000) i where not exists (select 1 from events limit 1)`); });
after(async () => { await admin.end(); });

test("20 identical requests at once run the work once", async () => {
  const sf = new SingleFlight<number>(0); let runs = 0;
  const out = await Promise.all(Array.from({ length: 20 }, () => sf.run("k", async () => { runs++; await sleep(30); return 42; })));
  assert.equal(runs, 1); assert.deepEqual(new Set(out), new Set([42]));
});

test("a short cache answers repeats without running again, and expires", async () => {
  const sf = new SingleFlight<number>(50); let runs = 0; const f = async () => ++runs;
  await sf.run("k", f); await sf.run("k", f); assert.equal(runs, 1);
  await sleep(70); await sf.run("k", f); assert.equal(runs, 2);
});

test("a failed run is not cached: the next call tries again", async () => {
  const sf = new SingleFlight<number>(1000); let n = 0;
  await assert.rejects(sf.run("k", async () => { n++; throw new Error("boom"); }));
  assert.equal(await sf.run("k", async () => { n++; return 1; }), 1); assert.equal(n, 2);
});

test("a runaway query is cut off by the statement timeout", async () => {
  const p = new pg.Pool({ connectionString: DATABASE_URL, max: 1, statement_timeout: 100 });
  await assert.rejects(p.query("select pg_sleep(3)"), /statement timeout/); await p.end();
});

test("guarded mode: when the heavy queue is full it answers 503 with Retry-After instead of waiting", async () => {
  const { app } = buildApp({ mode: "guarded", maxQueue: 2, cacheMs: 0 });
  // 12 different report requests at once against 2 heavy connections: the extra ones must be refused fast
  const rs = await Promise.all(Array.from({ length: 12 }, (_, i) => app.inject(`/report?days=${i + 1}`)));
  const codes = rs.map((r) => r.statusCode);
  assert.ok(codes.includes(503), "expected some 503s, got " + codes.join(","));
  assert.ok(rs.find((r) => r.statusCode === 503)!.headers["retry-after"]);
  await app.close();
});

test("guarded mode: /small is answered while the heavy pool is busy", async () => {
  const { app, heavy } = buildApp({ mode: "guarded" });
  const hold = [heavy.connect(), heavy.connect()]; const held = await Promise.all(hold);   // take both heavy connections
  const t = Date.now(); const r = await app.inject("/small");
  assert.equal(r.statusCode, 200); assert.ok(Date.now() - t < 500);
  held.forEach((c) => c.release()); await app.close();
});
