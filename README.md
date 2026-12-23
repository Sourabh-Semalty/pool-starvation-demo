# pool-starvation-demo

One slow report endpoint fills a small database connection pool, and every other endpoint, even `select 1`, waits behind it.
This repo reproduces that on made-up data, fixes it, and measures before and after.

Node.js, TypeScript, Fastify, PostgreSQL (`pg`).

## The problem

Both modes serve the same two routes:

- `GET /report?days=N` runs a heavy aggregate over 3 million rows (a few hundred milliseconds).
- `GET /small` runs `select 1`.

**naive**: one pool of 5 connections for everything. With enough report requests in flight, all 5 connections are busy
with reports, and `/small` queues for a free one. Raising the pool size does not fix it: it only moves the point where it breaks.

## The fix (`guarded` mode)

| Guard | What it does |
|---|---|
| Separate pools | Cheap routes have their own 3 connections. The heavy route gets only 2. Heavy work can never take the cheap routes' connections. |
| Queue limit | If more than 6 report requests are already waiting, answer `503` with `Retry-After` straight away instead of making callers wait. |
| Statement timeout | A runaway report query is cut off after 5 s (`504`), so it cannot hold a connection forever. |
| Single flight | Identical requests at the same moment share one database run. |
| Short cache | A report result is reused for 5 s. |

## Measured (3M rows, 30 clients repeating `/report`, `/small` timed every 25 ms for 10 s)

| | naive | guarded |
|---|---|---|
| `/small` median latency | **640 ms** | **1 ms** |
| `/small` p95 | 701 ms | 2 ms |
| `/small` requests completed in 10 s | 16 | 383 |
| `/small` failures | 0 | 0 |

Read this honestly:

- The `/small` result is the point: the cheap route is no longer slowed by the heavy one.
- The `/report` counts in the raw output (575 vs 15,769 responses) are **not** a fair throughput comparison. Guarded mode
  caches reports for 5 s and the benchmark uses only 5 distinct `days` values, so most guarded responses were cache hits.
- No `503` appeared in this run because the cache absorbed the load. The `503` path is covered by a test, not by the benchmark.
- It is one laptop, Postgres in Docker, random seed data. Treat the shape as meaningful and the exact milliseconds as not.

## Run it

```bash
docker compose up -d
npm install
npm run seed      # 3 million made-up rows, a few seconds
npm test          # 6 tests
npm run bench     # prints both tables above for your machine
MODE=guarded npm start     # or MODE=naive
```

## Tests

20 identical requests run the work once; the cache expires; a failed run is not cached; a runaway query is cut by the timeout;
a full queue gives `503` with `Retry-After`; `/small` answers while both heavy connections are taken.

## What I would add next

- Cache invalidation (here it is time only).
- A metric for pool wait time. CPU alone would not have shown this problem. A rising pool wait is the early warning.
- An alert on `waitingCount`, and a per-tenant limit so one customer's reports cannot use up the heavy pool.
