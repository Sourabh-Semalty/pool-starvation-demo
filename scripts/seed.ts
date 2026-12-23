/** Makes a 3 million row events table of made-up data. Takes a few seconds. */
import pg from "pg";
import { DATABASE_URL } from "../src/app.js";
const pool = new pg.Pool({ connectionString: DATABASE_URL });
const rows = Number(process.env.ROWS ?? 3_000_000);
await pool.query(`drop table if exists events; create table events (id bigserial primary key, user_id int not null, day date not null, amount numeric(10,2) not null)`);
await pool.query(`insert into events (user_id, day, amount)
  select (random()*100000)::int, current_date - (random()*365)::int, (random()*100)::numeric(10,2) from generate_series(1, $1)`, [rows]);
await pool.query(`create index events_day_idx on events (day)`); await pool.query("analyze events");
console.log(`seeded ${rows} rows`); await pool.end();
