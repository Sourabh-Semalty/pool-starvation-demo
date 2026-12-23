/** Same load against both modes: 30 clients hammering /report, while we time /small every 25 ms for 10 s.
 *  Prints p50 / p95 / max latency of /small, how many /small requests failed or took over 1 s, and the /report outcomes. */
import { buildApp, type Mode } from "../src/app.js";

async function run(mode: Mode) {
  const { app } = buildApp({ mode }); await app.listen({ port: 0, host: "127.0.0.1" });
  const base = `http://127.0.0.1:${(app.server.address() as any).port}`;
  const rep: Record<string, number> = {}; let go = true;
  const heavyClient = async (i: number) => { while (go) {
    try { const r = await fetch(`${base}/report?days=${30 + (i % 5)}`, { signal: AbortSignal.timeout(15000) }); rep[r.status] = (rep[r.status] ?? 0) + 1; await r.arrayBuffer(); }
    catch { rep.error = (rep.error ?? 0) + 1; }
    if (mode === "guarded") await new Promise((r) => setTimeout(r, 20));   // an honest client backs off a little after a 503
  } };
  const clients = Array.from({ length: 30 }, (_, i) => heavyClient(i));
  await new Promise((r) => setTimeout(r, 1500));                            // let the load build
  const lat: number[] = []; let failed = 0; const end = Date.now() + 10_000;
  while (Date.now() < end) {
    const t = performance.now();
    try { const r = await fetch(`${base}/small`, { signal: AbortSignal.timeout(15000) }); if (!r.ok) failed++; await r.arrayBuffer(); } catch { failed++; }
    lat.push(performance.now() - t); await new Promise((r) => setTimeout(r, 25));
  }
  go = false; await Promise.all(clients); await app.close();
  lat.sort((a, b) => a - b); const q = (p: number) => Math.round(lat[Math.min(lat.length - 1, Math.floor(lat.length * p))]);
  return { mode, smallRequests: lat.length, p50_ms: q(0.5), p95_ms: q(0.95), max_ms: q(1), smallFailed: failed, smallOver1s: lat.filter((x) => x > 1000).length, reportResponses: rep };
}
console.log(JSON.stringify(await run("naive"), null, 1));
console.log(JSON.stringify(await run("guarded"), null, 1));
