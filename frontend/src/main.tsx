import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowRight,
  Search,
  Check,
  ShieldCheck,
  RefreshCw,
  Copy,
  X,
  ClipboardList,
  Layers,
  History,
  LockKeyhole,
  Link,
  AlertCircle,
} from "lucide-react";
import "./style.css";
import { Console, type Tab } from "./console";
import { AppIcon, Brand, EntryVisual } from "./identity";
import { timestamp } from "./applicationStatus";
import QRCode from "qrcode";
import { ApplicantPortal, ApplicationPanel } from "./applications";
type Client = {
  client_id: string;
  client_name: string;
  public?: boolean;
  redirect_uris: string[];
  scopes: string[];
  authorization_policy?: string;
  require_pkce?: boolean;
  pkce_challenge_method?: string;
  token_endpoint_auth_method?: string;
  grant_types?: string[];
  response_types?: string[];
  editable?: boolean;
  has_secret?: boolean;
  owner?: string;
  environment?: string;
  extra_fields?: string[];
  disabled?: boolean;
  restore_id?: string;
};
type Inventory = {
  revision: string;
  clients: Client[];
  issuer: string;
  writable: boolean;
  demo: boolean;
};
type Form = {
  client: Client;
  owner: string;
  environment: string;
  operation: string;
};
const labels: Record<string, string> = {
  upsert: "应用配置",
  disable: "停用应用",
  rotate: "轮换密钥",
  restore: "恢复应用",
  rollback: "恢复配置",
  queued: "等待执行",
  writing: "应用配置中",
  checking: "检查服务中",
  applied: "已生效",
  rolled_back: "已恢复",
  rolling_back: "正在恢复",
  failed: "未发布",
  attention: "需要处理",
  development: "开发",
  test: "测试",
  production: "生产",
  unclassified: "待补充",
};
let csrf = "";
async function api(path: string, body?: unknown) {
  const r = await fetch("/api" + path, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const d = await r.json();
  if (!r.ok) {
    const error = new Error(
      typeof d.detail === "string" ? d.detail : "输入不正确",
    ) as Error & { totpRequired?: boolean; fields?: string[] };
    error.totpRequired = r.headers.get("X-ACM-TOTP-Required") === "1";
    if (Array.isArray(d.fields)) {
      error.fields = d.fields;
    }
    throw error;
  }
  return d;
}
// LAN HTTP origins do not expose randomUUID or the async Clipboard API.
function newClientId() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return (
    "acm-" +
    Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("")
  );
}
async function copyText(value: string) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(value);
    return;
  }
  const field = document.createElement("textarea");
  field.value = value;
  field.className = "clipboard-helper";
  field.readOnly = true;
  field.setAttribute("aria-hidden", "true");
  const active = document.activeElement as HTMLElement | null;
  document.body.appendChild(field);
  try {
    field.select();
    field.setSelectionRange(0, field.value.length);
    if (!document.execCommand("copy")) throw new Error("请选中文字手动复制");
  } finally {
    field.remove();
    active?.focus();
  }
}

function getInitialClaimId(): string {
  const pathMatch = window.location.pathname.match(/^\/claim\/([a-f0-9]{32})$/i);
  if (pathMatch) return pathMatch[1];
  const param = new URLSearchParams(window.location.search).get("claim");
  if (param && /^[a-f0-9]{32}$/i.test(param)) return param;
  return "";
}

