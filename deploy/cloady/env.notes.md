# Cloady 部署环境变量（在 Cloady UI → Settings → Environment 填写）

免费档部署 `api + db`，无常驻 worker。worker 任务由 GitHub Actions 每小时触发
`POST /api/internal/cron-tick` 执行 one-shot 脚本。

必填（其中 LLM_API_KEY / CRON_SECRET 请标为 secret）：

```text
NODE_ENV=production
DATABASE_URL=postgres://aihot@db:5432/aihot
SESSION_SECRET=<随机 32+ 字符>
IMG_PROXY_SIGN_SECRET=<随机 32+ 字符>

# 智谱 GLM-4.5-Flash：永久免费，国内直连
LLM_BASE_URL=https://open.bigmodel.cn/api/paas/v4
LLM_API_KEY=<智谱控制台 API Key>
LLM_MODEL=glm-4.5-flash
# 默认会先思考，很慢甚至超时，必须关掉
LLM_EXTRA_JSON={"thinking":{"type":"disabled"}}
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

- `DATABASE_URL` 必须是**内网无密码地址** `postgres://aihot@db:5432/aihot`，不要填公网地址。
  `db` 服务在 compose 里用 `expose: 5432` 声明内部端点（Cloady 据此创建服务名），
  并设 `POSTGRES_HOST_AUTH_METHOD=trust`：Cloady 只把应用级变量注入 web 服务，
  `db` 拿不到 `POSTGRES_PASSWORD`，因此不用密码。该端口仅应用内部可达，不外泄。
- `SITE_URL` 不用填，启动脚本会从 Cloady 的 `CLOADY_PRIMARY_URL` 自动读取。
- 实测：旧模型名 `glm-4-flash` / `glm-4-flash-250414` 已下线（错误 1211「模型不存在」），
  当前可用的是 `glm-4.5-flash`；不关闭思考模式会超时，`LLM_EXTRA_JSON` 必须带上。
- `GLM-4.5-Flash` 免费档并发有限，one-shot 每小时只跑一轮，不会打满限流；若偶发 429，
  框架自带退避重试。

GitHub Actions 需要在仓库 Settings → Secrets 配两项：

- `CLOADY_APP_URL`：部署后的 `https://<app>.<code>-<workspace>.cloady.io`
- `CRON_SECRET`：与上面相同
