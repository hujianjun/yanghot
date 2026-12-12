// Triggers one worker tick on deployments without a resident worker (free PaaS with CPU/memory
// quotas). Protected by CRON_SECRET; an external scheduler (e.g. GitHub Actions) calls it. Runs at
// most one tick at a time; the spawned process drains its own queues and exits.
import { spawn } from "node:child_process";
import { timingSafeEqual } from "node:crypto";
import path from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { REPO_ROOT } from "@aihot/backend/config";
import { logError } from "@aihot/backend/lib/log-error";

const PLACEHOLDER = /^(|changeme|change-me|placeholder|xxx+|todo|test|dev|your[-_]?token.*)$/i;

function authorized(req: FastifyRequest): boolean {
  const expected = process.env.CRON_SECRET ?? "";
  if (PLACEHOLDER.test(expected) || expected.length < 16) return false;
  const given = req.headers["x-cron-secret"] ?? "";
  const a = Buffer.from(String(given));
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

let running: { pid: number; startedAt: number } | null = null;
/** Hard cap so a stuck tick can be retried by the next scheduled call. */
const MAX_RUN_MS = 10 * 60_000;
const RUN_ONCE = path.join(REPO_ROOT, "apps/worker/src/run-once.ts");

export function registerCronTick(app: FastifyInstance) {
  app.post("/api/internal/cron-tick", async (req: FastifyRequest, reply: FastifyReply) => {
    if (!authorized(req)) return reply.code(401).header("Cache-Control", "no-store").send("Unauthorized");
    if (running && Date.now() - running.startedAt < MAX_RUN_MS) {
      return reply.code(409).header("Cache-Control", "no-store").send({ ok: false, busy: true, pid: running.pid });
    }
    const child = spawn(process.execPath, [RUN_ONCE], {
      cwd: REPO_ROOT,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    });
    running = { pid: child.pid ?? 0, startedAt: Date.now() };
    child.stdout?.on("data", (d: Buffer) => process.stdout.write(`[cron-tick] ${d}`));
    child.stderr?.on("data", (d: Buffer) => process.stderr.write(`[cron-tick] ${d}`));
    child.on("exit", (code) => {
      if (running?.pid === child.pid) running = null;
      req.log.info({ pid: child.pid, code }, "cron-tick exited");
    });
    child.on("error", (err) => {
      if (running?.pid === child.pid) running = null;
      req.log.error({ err: logError(err) }, "cron-tick spawn failed");
    });
    child.unref();
    return reply.code(202).header("Cache-Control", "no-store").send({ ok: true, started: true, pid: child.pid });
  });

  app.get("/api/internal/cron-tick", async (req: FastifyRequest, reply: FastifyReply) => {
    if (!authorized(req)) return reply.code(401).header("Cache-Control", "no-store").send("Unauthorized");
    return reply.header("Cache-Control", "no-store").send({
      ok: true,
      running: Boolean(running && Date.now() - running.startedAt < MAX_RUN_MS),
      pid: running?.pid ?? null,
    });
  });
}
