import "dotenv/config";
import express, { type NextFunction, type Request, type Response } from "express";
import { createServer } from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerOAuthRoutes } from "./oauth";
import { publicPlatformScript } from "./publicConfig";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { callTally, fieldProfiles, normalizeFields, TallyInputError, type Dataset, type TallyConfig } from "../tally";

const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 30;
const requestCounts = new Map<string, { startedAt: number; count: number }>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readTallyConfig(body: Record<string, unknown>): TallyConfig {
  const host = typeof body.host === "string" && body.host.trim() ? body.host.trim() : "127.0.0.1";
  const port = body.port === undefined ? 9000 : Number(body.port);
  const timeoutMs = body.timeoutMs === undefined ? 12000 : Number(body.timeoutMs);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new TallyInputError("Port must be an integer between 1024 and 65535.");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 30000) throw new TallyInputError("Timeout must be between 1,000 ms and 30,000 ms.");
  return { host, port, timeoutMs };
}

function errorResponse(res: Response, error: unknown, fallback: string) {
  const inputError = error instanceof TallyInputError;
  res.status(inputError ? 400 : 502).json({ ok: false, code: inputError ? error.code : "TALLY_REQUEST_FAILED", message: error instanceof Error ? error.message : fallback });
}

function tallyRateLimit(req: Request, res: Response, next: NextFunction) {
  const key = req.ip || req.socket.remoteAddress || "unknown";
  const now = Date.now();
  const previous = requestCounts.get(key);
  if (!previous || now - previous.startedAt >= RATE_WINDOW_MS) {
    requestCounts.set(key, { startedAt: now, count: 1 });
    return next();
  }
  if (previous.count >= RATE_LIMIT) {
    res.status(429).json({ ok: false, code: "RATE_LIMITED", message: "Too many connector requests. Wait one minute and try again." });
    return;
  }
  previous.count += 1;
  next();
}

async function startServer() {
  const app = express();
  const server = createServer(app);
  app.disable("x-powered-by");
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });
  app.use(express.json({ limit: "128kb" }));
  app.use(express.urlencoded({ limit: "32kb", extended: false }));
  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  app.get("/api/platform/config.js", (_req, res) => {
    res.set("Cache-Control", "no-store").type("application/javascript").send(publicPlatformScript());
  });
  app.use("/api/tally", tallyRateLimit);
  app.post("/api/tally/connection", async (req, res) => {
    try {
      const body = isRecord(req.body) ? req.body : {};
      const result = await callTally(readTallyConfig(body), "company", fieldProfiles.company);
      res.json({ ok: true, source: result.source, company: result.company, message: "Tally is reachable." });
    } catch (error) {
      errorResponse(res, error, "Tally connection failed.");
    }
  });
  app.post("/api/tally/data", async (req, res) => {
    const body = isRecord(req.body) ? req.body : {};
    const dataset = body.dataset;
    if (typeof dataset !== "string" || !Object.prototype.hasOwnProperty.call(fieldProfiles, dataset)) {
      res.status(400).json({ ok: false, code: "INVALID_DATASET", message: "Choose a supported dataset." });
      return;
    }
    try {
      const typedDataset = dataset as Dataset;
      const fields = normalizeFields(typedDataset, body.fields);
      const result = await callTally(readTallyConfig(body), typedDataset, fields, typeof body.fromDate === "string" ? body.fromDate : undefined, typeof body.toDate === "string" ? body.toDate : undefined);
      res.json({ ok: true, dataset: typedDataset, fields, ...result });
    } catch (error) {
      errorResponse(res, error, "Tally request failed.");
    }
  });
  registerOAuthRoutes(app);
  app.use("/api/trpc", createExpressMiddleware({ router: appRouter, createContext }));
  if (process.env.NODE_ENV === "development") await setupVite(app, server);
  else serveStatic(app);
  const port = Number(process.env.PORT || "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
  server.on("error", (error) => { console.error("Server failed:", error.message); process.exit(1); });
  server.listen(port, "0.0.0.0", () => console.log(`Server listening on port ${port}`));
}

startServer().catch((error) => { console.error(error); process.exit(1); });
