# Cloady 部署环境变量（在 Cloady UI → Settings → Environment 填写）

免费档部署 `api + db`，无常驻 worker。one-shot worker 的定时触发来源有两路，都打同一个
受保护的 `POST /api/internal/cron-tick`：

1. **主：API 进程内置定时器**（`apps/api/src/self-tick.ts`）。API 是常驻的，每分钟检查一次
   `settings` 里的 `scheduler.selftick.lastAt`，距上次约 55 分钟就自调用该端点。用 DB advisory
   lock + 事务内读写时间戳去重，API 重启或部署期间双进程 overlap 都不会漏一轮/跑两轮；端点自身的
   busy 锁（409）挡住与备份路径的并发。这样不再依赖 GitHub Actions 的 `schedule`。
2. **备：GitHub Actions**（`.github/workflows/cron-tick.yml`，`7 * * * *`）。实测本仓库的 Actions
   `schedule` 会被平台整个丢弃（2026-12-13 连续 7 小时 0 次触发），故降级为备份；手动 `workflow_dispatch`
   一直正常。

两路的 `x-cron-secret` 都取这里的 `CRON_SECRET`。

必填（其中 LLM_API_KEY / CRON_SECRET 请标为 secret）：

```text
NODE_ENV=production
DATABASE_URL=postgres://aihot@db:5432/aihot
SESSION_SECRET=<随机 32+ 字符>
IMG_PROXY_SIGN_SECRET=<随机 32+ 字符>

# 所有绝对链接（日报、RSS、OG、v1 API）都用它；不填会退化成 http://localhost:3000
SITE_URL=https://yanghot-z49xrf9w-hujianjun.cloady.io

# 智谱 GLM-4.5-Flash：永久免费，国内直连
LLM_BASE_URL=https://open.bigmodel.cn/api/paas/v4
LLM_API_KEY=<.secrets.json 的 bigmodelApiKey（bigmodel.cn 控制台）>
LLM_MODEL=glm-4.5-flash
# 默认会先思考，很慢甚至超时，必须关掉
LLM_EXTRA_JSON={"thinking":{"type":"disabled"}}
LLM_JSON_MODE=false

# 免费模型账户级限流（1305/1302），并发 6 会大量 429；1 最稳
AIHOT_ANALYZE_CONCURRENCY=1

COLLECT_ENABLED=true
MODEL_CALLS_ENABLED=true
INGEST_RATE_LIMIT=10
AIHOT_DATA_DIR=/data
AIHOT_RELEASE=cloady-glm4flash

# cron-tick 端点鉴权，和 GitHub Actions 的 CRON_SECRET 一致
CRON_SECRET=<随机 32+ 字符>
```

注意：

- `DATABASE_URL` 必须是**内网无密码地址** `postgres://aihot@db:5432/aihot`，不要填公网地址。
  `db` 服务在 compose 里用 `expose: 5432` 声明内部端点（Cloady 据此创建服务名），
  并设 `POSTGRES_HOST_AUTH_METHOD=trust`：Cloady 只把应用级变量注入 web 服务，
  `db` 拿不到 `POSTGRES_PASSWORD`，因此不用密码。该端口仅应用内部可达，不外泄。
- **必须显式设置 `SITE_URL`**：`scripts/start-cloady.sh` 里从 `CLOADY_PRIMARY_URL` 兜底的写法
  实测没生效（生成的日报链接是 `http://localhost:3000/...`）。部署脚本 `deploy-via-api.py`
  会在拿到应用 URL 后自动写入这个变量。
- **环境变量改完需要 Redeploy 才生效**；`autoUpdate` 已关闭，更新代码请手动调
  `POST /workspaces/hujianjun/apps/yanghot/redeploy`。
- 实测：旧模型名 `glm-4-flash` / `glm-4-flash-250414` 已下线（错误 1211「模型不存在」），
  当前可用的是 `glm-4.5-flash`；不关闭思考模式会超时，`LLM_EXTRA_JSON` 必须带上。
- 智谱免费档会偶发 `429 / 1305 该模型当前访问量过大` 与 `1302 账户速率限制`。
  `packages/backend/src/providers/llm.ts` 已加 3/6/12s 的短退避重试（在同一次 receipt 内），
  避免整篇文章掉进 5/10/20/40 分钟的重试阶梯。

## 出刊时间与首期日报

`site/site.ts` 里 `EDITION_TIMES.daily = "19:00"`（北京时间）；`reports.compose` 每半点检查一次，
内置定时器约每小时触发一次 one-shot（首轮在 API 启动 10 秒后），任意整点附近都能覆盖出刊点；
日报真正生成仍由窗口到期的 `composeDueReports` 决定，不依赖某个精确分钟。

新站首次导入会把所有文章标成 `first-import` backfill，日报按设计排除回填材料。
要生成第一份日报，用（均受 `CRON_SECRET` 保护）：

