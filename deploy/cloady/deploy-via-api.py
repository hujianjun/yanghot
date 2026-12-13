#!/usr/bin/env python3
"""Deploy 养界HOT (yanghot) to Cloady's free tier via the REST API.

Usage:
    python deploy/cloady/deploy-via-api.py --check          # preflight only, no changes
    python deploy/cloady/deploy-via-api.py                  # deploy
    python deploy/cloady/deploy-via-api.py --redeploy       # redeploy existing app

Reads `cloadyApiKey` (and `bigmodelApiKey`, falling back to legacy `zhipuApiKey`) from ../../../.secrets.json.
Safety: every create call sends `price: 0`. If Cloady would bill anything, it
answers 409 price_changed and creates nothing, so this script can never spend money.
"""
from __future__ import annotations

import argparse
import json
import secrets
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

BASE = "https://cloady.com/api"
ROOT = Path(__file__).resolve().parents[3]
SECRETS = ROOT / ".secrets.json"
REPO = "https://github.com/hujianjun/yanghot"
APP_NAME = "yanghot"

SECRET_KEYS = [
    "DATABASE_URL", "SESSION_SECRET", "IMG_PROXY_SIGN_SECRET",
    "CRON_SECRET", "LLM_API_KEY",
]


def load_secrets() -> dict:
    if not SECRETS.exists():
        sys.exit(f"missing {SECRETS}")
    text = SECRETS.read_text(encoding="utf-8").strip()
    if text.startswith("{"):
        return json.loads(text)
    out = {}
    for line in text.splitlines():
        if "=" in line:
            k, v = line.strip().split("=", 1)
            out[k] = v
    return out


def api(token: str, method: str, path: str, body: dict | None = None):
    url = BASE + path if path.startswith("/") else path
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(
        url, data=data, method=method,
        headers={
            "Authorization": "Bearer " + token,
            "Accept": "application/json",
            "Content-Type": "application/json",
            "User-Agent": "yanghot-deploy/1.0",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=90) as resp:
            raw = resp.read().decode("utf-8", "ignore")
            return resp.status, (json.loads(raw) if raw.strip() else {})
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "ignore")
        try:
            parsed = json.loads(raw) if raw.strip() else {}
        except json.JSONDecodeError:
            parsed = {"raw": raw[:500]}
        return e.code, parsed


def err(status: int, data: dict) -> str:
    e = data.get("error", data) if isinstance(data, dict) else data
    code = e.get("code", "") if isinstance(e, dict) else ""
    msg = e.get("message", "") if isinstance(e, dict) else ""
    details = e.get("details", "") if isinstance(e, dict) else ""
    return f"HTTP {status} code={code} msg={msg} details={details}"


def pick_free_region(token: str):
    status, data = api(token, "GET", "/regions")
    if status != 200:
        sys.exit("cannot list regions: " + err(status, data))
    regions = data.get("regions", [])
    print("=== regions ===")
    for r in regions:
        print(f"  {r.get('id'):8} {r.get('code'):6} plan={r.get('plan'):6} status={r.get('status')}")
    free = [r for r in regions if r.get("plan") == "free" and r.get("status") in ("ready", "available")]
    if not free:
        free = [r for r in regions if r.get("plan") == "free"]
    if not free:
        print("!! no region with plan=free. 'An account that already has a free or trial "
              "workspace always gets paid' -- check whether another workspace holds the quota.")
        return None
    return free[0]["id"]


def pick_workspace(token: str, prefer: str | None):
    status, data = api(token, "GET", "/workspaces")
    if status != 200:
        sys.exit("cannot list workspaces: " + err(status, data))
    ws = data.get("workspaces", [])
    print("=== workspaces ===")
    for w in ws:
        print(f"  {w.get('slug'):24} name={w.get('name'):20} plan={w.get('plan'):6} "
              f"monthlyCents={w.get('monthlyCents')} apps={len(w.get('services', []))}")
        for s in w.get("services", []):
            eps = [e.get("url") for e in s.get("endpoints", []) if e.get("protocol") == "http"]
            print(f"      app {s.get('slug')}: status={s.get('status')} region={s.get('region')} url={eps}")
    if not ws:
        sys.exit("no workspaces")
    if prefer:
        match = [w for w in ws if w["slug"] == prefer]
        if not match:
            sys.exit(f"workspace {prefer} not found")
        return match[0]
    # Prefer the workspace that already hosts a yanghot app, else the one with the earliest app
    # (the free quota goes to the workspace holding the earliest app).
    for w in ws:
        if any(s.get("slug") == APP_NAME for s in w.get("services", [])):
            return w
    return ws[0]


