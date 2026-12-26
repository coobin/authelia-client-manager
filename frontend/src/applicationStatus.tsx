import { useEffect, useRef, type ReactNode } from "react";
import { History, CircleCheck, CircleAlert, Clock3, ShieldCheck } from "lucide-react";

const progress: Record<string, string> = {
  submitted: "待审批", returned: "待补充", rejected: "未通过", approved: "待发布",
  publishing: "发布中", ready: "已发布", completed: "已发布",
  failed: "发布失败", attention: "需要核查",
};

const actions: Record<string, string> = {
  submitted: "提交申请", returned: "退回补充", rejected: "审批未通过",
  approved: "审批通过", publishing: "发起发布", reissuing: "重新签发密钥",
  claimed: "密钥已领取", resubmitted: "已补充提交",
  "acceptance-submitted": "已提交验收记录", completed: "已确认验收记录",
};

export const keyStates = {
  pending: { label: "待领取", icon: Clock3 },
  claimed: { label: "已领取", icon: CircleCheck },
  expired: { label: "已过期，未领取", icon: CircleAlert },
  publishing: { label: "签发中", icon: Clock3 },
  unavailable: { label: "暂不可领取", icon: CircleAlert },
  not_required: { label: "无需密钥", icon: null },
  not_issued: { label: "未签发", icon: null },
};

type KeyInfo = {
  key_status: keyof typeof keyStates;
  applicant_name: string;
  issued_at: number | null;
  expires_at: number | null;
  claimed_at: number | null;
};

const dateFormat = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
});

export function timestamp(seconds: number) {
  return dateFormat.format(seconds * 1000);
}

export function Progress({ status }: { status: string }) {
  return <span className={"tag request-" + status}>{progress[status] || status}</span>;
}

export function KeyStatus({ item, compact = false }: { item: KeyInfo; compact?: boolean }) {
  const state = item.key_status;
  const { label, icon: Icon } = keyStates[state] || keyStates.unavailable;
  return <>
    <span className={"tag key-" + state}>{Icon && <Icon aria-hidden size={14} />}{label}</span>
    {compact && item.claimed_at && <small>{item.applicant_name} · {timestamp(item.claimed_at)}</small>}
    {compact && item.expires_at && (state === "pending" || state === "expired") &&
      <small>{state === "pending" ? "截止" : "过期于"} {timestamp(item.expires_at)}</small>}
  </>;
}

export function KeySummary({ item, admin, children }: {
  item: KeyInfo; admin: boolean; children: ReactNode;
}) {
  const state = item.key_status;
  const hints: Record<string, string> = {
    pending: admin ? "仅原申请人可领取一次。" : "密钥仅展示一次，领取后请立即保存到服务端。",
    claimed: admin ? "密钥仅展示一次。如需更换，请先与技术负责人确认切换安排。" : "密钥无法再次查看。如已丢失，请联系管理员重新签发。",
    expired: admin ? "领取期限已过。请与申请人确认切换时间后重新签发。" : "领取期限已过，请联系管理员重新签发。",
    publishing: "正在发布配置，生效后原申请人即可领取。",
    unavailable: admin ? "请核查发布结果和当前配置。" : "请联系管理员核查发布结果。",
    not_required: "公共客户端使用 PKCE，无需领取密钥。",
  };
  return <section className={"key-summary status-" + state} aria-label="密钥状态">
    <div aria-live="polite">
      <div className="key-heading"><h3>密钥状态</h3><KeyStatus item={item} /></div>
      {item.issued_at && <dl className="key-facts">
        <div><dt>{item.claimed_at ? "领取人" : "申请人"}</dt><dd>{item.applicant_name}</dd></div>
        <div><dt>签发时间</dt><dd>{timestamp(item.issued_at)}</dd></div>
        {item.claimed_at ? <div><dt>领取时间</dt><dd>{timestamp(item.claimed_at)}</dd></div> :
          item.expires_at && <div><dt>领取截止</dt><dd>{timestamp(item.expires_at)}</dd></div>}
      </dl>}
      {hints[state] && <p>{hints[state]}</p>}
    </div>
    {children}
  </section>;
}

type Event = { at: number; actor: string; action: string; comment: string };

export function Timeline({ item, admin }: { item: {
  events: Event[]; applicant: string; applicant_name: string; approved: { public: boolean } | null;
}; admin: boolean }) {
  const history = item.events;
  return <section className="application-review timeline-panel"><h3><History size={18} />办理记录</h3>
    <ol className="application-timeline">{history.map((event, index) => {
      const issued = event.action === "publishing" || event.action === "reissuing";
      const next = issued && !item.approved?.public && history.slice(index + 1).find(e =>
        ["claimed", "publishing", "reissuing"].includes(e.action));
      const actor = event.actor === item.applicant ? item.applicant_name : event.actor;
      return <li key={index}>
        <time>{timestamp(event.at)}</time>
        <strong>{actions[event.action] || event.action}</strong>
        {admin && <span className="timeline-actor">{actor}</span>}
        {next && next.action === "reissuing" && <small>该次密钥无领取记录，后续已重新签发</small>}
        {event.comment && <p>{event.comment}</p>}
      </li>;
    })}</ol>
  </section>;
}

export function VerifyPublication({ name, reissue, totp, busy, error, onCancel, onSubmit, operation }: {
  name: string; reissue: boolean; operation?:string; totp: boolean; busy: boolean; error: string;
  onCancel: () => void; onSubmit: (password: string, code: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const verb = operation ? "确认" : reissue ? "重新签发" : "发布";
  useEffect(() => {
    const current = dialog.current!;
    current.showModal();
    return () => current.close();
  }, []);
  return <dialog className="publication-dialog" ref={dialog} aria-labelledby="verification-title"
    aria-describedby="verification-impact" onCancel={e => { e.preventDefault(); if (!busy) onCancel(); }}>
    <form onSubmit={e => {
      e.preventDefault();
      if (busy) return;
      const data = new FormData(e.currentTarget);
      e.currentTarget.reset();
      onSubmit(String(data.get("password")), String(data.get("code") || ""));
    }}>
      <h2 id="verification-title"><ShieldCheck size={23} />{verb}前需要安全验证</h2>
      <p className="verification-target">{name}</p>
      <p id="verification-impact">{operation ? "验证通过后将继续"+operation+"。API 操作不重启认证服务。" : <>操作尚未提交。验证通过后将立即{reissue ? "重新签发密钥" : "发布接入配置"}并重启认证服务。{reissue && "新密钥生效后旧密钥立即失效。"}</>}</p>
      <label>管理员密码<input name="password" type="password" required autoFocus autoComplete="current-password" disabled={busy} /></label>
      {totp && <label>动态验证码<input name="code" required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} disabled={busy} /></label>}
      {error && <p role="alert" className="error">{error}</p>}
      <div className="application-actions">
        <button type="button" disabled={busy} onClick={onCancel}>取消</button>
        <button type="submit" className="primary" disabled={busy}>{busy ? "正在提交…" : "验证并" + verb}</button>
      </div>
    </form>
  </dialog>;
}
