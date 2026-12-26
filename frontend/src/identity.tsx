import { AppWindow, Boxes, Layers3, LayoutGrid, PanelsTopLeft, Smartphone, type LucideIcon } from "lucide-react";

export function Brand({ href = "/admin" }: { href?: string }) {
  return (
    <a className="brand" href={href} aria-label="承希应用接入与授权管理">
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40">
        <rect width="40" height="40" fill="#285ad5" rx="11" />
        <path d="M5 13 20 5l15 8-15 8z" fill="white" />
        <path d="m5 18 15 8 15-8v5l-15 8-15-8z" fill="#87ebe5" />
        <path d="m6 28 14 7 14-7" stroke="#fff" fill="none" strokeWidth="2.3" strokeLinejoin="round" />
      </svg>
      <span>承希接入中心</span>
    </a>
  );
}

const appIcons: LucideIcon[] = [Layers3, AppWindow, LayoutGrid, Boxes, PanelsTopLeft];

export function AppIcon({ name, mobile }: { name: string; mobile?: boolean }) {
  const index = Array.from(name || "").reduce((hash, ch) => (hash * 31 + ch.charCodeAt(0)) >>> 0, 0);
  const Icon = mobile ? Smartphone : appIcons[index % appIcons.length];
  return (
    <span className={"app-icon tint-" + (index % 6)} aria-hidden>
      <Icon size={19} />
    </span>
  );
}

// One original illustration for both sign-in surfaces.
export function IdentityScene() {
  return (
    <div className="identity-scene" aria-hidden="true">
      <svg viewBox="0 0 560 380" fill="none" stroke="currentColor">
        <defs>
          <pattern id="dots" width="18" height="18" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="1" fill="currentColor" stroke="none" />
          </pattern>
        </defs>
        <rect width="560" height="380" fill="url(#dots)" opacity=".35" stroke="none" />
        <g strokeWidth="2">
          <path d="M0 190h560M40 154h100Q165 154 185 172L205 190M40 226h100Q165 226 185 208L205 190M314 190h18C396 190 358 82 428 82h132M314 190h18C396 190 358 298 428 298h132" />
          <path d="M0 190h345C390 190 375 82 428 82h72M40 226h100Q165 226 185 208L205 190" stroke="#76e3e0" />
          <g fill="#79e8e0" stroke="#163765" strokeWidth="4">
            <circle cx="110" cy="190" r="8" />
            <circle cx="442" cy="82" r="8" />
            <circle cx="470" cy="190" r="8" />
            <circle cx="422" cy="298" r="8" />
          </g>
          <path d="m270 94 90 48v96l-90 48-90-48v-96Z" fill="#1d4277" />
          <path d="m270 113 72 39v76l-72 39-72-39v-76Z" fill="#295897" stroke="#73a6fa" />
          <path d="m270 146 42 22-42 22-42-22z" fill="white" stroke="none" />
          <path d="m228 182 42 22 42-22v13l-42 22-42-22z" fill="#88ede3" stroke="none" />
          <path d="m228 209 42 22 42-22" stroke="white" strokeWidth="5" />
        </g>
      </svg>
    </div>
  );
}

export function EntryVisual({ admin = false }: { admin?: boolean }) {
  return (
    <section className="entry-visual">
      <Brand href={admin ? "/admin" : "/"} />
      <IdentityScene />
      <div className="entry-copy">
        <h1>{admin ? "承希应用接入与授权管理" : "承希应用接入中心"}</h1>
        <p>{admin ? "审核接入申请，管理单点登录、数据授权与凭证交付。" : "统一申请单点登录与业务系统 API 权限。"}</p>
      </div>
    </section>
  );
}
