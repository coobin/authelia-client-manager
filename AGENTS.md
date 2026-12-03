# AGENTS.md — Authelia Client Manager

自托管的 Authelia OIDC 客户端管理控制台（中文界面）：导入脱敏客户端清单、创建应用草稿、生成哈希凭据与一次性加密交付、用真实 Provider 版本校验、带版本检查/备份/原子替换地发布并重启目标；员工经 OIDC 登录后在 `/` 门户在线申请，管理员审核、发布与验收。当前仅支持 **Authelia 4.39.1**、单 YAML、单实例。

## 架构（两进程信任边界）

- `backend/acm/`：Web 服务（FastAPI）—— `main.py`、`applications.py`（门户申请流）、`oidc.py`、`storage.py`、`models.py`、`cli.py`
- `agent/`：私有 agent（`engine.py`、`main.py`），**拥有 Docker daemon 权限**，持有 Provider YAML、旧凭据与完整备份，只通过固定操作接口与 Web 服务通信
- `frontend/`：前端（TypeScript），构建产物由镜像打包
- `deploy/`：`compose.yml`、`entrypoint.py`；`scripts/`：`demo.sh`、`integration.py`、`privacy_check.py`
- `docs/`：`DEPLOYMENT.md`、`TESTING.md`、`APPLICATION_PORTAL.md`；`SECURITY.md`：信任边界（改动安全相关逻辑前必读）

## 常用命令

```bash
python3 -m venv .venv && .venv/bin/pip install -e . pytest pytest-asyncio
npm ci --prefix frontend && npm run build --prefix frontend
./scripts/demo.sh
```

Demo 使用虚构数据，访问 `http://localhost:8098/admin`，不会连接真实 Provider。

## 测试与校验（与 CI 一致）

```bash
.venv/bin/pytest -q
.venv/bin/python scripts/privacy_check.py
npm run build --prefix frontend
docker build -t acm-ci .
```

## 安全红线

- Provider YAML、旧客户端凭据、完整配置备份只能留在 agent 侧，绝不经 Web 服务或浏览器传递；API 校验错误不得回显提交的值或原生校验器输出。
- 新密钥：Provider 存储用 PBKDF2-SHA512，临时交付用 AES-GCM；主密钥只在 Web 数据目录，不进数据库、镜像或日志。
- 员工申请人角色绑定 issuer + subject，不能访问管理员清单、草稿、审计与发布 API；在线申请的密钥只能由申请人本人领取，匿名交付链接不可用于这类应用。
- 发布会重启 Provider、可能中断登录：必须保留版本冲突阻断、备份、原子替换与失败补偿；第三方改动配置时停止自动恢复。
- 不信任任意转发的身份头；对外访问必须 HTTPS。
- 管理员密码 Argon2id，可选 TOTP；首个管理员只能通过同源、事务保护的初始化表单创建。
- 截图、测试、示例只用虚构数据；提交前 `privacy_check.py` 必须通过，公开 CI 不得接触生产 SSH 密钥。

## 提交规范

祈使句英文提交信息，描述用户可见的行为变化（如 `Route application reviews to the designated administrator`）。
