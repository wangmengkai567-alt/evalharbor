import { useState } from "react";
import type { Capabilities } from "../api/benchmarkRuns";
import {
  checkLabels, checkProfile, purposes, saveProfile, setProfileStatus, type ModelProfile, type Purpose,
} from "../api/modelProfiles";
import { agentDisplayName } from "../utils/dbIdentity";
import { AgentAdapterSettings } from "./AgentAdapterSettings";
import { ConsoleIcon } from "./ConsoleIcon";
import { useProfiles } from "./ProfileSelect";
import "../styles/settings.css";

const capabilities = {
  generator: "需要 JSON 对象输出，用于生成测试用例。",
  judge: "需要函数调用，用于自由回答判分。裁判与生成模型须不同。",
};

const addLabels: Record<Purpose, string> = {
  generator: "添加生成模型",
  judge: "添加裁判模型",
};

const initial: Omit<ModelProfile, "purpose"> = {
  id: "", version: 0, name: "", provider: "", model: "",
  base_url: "", enabled: true, configured: false,
};

export function SystemSettings({ registry, onProfilesChanged, onAdaptersChanged }: {
  registry: Capabilities | null;
  onProfilesChanged: () => void;
  onAdaptersChanged: () => void;
}) {
  const { data, error, reload } = useProfiles();
  const [models, setModels] = useState(true);
  const [editing, setEditing] = useState<ModelProfile>();
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const admin = data?.admin;
  const canEditModels = admin && data?.key_storage_ready;
  const savedAddress = data?.profiles.find((profile) => profile.id === editing?.id)?.base_url;
  const needsKey = !editing?.configured || editing.base_url?.trim().replace(/\/+$/, "") !== savedAddress;

  async function perform(operation: () => Promise<string>) {
    setBusy(true);
    setFailure("");
    setNotice("");
    try {
      setNotice(await operation());
    } catch (reason) {
      setFailure(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  function openEditor(profile: ModelProfile) {
    setEditing(profile);
    setNotice("");
    setFailure("");
  }

  function save(operation: () => Promise<ModelProfile>) {
    void perform(async () => {
      const result = await operation();
      setEditing(undefined);
      reload();
      onProfilesChanged();
      return `已保存 ${result.name} · v${result.version}，${result.enabled ? "已启用" : "已停用"}。`;
    });
  }

  function check(profile: ModelProfile) {
    if (!window.confirm(`向「${profile.name}」发送一次简短的模型请求，可能消耗额度。继续检查连接？`)) return;
    void perform(async () => {
      const result = await checkProfile(profile.id);
      return profile.name + " · " + checkLabels[result.status];
    });
  }

  return (
    <section className="workspace-view settings-view">
      <div className="workspace-result-header console-page-heading"><h1>系统设置</h1></div>
      <div className="settings-bar settings-tabs" role="group" aria-label="设置分类">
        {["模型配置", "智能体适配器"].map((title, index) => (
          <button key={title} type="button" className="console-tab"
            disabled={busy} aria-pressed={models === (index === 0)} onClick={() => {
              setModels(index === 0); setEditing(undefined); setNotice(""); setFailure("");
            }}>{title}</button>
        ))}
      </div>
      {models && (error || failure) && <p role="alert" className="settings-feedback console-alert">{error || failure} <button className="console-link" onClick={() => { setFailure(""); reload(); }}>刷新</button></p>}
      {models && (busy || notice) && <p role="status" className="settings-feedback">{busy ? "正在处理…" : notice}</p>}
      {models && !data && !error && <p role="status" className="settings-feedback">正在加载模型配置…</p>}
      {models && admin && !data?.key_storage_ready && (
        <p role="status" className="settings-feedback">请在服务端配置 <code>A2E_SECRET</code> 并重启，再维护模型配置。</p>
      )}
      {data && models && canEditModels && editing && (
        <form className="dataset-card dataset-fields" onSubmit={(e) => {
          e.preventDefault();
          const key = String(new FormData(e.currentTarget).get("api_key") ?? "").trim();
          save(() => saveProfile(editing, key));
        }}>
          <h2>{editing.id ? "编辑配置 · v" + editing.version : addLabels[editing.purpose]}</h2>
          <fieldset className="dataset-columns" disabled={busy}>
            <label>配置名称<input autoFocus required maxLength={120} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} /></label>
            <label>用途<select value={editing.purpose} onChange={(e) => setEditing({ ...editing, purpose: e.target.value as Purpose })}>
              {Object.entries(purposes).map(([key, name]) => <option value={key} key={key}>{name}</option>)}
            </select></label>
            <label>Base URL<input type="url" required maxLength={1024} value={editing.base_url ?? ""}
              placeholder="https://api.example.com/v1" onChange={(e) => setEditing({ ...editing, base_url: e.target.value })} /></label>
            <label>API Key<input type="password" name="api_key" autoComplete="new-password"
              required={needsKey} maxLength={4096} placeholder={needsKey ? "输入服务商提供的 API Key" : "留空保留已保存的 API Key"} /></label>
            <label>模型名<input required maxLength={120} value={editing.model} onChange={(e) => setEditing({ ...editing, model: e.target.value })} /></label>
          </fieldset>
          <p>{capabilities[editing.purpose]} 仅支持 OpenAI 兼容服务。</p>
          <div className="settings-bar">
            <label><input type="checkbox" disabled={busy} checked={editing.enabled} onChange={(e) => setEditing({ ...editing, enabled: e.target.checked })} />启用配置</label>
            <button type="button" className="console-secondary settings-create" disabled={busy} onClick={() => setEditing(undefined)}>取消</button>
            <button className="console-primary" disabled={busy}>保存配置</button>
          </div>
        </form>
      )}
      {data && models && !editing && (Object.keys(purposes) as Purpose[]).map((purpose) => {
        const profiles = data.profiles.filter((p) => p.purpose === purpose);
        return <section key={purpose} className="dataset-card">
          <div className="settings-bar">
            <h2>{purposes[purpose]}</h2>
            {canEditModels && <button type="button" className="console-secondary settings-create" disabled={busy}
              onClick={() => openEditor({ ...initial, purpose })}><ConsoleIcon name="plus" size={16} />{addLabels[purpose]}</button>}
          </div>
          <p>{capabilities[purpose]}</p>
          {!profiles.length && <p>{admin ? "尚未添加配置。" : "暂无已启用的配置，请联系管理员。"}</p>}
          {profiles.map((p) => <div key={p.id} className="settings-row">
            <div><strong>{p.name} · <span className="numeric">v{p.version}</span></strong><p>{p.provider} / {p.model}</p></div>
            <span className="settings-state" data-tone={!p.enabled ? "muted" : p.configured ? "ready" : "pending"}>{!p.enabled ? "已停用" : p.configured ? "已启用" : "待填写 API Key"}</span>
            {canEditModels && <div className="settings-bar">
              <button disabled={busy || !p.configured} className="console-secondary" onClick={() => check(p)}>检查连接</button>
              <button disabled={busy} className="console-secondary" onClick={() => openEditor(p)}>编辑</button>
              <button disabled={busy || (!p.enabled && !p.configured)} className="console-link" onClick={() => save(() => setProfileStatus(p))}>{p.enabled ? "停用" : "启用"}</button>
            </div>}
          </div>)}
        </section>;
      })}
      {!models && <>
        <section className="dataset-card">
          <h2>内置框架</h2>
          {!registry && <p>尚未取得框架列表。</p>}
          {registry && Object.entries(registry.agents).map(([id, info]) => {
            const supported = Object.keys(registry.options).filter((key) => registry.options[key].includes(id));
            return <div className="settings-row" key={id}><strong>{agentDisplayName(id)}（{id}）</strong>
              <p>{info.isolated ? "需要独立环境" : info.missing.length ? "依赖缺失" : supported.length ? supported.join(" · ") : "暂无可运行组合"}</p>
            </div>;
          })}
        </section>
        <AgentAdapterSettings onChanged={onAdaptersChanged} />
      </>}
    </section>
  );
}
