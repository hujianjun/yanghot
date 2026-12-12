# Cloady 部署环境变量（在 Cloady UI → Settings → Environment 填写）

免费档部署 `api + db`，无常驻 worker。worker 任务由 GitHub Actions 每小时触发
`POST /api/internal/cron-tick` 执行 one-shot 脚本。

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
LLM_API_KEY=<智谱控制台 API Key>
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
GitHub Actions 每小时整点触发，UTC 11:00 = 北京 19:00 正好覆盖出刊点。

新站首次导入会把所有文章标成 `first-import` backfill，日报按设计排除回填材料。
要生成第一份日报，用（均受 `CRON_SECRET` 保护）：

```bash
# 把当期窗口内（出刊时刻前 24 小时）的首次导入文章转正，幂等
curl -X POST "$URL/api/internal/promote-first-import" -H "x-cron-secret: $SECRET" -d '{}'
# 手动补齐所有到期期刊（和 reports.compose 调的是同一个 composeDueReports）
curl -X POST "$URL/api/internal/compose-reports" -H "x-cron-secret: $SECRET" -d '{}'
```

其它运维端点：

- `GET /api/internal/diag`：文章/发布物/期刊/队列分组、当期窗口、backfill 原因、
  `judgedInWindow`（能否成刊的判据）。
- `POST /api/internal/cron-tick` 带 `{"resetBackoff":true}`：清掉因 429 卡住的退避计时。
- `GET /api/internal/cron-tick`：当前是否有一轮在跑。

GitHub Actions 需要在仓库 Settings → Secrets 配两项：

- `CLOADY_APP_URL`：部署后的 `https://<app>.<code>-<workspace>.cloady.io`
- `CRON_SECRET`：与上面相同
