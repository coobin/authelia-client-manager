import { useEffect, useRef, useState } from "react";
import { BookOpen, ClipboardCheck, Database, Grid2x2, ListChecks, RefreshCw } from "lucide-react";
import { VerifyPublication } from "./applicationStatus";
import type { Api } from "./access";

const routes = {
  apps: ["应用与凭证", Grid2x2],
  review: ["授权发布", ClipboardCheck],
  catalog: ["接口目录", BookOpen],
  audit: ["调用审计", ListChecks],
  connection: ["数据源管理", Database],
} as const;
export type Page = keyof typeof routes;
export type Place = { page: Page; appId?: string; source?: string };
type Verification = { title: string; finish: (confirmed: boolean) => void };

export function managementLocation(hash: string): Place | null {
  const [part, q] = hash.split("?", 2);
  const page = part.slice(5) as Page;
  if (!part.startsWith("#api-") || !Object.hasOwn(routes, page)) return null;
  const params = new URLSearchParams(q);
  const appId = params.get("app") || "";
  const source = params.get("source") || "";
  return {
    page,
    appId: /^[A-Za-z0-9_.-]{1,100}$/.test(appId) ? appId : undefined,
    source: ["kingdee", "xrxs"].includes(source) ? source : undefined,
  };
}
export function managementHash({ page, appId, source }: Place) {
  const query = new URLSearchParams();
  if (appId) query.set("app", appId);
  if (source) query.set("source", source);
  return "#api-" + page + (query.size ? "?" + query.toString() : "");
}

function once() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, "0")).join("");
}

function operation(path: string) {
  const key = path.split("/").at(-1);
  return (
    (
      {
        apps: "新建应用",
        drafts: "保存授权草稿",
        preview: "预览权限变更",
        publish: "发布授权",
        discard: "废弃草稿",
        credentials: "签发访问凭证",
        expiry: "调整有效期",
        reveal: "查看访问凭证",
        revoke: "紧急撤销凭证",
        suspend: "暂停访问",
        enable: "启用应用",
        switch: "更改服务开关",
        probe: "测试金蝶连接",
        refresh: "同步员工目录",
      } as Record<string, string>
    )[key || ""] || "继续操作"
  );
}

const asset = "/assets/gateway/ui.js";
export function GatewayPanel({
  place,
  me,
  api,
  onNavigate,
}: {
  place: Place;
  me: { csrf: string; totp_enabled: boolean; gateway_api_base: string };
  api: Api;
  onNavigate: (page: Page | "register", appId?: string, source?: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [loadingError, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [task, setTask] = useState<Verification | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [problem, setProblem] = useState("");
  const { page, appId, source } = place;
  const selected = useRef({ appId, source });
  const nav = useRef(onNavigate);
  nav.current = onNavigate;
  useEffect(() => {
    selected.current = { appId, source };
    const el = host.current!;
    const shadow = el.shadowRoot || el.attachShadow({ mode: "open" });
    const controller = new AbortController();
    const { signal } = controller;
    let dispose: (() => void) | undefined;
    let pending: Verification | undefined;
    setError("");
    setTask(null);
    setProblem("");
    setVerifying(false);
    async function execute(path: string, body?: unknown, revision?: string | number) {
      if (!path.startsWith("/") || /\\|#|^\/\/|\.\./.test(path)) throw Error("请求路径无效");
      const write = body !== undefined;
      const headers: Record<string, string> = {};
      if (write) {
        headers["X-CSRF-Token"] = me.csrf;
        headers["Content-Type"] = "application/json";
        headers["Idempotency-Key"] = once();
      }
      if (revision !== undefined) headers["If-Match"] = String(revision);
      const params = {
        method: write ? "POST" : "GET",
        headers,
        body: write ? JSON.stringify(body) : undefined,
        signal,
        redirect: "error" as const,
      };
      const send = () => fetch("/api/management/v1" + path, params);
      let response = await send();
      if (write && response.status === 403 && response.headers.get("X-ACM-Reauth-Required") === "1") {
        if (signal.aborted || pending) throw Error("当前操作已中止，请刷新后重试");
        const ok = await new Promise<boolean>((finish) => {
          pending = { title: operation(path), finish };
          setProblem("");
          setTask(pending);
        });
        pending = undefined;
        if (!ok || signal.aborted) throw Error("已取消验证，操作未提交");
        response = await send();
      }
      if (response.status === 401) {
        setError("登录已过期，请重新登录接入中心。");
        throw Error("请重新登录");
      }
      const data = await response.json();
      if (!response.ok) {
        const error = typeof data.detail === "string" ? data.detail : data.error?.message;
        throw Object.assign(new Error(error || "操作未完成，请重试"), {
          status: response.status,
          code: data.error?.code,
        });
      }
      if (path === "/state") data.apiBase = me.gateway_api_base;
      return data;
    }
    import(/* @vite-ignore */ asset)
      .then(({ mountGateway }) => {
        if (signal.aborted) return;
        dispose = mountGateway(shadow, {
          page,
          appId,
          source,
          api: execute,
          selectApp: (id?: string) => {
            if (!signal.aborted) selected.current.appId = id;
          },
          selectSource: (key?: string) => {
            if (!signal.aborted) selected.current.source = key;
          },
          navigate: (to: Page | "register", id?: string, origin?: string) => {
            if (!signal.aborted && (to === "register" || Object.hasOwn(routes, to))) nav.current(to, id, origin);
          },
        });
      })
      .catch(() => {
        if (!signal.aborted) setError("API 管理组件暂不可用，请检查部署或刷新页面。");
      });
    return () => {
      controller.abort();
      pending?.finish(false);
      dispose?.();
      shadow.replaceChildren();
    };
  }, [page, appId, source, retry, me.csrf, me.gateway_api_base]);
  useEffect(() => {
    host.current?.parentElement
      ?.querySelector<HTMLButtonElement>('[aria-current="page"]')
      ?.scrollIntoView({ inline: "nearest", block: "nearest" });
    window.scrollTo(0, 0);
  }, [page, appId, source]);
  async function verify(password: string, code: string) {
    if (!task || verifying) return;
    setVerifying(true);
    try {
      await api("/reauth", { password, code });
      task.finish(true);
      setTask(null);
    } catch (e: any) {
      setProblem(e.message || "验证未通过");
    } finally {
      setVerifying(false);
    }
  }
  return (
    <section className="gateway-view" aria-label="API 管理">
      <nav aria-label="API 管理功能" className="gateway-tabs">
        {(Object.keys(routes) as Page[]).map((to) => {
          const [name, Icon] = routes[to];
          return (
            <button
              type="button"
              key={to}
              aria-current={to === page ? "page" : undefined}
              onClick={() => onNavigate(to, selected.current.appId, selected.current.source)}
            >
              <Icon size={16} />
              {name}
            </button>
          );
        })}
      </nav>
      {loadingError && (
        <div className="error" role="alert">
          {loadingError}
          <button onClick={() => (loadingError.includes("登录") ? location.reload() : setRetry((v) => v + 1))}>
            <RefreshCw size={15} />
            重新加载
          </button>
        </div>
      )}
      <div ref={host} />
      {task && (
        <VerifyPublication
          name={task.title}
          operation={task.title}
          reissue={false}
          totp={!!me.totp_enabled}
          busy={verifying}
          error={problem}
          onSubmit={verify}
          onCancel={() => {
            task.finish(false);
            setTask(null);
          }}
        />
      )}
    </section>
  );
}
