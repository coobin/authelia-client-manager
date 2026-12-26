import { useEffect, useMemo, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Filter, ListChecks, Plus, Search, Trash2 } from "lucide-react";
import {
  clean,
  needsIds,
  operated,
  scopes,
  sourceName,
  type Access,
  type Config,
  type Mode,
  type Op,
  type Rule,
  type Action,
} from "./access";

const dynamic = ["SELF", "DEPARTMENT", "DIRECT_REPORTS", "ALL_REPORTS"];
function choices(op: Op, mode: Mode) {
  if (op.serviceOnly && mode !== "service") return [];
  return op.scopes.filter((k) => mode === "delegated" || !dynamic.includes(k));
}
export function Directory({
  state,
  ids,
  selected,
  onSelect,
  mode,
  label = "加入申请",
}: {
  state: Access;
  ids: string[];
  selected: string[];
  onSelect: (id: string) => void;
  mode?: Mode;
  label?: string;
}) {
  const [query, setQuery] = useState(""),
    [source, setSource] = useState(""),
    [group, setGroup] = useState("");
  const [picked, setPicked] = useState(false),
    [page, setPage] = useState(0);
  const e = state.operations;
  const groups = useMemo(
    () =>
      [...new Set(ids.filter((k) => e[k] && (!source || source === e[k].source)).map((k) => e[k].module))].sort(
        (a, b) => a.localeCompare(b, "zh-CN"),
      ),
    [ids, e, source],
  );
  const results = useMemo(() => {
    const term = query.trim().toLowerCase(),
      set = new Set(selected);
    return ids.filter((k) => {
      const op = e[k];
      return (
        op &&
        (!mode || choices(op, mode).length) &&
        (!source || op.source === source) &&
        (!group || op.module === group) &&
        (!picked || set.has(k)) &&
        (!term ||
          [op.title, op.path, op.module, ...op.fields, ...Object.values(op.labels)]
            .join(" ")
            .toLowerCase()
            .includes(term))
      );
    });
  }, [query, source, group, picked, ids, selected, e, mode]);
  const pages = Math.max(1, Math.ceil(results.length / 15)),
    index = Math.min(page, pages - 1);
  return (
    <div className="access-directory">
      <div className="access-filters">
        <label className="search">
          <Search size={16} />
          <input
            type="search"
            placeholder="搜索接口、路径或字段"
            aria-label="搜索接口、路径或字段"
            value={query}
            onChange={(ev) => {
              setQuery(ev.target.value);
              setPage(0);
            }}
          />
        </label>
        <select
          aria-label="数据来源"
          value={source}
          onChange={(ev) => {
            setSource(ev.target.value);
            setGroup("");
            setPage(0);
          }}
        >
          <option value="">全部来源</option>
          <option value="kingdee">金蝶云星空</option>
          <option value="xrxs">薪人薪事</option>
        </select>
        <select
          aria-label="业务模块"
          value={group}
          onChange={(ev) => {
            setGroup(ev.target.value);
            setPage(0);
          }}
        >
          <option value="">全部模块</option>
          {groups.map((v) => (
            <option value={v} key={v}>
              {v}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="pick-filter"
          aria-pressed={picked}
          onClick={() => {
            setPage(0);
            setPicked(!picked);
          }}
        >
          <Filter size={14} />
          已选 {selected.length}
        </button>
      </div>
      <div className="access-options">
        {results.slice(index * 15, index * 15 + 15).map((k) => {
          const op = e[k],
            checked = selected.includes(k);
          return (
            <div key={k}>
              <details>
                <summary>
                  <strong>{op.title}</strong>
                  <small>
                    {sourceName(op.source)} · {op.module} · {op.fields.length} 个字段
                  </small>
                </summary>
                <code>GET {op.path}</code>
                <p>{op.note}</p>
                <small>{op.fields.map((f) => op.labels[f] || f).join("、")}</small>
              </details>
              <button
                type="button"
                aria-label={(checked ? "移除" : label) + op.title}
                aria-pressed={checked}
                onClick={() => onSelect(k)}
              >
                {checked ? <Check size={15} /> : <Plus size={15} />}
                {checked ? "已选" : label}
              </button>
            </div>
          );
        })}
        {!results.length && <p className="muted">没有匹配的接口。请核对筛选条件和调用模式。</p>}
      </div>
      <div className="access-pager">
        <small>共 {results.length} 项</small>
        <button type="button" disabled={!index} aria-label="上一页" onClick={() => setPage(index - 1)}>
          <ChevronLeft size={15} />
        </button>
        <span>
          {index + 1} / {pages}
        </span>
        <button type="button" disabled={index === pages - 1} aria-label="下一页" onClick={() => setPage(index + 1)}>
          <ChevronRight size={15} />
        </button>
      </div>
    </div>
  );
}
function targets(text: string) {
  return text.split(/[,，、\s]+/);
}
function createRule(k: string, op: Op, mode: Mode, full: boolean): Rule[] {
  const r: Rule = {
    operation: k,
    scope: choices(op, mode)[0],
    ids: [],
    person: null,
    filter: false,
    fields: Object.fromEntries((full ? op.fields : op.required).map((f) => [f, "FULL"])),
  };
  return mode === "delegated" ? [r, { ...r, person: "" }] : [r];
}
function FieldPicker({ op, rule, max, save }: { op: Op; rule: Rule; max?: Rule; save: (r: Rule) => void }) {
  const [q, setQ] = useState("");
  const retained = op.retained ? Object.keys(rule.fields).filter((f) => !op.fields.includes(f)) : [];
  const fields = [
    ...(max ? Object.keys(max.fields).filter((f) => !op.retained || op.fields.includes(f)) : op.fields),
    ...retained,
  ];
  const matched = fields.filter((f) => [f, op.labels[f]].join(" ").toLowerCase().includes(q.trim().toLowerCase()));
  function toggle(list: string[], add: boolean) {
    const next = { ...rule.fields };
    list.forEach((f) => {
      if (add && retained.includes(f)) return;
      if (add) next[f] = max?.fields[f] || "FULL";
      else if (!op.required.includes(f)) delete next[f];
    });
    save({ ...rule, fields: next });
  }
  return (
    <details className="access-fields">
      <summary>
        可读字段　{Object.keys(rule.fields).length} / {fields.length}
      </summary>
      <div className="access-inline">
        {fields.length > 10 && (
          <input
            type="search"
            aria-label="筛选字段"
            placeholder="按名称或字段名筛选"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        )}
        <button type="button" onClick={() => toggle(matched, true)}>
          全选当前
        </button>
        <button type="button" onClick={() => toggle(matched, false)}>
          清除可选
        </button>
      </div>
      {retained.length > 0 && <small>原授权专用字段仅可移除。保留时只能在原部门范围内调整。</small>}
      <div className="field-options">
        {matched.map((f) => (
          <label className="check" key={f}>
            <input
              type="checkbox"
              disabled={op.required.includes(f)}
              checked={Object.hasOwn(rule.fields, f)}
              onChange={(e) => toggle([f], e.target.checked)}
            />
            <span>
              {op.labels[f] || f}
              {op.required.includes(f) ? "（必选）" : retained.includes(f) ? "（原授权）" : ""}
              <code>{f}</code>
            </span>
          </label>
        ))}
      </div>
    </details>
  );
}
function EditRule({
  state,
  rule,
  max,
  mode,
  save,
  remove,
}: {
  state: Access;
  rule: Rule;
  max?: Rule;
  mode: Mode;
  save: (r: Rule) => void;
  remove: () => void;
}) {
  const op = state.operations[rule.operation],
    scope = rule.scope;
  return (
    <section className="access-rule">
      <div className="access-flex">
        <strong>
          {op?.title || rule.operation}
          {mode === "delegated" && (rule.person === null ? " · 应用范围" : " · 个人范围")}
        </strong>
        <button type="button" className="view-request" onClick={remove}>
          <Trash2 size={14} />
          移除接口
        </button>
      </div>
      {!op ? (
        <p className="error">当前目录中已无此接口，请移除并重新申请。</p>
      ) : (
        <>
          <code>{op.path}</code>
          {op.note && <small>{op.note}</small>}
          <div className="access-inline">
            {rule.person !== null && (
              <label>
                委托员工 ID
                <input
                  required
                  disabled={!!max}
                  value={rule.person}
                  onChange={(e) => save({ ...rule, person: e.target.value })}
                />
              </label>
            )}
            <label>
              数据范围
              <select
                disabled={!!max}
                value={scope}
                onChange={(e) => save({ ...rule, scope: e.target.value, ids: [] })}
              >
                {choices(op, mode).map((s) => (
                  <option value={s} key={s}>
                    {scopes[s] || s}
                  </option>
                ))}
              </select>
            </label>
            {needsIds(scope) && (
              <label>
                {scope === "KINGDEE_ORGS" ? "组织编码" : scope === "KINGDEE_RECORDS" ? "记录内码" : "范围 ID"}
                <input
                  required
                  value={rule.ids.join(",")}
                  placeholder="多个值用逗号分隔"
                  onChange={(e) => save({ ...rule, ids: targets(e.target.value) })}
                />
              </label>
            )}
          </div>
          {max && needsIds(scope) && <small>原申请范围　{max.ids.join("、")}（仅可缩小）</small>}
          <FieldPicker op={op} rule={rule} max={max} save={save} />
        </>
      )}
    </section>
  );
}
function Rules({
  state,
  config,
  update,
  max,
}: {
  state: Access;
  config: Config;
  update: (r: Rule[]) => void;
  max?: Config;
}) {
  const { rules, mode } = config;
  const selected = operated(rules);
  const [group, setGroup] = useState("");
  const [limit, setLimit] = useState("");
  const add = (ids: string[], full = false) =>
    update([
      ...rules,
      ...ids.flatMap((k) =>
        !selected.includes(k) && state.visible.includes(k) && choices(state.operations[k], mode).length
          ? createRule(k, state.operations[k], mode, full)
          : [],
      ),
    ]);
  const pick = (k: string) => (selected.includes(k) ? update(rules.filter((r) => r.operation !== k)) : add([k]));
  const targetsFor = [...new Set(rules.map((r) => r.scope).filter(needsIds))];
  const batch = targetsFor.includes(limit) ? limit : targetsFor[0];
  return (
    <>
      {!max && (
        <>
          {!!state.templates.length && (
            <div className="access-presets">
              <span>常用模板</span>
              {state.templates.map((t) => (
                <button
                  type="button"
                  key={t.name}
                  disabled={
                    t.operations.some((k) => !state.operations[k] || !choices(state.operations[k], mode).length) ||
                    t.operations.every((k) => selected.includes(k))
                  }
                  onClick={() => add(t.operations, true)}
                >
                  <Plus size={14} />
                  {t.name}
                  <small>{t.operations.length} 项</small>
                </button>
              ))}
              <small>使用模板会选中对应接口的全部可申请字段，可在下方逐项调整。</small>
            </div>
          )}
          <Directory state={state} ids={state.visible} selected={selected} onSelect={pick} mode={mode} />
        </>
      )}
      <div className="access-flex access-selection">
        <strong>已选 {selected.length} 个接口</strong>
        {max && (
          <button type="button" onClick={() => update(max.rules)}>
            恢复申请范围
          </button>
        )}
      </div>
      {!max && rules.length > 1 && !!batch && (
        <div className="access-inline access-batch">
          <label>
            批量填写范围
            <select
              value={batch}
              onChange={(e) => {
                setLimit(e.target.value);
                setGroup("");
              }}
            >
              {targetsFor.map((k) => (
                <option key={k} value={k}>
                  {scopes[k] || k}
                </option>
              ))}
            </select>
          </label>
          <label>
            {batch === "KINGDEE_ORGS" ? "组织编码" : "范围 ID"}
            <input value={group} placeholder="多个值用逗号分隔" onChange={(e) => setGroup(e.target.value)} />
          </label>
          <button
            type="button"
            disabled={!clean(targets(group)).length}
            onClick={() => update(rules.map((r) => (r.scope === batch ? { ...r, ids: clean(targets(group)) } : r)))}
          >
            应用到同类范围
          </button>
        </div>
      )}
      {rules.map((r, i) => (
        <EditRule
          state={state}
          key={r.operation + String(r.person === null)}
          mode={mode}
          rule={r}
          max={max?.rules.find((p) => p.operation === r.operation && p.person === r.person)}
          remove={() => update(rules.filter((t) => t.operation !== r.operation))}
          save={(next) => update(rules.map((x, j) => (i === j ? next : x)))}
        />
      ))}
      {rules.length === 0 && <p className="muted">请先选择需要的接口。</p>}
    </>
  );
}
function localDate(t: number) {
  return new Date(t - new Date(t).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
export function ConfigEditor({
  config,
  update,
  state,
  max,
  action,
}: {
  config: Config;
  update: (v: Config) => void;
  state: Access;
  max?: Config;
  action: Action;
}) {
  const { mode, expires } = config;
  const edit = (v: Partial<Config>) => update({ ...config, ...v });
  const create = action === "create",
    change = create || action === "change";
  return (
    <>
      <div className="application-fields">
        {create && !max && (
          <label>
            授权名称
            <input
              required
              maxLength={60}
              placeholder="同一应用按用途区分，例如项目工时同步"
              value={config.name}
              onChange={(e) => edit({ name: e.target.value })}
            />
          </label>
        )}
        {((create && !max) || action === "owner") && (
          <label>
            授权负责人
            <input
              required
              maxLength={60}
              value={config.owner}
              disabled={!!max}
              onChange={(e) => edit({ owner: e.target.value })}
            />
          </label>
        )}
        {create && !max && (
          <label className="wide">
            数据用途
            <input
              required
              maxLength={200}
              placeholder="说明调用数据用于哪项业务"
              value={config.purpose}
              onChange={(e) => edit({ purpose: e.target.value })}
            />
          </label>
        )}
        {create && !max && (
          <label>
            调用模式
            <select
              value={mode}
              disabled={!!config.rules.length}
              onChange={(e) => edit({ mode: e.target.value as Mode })}
            >
              <option value="service">后台服务</option>
              {state.delegated && <option value="delegated">登录员工委托</option>}
            </select>
            <small>
              {!state.delegated
                ? "当前网关开放后台服务调用。"
                : config.rules.length
                  ? "移除所有接口后才能切换调用模式。"
                  : "员工委托需额外提供身份凭证。"}
            </small>
          </label>
        )}
        {change && (
          <label>
            每分钟调用次数
            <input
              type="number"
              min={1}
              max={max?.rpm || 600}
              required
              value={config.rpm || ""}
              onChange={(e) => edit({ rpm: Number(e.target.value) })}
            />
          </label>
        )}
        {(create || action === "renew") && (
          <label>
            授权有效期
            <select
              value={expires === null ? "never" : "date"}
              onChange={(e) => edit({ expires: e.target.value === "never" ? null : Date.now() + 86400000 * 30 })}
            >
              <option value="date">指定截止时间</option>
              {max?.expires == null && <option value="never">永久有效</option>}
            </select>
            {expires !== null && (
              <input
                type="datetime-local"
                required
                aria-label="授权截止时间"
                max={max?.expires ? localDate(max.expires) : undefined}
                value={expires ? localDate(expires) : ""}
                onChange={(e) => edit({ expires: e.target.value ? new Date(e.target.value).getTime() : 0 })}
              />
            )}
          </label>
        )}
        {change && (
          <label>
            来源 IP 或 CIDR
            <input
              value={config.allowedIps.join(",")}
              placeholder="多个地址用逗号分隔"
              onChange={(e) => edit({ allowedIps: targets(e.target.value) })}
            />
            <small>{max?.allowedIps.length ? "仅允许在申请的地址范围内调整。" : "留空表示不限制来源 IP。"}</small>
          </label>
        )}
      </div>
      {change && (
        <>
          <h3 className="access-subtitle">
            <ListChecks size={18} />
            接口与可读字段
          </h3>
          <Rules state={state} config={config} max={max} update={(rules) => edit({ rules })} />
        </>
      )}
    </>
  );
}
