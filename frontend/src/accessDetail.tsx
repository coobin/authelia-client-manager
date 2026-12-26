import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ClipboardList,
  Download,
  FileCheck2,
  History,
  KeyRound,
  ScrollText,
  Settings2,
  ShieldCheck,
} from "lucide-react";
import { AppIcon } from "./identity";
import { KeyStatus, Progress } from "./applicationStatus";
import { ConfigEditor } from "./accessRules";
import {
  actions,
  grantView,
  base,
  cleanConfig,
  dateTime,
  envs,
  expiry,
  keyStatus,
  operated,
  requests,
  scopes,
  validateConfig,
  type Access,
  type AccessRequest,
  type Config,
  type Event,
  type Grant,
  type Submission,
} from "./access";
import type { Manager } from "./accessCenter";

const warning = {
  create: "将创建独立授权并签发一把密钥。原有授权和凭证保持不变。",
  change: "发布将替换这组授权的规则、调用频率和来源限制。该授权下的全部有效密钥将使用新权限。",
  renew: "续期会同时更新该组授权和所选密钥的有效期。",
  owner:
    "发布后 API 授权归新负责人管理，解除与原统一认证申请的关联。服务继续使用原密钥，如需向新负责人交付凭证，请另行轮换。",
  rotate: "新密钥仅供授权归属人领取一次。领取成功时旧密钥立即失效，请提前安排服务切换。",
  suspend: "暂停后该授权下所有密钥停止访问，恢复后可继续使用未撤销且未过期的凭证。",
  resume: "恢复后该授权下未撤销且未过期的密钥可以继续调用。",
  revoke: "撤销后此密钥立即失效，无法恢复。请确认相关服务已停止使用。",
};
const verbs: Record<string, string> = {
  adopt: "接管原有授权",
  unadopt: "撤回代管",
  submitted: "提交申请",
  returned: "退回补充",
  approved: "批准申请",
  ready: "已发布",
  rejected: "已拒绝",
  publishing: "开始发布",
  failed: "发布失败",
  resubmitted: "补充后重新提交",
  claimed: "领取密钥",
  claim_failed: "领取未完成",
  checked: "记录复核",
  grouped: "调整所属应用",
  download: "下载对接文档",
};
export function Events({ list, admin }: { list: Event[]; admin: boolean }) {
  return (
    <section className="application-review">
      <h3>
        <History size={18} />
        办理记录
      </h3>
      <ol className="application-timeline">
        {list.map((event, index) => (
          <li key={index}>
            <time>{dateTime(event.at)}</time>
            <strong>{verbs[event.action] || event.action}</strong>
            {admin && <span className="timeline-actor">{event.actor === "ssh-operator" ? "运维管理员" : event.actor}</span>}
            {event.comment && <p>{event.comment}</p>}
          </li>
        ))}
      </ol>
      {!list.length && <small>暂无办理记录</small>}
    </section>
  );
}

