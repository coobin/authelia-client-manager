export type Api = (path: string, body?: unknown) => Promise<any>;
export const actions = {
  create: "新增授权",
  change: "调整权限",
  renew: "续期",
  owner: "变更负责人",
  rotate: "轮换密钥",
  suspend: "暂停授权",
  resume: "恢复授权",
  revoke: "撤销密钥",
};
export type Action = keyof typeof actions;
export type Mode = "service" | "delegated";
export type Op = {
  title: string;
  source: string;
  module: string;
  path: string;
  note: string;
  fields: string[];
  labels: Record<string, string>;
  required: string[];
  retained?: string[];
  scopes: string[];
  serviceOnly: boolean;
};
export type Rule = {
  operation: string;
  scope: string;
  ids: string[];
  person: string | null;
  fields: Record<string, "FULL" | "MASK">;
  filter: boolean;
};
export type Config = {
  name: string;
  owner: string;
  purpose: string;
  mode: Mode;
  rpm: number;
  allowedIps: string[];
  expires: number | null;
  rules: Rule[];
};
export type Submission = {
  ownerEmail?: string;
  system: string;
  department: string;
  businessOwner: string;
  technicalOwner: string;
  contact: string;
  environment: string;
  ssoId: string | null;
  action: Action;
  appId: string | null;
  rev: number | null;
  kid: string | null;
  config: Config;
  reason: string;
};
export type Event = { at: number; actor: string; action: string; comment: string };
export type AccessRequest = {
  canClose?: boolean;
  custodied?: boolean;
  id: string;
  applicant_name: string;
  target_name: string;
  payload: Submission;
  approved: Config | null;
  status: string;
  version: number;
  created: number;
  updated: number;
  comment: string;
  reviewer: string;
  events: Event[];
  error: string;
  result: { appId: string; rev: number; kid: string | null; claimUntil: number | null } | null;
};
export type Credential = {
  kid: string;
  created: number;
  expires: number | null;
  revoked: number | null;
  used: number | null;
  claimUntil: number | null;
  claimed: number | null;
};
export type Grant = Config & {
  profile: Submission | null;
  bound?: boolean;
  custodied?: boolean;
  retainedLabels?: Record<string, string>;
  id: string;
  enabled: boolean;
  created: number;
  rev: number;
  managed: boolean;
  credentials: Credential[];
  system: string;
  ssoId: string | null;
  reviewed: number | null;
  reviewDue: number;
  alerts: string[];
  lastReview: string;
  applicant_name: string;
  notes: Event[];
  stats: { calls: number; rows: number; denied: number; failed: number; limited: number; last: number | null };
};
export type Template = { name: string; operations: string[] };
export type Access = {
  base: string;
  environment: string;
  requests: AccessRequest[];
  apps: Grant[];
  operations: Record<string, Op>;
  templates: Template[];
  delegated: boolean;
  visible: string[];
  catalogVersion: number;
};
export const envs: Record<string, string> = { production: "生产", test: "测试", development: "开发" };
export const scopes: Record<string, string> = {
  KINGDEE_RECORDS: "指定金蝶记录",
  KINGDEE_ORGS: "指定金蝶组织",
  REFERENCE: "该接口的企业级数据",
  RESOURCE_IDS: "指定业务对象",
  SELF: "仅本人",
  CUSTOM_EMPLOYEES: "指定员工",
  CUSTOM_DEPARTMENTS: "指定部门",
  DEPARTMENT_TREE: "指定部门及下级",
  DEPARTMENT: "本人所在部门",
  DIRECT_REPORTS: "直属下属",
  ALL_REPORTS: "全部下属",
  ALL: "全部人员",
  COMPANY: "指定法人",
};
export const needsIds = (scope: string) =>
  [
    "KINGDEE_ORGS",
    "KINGDEE_RECORDS",
    "RESOURCE_IDS",
    "CUSTOM_EMPLOYEES",
    "CUSTOM_DEPARTMENTS",
    "DEPARTMENT_TREE",
    "COMPANY",
  ].includes(scope);
