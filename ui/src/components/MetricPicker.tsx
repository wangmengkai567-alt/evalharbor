import { useEffect, useState } from "react";
import { catalog, type ExtensionChoice, type ExtensionInfo, type MetricCatalog } from "../api/evaluations";
import { METRIC_GROUP_LABELS } from "../api/metrics";
import { getMetricLabel } from "../utils/metricDescriptions";
import { ProfileSelect, useProfiles } from "./ProfileSelect";
import "../styles/extensions.css";

interface Props {
  choice: ExtensionChoice;
  onChange: (choice: ExtensionChoice) => void;
  locked?: boolean;
}

export function MetricPicker({ choice, onChange, locked }: Props) {
  const [data, setData] = useState<MetricCatalog>();
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const profiles = useProfiles();
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    catalog(controller.signal).then(setData, (e: Error) => {
      if (!controller.signal.aborted) setError(e.message);
    });
    return () => controller.abort();
  }, [reload]);

  if (error) return <p role="alert">{error} <button type="button" onClick={() => setReload(reload + 1)}>重试</button></p>;
  if (!data) return <p>正在读取指标…</p>;
  const all = Object.values(data.groups).flat();
  const selected = new Set(choice.metrics);
  const full = all.every((n) => selected.has(n));
  function toggle(names: string[]) {
    const remove = names.every((n) => selected.has(n));
    const next = new Set(selected);
    names.forEach((name) => remove ? next.delete(name) : next.add(name));
    onChange({ ...choice, metrics: [...next] });
  }

  return <div className="extension-picker">
    {!locked && <>
      <div className="extension-heading">
        <strong>已选 {selected.size} 项</strong>
        <button type="button" onClick={() => full ? onChange({ ...choice, metrics: [] }) : toggle(all)}>{full ? "清空" : "全部指标"}</button>
      </div>
      {Object.entries(data.groups).map(([group, names]) => {
        const count = names.filter((name) => selected.has(name)).length;
        const label = METRIC_GROUP_LABELS[group];
        return <div className="extension-group" key={group}>
          <input type="checkbox" aria-label={label + "组"} checked={count === names.length}
            ref={(el) => { if (el) el.indeterminate = count > 0 && count < names.length; }}
            onChange={() => toggle(names)} />
          <details>
            <summary>{label} <span>{count} / {names.length}</span></summary>
            <div>{names.map((name) => <label className="extension-check" key={name} title={name}>
              <input type="checkbox" checked={selected.has(name)} onChange={() => toggle([name])} />
              {getMetricLabel(name)}
            </label>)}</div>
          </details>
        </div>;
      })}
      <div className="extension-group">
        <details>
          <summary>单独选择 Jev 配套项</summary>
          <div>{data.companions.map((name) => {
            const included = full || selected.has(name.slice(0, -4));
            return <label className="extension-check" key={name} title={name}>
              <input type="checkbox" checked={included || selected.has(name)} disabled={included}
                onChange={() => toggle([name])} />
              {getMetricLabel(name)}
            </label>;
          })}</div>
        </details>
      </div>
      <small>勾选整组，或展开后选择单项。相关指标会自动包含 Jev 配套项，预览时可核对实际范围。</small>
    </>}
    <ProfileSelect purpose="judge" state={profiles} optional value={choice.judge_profile}
      onChange={(judge_profile) => onChange({ ...choice, judge_profile })} />
    <small>代码指标无需裁判。模型型指标可能产生额外费用，输入和执行证据会发送至所选裁判服务。</small>
  </div>;
}

export function MetricScope({ info, limit }: { info: ExtensionInfo; limit?: number }) {
  const jev = info.metrics.some((m) => m.kind === "jev");
  const judge = info.judge;
  const billable = info.metrics.some((m) => (m.kind === "judge" || (m.kind === "jev" && info.jev_configured))
    && !m.blocked && (limit !== undefined || m.applicable > 0));
  return <div className="extension-scope">
    {limit !== undefined && <p>主实验完整结束后自动评测，每项最多 {limit} 次。按实际轨迹和输出核对适用范围，部分完成需手动确认。</p>}
    <p>{judge ? "裁判 · " + judge.name + " · " + judge.model + " · v" + judge.version : "未选择模型裁判"}
      {billable ? "。可能按请求或词元收费，实际金额由服务商结算。" : "。本次无需额外模型调用。"}</p>
    {jev && <p>{info.jev_configured ? "Jev 使用独立服务和凭据，可能额外计费并向该服务发送评测证据。"
      : "Jev 未配置，配套项将跳过。请管理员配置 OPENROUTER_API_KEY 或 A2E_JEV_API_KEY。"}</p>}
    <table>
      <thead><tr><th>实际指标</th><th>方式</th><th>{limit !== undefined ? "上限" : "待评"}</th><th>适用条件与跳过原因</th></tr></thead>
      <tbody>{info.metrics.map((m) => <tr key={m.name}>
        <td>{getMetricLabel(m.name)}<small>{m.name}</small></td>
        <td>{{ code: "代码", judge: "裁判", jev: "Jev" }[m.kind]}</td>
        <td>{limit !== undefined ? m.blocked ? 0 : limit : m.applicable}</td>
        <td>{limit !== undefined
          ? m.blocked ?? (m.spans ? "需要轨迹" : "需要已记录运行")
          : [m.existing ? "已有有效结果 × " + m.existing : "", m.overwrite ? "替换 × " + m.overwrite : "",
            ...Object.entries(m.reasons).map(([why, n]) => why + " × " + n)].filter(Boolean).join("，") || "—"}</td>
      </tr>)}</tbody>
    </table>
  </div>;
}
