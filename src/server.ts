import { buildApp, type Mode } from "./app.js";
const { app } = buildApp({ mode: (process.env.MODE as Mode) ?? "guarded" });
await app.listen({ port: Number(process.env.PORT ?? 3000), host: "0.0.0.0" });