function ClaimPortal({
  claimId,
  onExit,
}: {
  claimId: string;
  onExit: () => void;
}) {
  const [loading, setLoading] = useState(true);
  const [claiming, setClaiming] = useState(false);
  const [info, setInfo] = useState<{
    id: string;
    client_id: string;
    client_name: string;
    expires: number;
    ready: boolean;
  } | null>(null);
  const [secret, setSecret] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  async function fetchInfo() {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/claim/" + claimId);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.detail || "该领取链接不存在或已失效");
      }
      setInfo(data);
    } catch (e: any) {
      setError(e.message || "获取密钥信息失败");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchInfo();
  }, [claimId]);

  async function handleClaim() {
    setClaiming(true);
    setError("");
    try {
      const res = await fetch("/api/claim/" + claimId, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.detail || "领取失败");
      }
      setSecret(data.secret);
      if (data.client_id && info) {
        setInfo({
          ...info,
          client_id: data.client_id,
          client_name: data.client_name,
        });
      }
    } catch (e: any) {
      setError(e.message || "领取失败");
    } finally {
      setClaiming(false);
    }
  }

  async function copySecret() {
    if (!secret) return;
    await copyText(secret);
    setCopied(true);
    setTimeout(() => setCopied(false), 3000);
  }

  return (
    <div className="claim-container">
      <Brand href="/" />
      <div className="claim-card">
        {loading ? (
          <div className="claim-header">
            <div className="claim-icon-wrapper">
              <RefreshCw size={28} />
            </div>
            <h2>正在获取密钥信息…</h2>
            <p className="muted">安全凭证校验中，请稍候</p>
          </div>
        ) : error ? (
          <div>
            <div className="claim-header">
              <div className="claim-icon-wrapper error">
                <AlertCircle size={32} />
              </div>
              <h1>领取链接已失效</h1>
              <p>{error}</p>
            </div>
            <div className="claim-warning">
              此链接为一次性安全凭证，若已被领取或超过 24 小时有效期即自动失效作废。如需使用新密钥，请联系系统管理员重新生成。
            </div>
            <div className="claim-footer-nav">
              <button type="button" onClick={onExit}>
                前往管理员登录
              </button>
            </div>
          </div>
        ) : secret ? (
          <div>
            <div className="claim-header">
              <div className="claim-icon-wrapper success">
                <Check size={32} />
              </div>
              <h1>应用密钥领取成功</h1>
              <p>请立即妥善保存该密钥，关闭或刷新页面后将无法再次查看。</p>
            </div>
            {info && (
              <div className="claim-meta-box">
                <div className="claim-meta-row">
                  <span className="claim-meta-label">应用名称</span>
                  <span className="claim-meta-value">
                    {info.client_name || "未命名应用"}
                  </span>
                </div>
                <div className="claim-meta-row">
                  <span className="claim-meta-label">客户端 ID</span>
                  <span className="claim-meta-value">{info.client_id}</span>
                </div>
              </div>
            )}
            <div className="claim-secret-box">
              <p className="claim-secret-text">{secret}</p>
            </div>
            <button
              type="button"
              className="primary claim-btn-large"
              onClick={copySecret}
            >
              {copied ? (
                <>
                  <Check size={18} /> 已复制到剪贴板
                </>
              ) : (
                <>
                  <Copy size={18} /> 复制客户端密钥 (Client Secret)
                </>
              )}
            </button>
            <div className="claim-warning">
              <strong>重要提示：</strong>此密钥由系统加密存储且仅单次交付，本次展示完毕后已从交付通道彻底销毁。请务必及时保存到配置文件或安全密码库中。
            </div>
            <div className="claim-footer-nav">
              <button type="button" onClick={onExit}>
                前往管理控制台
              </button>
            </div>
          </div>
        ) : info && !info.ready ? (
          <div>
            <div className="claim-header">
              <div className="claim-icon-wrapper waiting">
                <RefreshCw size={32} />
              </div>
              <h1>应用配置发布中</h1>
              <p>管理员已生成密钥，待认证服务生效完成后即可领取。</p>
            </div>
            <div className="claim-meta-box">
              <div className="claim-meta-row">
                <span className="claim-meta-label">应用名称</span>
                <span className="claim-meta-value">
                  {info.client_name || "未命名应用"}
                </span>
              </div>
              <div className="claim-meta-row">
                <span className="claim-meta-label">客户端 ID</span>
                <span className="claim-meta-value">{info.client_id}</span>
              </div>
            </div>
            <button
              type="button"
              className="primary claim-btn-large"
              onClick={fetchInfo}
            >
              <RefreshCw size={18} /> 刷新检查状态
            </button>
            <div className="claim-footer-nav">
              <button type="button" onClick={onExit}>
                前往管理员登录
              </button>
            </div>
          </div>
        ) : (
          <div>
            <div className="claim-header">
              <div className="claim-icon-wrapper">
                <LockKeyhole size={32} />
              </div>
              <h1>领取应用密钥</h1>
              <p>您正在领取应用接入的 Client Secret 密钥凭证。</p>
            </div>
            {info && (
              <div className="claim-meta-box">
                <div className="claim-meta-row">
                  <span className="claim-meta-label">应用名称</span>
                  <span className="claim-meta-value">
                    {info.client_name || "未命名应用"}
                  </span>
                </div>
                <div className="claim-meta-row">
                  <span className="claim-meta-label">客户端 ID</span>
                  <span className="claim-meta-value">{info.client_id}</span>
                </div>
                <div className="claim-meta-row">
                  <span className="claim-meta-label">有效期至</span>
                  <span className="claim-meta-value">
                    {timestamp(info.expires)}
                  </span>
                </div>
              </div>
            )}
            <div className="claim-warning">
              <strong>单次有效：</strong>点击“立即领取密钥”后将立即解密展示密钥，同时该领取链接将永久失效，无法再次打开。
            </div>
            <button
              type="button"
              className="primary claim-btn-large"
              disabled={claiming}
              onClick={handleClaim}
            >
              {claiming ? "正在安全解密中…" : "立即领取密钥"}
            </button>
            <div className="claim-footer-nav">
              <button type="button" onClick={onExit}>
                前往管理员登录
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function App() {
  const [claimId, setClaimId] = useState(getInitialClaimId);
  const [me, setMe] = useState<any>(null),
    [loaded, setLoaded] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  const [inv, setInv] = useState<Inventory | null>(null),
    [selectedTab, setTab] = useState<Tab | null>(null),
    [query, setQuery] = useState(""),
    [jobs, setJobs] = useState<any[]>([]),
    [drafts, setDrafts] = useState<any[]>([]),
    [audit, setAudit] = useState<any[]>([]),
    [deliveries, setDeliveries] = useState<any[]>([]);
  const [form, setForm] = useState<Form | null>(null),
    [draftId, setDraftId] = useState(""),
    [checked, setChecked] = useState(false),
    [ack, setAck] = useState(false),
    [params, setParams] = useState(""),
    [secret, setSecret] = useState(""),
    [changes, setChanges] = useState<any[]>([]);
  const [login, setLogin] = useState({ username: "", password: "", code: "" }),
    [reauth, setReauth] = useState(false),
    [reauthData, setReauthData] = useState({ password: "", code: "" });
  const [setupRequired, setSetupRequired] = useState(false),
    [confirmPassword, setConfirmPassword] = useState(""),
    [loginTotp, setLoginTotp] = useState(false);
  const [errorFields, setErrorFields] = useState<string[]>([]);
  const admin = me?.role === "admin";
  const canReview = !!me?.can_review_applications;
  const tab = selectedTab ?? (canReview ? "applications" : "clients");
  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError("");
    setErrorFields([]);
    try {
      await fn();
    } catch (e: any) {
      setError(e.message);
      if (Array.isArray(e.fields)) {
        setErrorFields(e.fields);
      }
    } finally {
      setBusy(false);
    }
  }
  async function refresh() {
    const [i, j, d] = await Promise.all([
      api("/clients"),
      api("/deployments"),
      api("/drafts"),
    ]);
    setInv(i);
    setJobs(j);
    setDrafts(d);
    if (admin) setDeliveries(await api("/deliveries"));
  }
  useEffect(() => {
    api("/auth/status")
      .then(async (status) => {
        setSetupRequired(status.setup_required);
        if (!status.setup_required) {
          try {
            const m = await api("/me");
            csrf = m.csrf;
            setMe(m);
          } catch {}
        }
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoaded(true));
  }, []);
  useEffect(() => {
    if (me && me.role !== "applicant") run(refresh);
  }, [me]);
  useEffect(() => {
    if (!me) return;
    const id = setInterval(() => {
      if (
        jobs.some((j) =>
          ["queued", "writing", "checking", "rolling_back"].includes(j.state),
        )
      )
        refresh().catch(() => {});
    }, 3000);
    return () => clearInterval(id);
  }, [me, jobs, admin]);
  function open(c?: Client, op = "upsert") {
    const id = newClientId();
    setForm({
      client: c
        ? { ...c }
        : {
            client_id: id,
            client_name: "",
            public: false,
            redirect_uris: [""],
            scopes: ["openid", "profile", "email"],
            authorization_policy: "one_factor",
            require_pkce: true,
            pkce_challenge_method: "S256",
            token_endpoint_auth_method: "client_secret_basic",
            grant_types: ["authorization_code"],
            response_types: ["code"],
          },
      owner: c?.owner || "",
      environment:
        c?.environment && c.environment !== "unclassified"
          ? c.environment
          : "production",
      operation: op,
    });
    setDraftId("");
    setChecked(false);
    setAck(false);
    setError("");
    setErrorFields([]);
  }
  function field(k: string, v: unknown) {
    if (!form) return;
    setForm({ ...form, client: { ...form.client, [k]: v } });
    setDraftId("");
    setChecked(false);
    setError("");
    setErrorFields([]);
  }
  async function save() {
    if (!form || !inv) return;
    const c = form.client;
    const cleanedUris = (c.redirect_uris || [])
      .map((u) => u.trim())
      .filter((u) => u.length > 0);
    const clientToSave = {
      ...c,
      redirect_uris: cleanedUris,
    };
    const safe = Object.fromEntries(
      [
        "client_id",
        "client_name",
        "public",
        "redirect_uris",
        "scopes",
        "authorization_policy",
        "require_pkce",
        "pkce_challenge_method",
        "token_endpoint_auth_method",
        "grant_types",
        "response_types",
      ]
        .filter((k) => (clientToSave as any)[k] !== undefined)
        .map((k) => [k, (clientToSave as any)[k]]),
    );
    const d = await api("/drafts", {
      ...form,
      restore_id: form.client.restore_id,
      client: safe,
      revision: inv.revision,
    });
    setDraftId(d.id);
    const result = await api("/drafts/" + d.id + "/validate", {});
    setChanges(result.changes || []);
    setChecked(true);
    setNotice(inv.demo ? "演示检查通过" : "Authelia 配置检查通过");
    await refresh();
  }
  async function publish() {
    await api("/deployments", { draft_id: draftId, acknowledge_restart: ack });
    setForm(null);
    setTab("jobs");
    setNotice("发布任务已提交，可以在记录中查看结果");
    await refresh();
  }
  function parameter(c: Client) {
    setParams(
      `应用：${c.client_name}\nIssuer：${inv?.issuer}\n自动发现：${inv?.issuer}/.well-known/openid-configuration\nClient ID：${c.client_id}\n登录流程：Authorization Code\nPKCE：${c.require_pkce === false ? "未强制" : "S256"}\nScope：${c.scopes?.join(" ") || ""}\n客户端认证：${c.token_endpoint_auth_method || (c.public ? "none" : "client_secret_basic")}\n回调地址：\n${c.redirect_uris?.join("\n") || ""}\n\n${c.public ? "公共客户端，无客户端密钥" : "Client Secret 通过单独的安全渠道交付"}`,
    );
  }
  const clients =
    inv?.clients.filter((c) =>
      [c.client_name, c.client_id, c.owner, c.redirect_uris?.join(" ")]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    ) || [];
  const clientNames = new Map(
    inv?.clients.map((c) => [c.client_id, c.client_name]),
  );
  if (claimId)
    return (
      <ClaimPortal
        claimId={claimId}
        onExit={() => {
          setClaimId("");
          window.history.pushState(null, "", "/admin");
        }}
      />
    );
  if (!loaded) return <div className="loading">正在打开管理工具…</div>;
  if (!me || me.role === "applicant")
    return (
      <main className="login-page">
        <EntryVisual admin />
        <div className="entry-body">
          <form
            className="login-form"
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                if (setupRequired && login.password !== confirmPassword)
                  throw new Error("两次输入的密码不一致");
                try {
                  const m = await api(
                    setupRequired ? "/setup" : "/login",
                    setupRequired
                      ? {
                          username: login.username,
                          password: login.password,
                          confirm_password: confirmPassword,
                        }
                      : login,
                  );
                  csrf = m.csrf;
                  setMe(await api("/me"));
                  setSetupRequired(false);
                  setLogin({ username: "", password: "", code: "" });
                  setConfirmPassword("");
                  setLoginTotp(false);
                } catch (e) {
                  if ((e as any).totpRequired) setLoginTotp(true);
                  throw e;
                }
              });
            }}
          >
            <Brand />
            <span className="entry-icon">
              <ShieldCheck size={24} />
            </span>
            <h2>{setupRequired ? "创建管理员账户" : "管理员登录"}</h2>
            <p>
              {setupRequired
                ? "设置你的账号和密码，完成后即可开始使用。"
                : me?.role === "applicant"
                  ? "当前使用员工统一账号。请使用本地管理员账号和密码登录。"
                  : "输入账号和密码登录。"}
            </p>
            <label>
              账号
              <input
                required
                autoComplete="username"
                minLength={setupRequired ? 3 : 1}
                maxLength={64}
                value={login.username}
                onChange={(e) => {
                  setLogin({ ...login, username: e.target.value, code: "" });
                  setLoginTotp(false);
                }}
              />
              {setupRequired && <small>3 至 64 个字符，不含空格。</small>}
            </label>
            <label>
              密码
              <input
                required
                type="password"
                autoComplete={
                  setupRequired ? "new-password" : "current-password"
                }
                minLength={setupRequired ? 8 : 1}
                maxLength={200}
                value={login.password}
                onChange={(e) =>
                  setLogin({ ...login, password: e.target.value })
                }
              />
              {setupRequired && <small>至少 8 个字符。</small>}
            </label>
            {setupRequired && (
              <label>
                确认密码
                <input
                  required
                  type="password"
                  autoComplete="new-password"
                  minLength={8}
                  maxLength={200}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                />
              </label>
            )}
            {!setupRequired && loginTotp && (
              <label>
                动态验证码
                <input
                  required
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  value={login.code}
                  onChange={(e) => setLogin({ ...login, code: e.target.value })}
                />
              </label>
            )}
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <button className="primary" disabled={busy}>
              {setupRequired ? "创建账户并开始使用" : "登录"}
            </button>
            <small>
              {setupRequired
                ? "双因素认证默认关闭，可在设置中开启。"
                : "开启双因素认证的账户需要验证动态码。"}
            </small>
            {!setupRequired && (
              <a href="/">
                应用接入申请入口 <ArrowRight size={15} />
              </a>
            )}
          </form>
        </div>
      </main>
    );
  return (
    <>
      <Console
        tab={tab}
        user={me.username}
        admin={admin}
        reviewer={canReview}
        management={!!me.can_manage_gateway}
        inventory={inv}
        pending={drafts.filter((x) => !x.used).length}
        navigate={(id) => {
          setTab(id);
          if (id === "audit") run(async () => setAudit(await api("/audit")));
        }}
        onRefresh={() =>
          run(async () => {
            await refresh();
            if (tab === "audit") setAudit(await api("/audit"));
          })
        }
        onCreate={() => open()}
        onLogout={() =>
          run(async () => {
            await api("/logout", {});
            setMe(null);
            setInv(null);
            setTab(null);
          })
        }
      >
        {error && (
          <div className="error" role="alert">
            {error}
            <button onClick={() => setError("")} aria-label="关闭错误">
              <X size={16} />
            </button>
            {error.includes("近期安全验证") && (
              <button onClick={() => setReauth(true)}>完成安全验证</button>
            )}
          </div>
        )}
        {notice && (
          <div className="notice" role="status">
            <Check size={16} />
            {notice}
            <button aria-label="关闭提示" onClick={() => setNotice("")}>
              <X size={15} />
            </button>
          </div>
        )}
        {tab === "settings" && (
          <SecuritySettings
            me={me}
            updated={async () => setMe(await api("/me"))}
          />
        )}
        {tab === "applications" && canReview && (
          <ApplicationPanel api={api} admin me={me} />
        )}
        {tab === "clients" && (
          <section className="panel inventory">
            <div className="toolbar">
              <div>
                <strong>{clients.length}</strong>{" "}
                {query ? "个匹配的应用" : "个已登记应用"}
              </div>
              <label className="search">
                <Search size={17} />
                <input
                  aria-label="搜索应用"
                  type="search"
                  placeholder="搜索应用、负责人或地址"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
            </div>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>应用</th>
                    <th>环境与负责人</th>
                    <th>接入地址</th>
                    <th>认证要求</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {clients.map((c) => (
                    <tr key={c.client_id}>
                      <td>
                        <div className="app-cell">
                          <AppIcon name={c.client_name} />
                          <div>
                            <strong>
                              {c.client_name}
                              {c.disabled && (
                                <span className="tag">已停用</span>
                              )}
                            </strong>
                            <code title={c.client_id}>{c.client_id}</code>
                          </div>
                        </div>
                      </td>
                      <td data-label="环境与负责人">
                        <span
                          className={
                            "tag " +
                            (c.environment === "production" ? "prod" : "")
                          }
                        >
                          {labels[c.environment || "unclassified"]}
                        </span>
                        <small>{c.owner || "负责人待补充"}</small>
                      </td>
                      <td data-label="接入地址">
                        <span
                          className="uri"
                          title={c.redirect_uris?.join("\n")}
                        >
                          {c.redirect_uris?.[0] || "—"}
                        </span>
                        {c.redirect_uris?.length > 1 && (
                          <small>
                            另有 {c.redirect_uris.length - 1} 个回调地址
                          </small>
                        )}
                      </td>
                      <td data-label="认证要求">
                        <span>
                          {c.authorization_policy === "two_factor"
                            ? "双因素"
                            : "单因素"}
                        </span>
                        <small>
                          {c.public ? "公共客户端" : "后端客户端"} ·{" "}
                          {c.require_pkce === false ? "PKCE 未强制" : "PKCE"}
                        </small>
                      </td>
                      <td>
                        <div className="actions">
                          <button onClick={() => parameter(c)}>接入参数</button>
                          {admin && (
                            <button
                              disabled={!c.editable}
                              onClick={() =>
                                open(c, c.disabled ? "restore" : "upsert")
                              }
                            >
                              {c.disabled ? "恢复" : "管理"}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {inv && inv.clients.length > 0 && !clients.length && (
                <div className="empty">
                  <Search />
                  <h3>没有匹配的应用</h3>
                  <button onClick={() => setQuery("")}>清除搜索</button>
                </div>
              )}
              {inv?.clients.length === 0 && (
                <div className="empty">
                  <Layers />
                  <h3>还没有登记应用</h3>
                  <p>新增一个应用，生成接入配置。</p>
                </div>
              )}
            </div>
            <p className="footnote">
              配置以认证服务当前文件为准。保存草稿后，需要发布才能生效。
            </p>
          </section>
        )}
        {tab === "drafts" && (
          <div className="record-list">
            <div className="record-title">
              <h2>配置草稿</h2>
              <span>{drafts.filter((d) => !d.used).length} 项待发布</span>
            </div>
            {drafts.map((d) => (
              <article key={d.id}>
                <ClipboardList />
                <div>
                  <strong>{d.client_name}</strong>
                  <p>
                    {labels[d.operation]} · {labels[d.environment]} ·{" "}
                    {d.owner || "未填写负责人"}
                  </p>
                  <small>
                    {d.used
                      ? "已提交发布"
                      : d.validated
                        ? "检查通过"
                        : "尚未检查"}{" "}
                    · {timestamp(d.created)}
                  </small>
                </div>
                {admin && !d.used && (
                  <button
                    onClick={() =>
                      run(async () => {
                        const result = await api(
                          "/drafts/" + d.id + "/validate",
                          {},
                        );
                        setChanges(result.changes || []);
                        setDraftId(d.id);
                        setAck(false);
                        setParams("");
                        setNotice("检查通过，请到发布确认窗口继续");
                        const c = inv?.clients.find(
                          (c) => c.client_id === d.client_id,
                        );
                        setForm({
                          client: c || {
                            client_id: d.client_id,
                            client_name: d.client_name,
                            redirect_uris: [],
                            scopes: [],
                          },
                          owner: d.owner,
                          environment: d.environment,
                          operation: d.operation,
                        });
                        setChecked(true);
                      })
                    }
                  >
                    检查并发布
                  </button>
                )}
              </article>
            ))}
            {!drafts.length && (
              <div className="empty">
                没有待发布变更。修改应用后会在这里保留草稿。
              </div>
            )}
          </div>
        )}
        {tab === "jobs" && (
          <>
            <div className="record-list">
              <div className="record-title">
                <h2>发布历史</h2>
                <span>{jobs.length} 条记录</span>
              </div>
              {jobs.map((j, i) => (
                <article key={j.id}>
                  <History />
                  <div>
                    <strong>
                      {clientNames.has(j.client_id) && (
                        <>{clientNames.get(j.client_id)} · </>
                      )}
                      {labels[j.operation] || j.operation}{" "}
                      <code>{j.client_id}</code>
                    </strong>
                    <p>
                      <span
                        className={
                          "tag " + (j.state === "applied" ? "success" : "")
                        }
                      >
                        {labels[j.state] || j.state}
                      </span>{" "}
                      {j.message}
                    </p>
                    <small>{timestamp(j.created)}</small>
                  </div>
                  {admin && i === 0 && j.state === "applied" && (
                    <button
                      disabled={busy || !inv?.writable}
                      onClick={() => {
                        if (
                          confirm(
                            "恢复上一版会重启认证服务，并可能恢复旧密钥或重新启用应用。确认继续？",
                          )
                        )
                          run(async () => {
                            await api("/deployments/" + j.id + "/rollback", {});
                            await refresh();
                          });
                      }}
                    >
                      恢复上一版
                    </button>
                  )}
                </article>
              ))}
              {!jobs.length && <div className="empty">还没有发布记录。</div>}
            </div>
            {admin && deliveries.length > 0 && (
              <section className="deliveries">
                <h2>待领取密钥</h2>
                <p>
                  这里显示管理员直接创建的密钥。员工申请的密钥请前往接入申请详情查看领取状态。
                </p>
                {deliveries.map((d) => {
                  const claimUrl = `${window.location.origin}/claim/${d.id}`;
                  return (
                    <div key={d.id} className="delivery-row">
                      <div className="delivery-meta">
                        <div className="delivery-title">
                          <strong>
                            {d.client_name || d.client_id || "未命名应用"}
                          </strong>
                          {d.client_id && (
                            <span className="mono">({d.client_id})</span>
                          )}
                          {d.ready ? (
                            <span className="tag success">可领取</span>
                          ) : (
                            <span className="tag">发布中</span>
                          )}
                        </div>
                        <small>
                          关联发布 {d.draft_id.slice(0, 8)} ·{" "}
                          {timestamp(d.expires)} 到期
                        </small>
                      </div>
                      <div className="delivery-actions">
                        <button
                          type="button"
                          className="primary"
                          onClick={() =>
                            run(async () => {
                              await copyText(claimUrl);
                              setNotice(
                                "领取链接已复制！可直接发送给对接人（一次性有效，领取后即失效）",
                              );
                            })
                          }
                        >
                          <Link size={16} />
                          复制领取链接
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            run(async () => {
                              setSecret(
                                (
                                  await api(
                                    "/deliveries/" + d.id + "/claim",
                                    {},
                                  )
                                ).secret,
                              );
                              await refresh();
                            })
                          }
                        >
                          <LockKeyhole size={16} />
                          直接领取
                        </button>
                      </div>
                    </div>
                  );
                })}
              </section>
            )}
          </>
        )}
        {tab === "audit" && (
          <div className="panel table-wrap audit">
            <table>
              <thead>
                <tr>
                  <th>时间</th>
                  <th>操作者</th>
                  <th>操作</th>
                  <th>对象</th>
                </tr>
              </thead>
              <tbody>
                {audit.map((x) => (
                  <tr key={x.id}>
                    <td>{timestamp(x.at)}</td>
                    <td data-label="操作者">{x.actor}</td>
                    <td data-label="操作" title={x.action}>
                      {(
                        {
                          login: "登录",
                          "application-submitted": "提交申请",
                          "application-approved": "审批通过",
                          "application-returned": "退回申请",
                          "application-resubmitted": "补充申请",
                          "application-rejected": "拒绝申请",
                          "application-publishing": "发起发布",
                          "application-reissuing": "重新签发密钥",
                          "application-claimed": "领取应用密钥",
                          "draft-created": "创建草稿",
                          "deployment-requested": "提交发布",
                          "secret-claimed": "领取密钥",
                          "rollback-requested": "请求恢复",
                          "administrator-created": "建立管理员",
                        } as any
                      )[x.action] || x.action}
                    </td>
                    <td data-label="对象">
                      <code>{x.target || "—"}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!audit.length && <div className="empty">暂无操作记录</div>}
          </div>
        )}
      </Console>
      {form && (
        <div className="overlay">
          <section
            className="drawer"
            role="dialog"
            aria-modal="true"
            aria-label="应用配置"
          >
            <header>
              <div>
                <p>应用接入配置</p>
                <h2>
                  {form.operation === "restore"
                    ? "恢复应用"
                    : form.operation === "disable"
                      ? "停用应用"
                      : form.operation === "rotate"
                        ? "轮换密钥"
                        : form.client.client_name || "新增应用"}
                </h2>
              </div>
              <button aria-label="关闭" onClick={() => setForm(null)}>
                <X />
              </button>
            </header>
            <div className="drawer-content">
              {!checked && (
                <>
                  <label>
                    应用名称
                    <input
                      className={
                        errorFields.includes("client.client_name")
                          ? "input-error"
                          : ""
                      }
                      value={form.client.client_name}
                      onChange={(e) => field("client_name", e.target.value)}
                    />
                  </label>
                  <div className="two-col">
                    <label>
                      接入环境
                      <select
                        className={
                          errorFields.includes("environment")
                            ? "input-error"
                            : ""
                        }
                        value={form.environment}
                        onChange={(e) => {
                          setForm({ ...form, environment: e.target.value });
                          setChecked(false);
                          setError("");
                          setErrorFields([]);
                        }}
                      >
                        <option value="production">生产</option>
                        <option value="test">测试</option>
                        <option value="development">开发</option>
                      </select>
                    </label>
                    <label>
                      负责人
                      <input
                        className={
                          errorFields.includes("owner") ? "input-error" : ""
                        }
                        value={form.owner}
                        onChange={(e) => {
                          setForm({ ...form, owner: e.target.value });
                          setError("");
                          setErrorFields([]);
                        }}
                      />
                    </label>
                  </div>
                  <label>
                    客户端标识
                    <input
                      className={
                        errorFields.includes("client.client_id")
                          ? "input-error"
                          : ""
                      }
                      value={form.client.client_id}
                      readOnly={
                        !!inv?.clients.some(
                          (c) => c.client_id === form.client.client_id,
                        )
                      }
                      onChange={(e) => field("client_id", e.target.value)}
                    />
                    <small>自动生成，应用上线后保持不变。</small>
                  </label>
                  <label>
                    应用类型
                    <select
                      value={form.client.public ? "public" : "confidential"}
                      disabled={
                        !!inv?.clients.some(
                          (c) => c.client_id === form.client.client_id,
                        )
                      }
                      onChange={(e) => {
                        const pub = e.target.value === "public";
                        setForm({
                          ...form,
                          client: {
                            ...form.client,
                            public: pub,
                            token_endpoint_auth_method: pub
                              ? "none"
                              : "client_secret_basic",
                            require_pkce: true,
                          },
                        });
                      }}
                    >
                      <option value="confidential">有后端的 Web 应用</option>
                      <option value="public">纯前端或公共客户端</option>
                    </select>
                  </label>
                  <label>
                    登录回调地址
                    <textarea
                      rows={4}
                      className={
                        errorFields.includes("client.redirect_uris")
                          ? "input-error"
                          : ""
                      }
                      value={form.client.redirect_uris.join("\n")}
                      onChange={(e) =>
                        field("redirect_uris", e.target.value.split("\n"))
                      }
                    />
                    <small>每行一个完整地址。生产环境使用 HTTPS。</small>
                  </label>
                  <label>
                    认证强度
                    <select
                      value={form.client.authorization_policy || "one_factor"}
                      onChange={(e) =>
                        field("authorization_policy", e.target.value)
                      }
                    >
                      <option value="one_factor">单因素认证</option>
                      <option value="two_factor">双因素认证</option>
                    </select>
                  </label>
                  <fieldset>
                    <legend>用户资料</legend>
                    {[
                      ["profile", "姓名等基本资料"],
                      ["email", "邮箱"],
                      ["groups", "部门或授权组"],
                    ].map(([scope, title]) => (
                      <label className="checkbox" key={scope}>
                        <input
                          type="checkbox"
                          checked={form.client.scopes.includes(scope)}
                          onChange={(e) =>
                            field(
                              "scopes",
                              e.target.checked
                                ? [...form.client.scopes, scope]
                                : form.client.scopes.filter((x) => x !== scope),
                            )
                          }
                        />
                        {title}
                      </label>
                    ))}
                  </fieldset>
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      checked={form.client.require_pkce !== false}
                      disabled={form.client.public}
                      onChange={(e) => field("require_pkce", e.target.checked)}
                    />
                    要求 PKCE S256
                  </label>
                  {!form.client.public && (
                    <label>
                      客户端认证方式
                      <select
                        value={
                          form.client.token_endpoint_auth_method ||
                          "client_secret_basic"
                        }
                        onChange={(e) =>
                          field("token_endpoint_auth_method", e.target.value)
                        }
                      >
                        <option value="client_secret_basic">
                          client_secret_basic
                        </option>
                        <option value="client_secret_post">
                          client_secret_post
                        </option>
                      </select>
                    </label>
                  )}
                  {inv?.clients.some(
                    (c) => c.client_id === form.client.client_id,
                  ) && (
                    <div className="danger-actions">
                      <button
                        onClick={() =>
                          setForm({ ...form, operation: "rotate" })
                        }
                        disabled={form.client.public}
                      >
                        改为轮换密钥
                      </button>
                      <button
                        onClick={() =>
                          setForm({ ...form, operation: "disable" })
                        }
                      >
                        改为停用应用
                      </button>
                    </div>
                  )}
                </>
              )}
              {checked && (
                <>
                  <div className="validated">
                    <ShieldCheck />
                    <h3>配置检查通过</h3>
                    <p>
                      {inv?.demo
                        ? "已通过演示检查。"
                        : "候选配置已通过 Authelia 原生检查。"}
                    </p>
                  </div>
                  <dl>
                    <dt>应用</dt>
                    <dd>{form.client.client_name}</dd>
                    <dt>操作</dt>
                    <dd>{labels[form.operation]}</dd>
                    <dt>环境</dt>
                    <dd>{labels[form.environment]}</dd>
                    <dt>回调地址</dt>
                    <dd>{form.client.redirect_uris.join("\n")}</dd>
                  </dl>
                  <div className="change-preview">
                    <h3>本次变更</h3>
                    {changes.map((x) => (
                      <div key={x.field}>
                        <strong>
                          {(
                            {
                              client_name: "应用名称",
                              client_id: "客户端标识",
                              redirect_uris: "回调地址",
                              client_secret: "应用密钥",
                              public: "公共客户端",
                              scopes: "资料范围",
                              require_pkce: "要求 PKCE",
                              authorization_policy: "认证强度",
                              token_endpoint_auth_method: "客户端认证",
                              pkce_challenge_method: "PKCE 算法",
                              grant_types: "授权方式",
                              response_types: "响应方式",
                            } as any
                          )[x.field] || x.field}
                        </strong>
                        <del>{JSON.stringify(x.before) ?? "未配置"}</del>
                        <span>{JSON.stringify(x.after) ?? "未配置"}</span>
                      </div>
                    ))}
                  </div>
                  <p className="impact">
                    发布会重启认证服务，正在登录的请求可能需要重试。停用或轮换不会自动结束业务系统已有会话。
                  </p>
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      checked={ack}
                      onChange={(e) => setAck(e.target.checked)}
                    />
                    我已确认变更内容和重启影响
                  </label>
                </>
              )}
              {error && (
                <div className="error" role="alert">
                  <div className="error-text">{error}</div>
                </div>
              )}
            </div>
            <footer>
              {checked ? (
                <>
                  <button
                    onClick={() => {
                      setChecked(false);
                      setDraftId("");
                    }}
                  >
                    返回修改
                  </button>
                  <button onClick={() => setReauth(true)}>安全验证</button>
                  <button
                    className="primary"
                    disabled={busy || !ack || !inv?.writable}
                    onClick={() => run(publish)}
                  >
                    确认发布
                  </button>
                </>
              ) : (
                <>
                  <span>
                    {form.operation === "upsert"
                      ? "保存前自动检查配置"
                      : labels[form.operation]}
                  </span>
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() => run(save)}
                  >
                    保存并检查
                  </button>
                </>
              )}
            </footer>
          </section>
        </div>
      )}
      {params && (
        <Modal title="接入参数" close={() => setParams("")}>
          <textarea
            className="parameter-text"
            readOnly
            rows={16}
            value={params}
          />
          <button
            className="primary"
            onClick={() =>
              run(async () => {
                await copyText(params);
                setNotice("接入参数已复制");
              })
            }
          >
            <Copy size={16} />
            复制参数
          </button>
        </Modal>
      )}
      {secret && (
        <Modal title="保存应用密钥" close={() => setSecret("")}>
          <p>请保存到受控密码库。关闭后无法再次显示。</p>
          <textarea readOnly rows={4} value={secret} />
          <button
            className="primary"
            onClick={() =>
              run(async () => {
                await copyText(secret);
                setNotice("密钥已复制，请及时安全保存");
              })
            }
          >
            复制密钥
          </button>
        </Modal>
      )}
      {reauth && (
        <Modal title="安全验证" close={() => setReauth(false)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              run(async () => {
                await api("/reauth", reauthData);
                setReauth(false);
                setReauthData({ password: "", code: "" });
                setNotice("安全验证通过，五分钟内可执行敏感操作");
              });
            }}
          >
            <label>
              密码
              <input
                type="password"
                required
                value={reauthData.password}
                onChange={(e) =>
                  setReauthData({ ...reauthData, password: e.target.value })
                }
              />
            </label>
            {Boolean(me.totp_enabled) && (
              <label>
                动态验证码
                <input
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  required
                  value={reauthData.code}
                  onChange={(e) =>
                    setReauthData({ ...reauthData, code: e.target.value })
                  }
                />
              </label>
            )}
            {error && <p className="error">{error}</p>}
            <button className="primary" disabled={busy}>
              确认
            </button>
          </form>
        </Modal>
      )}
    </>
  );
}
function SecuritySettings({
  me,
  updated,
}: {
  me: any;
  updated: () => Promise<void>;
}) {
  const [mode, setMode] = useState<"enable" | "disable" | null>(null),
    [password, setPassword] = useState(""),
    [code, setCode] = useState(""),
    [enrollment, setEnrollment] = useState<any>(null),
    [qr, setQr] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  function close() {
    setMode(null);
    setPassword("");
    setCode("");
    setEnrollment(null);
    setQr("");
    setError("");
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (mode === "disable") {
        await api("/settings/totp/disable", { password, code });
        await updated();
        close();
        setMessage("双因素认证已关闭，下次使用账号和密码登录。");
      } else if (!enrollment) {
        const d = await api("/settings/totp/begin", { password });
        setQr(await QRCode.toDataURL(d.uri, { width: 224, margin: 2 }));
        setEnrollment(d);
        setPassword("");
      } else {
        await api("/settings/totp/confirm", { code });
        await updated();
        close();
        setMessage("双因素认证已开启，下次登录需要动态验证码。");
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="settings-panel">
      <div className="settings-user"><span className="avatar">{me.username.slice(0,1).toUpperCase()}</span>
        <div><h2>{me.username}</h2><small>当前管理员账户</small></div>
      </div>
      {message && (
        <div className="notice" role="status">
          {message}
        </div>
      )}
      <div className="security-option">
        <div>
          <h3>
            双因素认证 TOTP{" "}
            <span className={me.totp_enabled ? "tag success" : "tag"}>
              {me.totp_enabled ? "已开启" : "未开启"}
            </span>
          </h3>
          <p>按需开启。开启后，登录及安全验证还需输入验证器生成的动态码。</p>
        </div>
        <button
          onClick={() => {
            close();
            setMessage("");
            setMode(me.totp_enabled ? "disable" : "enable");
          }}
        >
          {me.totp_enabled ? "关闭双因素认证" : "开启双因素认证"}
        </button>
      </div>
      {mode && (
        <Modal
          title={mode === "disable" ? "关闭双因素认证" : "开启双因素认证"}
          close={close}
        >
          <form onSubmit={submit}>
            {!enrollment && (
              <label>
                当前密码
                <input
                  required
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
            )}
            {enrollment && (
              <>
                <p>
                  使用验证器扫描二维码，或手动输入绑定密钥，然后输入生成的动态码。绑定在十分钟后过期。
                </p>
                <img className="totp-qr" src={qr} alt="验证器绑定二维码" />
                <label>
                  绑定密钥
                  <input readOnly value={enrollment.secret} />
                </label>
              </>
            )}
            {(mode === "disable" || enrollment) && (
              <label>
                动态验证码
                <input
                  required
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                />
              </label>
            )}
            {error && (
              <p className="error" role="alert">
                {error}
              </p>
            )}
            <button className="primary" disabled={busy}>
              {mode === "disable"
                ? "确认关闭"
                : enrollment
                  ? "验证并开启"
                  : "下一步"}
            </button>
          </form>
        </Modal>
      )}
    </section>
  );
}

function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="overlay modal-overlay">
      <section
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header>
          <h2>{title}</h2>
          <button aria-label="关闭" onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}
createRoot(document.getElementById("root")!).render(
  window.location.pathname.replace(/\/$/, "") === "/admin" || getInitialClaimId() ? <App /> : <ApplicantPortal />,
);
