import { Hono } from "hono";
import { identities } from "@eashid/contracts";
const app = new Hono();
app.get("/v1/identities", (c) => c.json(identities));
export default { port: 3100, hostname: "127.0.0.1", fetch: app.fetch };