export function DownloadDocs({ app }: { app: Grant }) {
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function download() {
    setBusy(true);
    setError("");
    try {
      const result = await fetch("/api" + base + "/apps/" + encodeURIComponent(app.id) + "/docs.zip");
      if (!result.ok || !result.headers.get("content-type")?.includes("application/zip")) {
        const body = await result.json().catch(() => null);
        setError(body?.detail || "无法获取对接文档，请刷新授权状态。");
        return;
      }
      const link = document.createElement("a");
      link.href = URL.createObjectURL(await result.blob());
      link.download = app.name + "-API对接文档.zip";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60000);
    } catch {
      setError("对接文档下载失败，请稍后再试。");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button type="button" disabled={busy} onClick={download}>
        <Download size={15} />
        {busy ? "正在生成…" : "下载对接文档"}
      </button>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </>
  );
}
export function Summary({ state, config }: { state: Access; config: Config }) {
  return (
    <div className="access-summary">
      <dl className="application-summary">
        <dt>授权名称</dt>
        <dd>{config.name}</dd>
        <dt>授权负责人</dt>
        <dd>{config.owner}</dd>
        <dt>数据用途</dt>
        <dd>{config.purpose}</dd>
        <dt>调用模式</dt>
        <dd>{config.mode === "service" ? "后台服务" : "登录员工委托"}</dd>
        <dt>有效期</dt>
        <dd>{expiry(config.expires)}</dd>
        <dt>调用频率</dt>
        <dd>{config.rpm} 次 / 分钟</dd>
        <dt>来源限制</dt>
        <dd>{config.allowedIps.join("、") || "未限制 IP"}</dd>
      </dl>
      <h4>可读范围 · {operated(config.rules).length} 个接口</h4>
      {config.rules.map((r, i) => {
        const op = state.operations[r.operation];
        return (
          <details className="access-read" key={i}>
            <summary>
              <strong>{op?.title || r.operation}</strong>
              <small>
                {r.person ? "委托员工 " + r.person + " · " : ""}
                {scopes[r.scope] || r.scope} {r.ids.join("、")} · {Object.keys(r.fields).length} 个字段
              </small>
            </summary>
            <code>{op?.path}</code>
            <div className="access-labels">
              {Object.entries(r.fields).map(([k, v]) => (
                <span key={k}>
                  {op?.labels[k] || k}
                  {v === "MASK" ? "（脱敏）" : ""}
                  <code>{k}</code>
                </span>
              ))}
            </div>
          </details>
        );
      })}
    </div>
  );
}
function Snapshot({ state, config, title }: { state: Access; config: Config; title: string }) {
  return (
    <details className="access-snapshot">
      <summary>
        {title} · {operated(config.rules).length} 个接口
      </summary>
      <Summary state={state} config={config} />
    </details>
  );
}
function Exposure({ cfg }: { cfg: Config }) {
  const warnings = [
    cfg.expires === null && "永久有效",
    !cfg.allowedIps.length && "未限制来源 IP",
    cfg.rules.some((r) => r.scope === "ALL" || r.ids.includes("*")) && "全部记录",
    cfg.rules.some((r) => r.scope === "KINGDEE_ORGS" && r.ids.length > 1) && "跨组织读取",
    cfg.rules.some((r) => Object.keys(r.fields).some((k) => /phone|email|salary|mobile|idcard|bank/i.test(k))) &&
      "含敏感字段",
  ].filter(Boolean);
  return warnings.length ? <p className="impact">请重点核对　{warnings.join("、")}</p> : null;
}
export function Approval({
  request: r,
  manager: m,
  back,
}: {
  request: AccessRequest;
  manager: Manager;
  back: () => void;
}) {
  const p = r.payload,
    action = p.action,
    { admin, busy } = m,
    state = grantView(m.state, p.appId);
  const [comment, setComment] = useState(""),
    [config, update] = useState(p.config),
    [ack, setAck] = useState(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (r.status !== "publishing") return;
    const t = setTimeout(() => setNow(Date.now()), Math.max(0, r.updated + 30005 - Date.now()));
    return () => clearTimeout(t);
  }, [r.status, r.updated]);
  const [secret, setSecret] = useState(""),
    [rotateAck, setRotateAck] = useState(false);
  const target = p.system + " · " + p.config.name;
  const app = state.apps.find((a) => a.id === (r.result?.appId || p.appId));
  const appKey = app?.credentials.find((c) => c.kid === r.result?.kid);
  const mayDeliver = (action === "create" || action === "rotate") && r.status === "ready";
  const proposed = ["create", "change", "renew"].includes(action);
  const review = admin && r.status === "submitted",
    publish = admin && ["approved", "failed", "publishing"].includes(r.status);
  const path = requests + "/" + r.id,
    version = r.version;
  const claim = keyStatus(r, state);
  useEffect(() => {
    const hide = () => setSecret("");
    window.addEventListener("pagehide", hide);
    return () => window.removeEventListener("pagehide", hide);
  }, []);
  function decide(decision: "approve" | "return" | "reject") {
    const approving = decision === "approve";
    return m.run({
      title: approving ? "批准申请" : decision === "return" ? "退回补充" : "拒绝申请",
      target,
      submit: async () => {
        if (approving && proposed) {
          const issue = validateConfig(config, state);
          if (issue) throw Error(issue);
        }
        await m.api(path + "/review", {
          version,
          decision,
          comment,
          ...(approving ? { config: cleanConfig(config) } : {}),
        });
        setAck(false);
        await m.refresh(approving ? "审批已通过，核对后发布即可生效。" : "审批结果已保存。");
      },
    });
  }
  function post() {
    return m.run({
      title: "发布 API 授权",
      target,
      submit: async () => {
        try {
          await m.api(path + "/publish", { version });
          await m.refresh("已发布，授权状态已更新。");
        } catch (e: any) {
          if (!e.message?.includes("近期安全验证")) await m.refresh();
          throw e;
        } finally {
          setAck(false);
        }
      },
    });
  }
  function getKey() {
    return m.run({
      title: "领取密钥",
      target,
      submit: async () => {
        const key = await m.api(path + "/claim", {});
        setSecret(key.token);
        await m.refresh();
      },
    });
  }
  return (
    <article className="application-detail">
      <div className="page-title">
        <button className="application-back" disabled={busy} onClick={back}>
          <ArrowLeft size={16} />
          返回申请列表
        </button>
        <button disabled={busy} onClick={() => m.refresh()}>
          刷新状态
        </button>
      </div>
      <div className="application-title">
        <AppIcon name={p.system} />
        <div>
          <h1>{p.system}</h1>
          <p>
            {envs[p.environment]}环境 · API {actions[action]} · {r.applicant_name}
          </p>
        </div>
        <Progress status={r.status} />
      </div>
      {r.error && (
        <p className="error" role="alert">
          {r.error}
        </p>
      )}
      {mayDeliver && (
        <section className={"key-summary status-" + claim}>
          <div>
            <div className="key-heading">
              <h3>API 密钥</h3>
              <KeyStatus
                item={{
                  key_status: claim,
                  applicant_name: r.applicant_name,
                  issued_at: null,
                  expires_at: null,
                  claimed_at: null,
                }}
              />
            </div>
            <p>
              {claim === "pending"
                ? "原申请人需在 " + dateTime(r.result?.claimUntil) + " 前领取。仅可领取一次，领取后按授权有效期使用。"
                : claim === "claimed"
                  ? "已于 " + dateTime(appKey?.claimed) + " 领取。"
                  : claim === "expired"
                    ? "领取窗口已关闭，请申请轮换密钥。"
                    : "此密钥当前不可领取。"}
            </p>
            {state.base && <code>{state.base}</code>}
            {!admin && claim === "pending" && action === "rotate" && (
              <label className="check">
                <input type="checkbox" checked={rotateAck} onChange={(e) => setRotateAck(e.target.checked)} />
                确认已安排切换，领取时旧密钥立即失效
              </label>
            )}
          </div>
          {!admin && claim === "pending" && !secret && (
            <button className="primary" disabled={busy || (action === "rotate" && !rotateAck)} onClick={getKey}>
              <KeyRound size={16} />
              领取 API 密钥
            </button>
          )}
          {app && <DownloadDocs app={app} />}
          {secret && (
            <div className="application-secret">
              <label>
                API 密钥，请立即保存至服务端
                <textarea
                  autoComplete="off"
                  spellCheck={false}
                  rows={3}
                  readOnly
                  onFocus={(e) => e.target.select()}
                  value={secret}
                />
              </label>
              <p>仅本次显示，隐藏或离开后无法再次查看。请勿将凭证复制到聊天、文档或日志。</p>
              <button onClick={() => setSecret("")}>我已保存，隐藏密钥</button>
            </div>
          )}
        </section>
      )}
      <div className="detail-columns access-review-layout">
        <div className="detail-column">
          <section className="application-review">
            <h3>
              <ClipboardList size={18} />
              申请资料
            </h3>
            <dl className="application-summary">
              <dt>所属部门</dt>
              <dd>{p.department}</dd>
              <dt>业务负责人</dt>
              <dd>{p.businessOwner}</dd>
              <dt>技术负责人</dt>
              <dd>{p.technicalOwner}</dd>
              <dt>联系方式</dt>
              <dd>{p.contact}</dd>
              <dt>申请说明</dt>
              <dd>{p.reason}</dd>
              <dt>关联统一认证</dt>
              <dd>{p.ssoId ? "已关联该环境的统一认证申请" : "无"}</dd>
              {p.kid && (
                <>
                  <dt>凭证编号</dt>
                  <dd>
                    <code>{p.kid}</code>
                  </dd>
                </>
              )}
              {p.ownerEmail && (
                <>
                  <dt>新负责人账号</dt>
                  <dd>
                    {r.target_name}（{p.ownerEmail}）
                  </dd>
                </>
              )}
            </dl>
            {r.comment && <p className="banner">审批意见　{r.comment}</p>}
            {(!admin || (r.custodied && app?.custodied && app.bound)) && r.status === "returned" && (
              <button className="primary" onClick={() => m.amend(r)}>
                补充资料并重新提交
              </button>
            )}
            {app && (
              <button className="view-request" onClick={() => m.showApp(app.id)}>
                查看当前授权
              </button>
            )}
          </section>
          <section className="application-review">
            <h3>
              <Settings2 size={18} />
              {r.approved ? "已批准的权限" : "申请的权限"}
            </h3>
            <Summary state={state} config={r.approved || p.config} />
            {r.approved && <Snapshot state={state} config={p.config} title="原申请" />}
            {app && p.appId && r.status !== "ready" && <Snapshot state={state} config={app} title="变更前的生效配置" />}
          </section>
        </div>
        <div className="detail-column">
          {review && (
            <form
              className="application-review review-needed"
              onSubmit={(e) => {
                e.preventDefault();
                decide("approve");
              }}
            >
              <h3>
                <FileCheck2 size={18} />
                审批 {actions[action]}
              </h3>
              <p>{warning[action]}</p>
              <Exposure cfg={config} />
              {proposed && (
                <details className="access-snapshot">
                  <summary>调整批准范围</summary>
                  <ConfigEditor config={config} update={update} state={state} max={p.config} action={action} />
                </details>
              )}
              <label>
                办理说明
                <textarea
                  maxLength={2000}
                  rows={3}
                  value={comment}
                  placeholder="退回或拒绝时必填"
                  onChange={(e) => setComment(e.target.value)}
                />
              </label>
              <div className="application-actions">
                <button type="button" disabled={busy} onClick={() => decide("return")}>
                  退回补充
                </button>
                <button type="button" disabled={busy} onClick={() => decide("reject")}>
                  不同意
                </button>
                <button type="submit" disabled={busy} className="primary">
                  {JSON.stringify(config) === JSON.stringify(p.config) ? "批准申请" : "按调整后范围批准"}
                </button>
              </div>
            </form>
          )}
          {publish && (
            <section className="application-review review-needed">
              <h3>
                <ShieldCheck size={18} />
                发布 API 授权
              </h3>
              <p>{warning[action]}</p>
              {r.status === "publishing" && (
                <p className="muted">发布回执等待中，请刷新核对。如果超过 30 秒仍未取得回执，可用同一申请重试。</p>
              )}
              <Exposure cfg={r.approved || p.config} />
              <label className="check">
                <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
                已核对授权范围、有效期和服务影响
              </label>
              <button
                className="primary"
                disabled={busy || !ack || (r.status === "publishing" && now - r.updated < 30000)}
                onClick={post}
              >
                {busy ? "正在发布…" : r.status === "approved" ? "发布 API 授权" : "核对并重试发布"}
              </button>
              {r.canClose && (
                <details className="access-snapshot">
                  <summary>终止此申请</summary>
                  <label>
                    终止原因
                    <textarea rows={2} maxLength={2000} value={comment} onChange={(e) => setComment(e.target.value)} />
                  </label>
                  <button
                    type="button"
                    className="access-danger"
                    disabled={busy || !comment.trim()}
                    onClick={() => decide("reject")}
                  >
                    拒绝并终止
                  </button>
                </details>
              )}
            </section>
          )}
          <Events list={r.events} admin={admin} />
        </div>
      </div>
    </article>
  );
}

