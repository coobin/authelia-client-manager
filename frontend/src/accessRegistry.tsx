import { useState } from "react";
import {
  ArrowLeft,
  Network,
  BellRing,
  BookOpen,
  ChevronRight,
  CircleCheck,
  Server,
  UserRound,
  Pause,
  Play,
  ChartColumn,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
} from "lucide-react";
import {
  scopes,
  sourceName,
  retainedLabels,
  base,
  dateTime,
  expiry,
  operated,
  type Grant,
  type Template,
} from "./access";
import { Directory } from "./accessRules";
import { DownloadDocs, Events } from "./accessDetail";
import type { Manager } from "./accessCenter";

const asNumber = (n: number) => n.toLocaleString("zh-CN");
const expired = (v: number | null) => v !== null && v <= Date.now();
function Status({ app }: { app: Grant }) {
  if (!app.enabled) return <span className="tag key-pending">已暂停</span>;
  if (expired(app.expires)) return <span className="tag key-expired">已到期</span>;
  if (!app.credentials.some((c) => !c.revoked && !expired(c.expires) && (!app.managed || c.claimed)))
    return <span className="tag key-pending">无生效凭证</span>;
  return <span className="tag success">已启用</span>;
}
function GrantDetail({ manager: m, app }: { manager: Manager; app: Grant }) {
  const [comment, setComment] = useState(""),
    [group, setGroup] = useState(app.system);
  const { state, admin, busy } = m;
  const [tab, setTab] = useState("访问规则");
  const managed = app.managed && app.bound !== false && (app.custodied ? admin : !!app.profile);
  const canModify =
    managed &&
    !expired(app.expires) &&
    app.credentials.some((k) => !k.revoked && k.claimed && !expired(k.expires)) &&
    !app.credentials.some((k) => !k.revoked && !k.claimed && k.claimUntil && !expired(k.claimUntil));
  function update(action: "group" | "check") {
    const grouping = action === "group";
    return m.run({
      title: grouping ? "更新应用归档" : "记录权限复核",
      target: app.name,
      submit: async () => {
        await m.api(base + "/apps/" + app.id + "/" + action, {
          rev: app.rev,
          ...(grouping ? { system: group } : { comment }),
        });
        await m.refresh(grouping ? "已更新所属应用，原有授权和密钥保持不变。" : "已记录本次复核。");
        setComment("");
      },
    });
  }
  return (
    <article className="detail">
      <div className="split">
        <div className="appTitle">
          <Symbol app={app} size={25} />
          <div>
            <div className="line">
              <h2>{app.name}</h2>
              <Status app={app} />
            </div>
            <p>{app.purpose}</p>
          </div>
        </div>
        {managed && (
          <button disabled={busy} onClick={() => m.change(app, app.enabled ? "suspend" : "resume")}>
            {app.enabled ? <Pause size={16} /> : <Play size={16} />}
            {app.enabled ? "申请暂停" : "申请恢复"}
          </button>
        )}
      </div>
      <div className="metadata">
        <div>
          <small>访问模式</small>
          {app.mode === "service" ? "服务模式" : "员工委托"}
        </div>
        <div>
          <small>负责人</small>
          {app.owner}
        </div>
        <div>
          <small>请求限额</small>
          {app.rpm} 次 / 分钟
        </div>
        <div>
          <small>有效期</small>
          {expiry(app.expires)}
        </div>
        <div>
          <small>来源 IP</small>
          {app.allowedIps.join("、") || "不限"}
        </div>
      </div>
      <div className="tabs">
        {["访问规则", "访问凭证", "调用统计", ...(admin ? ["权限复核"] : []), "办理记录"].map((t) => (
          <button key={t} className={tab === t ? "on" : ""} aria-pressed={tab === t} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </div>
      <div className="detail-body stack">
        {app.alerts.length > 0 && <p className="impact">{app.alerts.join("　")}</p>}
        {!managed && (
          <p className="banner">
            {app.managed
              ? "授权档案待核对，请联系管理员确认归属。"
              : "如需调整权限、暂停或撤销，请由管理员在「API 管理」的「应用与凭证」中办理。"}
          </p>
        )}
        {tab === "访问规则" && (
          <>
            <div className="split">
              <h3>
                应用授权{" "}
                <span className="muted">
                  {app.rules.length} 条规则 · {app.rules.reduce((n, r) => n + Object.keys(r.fields).length, 0)} 个字段
                </span>
              </h3>
              <div className="application-actions">
                <DownloadDocs app={app} />
                {managed && (
                  <>
                    <button disabled={busy || !canModify} onClick={() => m.change(app, "owner")}>
                      {app.custodied ? "移交负责人" : "变更负责人"}
                    </button>
                    <button className="primary" disabled={busy || !canModify} onClick={() => m.change(app, "change")}>
                      <Settings2 size={16} />
                      调整权限
                    </button>
                  </>
                )}
              </div>
            </div>
            {managed && !canModify && <small>调整权限或转交负责人前，需有生效密钥并完成待领取凭证的处理。</small>}
            <div className="sheet rules">
              <table>
                <thead>
                  <tr>
                    <th>接口</th>
                    <th>数据范围</th>
                    <th>可读字段</th>
                  </tr>
                </thead>
                <tbody>
                  {app.rules.map((r, i) => {
                    const op = state.operations[r.operation],
                      labels = { ...op?.labels, ...retainedLabels(app, r) };
                    const tags = Object.entries(r.fields).map(([f, v]) => (
                      <span className="pill" title={f} key={f}>
                        {labels[f] || f}
                        {v === "MASK" ? "（脱敏）" : ""}
                      </span>
                    ));
                    return (
                      <tr key={i}>
                        <td>
                          <strong>{op?.title || r.operation}</strong>
                          <small>
                            {op && (
                              <span className={"tag source " + (op.source === "kingdee" ? "prod" : "success")}>
                                {sourceName(op.source)}
                              </span>
                            )}
                            {r.person !== null ? r.person : "应用"}
                          </small>
                        </td>
                        <td data-label="数据范围">
                          {scopes[r.scope] || r.scope}
                          <small>
                            {r.ids.join("、")}
                            {r.filter ? " · 允许筛选" : ""}
                          </small>
                        </td>
                        <td data-label="可读字段">
                          <div>
                            {tags.length <= 10 ? tags : tags.slice(0, 8)}
                            {tags.length > 10 && (
                              <details className="more">
                                <summary>其他 {tags.length - 8} 个字段</summary>
                                {tags.slice(8)}
                              </details>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <small>
              {app.system} · 授权版本 v{app.rev} · {app.custodied ? "平台代管" : app.managed ? "平台托管" : "存量授权"}
            </small>
          </>
        )}
        {tab === "访问凭证" && (
          <>
            <div className="split">
              <code>应用 ID　{app.id}</code>
              <DownloadDocs app={app} />
            </div>
            {app.custodied && (
              <p className="banner">平台代管中，原密钥已交付，无法再次领取。如需轮换，请先在访问规则中移交负责人。</p>
            )}
            {!app.credentials.length && <p className="empty">暂无访问凭证。</p>}
            <section className="application-review">
              <h3>
                <KeyRound size={18} />
                访问凭证
              </h3>
              {app.credentials.map((k) => {
                const delivery = state.requests.find(
                  (r) => r.result?.kid === k.kid && ["create", "rotate"].includes(r.payload.action),
                );
                return (
                  <div className="access-key" key={k.kid}>
                    <strong>
                      {k.revoked
                        ? "已撤销"
                        : expired(k.expires)
                          ? "已到期"
                          : !managed || k.claimed
                            ? "已签发"
                            : expired(k.claimUntil)
                              ? "已过领取期"
                              : "待领取"}
                    </strong>
                    <code>{k.kid}</code>
                    <small>
                      有效期　{expiry(k.expires)}
                      <br />
                      最近使用　{dateTime(k.used)}
                    </small>
                    {managed && !k.revoked && (
                      <div className="application-actions">
                        {!app.custodied &&
                          !admin &&
                          delivery &&
                          !k.claimed &&
                          k.claimUntil &&
                          !expired(k.claimUntil) &&
                          app.enabled && (
                            <button className="primary" onClick={() => m.open(delivery.id)}>
                              去领取密钥
                            </button>
                          )}
                        {k.claimed && canModify && !expired(k.expires) && (
                          <button onClick={() => m.change(app, "renew", k.kid)}>续期</button>
                        )}
                        {!app.custodied && app.enabled && !expired(k.expires) && (
                          <button onClick={() => m.change(app, "rotate", k.kid)}>轮换密钥</button>
                        )}
                        <button className="access-danger" onClick={() => m.change(app, "revoke", k.kid)}>
                          撤销密钥
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </section>
          </>
        )}
        {tab === "调用统计" && (
          <section className="application-review">
            <h3>
              <BellRing size={18} />近 30 天调用
            </h3>
            <dl className="application-summary">
              <dt>请求总数</dt>
              <dd>{asNumber(app.stats.calls)}</dd>
              <dt>返回行数</dt>
              <dd>{asNumber(app.stats.rows)}</dd>
              <dt>异常请求</dt>
              <dd>
                拒绝 {app.stats.denied}　失败 {app.stats.failed}　限流 {app.stats.limited}
              </dd>
              <dt>最近成功</dt>
              <dd>{dateTime(app.stats.last)}</dd>
            </dl>
          </section>
        )}
        {tab === "权限复核" && admin && (
          <section className="application-review">
            <h3>
              <CircleCheck size={18} />每 90 天复核
            </h3>
            <p>复核截止　{dateTime(app.reviewDue)}</p>
            {app.reviewed && (
              <p>
                上次复核　{dateTime(app.reviewed)}
                <br />
                {app.lastReview}
              </p>
            )}
            <label>
              复核意见
              <textarea
                rows={3}
                placeholder="核对数据用途、负责人、权限和使用情况"
                maxLength={2000}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
            </label>
            <button disabled={busy || !comment.trim()} onClick={() => update("check")}>
              记录复核
            </button>
          </section>
        )}
        {tab === "权限复核" && !app.managed && admin && (
          <section className="application-review">
            <h3>
              <Settings2 size={18} />
              应用归档
            </h3>
            <label>
              所属应用
              <input value={group} maxLength={200} onChange={(e) => setGroup(e.target.value)} />
              <small>仅用于管理台分组，不变更授权或凭证。</small>
            </label>
            <button disabled={busy || !group.trim() || group === app.system} onClick={() => update("group")}>
              保存归档
            </button>
          </section>
        )}
        {tab === "办理记录" && <Events list={app.notes} admin={admin} />}
      </div>
    </article>
  );
}
function Symbol({ app, size = 19 }: { app: Grant; size?: number }) {
  const user = app.mode === "delegated",
    Icon = user ? UserRound : Server;
  return (
    <span className={"symbol" + (user ? " user" : "")}>
      <Icon size={size} />
    </span>
  );
}
export function Registry({ manager: m, focus, onNew }: { manager: Manager; focus: string; onNew: () => void }) {
  const [q, setQ] = useState(""),
    [only, setOnly] = useState("");
  const { admin, state, busy } = m;
  const { apps } = state;
  const [overview, setOverview] = useState(false);
  const filtered = apps.filter(
    (a) =>
      [a.system, a.name, a.owner, a.applicant_name].join(" ").toLowerCase().includes(q.trim().toLowerCase()) &&
      (!overview ||
        !only ||
        (only === "alert" && a.alerts.length) ||
        (only === "due" && a.reviewDue <= Date.now()) ||
        (only === "idle" && Date.now() - (a.stats.last || a.created) >= 30 * 86400000)),
  );
  const app = filtered.find((a) => a.id === focus) || filtered[0];
  const groups = [...new Set(filtered.map((a) => a.system))];
  const sum = (k: "calls" | "rows" | "denied" | "limited" | "failed") => apps.reduce((n, a) => n + a.stats[k], 0);
  return (
    <section>
      <div className="page-title">
        <div>
          <h1>{overview ? "调用概览" : admin ? "应用授权" : "我的 API 授权"}</h1>
          <p>{overview ? "查看近 30 天调用统计和复核进度。" : "按应用管理接口、数据范围、可读字段和访问凭证。"}</p>
        </div>
        <div className="application-actions">
          <button onClick={() => setOverview(!overview)}>
            {overview ? (
              <>
                <ArrowLeft size={16} />
                返回应用授权
              </>
            ) : (
              <>
                <ChartColumn size={16} />
                调用概览
              </>
            )}
          </button>
          <button disabled={busy} onClick={() => m.refresh()} aria-label="刷新授权">
            <RefreshCw size={16} />
          </button>
          {m.manage && (
            <button onClick={() => m.manage?.({ page: "apps", appId: app?.id })}>
              <Network size={15} /> 应用与凭证
            </button>
          )}
          {!admin && (
            <button className="primary" onClick={onNew}>
              <Plus size={15} />
              新增 API 权限
            </button>
          )}
        </div>
      </div>
      {!overview ? (
        <section className="book panel">
          <aside className="index">
            <div className="indexHead">
              <div className="split">
                <strong>应用列表</strong>
                <small>{filtered.length} 项</small>
              </div>
              <label className="search-box">
                <Search size={16} />
                <input
                  type="search"
                  aria-label="搜索应用"
                  placeholder="搜索应用或负责人"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                />
              </label>
            </div>
            <div className="indexList">
              {filtered.map((a) => (
                <button
                  key={a.id}
                  className={"entry" + (a === app ? " on" : "")}
                  aria-pressed={a === app}
                  onClick={() => m.showApp(a.id)}
                >
                  <Symbol app={a} />
                  <span className="entry-name">
                    <strong title={a.name}>{a.name}</strong>
                    <small>
                      {a.custodied ? "平台代管" : a.owner} · {operated(a.rules).length} 个接口
                    </small>
                  </span>
                  <i className={"dot" + (a.enabled && !expired(a.expires) ? "" : " off")} />
                </button>
              ))}
            </div>
          </aside>
          {app ? (
            <GrantDetail manager={m} app={app} key={app.id} />
          ) : (
            <p className="empty">{apps.length ? "没有匹配的授权。" : "暂无已发布的 API 授权。"}</p>
          )}
        </section>
      ) : (
        <section className="panel access-register">
          <dl className="access-counts">
            <div>
              <dt>授权总数</dt>
              <dd>{apps.length}</dd>
            </div>
            <div>
              <dt>调用次数</dt>
              <dd>{asNumber(sum("calls"))}</dd>
            </div>
            <div>
              <dt>返回行数</dt>
              <dd>{asNumber(sum("rows"))}</dd>
            </div>
            <div>
              <dt>拒绝 / 限流 / 失败</dt>
              <dd>
                {sum("denied")} / {sum("limited")} / {sum("failed")}
              </dd>
            </div>
          </dl>
          <div className="list-tools">
            <div className="segments" role="group" aria-label="筛选授权">
              {[
                ["", "全部"],
                ["alert", "需关注"],
                ["idle", "长期未用"],
                ["due", "待复核"],
              ].map(([k, label]) => (
                <button key={k} aria-pressed={k === only} onClick={() => setOnly(k)}>
                  {label}
                </button>
              ))}
            </div>
            <label className="search">
              <Search size={16} />
              <input
                type="search"
                value={q}
                placeholder="搜索应用或负责人"
                aria-label="搜索授权"
                onChange={(e) => setQ(e.target.value)}
              />
            </label>
          </div>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>应用与授权</th>
                  <th>负责人</th>
                  <th>状态</th>
                  <th>调用次数</th>
                  <th>最近成功</th>
                  <th>异常与复核</th>
                  <th>管理</th>
                </tr>
              </thead>
              <tbody>
                {groups.flatMap((name) =>
                  filtered
                    .filter((a) => a.system === name)
                    .map((a) => (
                      <tr key={a.id}>
                        <td>
                          <strong>{a.system}</strong>
                          <small>
                            {a.name} · {operated(a.rules).length} 个接口
                          </small>
                        </td>
                        <td data-label="负责人">{a.owner}</td>
                        <td data-label="状态">
                          <Status app={a} />
                        </td>
                        <td data-label="调用次数">{asNumber(a.stats.calls)}</td>
                        <td data-label="最近成功">{dateTime(a.stats.last)}</td>
                        <td data-label="异常与复核">
                          {a.alerts.length ? (
                            <span className="access-alert">{a.alerts.join("　")}</span>
                          ) : (
                            <small>复核截止 {dateTime(a.reviewDue).split(" ")[0]}</small>
                          )}
                        </td>
                        <td>
                          <button
                            className="view-request"
                            onClick={() => {
                              setOverview(false);
                              m.showApp(a.id);
                            }}
                          >
                            查看授权
                            <ChevronRight size={15} />
                          </button>
                        </td>
                      </tr>
                    )),
                )}
              </tbody>
            </table>
            {!filtered.length && (
              <p className="empty">{apps.length ? "没有匹配的授权。" : "暂无已发布的 API 授权。"}</p>
            )}
          </div>
        </section>
      )}
    </section>
  );
}
function flip(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter((v) => v !== id) : [...ids, id];
}
export function Catalog({ manager: m }: { manager: Manager }) {
  const { state, busy } = m;
  const [visible, setVisible] = useState(state.visible),
    [templates, setTemplates] = useState<Template[]>(state.templates);
  const [index, setIndex] = useState(-1);
  const current = templates[index];
  const hidden = templates.some((t) => t.operations.some((k) => !visible.includes(k)));
  const dirty = JSON.stringify([visible, templates]) !== JSON.stringify([state.visible, state.templates]);
  function change(t: Template) {
    setTemplates(templates.map((old, i) => (index === i ? t : old)));
  }
  function save() {
    m.run({
      title: "更新接口与模板",
      target: "公开 " + visible.length + " 个接口、" + templates.length + " 个模板",
      submit: async () => {
        await m.api(base + "/catalog", { version: state.catalogVersion, visible, templates });
        await m.refresh("申请目录已更新，已发布的授权保持不变。");
      },
    });
  }
  return (
    <section>
      <div className="page-title">
        <div>
          <h1>接口与模板</h1>
          <p>设置员工可以申请的接口。仅在审批并发布后才会生效。</p>
        </div>
        <div className="application-actions">
          {m.manage && (
            <button
              type="button"
              disabled={dirty || busy}
              title={dirty ? "请先保存或撤销目录调整" : "查看完整接口目录"}
              onClick={() => m.manage?.({ page: "catalog" })}
            >
              <BookOpen size={15} />
              完整接口目录
            </button>
          )}
          <button
            disabled={busy}
            onClick={() => {
              setTemplates(state.templates);
              setVisible(state.visible);
              setIndex(-1);
              m.refresh();
            }}
          >
            重置
          </button>
          <button
            disabled={busy || !dirty || hidden || templates.some((t) => !t.name.trim() || !t.operations.length)}
            className="primary"
            onClick={save}
          >
            保存目录与模板
          </button>
        </div>
      </div>
      {hidden && (
        <p role="alert" className="impact">
          隐藏的接口仍在模板内，请先移除相关模板项。
        </p>
      )}
      <div className="access-catalog">
        <section className="panel access-catalog-menu">
          <button className="access-cap" aria-pressed={index === -1} onClick={() => setIndex(-1)}>
            <BookOpen size={16} />
            可申请接口<b>{visible.length}</b>
          </button>
          <div className="access-flex">
            <strong>常用模板</strong>
            <button
              className="view-request"
              onClick={() => {
                setIndex(templates.length);
                setTemplates([...templates, { name: "", operations: [] }]);
              }}
            >
              <Plus size={14} />
              新增
            </button>
          </div>
          {templates.map((t, i) => (
            <button key={i} className="access-cap" aria-pressed={index === i} onClick={() => setIndex(i)}>
              {t.name || "未命名模板"}
              <b>{t.operations.length}</b>
            </button>
          ))}
        </section>
        <section className="form-section">
          {!current ? (
            <>
              <h2>选择可供员工申请的接口</h2>
              <p>
                当前网关有 {Object.keys(state.operations).length} 个接口。已选 {visible.length} 个可申请接口。
              </p>
              <Directory
                state={state}
                ids={Object.keys(state.operations)}
                selected={visible}
                onSelect={(k) => setVisible(flip(visible, k))}
                label="允许申请"
              />
            </>
          ) : (
            <>
              <div className="access-inline">
                <label>
                  模板名称
                  <input
                    value={current.name}
                    maxLength={60}
                    onChange={(e) => change({ ...current, name: e.target.value })}
                  />
                </label>
                <button
                  onClick={() => {
                    setTemplates(templates.filter((_, i) => i !== index));
                    setIndex(-1);
                  }}
                >
                  <Trash2 size={15} />
                  删除模板
                </button>
              </div>
              <p>模板只能选择可申请的接口，员工套用后可自行缩小范围。</p>
              <Directory
                state={state}
                ids={[...new Set([...visible, ...current.operations])]}
                selected={current.operations}
                onSelect={(k) => change({ ...current, operations: flip(current.operations, k) })}
                label="加入模板"
              />
            </>
          )}
        </section>
      </div>
    </section>
  );
}
