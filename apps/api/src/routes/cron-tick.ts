// Triggers one worker tick on deployments without a resident worker (free PaaS with CPU/memory
// quotas). Protected by CRON_SECRET; an external scheduler (e.g. GitHub Actions) calls it. Runs at
// most one tick at a time; the spawned process drains its own queues and exits.
import { spawn } from "node:child_process";
import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { REPO_ROOT, credential } from "@aihot/backend/config";
import { assertSupportedConfig } from "@aihot/backend/sources/config-keys";
import { sql } from "@aihot/backend/db";
import { logError } from "@aihot/backend/lib/log-error";
import { EDITION_TIMES } from "@aihot/site";
import { beijingDate, beijingTime } from "@aihot/contracts/time";
import { composeDaily, composeDueReports } from "@aihot/backend/reports/compose";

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
    // Free LLM tiers throttle in bursts; a 429 pushes an article into a 5/10/20/40... minute retry
    // ladder. After a fix (or a quiet minute) let the operator clear that ladder for this tick.
    const body = (req.body ?? {}) as { resetBackoff?: boolean };
    let reset = 0;
    if (body.resetBackoff === true) {
      const rows = await sql<{ id: string }[]>`
        UPDATE articles SET processing_retry_at = now(), processing_attempts = 0, processing_error = NULL
        WHERE processing_state = 'new' AND processing_retry_at > now()
          AND (processing_error LIKE '%HTTP 429%' OR processing_error LIKE '%1305%' OR processing_error LIKE '%1302%')
        RETURNING id`;
      reset = rows.length;
      req.log.info({ reset }, "rate-limit backoff reset");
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
    return reply.code(202).header("Cache-Control", "no-store").send({ ok: true, started: true, pid: child.pid, resetBackoff: reset });
  });

  app.get("/api/internal/cron-tick", async (req: FastifyRequest, reply: FastifyReply) => {
    if (!authorized(req)) return reply.code(401).header("Cache-Control", "no-store").send("Unauthorized");
    return reply.header("Cache-Control", "no-store").send({
      ok: true,
      running: Boolean(running && Date.now() - running.startedAt < MAX_RUN_MS),
      pid: running?.pid ?? null,
    });
  });

  // Read-only diagnostics for the one-shot deployment: where content stops on its way to a daily.
  app.get("/api/internal/diag", async (req: FastifyRequest, reply: FastifyReply) => {
    if (!authorized(req)) return reply.code(401).header("Cache-Control", "no-store").send("Unauthorized");
    const today = beijingDate(new Date());
    const due = beijingTime(new Date()) >= EDITION_TIMES.daily ? today : new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
    const windowEnd = new Date(`${due}T${EDITION_TIMES.daily}:00+08:00`);
    const windowStart = new Date(windowEnd.getTime() - 86400000);
    const [articles, publications, reports, queue, judged, reasons, windowJudged, topScored, receipts, attempts] = await Promise.all([
      sql<{ state: string; error: string; n: number }[]>`
        SELECT coalesce(processing_state, '-') AS state, left(coalesce(processing_error, ''), 160) AS error,
               count(*)::int AS n FROM articles GROUP BY 1, 2 ORDER BY 3 DESC`,
      sql<{ visibility: string; eligible: boolean; selected: boolean; n: number; scored: number; first: Date | null; last: Date | null }[]>`
        SELECT visibility, eligible, selected, count(*)::int AS n, count(score)::int AS scored,
               min(timeline_at) AS first, max(timeline_at) AS last
        FROM publications GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`,
      sql<{ kind: string; n: number; latest: string | null }[]>`
        SELECT kind, count(*)::int AS n, max(key) AS latest FROM reports GROUP BY 1 ORDER BY 1`,
      sql<{ name: string; state: string; n: number }[]>`
        SELECT name, state, count(*)::int AS n FROM pgboss.job GROUP BY 1, 2 ORDER BY 3 DESC, 1, 2`,
      sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM publications p
        WHERE p.visibility = 'public' AND p.eligible AND p.score IS NOT NULL AND NOT p.backfill`,
      sql<{ reason: string; n: number }[]>`
        SELECT coalesce(backfill_reason, '-') AS reason, count(*)::int AS n FROM articles GROUP BY 1 ORDER BY 2 DESC`,
      sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM publications p
        WHERE p.visibility = 'public' AND p.eligible AND p.score IS NOT NULL AND NOT p.backfill
          AND p.timeline_at >= ${windowStart} AND p.timeline_at < ${windowEnd}`,
      sql<{ article_id: string; score: number; selected: boolean; candidate: boolean; judged_selected: boolean | null;
            judged_threshold: number | null; state: string; grouping: string; adds_value: boolean | null }[]>`
        SELECT p.article_id, p.score, p.selected, p.selection_candidate AS candidate,
               an.selected AS judged_selected, (an.output->>'threshold')::numeric AS judged_threshold,
               a.processing_state AS state, a.grouping_status AS grouping, a.selection_adds_value AS adds_value
        FROM publications p JOIN articles a ON a.id = p.article_id
        LEFT JOIN LATERAL (
          SELECT selected, output FROM analyses x
          WHERE x.article_id = a.id AND x.input_revision = a.revision ORDER BY id DESC LIMIT 1
        ) an ON true
        WHERE p.timeline_at >= ${windowStart} AND p.timeline_at < ${windowEnd}
          AND NOT p.backfill AND p.score IS NOT NULL
        ORDER BY p.score DESC NULLS LAST LIMIT 12`,
      sql<{ service: string; model: string | null; purpose: string; status: string; n: number;
            attempt_sum: number; latest: Date | null }[]>`
        SELECT service, model, purpose, status, count(*)::int AS n,
               coalesce(sum(attempts), 0)::int AS attempt_sum, max(received_at) AS latest
        FROM receipts GROUP BY 1, 2, 3, 4 ORDER BY n DESC, 1, 2, 3 LIMIT 40`,
      sql<{ service: string; model: string | null; status: string; n: number;
            min_latency: number | null; max_latency: number | null; error: string; latest: Date | null }[]>`
        SELECT service, model, status, count(*)::int AS n,
               min(latency_ms)::int AS min_latency, max(latency_ms)::int AS max_latency,
               left(coalesce(max(error), ''), 200) AS error, max(started_at) AS latest
        FROM receipt_attempts GROUP BY 1, 2, 3 ORDER BY n DESC, 1, 2, 3 LIMIT 40`,
    ]);
    const key = credential("models", "LLM_API_KEY");
    return reply.header("Cache-Control", "no-store").send({
      ok: true, now: new Date().toISOString(), beijing: `${today} ${beijingTime(new Date())}`,
      editionTimes: EDITION_TIMES, dueDaily: due, windowStart: windowStart.toISOString(), windowEnd: windowEnd.toISOString(),
      judgedPublications: judged[0]?.n ?? 0, judgedInWindow: windowJudged[0]?.n ?? 0,
      backfillReasons: reasons, topScored,
      llm: {
        configured: Boolean(key),
        keyFingerprint: key ? createHash("sha256").update(key).digest("hex").slice(0, 12) : null,
        keyLength: key?.length ?? 0,
        baseUrl: process.env.LLM_BASE_URL ?? null,
        model: process.env.LLM_MODEL ?? null,
        modelCallsEnabled: process.env.MODEL_CALLS_ENABLED ?? null,
      },
      receipts, receiptAttempts: attempts,
      articles, publications, reports, queue,
    });
  });

  /**
   * A brand-new site's first import marks every article as `first-import` backfill, which daily
   * issues deliberately exclude. Anything whose timeline falls inside the current daily window is
   * by definition that issue's 24 hours of news, not history: promote it so the first issue can be
   * composed. Protected, idempotent, and scoped to that window only.
   */
  app.post("/api/internal/promote-first-import", async (req: FastifyRequest, reply: FastifyReply) => {
    if (!authorized(req)) return reply.code(401).header("Cache-Control", "no-store").send("Unauthorized");
    const today = beijingDate(new Date());
    const due = beijingTime(new Date()) >= EDITION_TIMES.daily ? today : new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
    const windowEnd = new Date(`${due}T${EDITION_TIMES.daily}:00+08:00`);
    const windowStart = new Date(windowEnd.getTime() - 86400000);
    const promoted = await sql<{ id: string }[]>`
      UPDATE articles SET backfill = false, backfill_reason = NULL
      WHERE backfill AND backfill_reason = 'first-import'
        AND timeline_at >= ${windowStart} AND timeline_at < ${windowEnd}
      RETURNING id`;
    const ids = promoted.map((r) => r.id);
    const updated = ids.length
      ? (await sql<{ article_id: string }[]>`UPDATE publications SET backfill = false WHERE article_id = ANY(${ids}::text[]) RETURNING article_id`).length
      : 0;
    return reply.header("Cache-Control", "no-store").send({ ok: true, promoted: ids.length, publications: updated, windowStart, windowEnd });
  });

  /** Manually compose every due issue (same call the reports.compose schedule makes). */
  app.post("/api/internal/compose-reports", async (req: FastifyRequest, reply: FastifyReply) => {
    if (!authorized(req)) return reply.code(401).header("Cache-Control", "no-store").send("Unauthorized");
    try {
      return reply.header("Cache-Control", "no-store").send({ ok: true, ...(await composeDueReports()) });
    } catch (error) {
      return reply.code(500).header("Cache-Control", "no-store").send({ ok: false, error: String(error) });
    }
  });

  /**
   * Re-judge the current issue window after the industry's selection threshold changes. Only reports
   * whose stored score is near the new threshold are put back into processing; keeping their
   * processing_attempt_tag lets the provider reuse the earlier model answers, so this is mostly a
   * re-decision (new threshold) rather than a fresh round of paid calls.
   */
  app.post("/api/internal/rescore-window", async (req: FastifyRequest, reply: FastifyReply) => {
    if (!authorized(req)) return reply.code(401).header("Cache-Control", "no-store").send("Unauthorized");
    const today = beijingDate(new Date());
    const due = beijingTime(new Date()) >= EDITION_TIMES.daily ? today : new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
    const windowEnd = new Date(`${due}T${EDITION_TIMES.daily}:00+08:00`);
    const windowStart = new Date(windowEnd.getTime() - 86400000);
    const floor = Number((req.body as { minScore?: number } | undefined)?.minScore ?? 50);
    const rows = await sql<{ article_id: string; score: number }[]>`
      SELECT p.article_id, p.score FROM publications p
      WHERE p.visibility = 'public' AND NOT p.backfill AND p.score >= ${floor}
        AND p.timeline_at >= ${windowStart} AND p.timeline_at < ${windowEnd}`;
    const ids = rows.map((r) => r.article_id);
    const reset = ids.length ? await sql<{ id: string }[]>`
      UPDATE articles SET processing_state = 'new', processing_attempts = 0, processing_retry_at = NULL,
        processing_error = NULL, processing_queued_at = NULL
      WHERE id = ANY(${ids}::text[]) AND processing_state <> 'new' RETURNING id` : [];
    return reply.header("Cache-Control", "no-store").send({
      ok: true, windowStart, windowEnd, minScore: floor, candidates: ids.length, requeued: reset.length,
    });
  });

  /** Rewrite an already published daily (keeps a revision) after the underlying content changed. */
  app.post("/api/internal/recompose-daily", async (req: FastifyRequest, reply: FastifyReply) => {
    if (!authorized(req)) return reply.code(401).header("Cache-Control", "no-store").send("Unauthorized");
    const body = (req.body ?? {}) as { date?: string; reason?: string };
    const today = beijingDate(new Date());
    const due = beijingTime(new Date()) >= EDITION_TIMES.daily ? today : new Date(Date.parse(today) - 86400000).toISOString().slice(0, 10);
    const date = body.date ?? due;
    try {
      return reply.header("Cache-Control", "no-store").send({ ok: true, ...(await composeDaily(date, body.reason ?? "manual-rescore")) });
    } catch (error) {
      return reply.code(500).header("Cache-Control", "no-store").send({ ok: false, error: String(error) });
    }
  });

  /**
   * Push the industry pack's source list into a running deployment. seed.ts uses ON CONFLICT DO
   * NOTHING, so editing industry/sources.json alone never changes an existing app. Each configured
   * source is upserted in place, configured-away ones are disabled, and next_fetch_at is pulled to
   * now() so the next one-shot tick collects them immediately.
   *
   * `firstImport` (default) clears each cursor: every source then takes only the newest
   * `_aihot.initialBackfillLimit` entries on that run, which keeps a rate-limited free LLM from being
   * flooded by a whole day of Google News. Those articles arrive as first-import backfill and are
   * turned into news by /api/internal/promote-first-import. With `firstImport: false` a newly added
   * source is marked initialized instead, so its fresh entries are news right away.
   */
  app.post("/api/internal/sync-sources", async (req: FastifyRequest, reply: FastifyReply) => {
    if (!authorized(req)) return reply.code(401).header("Cache-Control", "no-store").send("Unauthorized");
    interface SeedSource {
      id: string;
      name: string;
      kind: "rss" | "web_list" | "json_list" | "x_search" | "mp_account" | "external";
      config: Record<string, unknown>;
      tier?: string;
      participation_mode?: string;
      interval_minutes?: number;
      tags?: string[];
      site_fulltext?: boolean;
      syndicate_fulltext?: boolean;
    }
    const body = (req.body ?? {}) as { firstImport?: boolean };
    const firstImport = body.firstImport !== false;
    let sources: SeedSource[];
    try {
      const pack = JSON.parse(readFileSync(path.join(REPO_ROOT, "industry/sources.json"), "utf8")) as { sources: SeedSource[] };
      sources = pack.sources;
      for (const s of sources) assertSupportedConfig(s.kind, s.config);
    } catch (error) {
      return reply.code(400).header("Cache-Control", "no-store").send({ ok: false, error: String(error) });
    }
    const ids = sources.map((s) => s.id);
    for (const s of sources) {
      await sql`
        INSERT INTO sources (id, name, kind, config, tier, participation_mode, interval_minutes, tags,
                             site_fulltext, syndicate_fulltext, enabled, cursor, next_fetch_at)
        VALUES (${s.id}, ${s.name}, ${s.kind}, ${sql.json(s.config as never)}, ${s.tier ?? "T2"},
                ${s.participation_mode ?? "editorial"}, ${s.interval_minutes ?? 60}, ${s.tags ?? []},
                ${s.site_fulltext ?? false}, ${s.syndicate_fulltext ?? false}, true, '{}'::jsonb, now())
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name, kind = EXCLUDED.kind, config = EXCLUDED.config, tier = EXCLUDED.tier,
          participation_mode = EXCLUDED.participation_mode, interval_minutes = EXCLUDED.interval_minutes,
          tags = EXCLUDED.tags, site_fulltext = EXCLUDED.site_fulltext,
          syndicate_fulltext = EXCLUDED.syndicate_fulltext, enabled = true,
          fail_count = 0, health = 'ok', last_error = NULL,
          next_fetch_at = now(), updated_at = now()`;
    }
    if (firstImport) await sql`UPDATE sources SET cursor = '{}'::jsonb WHERE id = ANY(${ids}::text[])`;
    else await sql`UPDATE sources
      SET cursor = coalesce(cursor, '{}'::jsonb) || jsonb_build_object('initializedAt', ${new Date().toISOString()}::text)
      WHERE id = ANY(${ids}::text[]) AND cursor->>'initializedAt' IS NULL`;
    const disabled = await sql<{ id: string }[]>`
      UPDATE sources SET enabled = false, health = 'paused', next_fetch_at = NULL, updated_at = now()
      WHERE enabled AND NOT (id = ANY(${ids}::text[])) RETURNING id`;
    const live = await sql<{ id: string; name: string; feed: string; next: Date | null; initialized: boolean }[]>`
      SELECT id, name, config->>'feedUrl' AS feed, next_fetch_at AS next,
             (cursor->>'initializedAt' IS NOT NULL) AS initialized
      FROM sources WHERE id = ANY(${ids}::text[]) ORDER BY id`;
    return reply.header("Cache-Control", "no-store").send({
      ok: true, synced: ids.length, firstImport, disabled: disabled.map((d) => d.id), sources: live,
    });
  });
}
