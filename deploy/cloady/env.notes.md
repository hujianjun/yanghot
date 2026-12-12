# Cloady 部署环境变量（在 Cloady UI → Settings → Environment 填写）

免费档部署 `api + db`，无常驻 worker。worker 任务由 GitHub Actions 每小时触发
`POST /api/internal/cron-tick` 执行 one-shot 脚本。

必填（其中 POSTGRES_PASSWORD / LLM_API_KEY / CRON_SECRET 请标为 secret）：

```text
NODE_ENV=production
POSTGRES_PASSWORD=<随机强密码>
DATABASE_URL=postgres://aihot:<同上>@db:5432/aihot
SESSION_SECRET=<随机 32+ 字符>
IMG_PROXY_SIGN_SECRET=<随机 32+ 字符>

# 智谱 GLM-4-Flash：永久免费，国内直连
LLM_BASE_URL=https://open.bigmodel.cn/api/paas/v4
LLM_API_KEY=<智谱控制台 API Key>
LLM_MODEL=glm-4-flash
LLM_JSON_MODE=false

COLLECT_ENABLED=true
MODEL_CALLS_ENABLED=true
INGEST_RATE_LIMIT=10
AIHOT_DATA_DIR=/data
AIHOT_RELEASE=cloady-glm4flash

# cron-tick 端点鉴权，和 GitHub Actions 的 CRON_SECRET 一致
CRON_SECRET=<随机 32+ 字符>
```

注意：

- `DATABASE_URL` 必须在 UI 填成**内网地址** `postgres://aihot:<POSTGRES_PASSWORD>@db:5432/aihot`
  （`db` 是 compose 里的服务名），密码要与 `POSTGRES_PASSWORD` 完全一致，**不要填公网地址**。
  Cloady 的 `Settings → Environment` 变量会注入到应用内所有服务，所以 `POSTGRES_PASSWORD`
  对 `db` 和 `api` 同时生效；compose 里刻意不做 `${VAR}` 插值，避免平台差异导致弱默认密码。
- `SITE_URL` 不用填，启动脚本会从 Cloady 的 `CLOADY_PRIMARY_URL` 自动读取。
- `GLM-4-Flash` 免费档并发为 1，one-shot 每小时只跑一轮，不会打满限流；若偶发 429，
  框架自带退避重试。

GitHub Actions 需要在仓库 Settings → Secrets 配两项：

- `CLOADY_APP_URL`：部署后的 `https://<app>.<code>-<workspace>.cloady.io`
- `CRON_SECRET`：与上面相同
