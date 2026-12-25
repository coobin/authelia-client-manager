import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowUpRight, ClipboardList, FileClock, History, LayoutGrid, LogOut, Menu, PanelLeft,
  Plus, RefreshCw, ScrollText, Settings2, X,
} from "lucide-react";
import { Brand } from "./identity";

const pages = {
  applications: { title: "接入申请审批", icon: ClipboardList },
  clients: { title: "应用登记", icon: LayoutGrid },
  drafts: { title: "待发布", icon: FileClock },
  jobs: { title: "发布记录", icon: History },
  audit: { title: "操作记录", icon: ScrollText },
  settings: { title: "账户安全", icon: Settings2 },
};

export type Tab = keyof typeof pages;
type Props = {
  tab: Tab; user: string; admin: boolean; reviewer: boolean; pending: number;
  inventory: { demo: boolean; writable: boolean } | null;
  navigate: (tab: Tab) => void; onLogout: () => void; onRefresh: () => void;
  onCreate: () => void; children: ReactNode;
};

export function Console({ tab, user, admin, reviewer, inventory, pending, navigate, onLogout, onRefresh, onCreate, children }: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const menu = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 1121px)");
    const closeMobile = () => { if (desktop.matches) menu.current?.close(); };
    desktop.addEventListener("change", closeMobile);
    return () => desktop.removeEventListener("change", closeMobile);
  }, []);
  const groups: [string, Tab[]][] = [
    ["应用管理", reviewer ? ["applications", "clients", "drafts"] : ["clients", "drafts"]],
    ["系统管理", admin ? ["jobs", "audit", "settings"] : ["jobs", "audit"]],
  ];
  function navigation(mobile: boolean) {
    return <>
      <div className="rail-top">
        <Brand />
        {mobile && <button aria-label="关闭导航" onClick={() => menu.current?.close()}><X size={20} /></button>}
      </div>
      <nav aria-label="管理导航">
        {groups.map(([group, tabs]) => <div key={group}>
          <p>{group}</p>
          {tabs.map(key => {
            const { icon: Icon, title } = pages[key];
            return <button key={key} aria-current={tab === key ? "page" : undefined}
              title={title} aria-label={title} onClick={() => {
                if (mobile) menu.current?.close();
                navigate(key);
                window.scrollTo(0, 0);
              }}>
              <Icon size={18} /><span>{title}</span>
              {key === "drafts" && pending > 0 && <b>{pending}</b>}
            </button>;
          })}
        </div>)}
      </nav>
      <svg className="rail-lines" viewBox="0 0 240 190" fill="none" aria-hidden="true">
        {Array.from({length: 14}, (_, i) => <path key={i} stroke="currentColor"
          d={`M-12 ${28 + 6 * i} C 50 ${34 + 9 * i}, 110 ${192 - 5 * i}, 253 ${45 + 7 * i}`} />)}
      </svg>
      <div className="account">
        <span className="avatar" aria-hidden>{user.slice(0,1).toUpperCase()}</span>
        <div><strong title={user}>{user}</strong><small>{admin ? "管理员" : "只读审计员"}</small></div>
        <button title="退出登录" aria-label="退出登录" onClick={onLogout}><LogOut size={17} /></button>
      </div>
    </>;
  }
  return <div className={"shell" + (collapsed ? " collapsed" : "")}>
    <aside className="sidebar">{navigation(false)}</aside>
    <dialog className="sidebar mobile-nav" ref={menu} aria-label="导航"
      onClick={e => { if (e.target === e.currentTarget) menu.current?.close(); }}>{navigation(true)}</dialog>
    <div className="console-body">
      <header className="console-top">
        <button className="icon-button collapse" aria-label={collapsed ? "展开导航" : "收起导航"} onClick={() => setCollapsed(!collapsed)}><PanelLeft size={18} /></button>
        <button className="icon-button open-menu" aria-label="打开导航" onClick={() => menu.current?.showModal()}><Menu size={20} /></button>
        <span className="console-label">管理后台</span>
        {inventory && <span className={"availability" + (inventory.demo || !inventory.writable ? " limited" : "")}>
          {inventory.demo ? "演示环境" : inventory.writable ? "发布已启用" : "只读纳管"}
        </span>}
        {admin && <a href="/">{reviewer ? "申请门户" : "接入申请入口"}<ArrowUpRight size={15} /></a>}
        {admin && <button className="primary" onClick={onCreate}><Plus size={16} />新增应用</button>}
      </header>
      <main className="workspace">
        {tab !== "applications" && <div className="page-title">
          <h1>{pages[tab].title}</h1>
          <button aria-label="刷新" title="刷新" onClick={onRefresh}><RefreshCw size={16} /></button>
        </div>}
        {inventory?.demo && <div className="banner">演示环境使用虚构应用，发布操作只修改演示配置。</div>}
        {inventory && !inventory.writable && <div className="banner">当前为只读纳管，可查看应用和检查草稿。服务器管理员启用发布后才能应用变更。</div>}
        {children}
      </main>
    </div>
  </div>;
}
