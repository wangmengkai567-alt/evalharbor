import { useEffect, useState, type FormEvent } from "react";
import { listAdapterSettings, saveAdapter, type AdapterSettings } from "../api/adapterSettings";
import { ConsoleIcon } from "./ConsoleIcon";

const initial: AdapterSettings = { id: "", version: 0, label: "", enabled: true, knowledge_base_ids: [] };

export function AgentAdapterSettings({ onChanged }: { onChanged: () => void }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof listAdapterSettings>>>();
  const [refresh, setRefresh] = useState(0);
  const [editing, setEditing] = useState<AdapterSettings>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const canEdit = data?.admin && data.key_storage_ready;

  useEffect(() => {
    const controller = new AbortController();
    void listAdapterSettings(controller.signal).then(
      (result) => { if (!controller.signal.aborted) setData(result); },
      (reason: Error) => { if (!controller.signal.aborted) setError(reason.message); },
    );
    return () => controller.abort();
  }, [refresh]);

  function open(item: AdapterSettings) {
    setEditing(item);
    setNotice("");
    setError("");
  }

  async function save(item: AdapterSettings, accessToken?: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await saveAdapter(item, accessToken);
      setData((current) => {
        if (!current) return current;
        const others = current.adapters.filter((row) => row.id !== result.id);
        const adapters = [...others, result].sort((left, right) => left.label.localeCompare(right.label));
        return { ...current, adapters };
      });
      setEditing(undefined);
      onChanged();
      setNotice(`已保存 ${result.label}，${result.enabled ? "已启用" : "已停用"}。`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>, item: AdapterSettings) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const parts = String(values.get("knowledge_base_ids")).trim().split(/\s*[,，]\s*/);
    const ids = parts.map(Number);
    if (ids.length > 100 || parts.some((part) => !/^\d+$/.test(part))
      || ids.some((id) => !Number.isSafeInteger(id) || id < 1) || new Set(ids).size !== ids.length) {
      setError("请输入最多 100 个互不重复的正整数知识库 ID，用逗号分隔。");
      return;
    }
    void save({
      ...item, label: String(values.get("label")).trim(),
      knowledge_base_ids: ids, enabled: values.has("enabled"),
    }, String(values.get("access_token")).trim());
  }

  return (
    <section className="dataset-card dataset-fields">
      <div className="settings-bar">
        <h2>外部智能体</h2>
        {canEdit && !editing && <button type="button" className="console-secondary settings-create" disabled={busy}
          onClick={() => open(initial)}><ConsoleIcon name="plus" size={16} />添加适配器</button>}
      </div>
      {error && <p role="alert" className="dataset-error">{error} <button className="console-link" type="button" disabled={busy}
        onClick={() => { setError(""); setEditing(undefined); setRefresh((current) => current + 1); }}>刷新</button></p>}
      {(busy || notice) && <p role="status">{busy ? "正在保存…" : notice}</p>}
      {!data && !error && <p>正在加载适配器配置…</p>}
      {data && !data.admin && <p>适配器配置由管理员维护。</p>}
      {data?.admin && !data.key_storage_ready && (
        <p role="status">请在服务端配置 <code>A2E_SECRET</code> 并重启，再维护适配器。</p>
      )}
      {canEdit && editing && (
        <form onSubmit={(event) => submit(event, editing)}>
          <h3>{editing.id ? "编辑适配器" : "添加适配器"} · kb.mywmk.website</h3>
          <fieldset className="dataset-columns" disabled={busy}>
            <label>显示名称<input required name="label" maxLength={120} defaultValue={editing.label} /></label>
            <label>知识库 ID<input required name="knowledge_base_ids" maxLength={2000}
              defaultValue={editing.knowledge_base_ids.join(", ")} placeholder="例如 12, 34" /></label>
            <label>访问令牌<input required={!editing.id} name="access_token" type="password" autoComplete="new-password"
              maxLength={4096} placeholder={editing.id ? "留空保留已保存的令牌" : "输入知识库服务提供的访问令牌"} /></label>
          </fieldset>
          <div className="settings-bar">
            <label><input type="checkbox" name="enabled" defaultChecked={editing.enabled} disabled={busy} />启用适配器</label>
            <button type="button" className="console-secondary settings-create" disabled={busy}
              onClick={() => { setEditing(undefined); setError(""); }}>取消</button>
            <button type="submit" className="console-primary" disabled={busy}>保存适配器</button>
          </div>
        </form>
      )}
      {data?.admin && !editing && <>
        {!data.adapters.length && <p>尚未添加适配器。</p>}
        {data.adapters.map((item) => <div key={item.id} className="settings-row">
          <div><strong>{item.label}</strong><p>kb.mywmk.website · 知识库 {item.knowledge_base_ids.join(", ")}</p></div>
          <span className={item.enabled ? "settings-ready" : ""}>{item.enabled ? "已启用" : "已停用"}</span>
          {canEdit && <div className="settings-bar">
            <button type="button" disabled={busy} className="console-secondary" onClick={() => open(item)}>编辑</button>
            <button type="button" disabled={busy} className="console-link"
              onClick={() => void save({ ...item, enabled: !item.enabled })}>{item.enabled ? "停用" : "启用"}</button>
          </div>}
        </div>)}
      </>}
    </section>
  );
}
