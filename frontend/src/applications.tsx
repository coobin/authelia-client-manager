import React, { useEffect, useRef, useState } from "react";
import {
  ArrowLeft, ArrowRight, ArrowUpRight, ChevronRight, ClipboardList, FilePenLine, KeyRound,
  ListFilter, LogOut, Plus, RefreshCw, Search, Settings2, ShieldCheck, SquareTerminal, X,
} from "lucide-react";
import { AccessCenter, type QueueAccess } from "./accessCenter";
import { ConfigEditor } from "./accessRules";
import { newConfig, validateConfig, cleanConfig, requests, type Submission } from "./access";
import { AppIcon, Brand, EntryVisual } from "./identity";
import { keyStates, KeyStatus, KeySummary, Progress, Timeline, VerifyPublication, timestamp } from "./applicationStatus";

type Api = (path: string, body?: unknown) => Promise<any>;
const envs: Record<string, string> = { development: "开发", test: "测试", production: "生产" };
const stages = [["", "全部"], ["submitted", "待审批"], ["approved", "待发布"], ["ready", "已发布"]];
function matchesStage(item: { status: string }, stage: string) {
  return !stage || item.status === stage || (stage === "ready" && item.status === "completed");
}
const defaults = {
  name: "", purpose: "", department: "", business_owner: "", technical_owner: "",
  contact: "", environment: "test", app_type: "backend",
  access_url: "", redirect_uris: [""], agreement: false,
};
const fields: [string, string, string?][] = [
  ["name", "应用名称"], ["purpose", "应用用途", "area"], ["department", "申请部门"],
  ["business_owner", "业务负责人"], ["technical_owner", "技术负责人"],
  ["contact", "联系方式"],
];

