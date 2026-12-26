import { type ReactNode } from "react";
import {
  ArrowUpRight,
  BookOpen,
  FolderKey,
  Network,
  ClipboardCheck,
  FileClock,
  History,
  LayoutGrid,
  LogOut,
  ChevronRight,
  Plus,
  RefreshCw,
  ScrollText,
  Settings2,
} from "lucide-react";
import { Brand } from "./identity";

const pages = {
  clients: { title: "应用登记", icon: LayoutGrid },
  drafts: { title: "待发布", icon: FileClock },
  jobs: { title: "发布记录", icon: History },
  audit: { title: "操作记录", icon: ScrollText },
  settings: { title: "账户安全", icon: Settings2 },
};

export type Tab = "applications" | keyof typeof pages;
export type Section = "queue" | "register" | "catalog" | "manage";
export const anchor: Record<Section, string> = {
  queue: "",
  register: "#apps",
  catalog: "#catalog",
  manage: "#api-apps",
};
export function Sections({
  active,
  management,
  admin,
  busy,
  count = 0,
  open,
}: {
  active?: Section;
  management?: boolean;
  admin: boolean;
  busy?: boolean;
  count?: number;
  open: (to: Section) => void;
}) {
  return (
    <nav className="access-nav" aria-label="接入与授权">
      <button aria-current={active === "queue" ? "page" : undefined} disabled={busy} onClick={() => open("queue")}>
        <ClipboardCheck size={17} />
        {admin ? "申请审批" : "我的申请"}
      </button>
      <button
        aria-current={active === "register" ? "page" : undefined}
        disabled={busy}
        onClick={() => open("register")}
      >
        <FolderKey size={17} />
        {admin ? "应用授权" : "我的 API 授权"}
        {admin && count > 0 && <b>{count}</b>}
      </button>
      {admin && (
        <button
          aria-current={active === "catalog" ? "page" : undefined}
          disabled={busy}
          onClick={() => open("catalog")}
        >
          <BookOpen size={17} />
          接口与模板
        </button>
      )}
      {management && admin && (
        <button aria-current={active === "manage" ? "page" : undefined} disabled={busy} onClick={() => open("manage")}>
          <Network size={17} />
          API 管理
        </button>
      )}
    </nav>
  );
}
type Props = {
  tab: Tab;
  user: string;
  admin: boolean;
  reviewer: boolean;
  management?: boolean;
  pending: number;
  inventory: { demo: boolean; writable: boolean } | null;
  navigate: (tab: Tab) => void;
  onLogout: () => void;
  onRefresh: () => void;
  onCreate: () => void;
  children: ReactNode;
};

export function Console({
  tab,
  user,
  admin,
  reviewer,
  management,
  inventory,
  pending,
  navigate,
  onLogout,
  onRefresh,
  onCreate,
  children,
}: Props) {
  const inPanel = tab === "applications";
  return (
    <>
      <header className="mast">
        <div className="bar">
          <Brand />
          <div className={management ? "platform-nav with-management" : "platform-nav"}>
            {inPanel ? (
              <div id="access-links" />
            ) : (
              reviewer && (
                <Sections
                  admin
                  management={management}
                  open={(to) => {
                    history.replaceState(null, "", location.pathname + location.search + anchor[to]);
                    navigate("applications");
                    window.scrollTo(0, 0);
                  }}
                />
              )
            )}
            <nav aria-label="管理导航">
              {(Object.keys(pages) as (keyof typeof pages)[])
                .filter((k) => k !== "settings" || admin)
                .map((key) => {
                  const { icon: Icon, title } = pages[key];
                  return (
                    <button
                      key={key}
                      aria-current={tab === key ? "page" : undefined}
                      onClick={() => {
                        if (Object.values(anchor).includes(location.hash) || location.hash.startsWith("#api-"))
                          history.replaceState(null, "", location.pathname + location.search);
                        navigate(key);
                        window.scrollTo(0, 0);
                      }}
                    >
                      <Icon size={17} />
                      {title}
                      {key === "drafts" && pending > 0 && <b>{pending}</b>}
                    </button>
                  );
                })}
            </nav>
          </div>
          <div className="account">
            <button title="刷新" aria-label="刷新" onClick={() => (inPanel ? location.reload() : onRefresh())}>
              <RefreshCw size={17} />
            </button>
            <span className="avatar">{user[0]?.toUpperCase()}</span>
            <div className="account-name">
              <b>{user}</b>
              <small>{admin ? "管理员" : "只读审计员"}</small>
            </div>
            <button title="退出登录" aria-label="退出登录" onClick={onLogout}>
              <LogOut size={17} />
            </button>
          </div>
        </div>
      </header>
      <main className="content">
        {!inPanel && (
          <>
            <div className="context">
              <div className="line">
                管理控制台
                <ChevronRight size={14} />
                <strong>{pages[tab].title}</strong>
              </div>
              <div className="line">
                {inventory && (
                  <>
                    <i className={"dot" + (!inventory.writable ? " off" : "")} />
                    {inventory.demo ? "演示环境" : inventory.writable ? "发布已启用" : "只读纳管"}
                  </>
                )}
                {admin && (
                  <a className="health line" href="/">
                    申请门户
                    <ArrowUpRight size={14} />
                  </a>
                )}
              </div>
            </div>
            <div className="page-title">
              <h1>{pages[tab].title}</h1>
              {admin && (
                <button className="primary" onClick={onCreate}>
                  <Plus size={16} />
                  新增应用
                </button>
              )}
            </div>
          </>
        )}
        {inventory?.demo && <div className="banner">演示环境使用虚构应用，发布操作只修改演示配置。</div>}
        {inventory && !inventory.writable && (
          <div className="banner">当前为只读纳管，可查看应用和检查草稿。服务器管理员启用发布后才能应用变更。</div>
        )}
        {children}
      </main>
    </>
  );
}
