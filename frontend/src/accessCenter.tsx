import { createPortal } from "react-dom";
import { Fragment, useState, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { anchor, Sections, type Section } from "./console";
import { RefreshCw } from "lucide-react";
import { VerifyPublication } from "./applicationStatus";
import { Approval, ChangeForm } from "./accessDetail";
import { GatewayPanel, managementHash, managementLocation, type Place } from "./gatewayPanel";
import { Registry, Catalog } from "./accessRegistry";
import {
  actions,
  base,
  configFrom,
  keyStatus,
  type Access,
  type AccessRequest,
  type Action,
  type Api,
  type Grant,
  type Submission,
} from "./access";

export type QueueAccess = {
  items: ReturnType<typeof queueItem>[];
  state: Access | null;
  open: (id: string, created?: boolean) => Promise<void>;
  refresh: () => Promise<void>;
  newApi: boolean;
  reset: () => void;
};
type Edit = { payload: Submission; req?: AccessRequest };
type Task = { title: string; target: string; submit: () => Promise<void> };
export type Manager = {
  state: Access;
  admin: boolean;
  api: Api;
  busy: boolean;
  run: (task: Task) => Promise<void>;
  refresh: (notice?: string) => Promise<void>;
  open: (id: string, created?: boolean) => Promise<void>;
  change: (app: Grant, action: Action, kid?: string) => void;
  amend: (req: AccessRequest) => void;
  showApp: (id: string) => void;
  manage?: (place: Place) => void;
};
function queueItem(r: AccessRequest, state: Access) {
  const { payload: p } = r;
  const cred = ["create", "rotate"].includes(p.action)
    ? state.apps.find((a) => a.id === r.result?.appId)?.credentials.find((c) => c.kid === r.result?.kid)
    : undefined;
  return {
    id: r.id,
    isApi: true,
    status: r.status,
    applicant_name: r.applicant_name,
    created: r.created / 1000,
    action: actions[p.action],
    name: p.config.name,
    ssoId: p.ssoId,
    payload: {
      name: p.system,
      department: p.department,
      environment: p.environment,
      technical_owner: p.technicalOwner,
      business_owner: p.businessOwner,
    },
    key_status: keyStatus(r, state),
    claimed_at: cred?.claimed ? cred.claimed / 1000 : null,
    expires_at: cred?.claimUntil ? cred.claimUntil / 1000 : null,
  };
}
type Screen = Section | "detail" | "edit";
export function AccessCenter({
  children,
  admin = false,
  me,
  api,
}: {
  children: (v: QueueAccess) => ReactNode;
  admin?: boolean;
  me: any;
  api: Api;
}) {
  const permitted = admin && !!me.can_manage_gateway;
  const [place, setPlace] = useState<Place>(() => managementLocation(location.hash) || { page: "apps" });
  const initial = (): Section =>
    permitted && managementLocation(location.hash)
      ? "manage"
      : location.hash === anchor.register
        ? "register"
        : admin && location.hash === anchor.catalog
          ? "catalog"
          : "queue";
  const [state, setState] = useState<Access | null>(null),
    [screen, setScreen] = useState<Screen>(initial);
  const [visit, setVisit] = useState(0);
  const [id, setId] = useState(""),
    [focus, setFocus] = useState(""),
    [newApi, setNewApi] = useState(false);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [busy, setBusy] = useState(false),
    [verify, setVerify] = useState<Task | null>(null);
  const [authError, setAuthError] = useState(""),
    [offline, setOffline] = useState("");
  const [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const status = useRef<HTMLDivElement>(null),
    generation = useRef(0);
  useEffect(() => {
    if (initial() !== "manage" && (admin || me.role === "applicant")) refresh();
    const sync = () => {
      const to = initial();
      if (to === "manage") setPlace(managementLocation(location.hash)!);
      navigate(to);
      if (to !== "manage") refresh();
    };
    window.addEventListener("hashchange", sync);
    return () => {
      generation.current++;
      window.removeEventListener("hashchange", sync);
    };
  }, []);
  useEffect(() => {
    if (error || notice) status.current?.scrollIntoView({ block: "nearest" });
  }, [error, notice]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [screen, id, focus]);
  async function refresh(message = "") {
    const request = ++generation.current;
    try {
      const result: Access = await api(base + "/state");
      if (request !== generation.current) return;
      setState(result);
      setOffline("");
      setNotice(message);
    } catch (e: any) {
      if (request === generation.current) setOffline(e.message || "无法读取 API 申请，请重试。");
    }
  }
  function navigate(to: Screen) {
    setError("");
    setNotice("");
    if (to !== "manage")
      history.replaceState(
        null,
        "",
        location.pathname + location.search + (to === "register" || to === "catalog" ? anchor[to] : ""),
      );
    setScreen(to);
    setNewApi(false);
    setFocus("");
  }
  async function open(key: string, created = false) {
    setId(key);
    navigate("detail");
    if (created) await refresh("申请已提交，等待管理员审批。");
  }
  async function run(task: Task) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await task.submit();
    } catch (e: any) {
      if (e.message?.includes("近期安全验证") && admin) {
        setAuthError("");
        setVerify(task);
      } else setError(e.message || "操作未完成，请刷新后核对结果。");
    } finally {
      setBusy(false);
    }
  }
  async function reauth(password: string, code: string) {
    if (!verify || busy) return;
    setBusy(true);
    try {
      await api("/reauth", { password, code });
    } catch (e: any) {
      setBusy(false);
      setAuthError(e.message);
      return;
    }
    setVerify(null);
    await run(verify);
  }
  function showApp(id: string) {
    navigate("register");
    setFocus(id);
  }
  function change(app: Grant, action: Action, kid?: string) {
    if (!state || !app.managed || app.bound === false || (app.custodied && (!admin || action === "rotate"))) return;
    const profile =
      app.profile ??
      (app.custodied
        ? {
            department: "平台代管",
            businessOwner: app.owner,
            technicalOwner: app.owner,
            contact: "平台代管",
            environment: state.environment,
          }
        : null);
    if (!profile) return;
    setEdit({
      payload: {
        ...profile,
        system: app.system,
        ssoId: app.ssoId,
        action,
        appId: app.id,
        rev: app.rev,
        kid: kid || null,
        ownerEmail: "",
        config: configFrom(app),
        reason: "",
      },
    });
    navigate("edit");
  }
  function amend(req: AccessRequest) {
    setEdit({ payload: req.payload, req });
    navigate("edit");
  }
  function manage(target: Place) {
    if (!permitted) return;
    const hash = managementHash(target);
    if (location.hash !== hash) history.pushState(null, "", hash);
    setPlace(target);
    navigate("manage");
  }
  const manager = state
    ? { state, admin, api, busy, run, refresh, open, change, amend, showApp, manage: permitted ? manage : undefined }
    : null;
  const current = state?.requests.find((r) => r.id === id);
  const queue = {
    state,
    items: state ? state.requests.map((r) => queueItem(r, state)) : [],
    open,
    refresh,
    newApi,
    reset: () => setNewApi(false),
  };
  const [links, setLinks] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    setLinks(document.getElementById("access-links"));
  }, []);
  return (
    <>
      {links &&
        createPortal(
          <Sections
            admin={admin}
            management={permitted}
            active={screen === "register" || screen === "catalog" || screen === "manage" ? screen : "queue"}
            busy={busy}
            count={state?.apps.filter((a) => a.alerts.length).length}
            open={(to) => {
              if (to === "manage") return manage({ page: "apps" });
              if (to === "queue") setVisit((v) => v + 1);
              navigate(to);
              refresh();
            }}
          />,
          links,
        )}
      {screen === "manage" && permitted ? (
        <GatewayPanel
          place={place}
          me={me}
          api={api}
          onNavigate={(page, appId, source) => {
            if (page === "register") {
              showApp(appId || "");
              refresh();
            } else manage({ page, appId, source });
          }}
        />
      ) : (
        <>
          <div className="context">
            <div className="line">
              {admin ? "管理控制台" : "接入中心"}
              <span>›</span>
              <strong>
                {screen === "register"
                  ? admin
                    ? "应用授权"
                    : "我的 API 授权"
                  : screen === "catalog"
                    ? "接口与模板"
                    : screen === "edit"
                      ? "变更申请"
                      : screen === "detail"
                        ? "申请详情"
                        : admin
                          ? "申请审批"
                          : "我的申请"}
              </strong>
            </div>
            <div className="line">
              {state && !offline && (
                <>
                  <i className="dot" />
                  API 已连接
                </>
              )}
              {admin && (
                <a className="health" href="/">
                  申请门户 ↗
                </a>
              )}
            </div>
          </div>
          <div ref={status}>
            {offline && (
              <div role="alert" className="error">
                {offline}　统一认证可独立办理。
                <button disabled={busy} onClick={() => refresh()}>
                  <RefreshCw size={14} />
                  重试
                </button>
              </div>
            )}
            {error && (
              <div role="alert" className="error">
                {error}
              </div>
            )}
            {notice && (
              <div role="status" className="notice">
                {notice}
              </div>
            )}
          </div>
          {verify && (
            <VerifyPublication
              name={verify.target}
              operation={verify.title}
              reissue={false}
              totp={!!me.totp_enabled}
              busy={busy}
              error={authError}
              onSubmit={reauth}
              onCancel={() => setVerify(null)}
            />
          )}
          {screen === "queue" && <Fragment key={visit}>{children(queue)}</Fragment>}
          {manager && screen === "register" && (
            <Registry
              manager={manager}
              focus={focus}
              onNew={() => {
                navigate("queue");
                setNewApi(true);
              }}
            />
          )}
          {manager && screen === "catalog" && admin && <Catalog manager={manager} key={state!.catalogVersion} />}
          {manager && screen === "edit" && edit && (
            <ChangeForm
              manager={manager}
              {...edit}
              cancel={() => (edit.req ? open(edit.req.id) : showApp(edit.payload.appId!))}
            />
          )}
          {manager &&
            screen === "detail" &&
            (current ? (
              <Approval
                key={current.id + "-" + current.version}
                request={current}
                manager={manager}
                back={() => {
                  navigate("queue");
                  refresh();
                }}
              />
            ) : (
              <p className="muted">正在同步申请记录…</p>
            ))}
        </>
      )}
    </>
  );
}
