/** Isolated QA server; imports the real route handlers. Never use a production database. */
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { cors } from "hono/cors";
import { writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { sql } from "../src/db/client.js";
import { signToken } from "../src/lib/auth.js";
import {
  requireAuth,
  requireAdminSession,
  type AppEnv,
} from "../src/middleware/auth.js";
import {
  publicServiceDirectoryRoutes,
  adminServiceDirectoryRoutes,
} from "../src/routes/service-directory.js";
import { adminDoctorRoutes } from "../src/routes/admin-doctors.js";
import { createLocalDirectoryRoutes } from "../src/routes/local-directory.js";
const db = new URL(process.env.DATABASE_URL ?? "");
if (
  !["127.0.0.1", "localhost"].includes(db.hostname) ||
  db.pathname !== "/needs_directory_test"
)
  throw Error("Isolated needs_directory_test required");
await sql.unsafe(`CREATE TABLE IF NOT EXISTS users(id uuid PRIMARY KEY,email text,name text,is_active boolean);
CREATE TABLE IF NOT EXISTS user_roles(user_id uuid,role_id text);`);
const id = randomUUID();
await sql`INSERT INTO users VALUES (${id},'needs-qa@example.test','Local directory QA',true)`;
await sql`INSERT INTO user_roles VALUES (${id},'ops')`;
const token = await signToken({
  sub: id,
  email: "needs-qa@example.test",
  name: "Local directory QA",
  kind: "admin",
  roles: ["ops"],
});
await writeFile("/private/tmp/knock-needs-admin-token", token, { mode: 0o600 });
const app = new Hono<AppEnv>();
app.use("*", cors({ origin: "http://127.0.0.1:3107", credentials: true }));
app.route("/v1/service-directory", publicServiceDirectoryRoutes);
app.route("/admin/service-directory", adminServiceDirectoryRoutes);
app.route("/admin/doctors", adminDoctorRoutes);
app.route("/v1/local-directory", createLocalDirectoryRoutes());
app.get("/auth/admin/me", requireAuth, requireAdminSession, (c) =>
  c.json({ user: { id, ...c.get("auth") } })
);
const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 4107 });
console.log("QA directory API ready on loopback 4107");
async function stop() {
  server.close();
  await sql`DELETE FROM user_roles WHERE user_id=${id}`;
  await sql`DELETE FROM users WHERE id=${id}`;
  await sql.end();
  process.exit(0);
}
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