export const sourceName = (source: string) => (source === "kingdee" ? "金蝶云星空" : "薪人薪事");
export const operated = (rules: Rule[]) => [...new Set(rules.map((r) => r.operation))];
export const base = "/access";
export const requests = base + "/requests";
export const dateTime = (t?: number | null) => (t ? new Date(t).toLocaleString("zh-CN", { hour12: false }) : "—");
export const expiry = (t: number | null) => (t === null ? "永久有效" : dateTime(t));
export const clean = (v: string[]) => [...new Set(v.map((x) => x.trim()).filter(Boolean))];
export function keyStatus(req: AccessRequest, state: Access) {
  const { result } = req;
  if (!["create", "rotate"].includes(req.payload.action)) return "not_required";
  if (!result?.kid) return "not_issued";
  const app = state.apps.find((a) => a.id === result.appId);
  const key = app?.credentials.find((k) => k.kid === result.kid);
  if (!key || key.revoked) return "unavailable";
  if (key.claimed) return "claimed";
  if (!app?.enabled || app.bound === false || !key.claimUntil) return "unavailable";
  if (key.claimUntil <= Date.now()) return "expired";
  return "pending";
}
export function configFrom(app: Grant): Config {
  const { name, owner, purpose, mode, rpm, allowedIps, expires, rules } = app;
  return { name, owner, purpose, mode, rpm, allowedIps, expires, rules };
}
export function newConfig(): Config {
  return {
    name: "",
    owner: "",
    purpose: "",
    mode: "service",
    rpm: 60,
    allowedIps: [],
    expires: Date.now() + 30 * 86400000,
    rules: [],
  };
}
export function cleanConfig(config: Config): Config {
  return {
    ...config,
    name: config.name.trim(),
    owner: config.owner.trim(),
    purpose: config.purpose.trim(),
    allowedIps: clean(config.allowedIps),
    rules: config.rules.map((r) => ({ ...r, ids: clean(r.ids) })),
  };
}
export function validateConfig(c: Config, state: Access) {
  if (!c.rules.length) return "请至少选择一个接口。";
  if (c.expires !== null && c.expires <= Date.now()) return "请设置将来的截止时间。";
  for (const r of c.rules) {
    const op = state.operations[r.operation];
    const title = op?.title || r.operation;
    if (
      op?.retained &&
      Object.keys(r.fields).some((f) => !op.fields.includes(f)) &&
      (c.mode !== "service" ||
        r.scope !== "CUSTOM_DEPARTMENTS" ||
        clean(r.ids).some((id) => !op.retained!.includes(id)))
    ) {
      return title + " 包含原授权专用假期字段。请保留原部门范围或先移除这些字段。";
    }
    if (!Object.keys(r.fields).length) return title + " 至少需要一个可读字段。";
    if (needsIds(r.scope) && !clean(r.ids).length) return "请填写 " + title + " 的数据范围。";
  }
  return "";
}

// Dynamic fields already issued on an attendance grant are visible only in that rule.
export function retainedLabels(app: Grant | undefined, r: Rule) {
  if (
    !app ||
    app.mode !== "service" ||
    r.operation !== "xrxs.attendance.report.daily" ||
    r.scope !== "CUSTOM_DEPARTMENTS" ||
    r.person !== null
  )
    return {};
  return Object.fromEntries(Object.entries(app.retainedLabels || {}).filter(([k]) => Object.hasOwn(r.fields, k)));
}

export function grantView(state: Access, appId: string | null) {
  const app = state.apps.find((a) => a.id === appId);
  const key = "xrxs.attendance.report.daily";
  const rule = app?.rules.find((r) => r.operation === key && r.person === null);
  const op = state.operations[key];
  if (!rule || !op) return state;
  const labels = retainedLabels(app, rule);
  if (!Object.keys(labels).length) return state;
  return {
    ...state,
    operations: { ...state.operations, [key]: { ...op, labels: { ...op.labels, ...labels }, retained: rule.ids } },
  };
}
