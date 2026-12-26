import { AppWindow, Boxes, Layers3, LayoutGrid, PanelsTopLeft, Smartphone, type LucideIcon } from "lucide-react";

export function Brand({ href = "/admin" }: { href?: string }) {
  return <a className="brand" href={href} aria-label="承希应用接入与授权管理">
    <svg viewBox="0 0 40 44" fill="none" aria-hidden>
      <path d="M20 1 38 9v10c0 11-8 19-18 24C10 38 2 30 2 19V9z" fill="currentColor"/>
      <path d="m20 1 18 8v10c0 11-8 19-18 24z" fill="#07766e" opacity=".35"/>
      <path d="M10 29 18.8 10h2.4L30 29h-5l-1.7-4h-6.6L15 29z" fill="white"/>
      <path d="m20 16-2.2 5.4h4.4z" fill="#087e73"/>
    </svg>
    <span><strong>承希应用接入</strong><small>认证与数据授权</small></span>
  </a>;
}

const appIcons: LucideIcon[] = [Layers3, AppWindow, LayoutGrid, Boxes, PanelsTopLeft];

export function AppIcon({ name, mobile }: { name: string; mobile?: boolean }) {
  const index = Array.from(name || "").reduce((hash, ch) => (hash * 31 + ch.charCodeAt(0)) >>> 0, 0);
  const Icon = mobile ? Smartphone : appIcons[index % appIcons.length];
  return <span className={"app-icon tint-" + index % 6} aria-hidden><Icon size={19} /></span>;
}