function ApplicationForm({ initial, onSave, onCancel, busy, domain, portal, linked, existing }: {
  portal: QueueAccess; linked?: string; existing: any[];
  domain: string; initial: any; onSave: (data: any, request?: Submission, onLinked?: (id:string)=>void) => void; onCancel: () => void; busy: boolean;
}) {
  const [data, setData] = useState({ ...defaults, ...initial, agreement: false });
  const access=portal.state;
  const [sso,setSso]=useState(!linked && !portal.newApi);
  const [useApi,setUseApi]=useState(!!linked || portal.newApi);
  const [ssoId,setSsoId]=useState(linked||"");
  const [done,setDone]=useState(false);
  const [config,setConfig]=useState(()=>({...newConfig(),owner:(initial?.technical_owner||"").slice(0,60)}));
  const [warning,setWarning]=useState("");
  const combined=useApi&&!!access, env=combined?access.environment:data.environment;
  const initialHost = (() => {
    if (!domain || !initial?.access_url) return "";
    try {
      const u = new URL(initial.access_url);
      const prefix = u.hostname.endsWith("." + domain) ? u.hostname.slice(0, -(domain.length + 1)) : "";
      return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(prefix)
        && initial.access_url === `https://${prefix}.${domain}`
        && initial.redirect_uris?.length === 1
        && initial.redirect_uris[0] === `https://${prefix}.${domain}/auth/callback` ? prefix : "";
    } catch { return ""; }
  })();
  const [subdomain, setSubdomain] = useState(initialHost);
  const accessUrl = subdomain ? `https://${subdomain}.${domain}` : "";
  const callbackUrl = accessUrl ? accessUrl + "/auth/callback" : "";
  const update = (key: string, value: any) => {
    if(key==="technical_owner"&&config.owner===data.technical_owner)setConfig({...config,owner:value.slice(0,60)});
    setData((d: any) => ({ ...d, [key]: value }));
  };
  return <form className="application-form" onSubmit={e => {
    e.preventDefault();
    if (sso&&!domain || useApi&&!access) return;
    const request:Submission|undefined=combined?{
      action:"create",appId:null,rev:null,kid:null,system:data.name,environment:env,
      businessOwner:data.business_owner,technicalOwner:data.technical_owner,department:data.department,
      contact:data.contact,reason:data.purpose,config:cleanConfig(config),ssoId:sso?null:ssoId||null,
    }:undefined;
    if(request){
      const issue=validateConfig(request.config,access!);
      if(issue){setWarning(issue);return}
    }
    setWarning("");
    onSave(sso?{ ...Object.fromEntries(Object.keys(defaults).map(key => [key, data[key]])), environment:env,access_url: accessUrl, redirect_uris: [callbackUrl] }:null,
      request,id=>{setDone(true);setSso(false);setSsoId(id)});

  }}>
    <h1>{initial?.agreement ? "补充申请资料" : "申请应用接入"}</h1>
    <p className="muted">每个应用、每个环境独立申请。提交后可在这里查看审批进度、领取接入参数和密钥。带 * 的为必填项。</p>
    {!initial?.agreement&&<section className="form-section">
      <h2><ShieldCheck size={18}/>接入能力</h2>
      <div className="access-abilities">
        <label className="check"><input type="checkbox" disabled={done} checked={sso} onChange={e=>setSso(e.target.checked)}/>
          <span>统一身份认证<small>使用员工账号登录应用</small></span></label>
        <label className="check"><input type="checkbox" disabled={!access||done} checked={useApi} onChange={e=>setUseApi(e.target.checked)}/>
          <span>API 数据接入<small>按接口申请业务数据</small></span></label>
      </div>
      {combined&&sso&&<small>两种能力分别生成申请，使用同一份应用资料，独立审批和发布。</small>}
      {done&&<p className="notice">统一认证已提交，继续提交关联的 API 申请即可。</p>}
      {!access&&<small>API 平台暂未连接，可先申请统一认证。</small>}
      {!sso&&combined&&!done&&<label>关联已有统一认证申请<select value={ssoId} onChange={e=>{
        const source=existing.find(x=>x.id===e.target.value);
        setSsoId(e.target.value);
        if(source){setData({...source.payload,agreement:false});setConfig({...config,owner:source.payload.technical_owner.slice(0,60)})}
      }}><option value="">不关联，单独申请 API</option>
        {existing.filter(x=>x.payload.environment===env&&x.status!=="rejected").map(x=><option value={x.id} key={x.id}>{x.payload.name} · {timestamp(x.created)}</option>)}
      </select></label>}
    </section>}
    {sso&&!domain && <p className="error" role="alert">应用域名尚未配置，请联系认证管理员。</p>}
    <section className="form-section">
      <h2><ClipboardList size={18} />应用与负责人</h2>
      <div className="application-fields">
        {fields.map(([key, label, type]) => <label key={key} className={type === "area" || key === "name" ? "wide" : ""}>
          <span>{label}<span className="required-mark" aria-hidden="true"> *</span></span>
          {type === "area"
            ? <textarea required maxLength={2000} rows={3} value={data[key]} onChange={e => update(key, e.target.value)} />
            : <input required type={type || "text"} maxLength={key === "access_url" ? 2048 : 150}
                     value={data[key]} onChange={e => update(key, e.target.value)} />}
        </label>)}
      </div>
    </section>
    <section className="form-section">
      <h2><Settings2 size={18} />接入配置</h2>
      <div className="application-fields">
        <label><span>接入环境<span className="required-mark" aria-hidden="true"> *</span></span><select required value={env} disabled={combined} onChange={e => update("environment", e.target.value)}>
          {Object.entries(envs).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select></label>
        {combined&&<small>此网关仅向{envs[env]}环境开放 API。</small>}
        {sso&&<><label><span>应用类型<span className="required-mark" aria-hidden="true"> *</span></span><select required value={data.app_type} onChange={e => update("app_type", e.target.value)}>
          <option value="backend">有后端的 Web 系统</option><option value="spa">纯前端应用</option><option value="mobile">移动应用</option>
        </select><small>{data.app_type === "backend" ? "密钥仅保存在服务端。" : "公共客户端使用 PKCE，不分配客户端密钥。"}</small></label>
          <label className="wide"><span>应用子域名<span className="required-mark" aria-hidden="true"> *</span></span>
            <div className="application-domain"><span>https://</span><input required aria-label="应用子域名" autoCapitalize="none" autoCorrect="off" spellCheck={false}
              pattern={"[a-z0-9]([a-z0-9\\-]{0,61}[a-z0-9])?"} maxLength={63} placeholder="例如：test" value={subdomain}
              onChange={e => setSubdomain(e.target.value.toLowerCase())} title="只填写子域名，可用小写字母、数字和中间的短横线" /><span>.{domain}</span></div>
            <small>只填写子域名，例如 test；应用需支持 /auth/callback 回调路径。</small>
          </label>
          <div className="application-address-preview wide" aria-live="polite"><p>应用访问地址：<strong>{accessUrl || "填写子域名后自动生成"}</strong></p>
            <p>登录回调地址：<strong>{callbackUrl || "填写子域名后自动生成"}</strong></p></div></>}

      </div>
    </section>
    {combined&&<section className="form-section">
      <h2><SquareTerminal size={18}/>API 数据接入</h2>
      <ConfigEditor state={access} config={config} update={setConfig} action="create"/>
    </section>}
    <section className="form-section agreement">
      {sso&&<details className="application-rules"><summary>统一认证接入要求</summary>
        <p>使用授权码流程和 PKCE S256；通过成熟 OIDC 组件校验 state、nonce、签名、Issuer、Audience 和令牌有效期。以 Issuer 与 sub 关联用户。</p>
        <p>应用负责业务权限，登录成功不自动授予管理员权限。密钥仅存服务端，不放前端、Git、日志或申请内容。</p>
        <p>生产使用 HTTPS。上线前验证登录、权限、员工停用、退出及故障处理。变更回调、权限、负责人或应用下线时联系认证管理员。</p>
      </details>}
      {combined&&<p>API 密钥只能由本人领取，请保存在服务端。请勿在前端、日志、工单中存放明文密钥。</p>}
      {!!warning&&<p className="error" role="alert">{warning}</p>}
      <label className="check"><input required type="checkbox" checked={data.agreement}
        onChange={e => update("agreement", e.target.checked)} />我已阅读接入要求，确认资料准确<span className="required-mark" aria-hidden="true"> *</span></label>
      <div className="application-actions"><button type="button" onClick={onCancel} disabled={busy}>取消</button>
        <button className="primary" disabled={busy || (sso && !domain) || (!sso&&!combined)}>{busy ? "正在提交…" : "提交申请"}</button></div>
    </section>
  </form>;
}

function parameters(d: any) {
  const p = d.parameters, c = p?.client;
  if (!c) return "";
  return `Issuer: ${p.issuer}\nDiscovery: ${p.discovery}\nClient ID: ${c.client_id}\nScope: ${c.scopes.join(" ")}\nFlow: Authorization Code + PKCE S256\nToken endpoint auth: ${c.token_endpoint_auth_method}\nRedirect URIs:\n${c.redirect_uris.join("\n")}\n${c.public ? "公共客户端，无 Client Secret" : "Client Secret 请保存在服务端秘密配置中"}`;
}

type PublishRequest = { id: string; version: number; reissue: boolean };

type PanelProps={ api: Api; admin?: boolean; me: any; domain?: string };
export function ApplicationPanel(props:PanelProps) {
  return <AccessCenter {...props}>{portal=><Queue {...props} portal={portal}/>}</AccessCenter>
}
function Queue({ api, admin = false, me, domain = "",portal }: PanelProps & {portal:QueueAccess}) {
  const [list, setList] = useState<any[] | null>(null), [detail, setDetail] = useState<any>(null);
  const [editing, setEditing] = useState(portal.newApi), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false), [secret, setSecret] = useState("");
  const [comment, setComment] = useState(""), [twoFactor, setTwoFactor] = useState(false);
  const [ack, setAck] = useState<"publish" | "reissue" | null>(null);
  const [verification, setVerification] = useState<PublishRequest | null>(null);
  const [authError, setAuthError] = useState("");
  const [publication, setPublication] = useState<{ draft?: string; reissue: boolean } | null>(null);
  const [stale, setStale] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  const [stage, setStage] = useState("");
  const [keyFilter, setKeyFilter] = useState("");
  function resetFilters() {
    setQuery(""); setStage(""); setKeyFilter("");
  }
  const [kind,setKind]=useState("");
  const [linked,setLinked]=useState("");
  const associated=list?.find(d=>d.id===linked)?.payload;
  const all=[...(list||[]),...portal.items].sort((a,b)=>b.created-a.created);
  const items = all.filter(d=>!kind||(d.isApi?"api":"sso")===kind);
  const pending = admin ? all.filter(d => d.status === "submitted") : [];
  const ordered = admin ? [...items.filter(d=>d.status==="submitted"), ...items.filter(d => d.status !== "submitted")] : items;
  const watchList = !detail && (list||[]).some(d => d.status === "publishing" || d.key_status === "pending");
  const visible = ordered.filter(item => {
    const p = item.payload;
    return matchesStage(item, stage) && (!keyFilter || item.key_status === keyFilter)
      && [p.name, p.department, p.business_owner, p.technical_owner, item.applicant_name, p.access_url, item.name, item.action]
        .join(" ").toLowerCase().includes(query.trim().toLowerCase());
  });
  async function load(id?: string) {
    if (id) {
      const updated = await api("/applications/" + id);
      setDetail(updated);
      setList(current => current?.map(item => item.id === id ? updated : item) ?? null);
    } else {
      try { setList(await api("/applications")); }
      catch(e){ setList(current=>current??[]); throw e; }
    }
    setStale(false);
  }
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError(""); setNotice(""); setPublication(null);
    try { await fn(); } catch (e: any) {
      setError(e.message);
    } finally { setBusy(false); }
  }
  useEffect(() => { run(() => load()); }, []);
  useEffect(() => {
    if (busy || editing || verification || (!detail?.draft_id && !watchList)) return;
    let stopped = false, loading = false;
    async function refresh() {
      if (document.hidden || loading) return;
      loading = true;
      try {
        const data = await api((detail ? "/applications/" + detail.id : "/applications") + "?poll=1");
        if (!stopped) {
          setStale(false);
          if (detail) setDetail(data);
          else setList(data);
        }
      } catch {
        if (!stopped) setStale(true);
      } finally { loading = false; }
    }
    const id = setInterval(refresh, detail ? 5000 : 15000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      stopped = true;
      clearInterval(id);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [detail?.id, detail?.draft_id, editing, busy, verification, watchList]);
  useEffect(() => {
    setAck(null);
    setSecret("");
  }, [detail?.id, detail?.draft_id]);
  useEffect(() => {
    // Reveal the new view's title and actions without moving the page on polling.
    if (panel.current && panel.current.getBoundingClientRect().top < 0) {
      panel.current.scrollIntoView({ block: "start" });
    }
  }, [detail?.id, editing]);
  useEffect(() => {
    if (error || notice || publication) feedback.current?.scrollIntoView({ block: "nearest" });
  }, [error, notice, publication]);
  async function select(id: string) {
    setComment(""); setTwoFactor(false);
    await load(id);
  }
  async function review(decision: string) {
    await api(`/applications/${detail.id}/review`, { version: detail.version, decision, comment, two_factor: twoFactor });
    await load(detail.id);
    setNotice("审批结果已保存");
  }
  async function publish(request: PublishRequest) {
    const { id, version, reissue } = request;
    if (ack !== (reissue ? "reissue" : "publish")) return;
    setPublication({ reissue });
    let result;
    try {
      result = await api(`/applications/${id}/publish`, { version, reissue, acknowledge_restart: true });
    } catch (e: any) {
      setPublication(null);
      if (e.message === "请先完成近期安全验证") {
        setAuthError("");
        setVerification(request);
        return;
      }
      setAck(null);
      // A lost response can still mean the job was accepted. Never replay it.
      await load(id).catch(() => {});
      throw e;
    }
    setAck(null);
    setPublication({ draft: result.id, reissue });
    try { await load(id); }
    catch { setError("请求已提交，请刷新申请查看发布结果，切勿重复提交。"); }
  }
  function verify(password: string, code: string) {
    if (!verification) return;
    run(async () => {
      setAuthError("");
      try { await api("/reauth", { password, code }); }
      catch (e: any) { setAuthError(e.message); return; }
      setVerification(null);
      await publish(verification);
    });
  }
  const currentJob = publication?.draft && publication.draft === detail?.draft_id;
  const successful = currentJob && ["ready", "completed"].includes(detail.status);
  const jobNotice = successful && (publication?.reissue ? "密钥已重新签发，新配置已发布。" : "接入配置已发布。");
  const publishing = detail?.status === "publishing";
  const sending = publication && !currentJob && busy;
  const canReissue = admin && detail?.parameters && !detail.approved.public &&
    ["ready", "completed", "attention", "failed"].includes(detail.status);
  return <section className="applications" ref={panel}>
    {!editing && <div className="page-title">
      {detail ? <button className="application-back" disabled={busy} onClick={() => {
        setDetail(null); setSecret(""); run(() => load());
      }}><ArrowLeft size={16} />返回申请列表</button> :
        <div><h1>{admin ? "接入申请审批" : "我的接入申请"}</h1>
          <p>{admin ? <>审批账号 {me.username}{list && <>，当前有 <b>{pending.length}</b> 项申请待审批</>}</>
            : "申请单点登录与 API 数据权限，跟进审批并领取凭证。"}</p>
        </div>}
      <div className="application-actions">
        <button aria-label="刷新申请" title="刷新申请" disabled={busy} onClick={() => run(async()=>{await Promise.all([load(detail?.id),portal.refresh()])})}><RefreshCw size={16} /></button>
        {!admin && <button className="primary" disabled={busy} onClick={() => { setDetail(null);setLinked("");setEditing(true);setError(""); setNotice(""); resetFilters(); }}><Plus size={16} />新建申请</button>}
      </div>
    </div>}
    {verification && <VerifyPublication reissue={verification.reissue} name={detail.payload.name + " · " + envs[detail.payload.environment] + "环境"}
      totp={!!me.totp_enabled} busy={busy} error={authError} onSubmit={verify}
      onCancel={() => { setVerification(null); setAck(null); setNotice("已取消操作，未提交发布请求。"); }} />}
    <div ref={feedback}>
      {stale && <div className="error" role="alert">状态刷新失败，请点击「刷新申请」核对最新状态。</div>}
      {error && <div className="error" role="alert">{error}</div>}
      {(notice || jobNotice) && <div className="notice" role="status">{notice || jobNotice}</div>}
      {sending && <div className="banner" role="status">{publication.reissue ? "正在重新签发密钥" : "正在发布接入配置"}，请稍候…</div>}
      {publishing && !sending && <div className="banner" role="status">{detail.operation === "rotate" ? "已提交重签请求" : "已提交发布请求"}，正在等待认证服务生效，请勿重复提交。</div>}
      {detail?.status === "failed" && <div className="error" role="alert">发布失败，请先核查发布记录。{detail.deployment_message}</div>}
      {detail?.status === "attention" && <div className="error" role="alert">当前配置与发布记录不一致，请联系管理员核查。</div>}
    </div>
    {editing ? <ApplicationForm domain={domain} portal={portal} existing={list||[]} linked={linked} busy={busy} initial={detail?.payload || (associated?{...associated,agreement:false}:{ technical_owner: me?.name || "", contact: me?.email || "" })}
      onCancel={() => {setEditing(false);portal.reset();run(()=>load())}} onSave={(data,request,onLinked) => run(async () => {
        if(request){
          if(data){
            const result=await api("/applications",data);
            request.ssoId=result.id;
            onLinked?.(result.id);
          }
          const result=await api(requests,request);
          setEditing(false);
          await portal.open(result.id,true);
          return;
        }
        const result = detail
          ? await api(`/applications/${detail.id}/resubmit`, { ...data, version: detail.version })
          : await api("/applications", data);
        setEditing(false); await load(detail?.id || result.id); setNotice("申请已提交，等待管理员审批");
      })} /> : detail ? <>
      <article className="application-detail">
        <div className="application-title">
          <AppIcon name={detail.payload.name} mobile={detail.payload.app_type === "mobile"} />
          <div><h1>{detail.payload.name}</h1>
            <p>{envs[detail.payload.environment]}环境 · {detail.applicant_profile.name}{detail.applicant_profile.email && `（${detail.applicant_profile.email}）`}</p>
          </div>
          <Progress status={detail.status} />
        </div>
        {portal.state&&detail.payload.environment===portal.state.environment&&detail.status!=="rejected"&&<div className="access-linked">
          {!admin&&<button disabled={busy} onClick={()=>{setLinked(detail.id);setDetail(null);setEditing(true);setSecret("")}}><Plus size={15}/>新增 API 权限</button>}
          {portal.items.filter(r=>r.ssoId===detail.id).map(r=><button key={r.id} onClick={()=>portal.open(r.id)}>关联申请 · {r.name}<ChevronRight size={15}/></button>)}
        </div>}
        {detail.parameters && <KeySummary item={detail} admin={admin}>
          {!admin && detail.key_status === "pending" && detail.delivery?.ready && !secret &&
            <button className="primary" disabled={busy} onClick={() => run(async () => {
              const result = await api(`/applications/${detail.id}/claim`, {});
              setSecret(result.secret);
              await load(detail.id);
            })}><KeyRound size={16} />领取一次性密钥</button>}
          {secret && <div className="application-secret">
            <label>Client Secret，请立即保存至服务端秘密配置<textarea readOnly value={secret} rows={3} onFocus={e => e.target.select()} /></label>
            <p>仅展示本次，刷新或离开后不能再次查看。</p>
            <button onClick={() => setSecret("")}>我已保存，隐藏密钥</button>
          </div>}
          {canReissue && <div className="reissue-controls">
            <label className="check"><input type="checkbox" disabled={busy} checked={ack === "reissue"}
              onChange={e => setAck(e.target.checked ? "reissue" : null)} />
              已确认重启认证服务和密钥切换安排，新密钥生效后旧密钥立即失效</label>
            <button disabled={busy || ack !== "reissue" || detail.deployment_state === "attention"}
              onClick={() => run(() => publish({ id: detail.id, version: detail.version, reissue: true }))}>重新签发密钥</button>
          </div>}
        </KeySummary>}
        <div className="detail-columns">
          <div className="detail-column">
            <section className="application-review">
              <h3><ClipboardList size={18} />申请资料</h3>
              <dl className="application-summary">{fields.map(([k, label]) => <React.Fragment key={k}><dt>{label}</dt><dd>{detail.payload[k]}</dd></React.Fragment>)}
                <dt>应用类型</dt><dd>{{ backend: "有后端的 Web 系统", spa: "纯前端", mobile: "移动应用" }[detail.payload.app_type as string]}</dd>
                <dt>应用访问地址</dt><dd>{detail.payload.access_url}</dd>
                <dt>登录回调地址</dt><dd>{detail.payload.redirect_uris.join("\n")}</dd>
                <dt>资料范围</dt><dd>openid profile email{detail.payload.groups ? " groups" : ""}</dd>
              </dl>
              {detail.comment && <div className="banner"><strong>审批意见：</strong>{detail.comment}</div>}
              {!admin && detail.status === "returned" && <button className="primary" disabled={busy} onClick={() => setEditing(true)}>补充资料并重新提交</button>}
            </section>
            {detail.parameters && <section className="application-review">
              <h3><SquareTerminal size={18} />接入参数</h3>
              <label>应用配置参数<textarea readOnly rows={10} value={parameters(detail)} onFocus={e => e.target.select()} /></label>
            </section>}
          </div>
          <div className="detail-column">
            {admin && detail.status === "submitted" && <div className="application-review review-needed">
              <h3><FilePenLine size={18} />审批意见</h3><label>办理说明<textarea rows={3} maxLength={2000} value={comment} onChange={e => setComment(e.target.value)} placeholder="退回或拒绝时必填" /></label>
              <label className="check"><input type="checkbox" checked={twoFactor} onChange={e => setTwoFactor(e.target.checked)} />要求双因素认证</label>
              <div className="application-actions">{[["return", "退回补充"], ["reject", "不同意"], ["approve", "批准接入"]].map(([decision, title]) =>
                <button key={decision} className={decision === "approve" ? "primary" : ""} disabled={busy}
                  onClick={() => run(() => review(decision))}>{title}</button>)}</div>
            </div>}
            {detail.approved && <section className={"application-review" + (admin && detail.status === "approved" ? " review-needed" : "")}>
              <h3><Settings2 size={18} />批准的接入配置</h3>
              <dl className="approved-config">
                <div><dt>Client ID</dt><dd><code>{detail.approved.client_id}</code></dd></div>
                <div><dt>资料范围</dt><dd>{detail.approved.scopes.map((scope: string) => <span className="tag" key={scope}>{scope}</span>)}</dd></div>
                <div><dt>认证要求</dt><dd>{detail.approved.authorization_policy === "two_factor" ? "双因素" : "单因素"}</dd></div>
              </dl>
              {detail.deployment_message && detail.status !== "failed" && <p className="muted">发布结果：{detail.deployment_message}</p>}
              {admin && (["approved", "failed"].includes(detail.status) || (publishing && !detail.deployment_state)) && <>
                <p className="muted">发布会重启认证服务。{!detail.approved.public && "发布成功后，申请人可在签发后 24 小时内领取一次密钥。"}</p>
                <label className="check"><input type="checkbox" disabled={busy} checked={ack === "publish"} onChange={e => setAck(e.target.checked ? "publish" : null)} />我已核对配置及发布窗口，确认重启认证服务的影响</label>
                <button className="primary" disabled={busy || ack !== "publish" || detail.deployment_state === "attention"}
                  onClick={() => run(() => publish({ id: detail.id, version: detail.version, reissue: false }))}>{detail.status === "approved" ? "发布接入配置" : "核查后重试发布"}</button>
              </>}
            </section>}
            <Timeline item={detail} admin={admin} />
          </div>
        </div>
      </article>
    </> : !list ? (!error && <p className="muted">正在加载申请…</p>) :
      <section className="panel applications-panel">
        <div className="list-tools">
          <div className="segments" role="group" aria-label="按申请进度筛选">
            {stages.map(([key, label]) => <button key={key} aria-pressed={stage === key}
              onClick={() => setStage(key)}>{label}<span>{items.filter(d => matchesStage(d, key)).length}</span></button>)}
          </div>
          <div className="filters">
            {!!portal.state&&<select className="kind-filter" aria-label="接入类型" value={kind} onChange={e=>{setKind(e.target.value);resetFilters()}}>
              <option value="">全部类型</option><option value="sso">统一认证</option><option value="api">API 数据</option>
            </select>}
            <label className="search"><Search size={16} />
              <input type="search" aria-label="搜索申请" title="搜索应用、部门、申请人或负责人" placeholder="搜索应用或姓名"
                value={query} onChange={e => setQuery(e.target.value)} />
            </label>
            <label className="key-picker"><ListFilter size={16} />
              <select aria-label="筛选密钥状态" value={keyFilter} onChange={e => setKeyFilter(e.target.value)}>
                <option value="">全部密钥状态</option>
                {Object.entries(keyStates).map(([key, meta]) => <option value={key} key={key}>{meta.label}</option>)}
              </select>
            </label>
          </div>
        </div>
        <div className="table-wrap application-list">
          <table><thead><tr><th>应用</th><th>环境</th><th>技术负责人</th><th>进度</th><th>密钥状态</th><th>提交时间</th><th>操作</th></tr></thead>
            <tbody>{visible.map(d => <tr key={(d.isApi?"api":"sso")+d.id}>
              <td><div className="app-cell"><AppIcon name={d.payload.name} mobile={d.payload.app_type === "mobile"} />
                <div><strong>{d.payload.name}</strong><small><b className="access-kind">{d.isApi?"API · "+d.action:"统一认证"}</b>　{d.payload.department}</small>{d.isApi&&<small>{d.name}</small>}</div>
              </div></td>
              <td data-label="环境"><span className={"environment " + d.payload.environment}>{envs[d.payload.environment]}</span></td>
              <td data-label="技术负责人">{d.payload.technical_owner}</td>
              <td data-label="进度"><Progress status={d.status} /></td>
              <td data-label="密钥状态"><div><KeyStatus item={d} compact /></div></td>
              <td data-label="提交时间"><time className="submitted-at">{timestamp(d.created).split(" ").map(part => <span key={part}>{part}</span>)}</time></td>
              <td>
                {!admin && d.key_status === "pending" ?
                  <button className="primary open-claim" disabled={busy} onClick={() => run(() => d.isApi?portal.open(d.id):select(d.id))}>
                    <KeyRound aria-hidden size={15} />去领取密钥
                  </button> :
                  <button className="view-request" disabled={busy} onClick={() => run(() => d.isApi?portal.open(d.id):select(d.id))}>
                    查看申请<ChevronRight aria-hidden size={15} />
                  </button>}
              </td>
            </tr>)}</tbody>
          </table>
          {!visible.length && <div className="empty">
            {items.length ? <><Search /><h3>没有匹配的申请</h3><button onClick={resetFilters}>清除筛选</button></> :
              <><ClipboardList /><h3>{admin ? "暂无接入申请" : "还没有接入申请"}</h3>
                {!admin && <p>点击「新建申请」提交第一个应用。</p>}</>}
          </div>}
        </div>
        {!!items.length && <footer className="list-footer">
          <span>显示 {visible.length} 条，共 {items.length} 条申请</span>
          {(stage || keyFilter || query) && <button onClick={resetFilters}><X size={14} />清除筛选</button>}
        </footer>}
      </section>}
  </section>;
}

export function ApplicantPortal() {
  const [me, setMe] = useState<any>(null), [ready, setReady] = useState(false), [enabled, setEnabled] = useState(false);
  const [error, setError] = useState(new URLSearchParams(location.search).get("login") === "failed" ? "统一登录未完成，请重新登录；仍失败时联系管理员。" : "");
  const [csrf, setCsrf] = useState("");
  const [domain, setDomain] = useState("");
  const api: Api = async (path, body) => {
    const r = await fetch("/api" + path, { method: body === undefined ? "GET" : "POST",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
      body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await r.json();
    if (!r.ok) throw new Error(typeof data.detail==="string"?data.detail:"操作未完成，请核对输入后重试");
    return data;
  };
  useEffect(() => {
    Promise.all([api("/applicant/auth"), api("/me").catch(() => null)]).then(([auth, user]) => {
      setDomain(auth.application_domain || ""); setEnabled(auth.enabled); setMe(user); setCsrf(user?.csrf || "");
    }).catch(e => setError(e.message)).finally(() => setReady(true));
  }, []);
  if (!ready) return <main className="loading">正在打开申请入口…</main>;
  if (!me) return <main className="login-page">
    <EntryVisual />
    <div className="entry-body">
      <section className="applicant-welcome">
        <Brand href="/" /><span className="entry-icon"><ClipboardList size={24} /></span>
        <h2>应用接入申请</h2>
        <p>使用员工账号登录，提交申请或查看已有应用。</p>
        <ol>
          <li><FilePenLine /><div><strong>填写接入资料</strong><small>按需选择单点登录、API 数据或两者</small></div></li>
          <li><ShieldCheck /><div><strong>跟进审批与发布</strong><small>查看进度，根据审批意见补充资料</small></div></li>
          <li><KeyRound /><div><strong>获取凭证与接口文档</strong><small>后端应用的密钥仅限本人领取一次</small></div></li>
        </ol>
        {error && <div className="error" role="alert">{error}</div>}
        {enabled ? <a className="primary portal-login" href="/api/applicant/login">使用员工统一账号登录<ArrowRight size={17} /></a>
          : <p className="banner">员工统一登录尚未启用，请联系认证管理员。</p>}
        <small>请勿在申请内容中填写密码、密钥或令牌。</small>
        <a className="entry-switch" href="/admin">管理员登录<ArrowUpRight size={15} /></a>
      </section>
    </div>
  </main>;
  return <div className="applicant-page">
    <header className="mast"><div className="bar">
      <Brand href="/" />
      <div id="access-links" /><div className="account applicant-actions">
        <a href="/admin">{me.role === "admin" ? "管理后台" : "管理员登录"}<ArrowUpRight size={14} /></a>
        <span className="avatar">{(me.name || me.username).slice(0,1).toUpperCase()}</span>
        <span className="user-name">{me.name || me.username}</span>
        <button aria-label="退出" title="退出" onClick={async () => {
          try { await api("/logout", {}); setMe(null); setCsrf(""); } catch (e: any) { setError(e.message); }
        }}><LogOut size={17} /></button>
      </div>
    </div></header>
    <main className="content">
      {error && <div className="error" role="alert">{error}</div>}
      <ApplicationPanel key={me.username} api={api} admin={!!me.can_review_applications} me={me} domain={domain} />
    </main>
  </div>;
}
