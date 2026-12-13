// One-shot worker: initializes the same queues/jobs as the resident worker, fires exactly one
// scheduler tick (all tasks due at `now`), drains the queues, then exits. Used by deployments that
// cannot keep a resident process (e.g. a free PaaS with monthly CPU/memory quotas), where an
// external scheduler calls this once per tick. Safe to run repeatedly.
import { assertProductionSecrets, collectionEnabled } from "@aihot/backend/config";
import { setDbSessionTimeouts, sql } from "@aihot/backend/db";
import { getBoss, stopBoss } from "@aihot/backend/jobs/queue";
import { installModules, startModules, stopModules } from "@aihot/backend/modules";
import { SERVER_MODULES } from "@aihot/site/modules/server";
import { registerContentJobs, sweepUnprocessed } from "@aihot/backend/jobs/content";
import { registerSourceJobs } from "@aihot/backend/jobs/sources";
import { registerEventJobs } from "@aihot/backend/jobs/events";
import { registerNotifyJobs } from "@aihot/backend/jobs/notify";
import { registerPublicationJobs } from "@aihot/backend/jobs/publication";
import { workModuleQueues } from "@aihot/backend/jobs/queue";
import { registerSchedules } from "./schedules.ts";
import type { SchedulerHandle } from "@aihot/backend/jobs/scheduler";
import { ensureContentTargets } from "@aihot/backend/notify/deliver";
import { closeInterruptedRuns } from "@aihot/backend/jobs/runs";
import { logError } from "@aihot/backend/lib/log-error";

setDbSessionTimeouts({ statementTimeoutMs: 120_000, idleInTransactionTimeoutMs: 60_000 });
installModules(SERVER_MODULES);
assertProductionSecrets([["auth", "IMG_PROXY_SIGN_SECRET"]]);

const release = process.env.AIHOT_RELEASE ?? "dev";
const started = performance.now();
let scheduler: SchedulerHandle | null = null;

// stopBoss() raises the shutdown signal immediately, which aborts every in-flight model call. A
// one-shot tick must therefore let pg-boss finish the jobs its tick enqueued BEFORE shutting down,
// otherwise content.analyze is killed mid-LLM-call on every run and nothing ever gets judged.
// Retries due a little later are included so a rate-limited call is retried within this same run.
async function drainQueues(maxMs: number): Promise<void> {
  const began = performance.now();
  let lastReport = 0;
  let remaining = 0;
  let jobs: Array<{ queue: string; state: string; n: number; dueMs: number }> = [];
  while (performance.now() - began < maxMs) {
    const rows = await sql<{ queue: string; state: string; n: number; due: Date }[]>`
      SELECT name AS queue, state, count(*)::int AS n, min(start_after) AS due
      FROM pgboss.job
      WHERE state IN ('created', 'retry', 'active')
        AND start_after <= now() + interval '45 seconds'
        AND name NOT LIKE '__pgboss__%' AND name NOT LIKE 'cron.%'
      GROUP BY 1, 2 ORDER BY 1, 2`;
    jobs = rows.map((r) => ({ queue: r.queue, state: r.state, n: r.n, dueMs: new Date(r.due).getTime() - Date.now() }));
    remaining = jobs.reduce((sum, j) => sum + j.n, 0);
    if (remaining === 0) break;
    if (performance.now() - lastReport > 60_000) {
      lastReport = performance.now();
      console.log(JSON.stringify({ level: "info", svc: "worker-once", release, msg: "queue drain progress",
        waitedMs: Math.round(performance.now() - began), remaining, jobs }));
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  console.log(JSON.stringify({ level: "info", svc: "worker-once", release, msg: "queue drained",
    waitedMs: Math.round(performance.now() - began), remaining, jobs }));
}

try {
  await ensureContentTargets();
  await closeInterruptedRuns();
  const boss = await getBoss({ supervise: true });
  await registerContentJobs(boss);
  if (collectionEnabled()) await registerSourceJobs(boss);
  await registerEventJobs(boss);
  await registerNotifyJobs(boss);
  await registerPublicationJobs(boss);
  await workModuleQueues(boss);
  // autoTick=false: register state and catch up missed "once" tasks, but no resident minute timer.
  scheduler = await registerSchedules(boss, { autoTick: false });
  const tick = scheduler;
  await startModules();
  // Fire every task due in the current minute; tickAt awaits all launched tasks' scheduling step,
  // and stopBoss below drains the pg-boss jobs those tasks enqueued.
  await tick.tickAt(Date.now());
  // content.sweep only fires on 5-minute cron boundaries, so a one-shot tick at any other minute
  // would leave operator-requeued articles untouched until the next run. Sweep once here too.
  const swept = await sweepUnprocessed();
  console.log(JSON.stringify({ level: "info", svc: "worker-once", release, msg: "tick fired", jobs: tick.names.length, sweepEnqueued: swept.enqueued }));
} catch (error) {
  console.error(JSON.stringify({ level: "error", svc: "worker-once", release, msg: "tick failed", err: logError(error) }));
  process.exitCode = 1;
} finally {
  await Promise.allSettled([scheduler?.stop()]);
  await drainQueues(8 * 60_000);
  await Promise.allSettled([stopBoss(), stopModules()]);
  const { closeDb } = await import("@aihot/backend/db");
  await closeDb();
  console.log(JSON.stringify({ level: "info", svc: "worker-once", release, msg: "tick done", elapsedMs: Math.round(performance.now() - started) }));
}