// One original illustration for both sign-in surfaces.
export function IdentityScene() {
  return <div className="identity-scene" aria-hidden="true">
    <svg viewBox="0 0 640 530" fill="none" focusable="false">
      <defs>
        <linearGradient id="edge" x1="0" x2="1" y1="0" y2="1">
          <stop stopColor="#defff8"/><stop offset=".49" stopColor="#50dfc7"/><stop offset="1" stopColor="#198b8f"/>
        </linearGradient>
        <linearGradient id="glass" x1=".1" y1="0" x2=".8" y2="1">
          <stop stopColor="#48dfbf" stopOpacity=".72"/><stop offset=".5" stopColor="#137e87" stopOpacity=".88"/><stop offset="1" stopColor="#0e4b61" stopOpacity=".96"/>
        </linearGradient>
        <linearGradient id="side">
          <stop stopColor="#176578"/><stop offset=".46" stopColor="#12616a"/><stop offset=".55" stopColor="#4bbdaf"/><stop offset="1" stopColor="#195469"/>
        </linearGradient>
        <radialGradient id="halo">
          <stop stopColor="#40ffcc" stopOpacity=".65"/><stop offset="1" stopColor="#16bdbe" stopOpacity="0"/>
        </radialGradient>
        <pattern id="mesh" width="56" height="30" patternUnits="userSpaceOnUse">
          <path d="M28 0 56 15 28 30 0 15Z" stroke="#77f7e3" strokeWidth=".65" opacity=".24"/>
        </pattern>
        <radialGradient id="falloff"><stop stopColor="white"/><stop offset="1"/></radialGradient>
        <mask id="soft-grid"><ellipse cx="320" cy="335" rx="385" ry="180" fill="url(#falloff)"/></mask>
        <path id="plate" d="m303 250-161 84q-18 10 0 20l161 84q17 9 34 0l161-84q18-10 0-20l-161-84q-17-9-34 0Z"/>
        <path id="crest" d="M320 54C281 86 240 100 200 107v70c0 86 38 145 120 190 82-45 120-104 120-190v-70C400 100 359 86 320 54Z"/>
        <g id="tile">
          <path d="M-38-1v10q0 4 6 7l25 14q7 4 14 0l25-14q6-3 6-7V-1" fill="url(#side)" stroke="#67d3c0"/>
          <path d="M-32-7-7-20q7-4 14 0L32-7q12 6 0 13L7 20q-7 4-14 0L-32 6q-12-7 0-13Z" fill="url(#glass)" stroke="url(#edge)" strokeWidth="1.5"/>
          <path d="m-14 0 14-7L14 0 0 7Z" fill="#95f4dd"/>
        </g>
      </defs>
      <rect width="640" height="530" fill="url(#mesh)" mask="url(#soft-grid)"/>
      <ellipse cx="320" cy="326" rx="270" ry="155" fill="url(#halo)" opacity=".65"/>
      <g stroke="#52cebf" strokeWidth="1.3" opacity=".7" strokeLinejoin="round">
        <path d="m320 222 236 122-236 126L84 344Z" strokeDasharray="4 6"/>
        <path d="M205 333 70 262v-57m364 118 103-53v-62M249 391l-71 37h-59m278-46 80 42h77"/>
        <circle cx="70" cy="205" r="5" fill="#40c5b4"/><circle cx="119" cy="428" r="4" fill="#40c5b4"/>
        <circle cx="537" cy="208" r="5" fill="#40c5b4"/><circle cx="554" cy="424" r="4" fill="#40c5b4"/>
      </g>
      <use href="#tile" x="70" y="258"/><use href="#tile" x="537" y="263"/>
      <use href="#tile" x="177" y="421"/><use href="#tile" x="500" y="417"/>
      <g stroke="url(#edge)" strokeWidth="1.6">
        <use href="#plate" fill="#0b3b4a" transform="translate(0 15)"/>
        <use href="#plate" fill="url(#glass)"/>
        <use href="#plate" fill="#0e4750" transform="translate(0 -23)"/>
        <use href="#plate" fill="url(#glass)" transform="translate(0 -36)"/>
      </g>
      <ellipse cx="320" cy="315" rx="165" ry="72" fill="url(#halo)"/>
      <ellipse cx="320" cy="323" rx="115" ry="46" stroke="#97ffdd" opacity=".64"/>
      <ellipse cx="320" cy="323" rx="96" ry="37" stroke="#cafff1" opacity=".45" strokeDasharray="3 6"/>
      <g transform="translate(41 -9) scale(.87 .94)">
        <use href="#crest" transform="translate(18 4)" fill="url(#side)" stroke="#4aaeab" strokeWidth="2"/>
        <use href="#crest" fill="url(#glass)" stroke="url(#edge)" strokeWidth="4"/>
        <path d="M320 71c-32 25-72 41-105 47v59c0 79 34 133 105 173 71-40 105-94 105-173v-59c-33-6-73-22-105-47Z" stroke="#cafff0" strokeWidth="1.4" opacity=".69"/>
        <path d="M320 54C281 86 240 100 200 107v70c0 86 38 145 120 190Z" fill="url(#edge)" opacity=".18"/>
        <path d="m201 137 119-80 59 35-164 164q-17-53-14-119Z" fill="white" opacity=".055"/>
        <circle cx="320" cy="203" r="67" fill="#002e3c" fillOpacity=".26" stroke="#76e8d0" strokeOpacity=".55" strokeWidth="1.6"/>
        <path d="M305 203a28 28 0 1 1 30 0l7 35q1 6-5 6h-34q-6 0-5-6Z" fill="#d5fff2"/>
      </g>
      <g stroke="#8df5db" strokeWidth="2" strokeLinecap="round">
        <path d="M127 126v16m-8-8h16m339-62v12m-6-6h12M549 339v16m-8-8h16M280 465v8m-4-4h8"/>
        <circle cx="178" cy="193" r="2"/><circle cx="481" cy="146" r="2"/><circle cx="398" cy="457" r="2"/>
      </g>
    </svg>
  </div>;
}

export function EntryVisual({ admin = false }: { admin?: boolean }) {
  return <section className="entry-visual">
    <Brand href={admin ? "/admin" : "/"} />
    <IdentityScene />
    <div className="entry-copy">
      <h1>{admin ? "承希应用接入与授权管理" : "承希应用接入中心"}</h1>
      <p>{admin ? "审核接入申请，管理单点登录、数据授权与凭证交付。" : "统一申请单点登录与业务系统 API 权限。"}</p>
    </div>
  </section>;
}