```bash
# 把当期窗口内（出刊时刻前 24 小时）的首次导入文章转正，幂等
curl -X POST "$URL/api/internal/promote-first-import" -H "x-cron-secret: $SECRET" -d '{}'
# 手动补齐所有到期期刊（和 reports.compose 调的是同一个 composeDueReports）
curl -X POST "$URL/api/internal/compose-reports" -H "x-cron-secret: $SECRET" -d '{}'
```

## 当前 API Key 与换 key 流程

2026-12-13 起线上 `LLM_API_KEY` 使用 `.secrets.json` 的 `bigmodelApiKey`（指纹 `2df369abe9aa`），
旧 `zhipuApiKey`（`eaa2ca30d343`）仅作 fallback。`deploy-via-api.py` 的 `build_values()` 已改为
`cfg.get("bigmodelApiKey") or cfg.get("zhipuApiKey", "")`，所以以后全新部署也会用新的那把。

**改本地 `.secrets.json` 不会同步到已部署应用**：Cloady vars 是部署时一次性写入的，
`/redeploy` 只复用同一批 vars。换 key 要 `PATCH /api/workspaces/hujianjun/apps/yanghot/vars/{id}`
（`{"value":"<新 key>"}`，保持 `isSecret=true`），再 `POST .../redeploy` 让环境变量重新注入容器。

智谱系两个控制台的 key 通用但统计不互通：线上走 `open.bigmodel.cn/api/paas/v4`，
Z.ai / GLM Coding Plan 控制台的 `Last used` 不反映这个端点的调用（曾两把 key 都显示
`Not used`，但数据库里有 200+ 条 `received` 记账）。查用量要去 bigmodel.cn 开放平台控制台，
按 `glm-4.5-flash` 和日期筛选，不要用 `Last used` 判断。

其它运维端点：

- `GET /api/internal/diag`：文章/发布物/期刊/队列分组、当期窗口、backfill 原因、
  `judgedInWindow`（能否成刊的判据），以及 `topScored`（窗口内高分文章的
  `selected` / `selection_candidate` / `judged_selected` / `judged_threshold` /
  `grouping` / `adds_value`，排查"打了分却没入选"用）；`llm`（`keyFingerprint` 为
  key 的 sha256 前 12 位、baseUrl、model、modelCallsEnabled）、`receipts` / `receiptAttempts`
  （真实发出的模型请求记账，`received` 计数排除了缓存复用，可用来核实 key 是否真的在调）。
- `POST /api/internal/sync-sources`：把 `industry/sources.json` 推到运行中的数据库
  （`seed.ts` 是 `ON CONFLICT DO NOTHING`，只改文件不会生效）。同时把不在配置里的旧源禁用、
  `next_fetch_at` 拉到 now() 让下一轮立即采集。默认 `firstImport` 清空 cursor，每个源按
  `_aihot.initialBackfillLimit` 只取最新的 N 条，避免免费模型被整天的资讯打爆。
- `POST /api/internal/rescore-window`：改了 `industry/selection.ts` 的门槛后，把当期窗口内
  分数接近门槛的文章放回 `processing_state='new'` 重新判定（保留 attempt tag 以复用模型输出）。
- `POST /api/internal/recompose-daily`（可带 `{"date":"YYYY-MM-DD"}`）：重写已出刊的日报并留 revision。
- `POST /api/internal/cron-tick` 带 `{"resetBackoff":true}`：清掉因 429 卡住的退避计时。
- `GET /api/internal/cron-tick`：当前是否有一轮在跑。

## 实时信源与精选门槛

`industry/sources.json` 的 8 个源都用 Google News RSS 的 `when:1d/2d/7d` 或中新网健康 RSS，
并带 `sortByPublishedAt`、`publishedAfter`、`ingestNoiseFilter` 行业词白名单。原先按相关度排序的
关键词订阅返回的是 2021–2025 年旧稿，39健康 RSS 的 pubDate 还是模板占位符，日报因此长期空刊。

`industry/selection.ts` 的 `thresholds.T2` 由原版 76 校准到 **45**：本行业评分提示词打出的分数
整体偏低（多数 30 分，高分约 60 分），沿用 76 会让任何新报道都无法入选精选，而日报条目
（`periodReports` / `missedFacts`）只认精选或多源热度信号，本站没有社交热度源。改门槛后要跑
`rescore-window` + 一轮 cron-tick + `recompose-daily` 才会反映到已出刊的日报上。

GitHub Actions（备份路径）需要在仓库 Settings → Secrets 配两项：

- `CLOADY_APP_URL`：部署后的 `https://<app>.<code>-<workspace>.cloady.io`
- `CRON_SECRET`：与上面相同

主路径 self-tick 不需要这两项：它走 `127.0.0.1` 自调用，密钥直接用本应用的环境变量。