export function ChangeForm({
  manager: m,
  payload,
  req,
  cancel,
}: {
  manager: Manager;
  payload: Submission;
  req?: AccessRequest;
  cancel: () => void;
}) {
  const [p, set] = useState(payload),
    { action, config } = p;
  const view = grantView(m.state, p.appId);
  const custodied = m.admin && m.state.apps.some((a) => a.id === p.appId && a.custodied);
  const isNew = action === "create",
    editable = isNew || ["change", "owner", "renew"].includes(action);
  const update = (v: Partial<Submission>) => set({ ...p, ...v });
  function submit() {
    return m.run({
      title: "提交申请",
      target: p.system,
      submit: async () => {
        if (editable && action !== "owner") {
          const issue = validateConfig(config, view);
          if (issue) throw Error(issue);
        }
        const data = { ...p, config: editable ? cleanConfig(config) : config };
        const result = req
          ? await m.api(requests + "/" + req.id + "/resubmit", { version: req.version, payload: data })
          : await m.api(requests, data);
        await m.open(result.id, true);
      },
    });
  }
  return (
    <form
      className="application-form"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <h1>{req ? "补充申请资料" : actions[action]}</h1>
      <p className="muted">
        {p.system} · {config.name} · {envs[p.environment]}环境
      </p>
      <p className="impact">{warning[action]}</p>
      {p.kid && <p className="banner">凭证编号　{p.kid}</p>}
      {req?.comment && <p className="banner">审批意见　{req.comment}</p>}
      {(isNew || custodied) && (
        <section className="form-section application-fields">
          {(
            [
              ["system", "应用名称"],
              ["department", "申请部门"],
              ["technicalOwner", "技术负责人"],
              ["businessOwner", "业务负责人"],
              ["contact", "联系方式"],
            ] as const
          ).map(([k, title]) => (
            <label key={k}>
              {title}
              <input
                disabled={!isNew && k === "system"}
                required
                maxLength={150}
                value={p[k]}
                onChange={(e) => update({ [k]: e.target.value })}
              />
            </label>
          ))}
        </section>
      )}
      {editable && (
        <section className="form-section">
          <h2>
            <Settings2 size={18} />
            {actions[action]}
          </h2>
          <ConfigEditor state={view} config={config} action={action} update={(c) => update({ config: c })} />
          {action === "owner" && (
            <label className="access-owner">
              新负责人工作邮箱
              <input
                required
                type="email"
                maxLength={254}
                value={p.ownerEmail || ""}
                onChange={(e) => update({ ownerEmail: e.target.value })}
              />
              <small>请填写已登录过接入中心的员工邮箱。</small>
            </label>
          )}
        </section>
      )}
      <section className="form-section agreement">
        <h2>
          <ScrollText size={18} />
          办理说明
        </h2>
        <label>
          申请理由
          <textarea
            required
            maxLength={2000}
            rows={3}
            value={p.reason}
            onChange={(e) => update({ reason: e.target.value })}
          />
        </label>
        <label className="check">
          <input type="checkbox" required />
          已确认授权调整内容及对现有调用的影响
        </label>
        <div className="application-actions">
          <button type="button" disabled={m.busy} onClick={cancel}>
            取消
          </button>
          <button type="submit" disabled={m.busy} className="primary">
            提交申请
          </button>
        </div>
      </section>
    </form>
  );
}
