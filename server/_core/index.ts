import "dotenv/config";
import express from "express";
import { createServer } from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { publicPlatformScript } from "./publicConfig";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { callTally, fieldProfiles, type Dataset, type TallyConfig, validateRange } from "../tally";

async function startServer() {
  const app = express();
  const server = createServer(app);
  // Configure body parser with larger size limit for file uploads
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));
  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  app.get("/api/platform/config.js", (_req, res) => {
    res.set("Cache-Control", "no-store").type("application/javascript").send(publicPlatformScript());
  });
  app.post("/api/tally/connection", async (req, res) => {
    const config = readTallyConfig(req.body);
    try {
      const result = await callTally(config, "company", [], undefined, undefined);
      res.json({ ok: true, source: result.source, company: result.company, message: config.mock ? "Mock workspace is ready." : "Tally is reachable." });
    } catch (error) {
      res.status(502).json({ ok: false, code: "TALLY_CONNECTION_FAILED", message: error instanceof Error ? error.message : "Tally connection failed." });
    }
  });
  app.post("/api/tally/data", async (req, res) => {
    const body = req.body ?? {};
    const dataset = body.dataset as Dataset;
    if (!["company", "ledgers", "vouchers", "stock"].includes(dataset)) return res.status(400).json({ ok: false, message: "Unknown dataset." });
    try {
      if (dataset === "vouchers") validateRange(body.fromDate, body.toDate);
      const fields = Array.isArray(body.fields) && body.fields.length ? body.fields.map(String) : dataset === "company" ? [] : fieldProfiles[dataset];
      const result = await callTally(readTallyConfig(body), dataset, fields, body.fromDate, body.toDate);
      res.json({ ok: true, dataset, fields, ...result });
    } catch (error) {
      res.status(502).json({ ok: false, code: "TALLY_REQUEST_FAILED", message: error instanceof Error ? error.message : "Tally request failed." });
    }
  });
  registerOAuthRoutes(app);
  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );
  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const port = Number(process.env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
  server.on("error", error => { console.error("Server failed:", error.message); process.exit(1); });
  server.listen(port, "0.0.0.0", () => console.log(`Server listening on port ${port}`));
}

function readTallyConfig(body: Record<string, unknown>): TallyConfig {
  const host = typeof body.host === "string" && body.host.trim() ? body.host.trim() : "127.0.0.1";
  const port = Number(body.port || 9000);
  const timeoutMs = Number(body.timeoutMs || 12000);
  return { host, port: Number.isInteger(port) ? port : 9000, timeoutMs: Number.isFinite(timeoutMs) ? timeoutMs : 12000, mock: body.mock === true };
}

startServer().catch(error => { console.error(error); process.exit(1); });
