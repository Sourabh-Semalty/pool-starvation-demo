import Fastify from "fastify";
import pg from "pg";
import { SingleFlight } from "./limits.js";

export const DATABASE_URL = process.env.DATABASE_URL ?? "postgres://postgres:dev@127.0.0.1:5432/app";
export type Mode = "naive" | "guarded";
export interface Opts { mode: Mode; poolSize?: number; maxQueue?: number; statementTimeoutMs?: number; cacheMs?: number; }

const HEAVY = `select user_id % 50 as grp, count(*)::int n, sum(amount)::float total
                 from events where day >= current_date - $1::int group by 1 order by 1`;

/** naive:   one pool of 5 connections for everything (what the incident looked like).
 *  guarded: cheap routes get their own pool; the heavy route gets a small capped pool, a queue limit, a query timeout,
 *           a short cache, and shared runs for identical requests. When it is full it says 503 instead of making everyone wait. */
export function buildApp(o: Opts) {
  const size = o.poolSize ?? 5, app = Fastify();
  const light = new pg.Pool({ connectionString: DATABASE_URL, max: o.mode === "naive" ? size : 3 });
  const heavy = o.mode === "naive" ? light
    : new pg.Pool({ connectionString: DATABASE_URL, max: 2, statement_timeout: o.statementTimeoutMs ?? 5000 });
  const flight = new SingleFlight<unknown>(o.cacheMs ?? 5000);
  const maxQueue = o.maxQueue ?? 6;

  app.get("/small", async () => (await light.query("select 1 as ok")).rows[0]);

  app.get<{ Querystring: { days?: string } }>("/report", async (req, reply) => {
    const days = Math.min(Math.max(Number(req.query.days ?? 30) | 0, 1), 365);
    if (o.mode === "naive") return (await heavy.query(HEAVY, [days])).rows;
    if (heavy.waitingCount >= maxQueue) { reply.header("Retry-After", 2); return reply.code(503).send({ error: "busy, retry shortly" }); }
    try {
      return await flight.run(String(days), async () => (await heavy.query(HEAVY, [days])).rows);
    } catch (e) {
      if (/statement timeout/.test(String((e as Error).message))) return reply.code(504).send({ error: "report took too long" });
      throw e;
    }
  });

  app.addHook("onClose", async () => { await light.end(); if (heavy !== light) await heavy.end(); });
  return { app, light, heavy };
}