def build_values(cfg: dict) -> dict:
    return {
        "NODE_ENV": "production",
        # db uses POSTGRES_HOST_AUTH_METHOD=trust on an expose-only (app-private) port,
        # so no password is needed or injected into the db service.
        "DATABASE_URL": "postgres://aihot@db:5432/aihot",
        "SESSION_SECRET": secrets.token_urlsafe(32),
        "IMG_PROXY_SIGN_SECRET": secrets.token_urlsafe(32),
        "CRON_SECRET": secrets.token_urlsafe(32),
        "LLM_BASE_URL": "https://open.bigmodel.cn/api/paas/v4",
        "LLM_API_KEY": cfg.get("bigmodelApiKey") or cfg.get("zhipuApiKey", ""),
        "LLM_MODEL": "glm-4.5-flash",
        # GLM-4.5-Flash thinks by default (slow / times out); disable it explicitly.
        "LLM_EXTRA_JSON": '{"thinking":{"type":"disabled"}}',
        "LLM_JSON_MODE": "false",
        # Free Zhipu tier rate-limits concurrent calls (1305 / 1302); one analyzer at a time.
        "AIHOT_ANALYZE_CONCURRENCY": "1",
        "COLLECT_ENABLED": "true",
        "MODEL_CALLS_ENABLED": "true",
        "INGEST_RATE_LIMIT": "10",
        "AIHOT_DATA_DIR": "/data",
        "AIHOT_RELEASE": "cloady-glm4flash",
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true", help="preflight only")
    ap.add_argument("--redeploy", action="store_true", help="redeploy an existing app")
    ap.add_argument("--workspace", help="workspace slug (default: auto)")
    ap.add_argument("--region", help="region id (default: first plan=free region)")
    ap.add_argument("--name", default=APP_NAME)
    args = ap.parse_args()

    cfg = load_secrets()
    token = cfg.get("cloadyApiKey")
    if not token:
        sys.exit("cloadyApiKey missing in .secrets.json (format: cloadyApiKey=cldy_...)")
    print("token loaded:", token[:6] + "..." + token[-4:])

    status, me = api(token, "GET", "/me")
    print("=== auth ===", status, (me.get("email") or me.get("name") or me.get("id") if isinstance(me, dict) else ""))
    if status != 200:
        sys.exit("auth failed: " + err(status, me))

    region = args.region or pick_free_region(token)
    ws = pick_workspace(token, args.workspace)
    slug = ws["slug"]
    print(f"\n=== target: workspace={slug} region={region} app={args.name} ===")

    existing = [s for s in ws.get("services", []) if s.get("slug") == args.name]
    if args.check:
        print("preflight done; no changes made. existing app:", bool(existing))
        if not (cfg.get("bigmodelApiKey") or cfg.get("zhipuApiKey")):
            print("NOTE: bigmodelApiKey/zhipuApiKey not set -> LLM_API_KEY will be empty; "
                  "site starts but content generation stays idle until you fill it and redeploy.")
        return

    values = build_values(cfg)
    if not values["LLM_API_KEY"]:
        print("!! bigmodelApiKey/zhipuApiKey missing: deploying without LLM_API_KEY (framework runs, no content yet)")

    if existing and not args.redeploy:
        print("app already exists; use --redeploy to refresh it")
        app = existing[0]
    elif args.redeploy and existing:
        st, d = api(token, "POST", f"/workspaces/{slug}/apps/{args.name}/redeploy")
        print("redeploy:", st, err(st, d) if st >= 400 else "triggered")
        if st >= 400:
            sys.exit(1)
        app = existing[0]
    else:
        body = {
            "name": args.name,
            "region": region,
            "env": "production",
            "source": {"type": "git", "repoUrl": REPO, "branch": "main", "autoUpdate": True},
            "values": values,
            "secretKeys": SECRET_KEYS,
            "price": 0,  # never create anything if this would cost money
        }
        st, d = api(token, "POST", f"/workspaces/{slug}/deploy", body)
        if st == 409:
            sys.exit("ABORTED: Cloady says this deploy would cost money (price_changed). "
                     "Nothing was created. " + err(st, d))
        if st >= 400:
            sys.exit("deploy failed: " + err(st, d))
        app = d.get("app", {})
        print("created app:", app.get("slug"), "status:", app.get("status"))
        # Save the generated secrets so GitHub Actions can be configured afterwards.
        out = ROOT / ".cloady_deploy.json"
        out.write_text(json.dumps({
            "workspace": slug, "region": region, "app": app.get("slug"),
            "url": next((e.get("url") for e in app.get("endpoints", []) if e.get("protocol") == "http"), None),
            "cronSecret": values["CRON_SECRET"],
        }, ensure_ascii=False, indent=2), encoding="utf-8")
        print("saved", out, "(contains CRON_SECRET -- do not commit)")

    url = next((e.get("url") for e in app.get("endpoints", []) if e.get("protocol") == "http"), None)
    print("app url:", url)

    # Every absolute link the app emits (daily reports, feeds, OG, v1 API) uses SITE_URL. The
    # CLOADY_PRIMARY_URL fallback in start-cloady.sh is not injected at runtime, so set it here.
    if url:
        st, d = api(token, "GET", f"/workspaces/{slug}/apps/{args.name}/vars")
        if st == 200:
            found = next((v for v in d.get("vars", []) if v.get("key") == "SITE_URL"), None)
            if found:
                st2, _ = api(token, "PATCH", f"/workspaces/{slug}/apps/{args.name}/vars/{found['id']}", {"value": url})
                print("SITE_URL updated:", st2)
            else:
                st2, _ = api(token, "POST", f"/workspaces/{slug}/apps/{args.name}/vars", {"key": "SITE_URL", "value": url, "isSecret": False})
                print("SITE_URL created:", st2)

    # Poll status until running/error.
    for i in range(30):
        st, d = api(token, "GET", f"/workspaces/{slug}/apps/{args.name}/status")
        if st == 200:
            state = d.get("status") or d.get("state") or d
            print(f"  poll {i}: {json.dumps(state, ensure_ascii=False)[:300]}")
            if isinstance(state, str) and state in ("running", "error", "stopped"):
                break
        else:
            print("  poll", i, err(st, d))
        time.sleep(15)

    if url:
        try:
            with urllib.request.urlopen(url.rstrip("/") + "/api/health", timeout=60) as r:
                print("health:", r.status, r.read(200).decode("utf-8", "ignore"))
        except Exception as e:
            print("health not ready yet:", str(e)[:200])


if __name__ == "__main__":
    main()
