import { useEffect, useState, type FormEvent } from "react";
import {
  connectionLabels, listAdapterSettings, saveAdapter, type AdapterSettings, type AgentConnection,
} from "../api/adapterSettings";
import { AgentEvaluation, type AgentEvaluationActions } from "./AgentEvaluation";
import { ConsoleIcon } from "./ConsoleIcon";

const initial: AdapterSettings = {
  id: "", version: 0, label: "", enabled: true, kind: "http", project: null, dataset: null,
};
const lines = (text: string) => text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
const localKind = (kind: AgentConnection["kind"]) => kind === "python" || kind === "command";

export function KnowledgeBaseModelLink() {
  return <a className="console-link" href="https://kb.mywmk.website/model-settings"
    target="_blank" rel="noopener noreferrer">配置知识库检索模型 ↗</a>;
}

function readConnection(kind: AgentConnection["kind"], read: (name: string) => string): AgentConnection {
  if (kind === "http") return { kind, url: read("url") };
  if (kind === "python") {
    return { kind, workdir: read("workdir"), script: read("script"), function: read("function") };
  }
  if (kind === "command") return { kind, workdir: read("workdir"), argv: lines(read("argv")) };
  const parts = read("knowledge_base_ids").split(/\s*[,，]\s*/);
  const ids = parts.map(Number);
  if (ids.length > 100 || parts.some((part) => !/^\d+$/.test(part))
    || ids.some((id) => !Number.isSafeInteger(id) || id < 1) || new Set(ids).size !== ids.length) {
    throw new Error("请输入最多 100 个互不重复的正整数知识库 ID，用逗号分隔。");
  }
  return { kind, knowledge_base_ids: ids };
}

function ConnectionFields({ kind, saved }: { kind: AgentConnection["kind"]; saved?: AgentConnection }) {
  if (kind === "http") return (
    <label>接口地址<input required type="url" name="url" maxLength={1024}
      defaultValue={saved?.kind === kind ? saved.url : ""} placeholder="http://127.0.0.1:8000/answer" /></label>
  );
  if (kind === "knowledge_base") return (
    <label>知识库 ID<input required name="knowledge_base_ids" maxLength={2000}
      defaultValue={saved?.kind === kind ? saved.knowledge_base_ids.join(", ") : ""}
      placeholder="例如 12, 34" /></label>
  );
  return <>
    <label>项目目录<input required name="workdir" maxLength={1024}
      defaultValue={saved && "workdir" in saved ? saved.workdir : ""} /></label>
    {kind === "python" ? <>
      <label>Python 文件<input required name="script" maxLength={1024} placeholder="agent.py"
        defaultValue={saved?.kind === kind ? saved.script : ""} /></label>
      <label>入口函数<input required name="function" maxLength={80} placeholder="answer"
        defaultValue={saved?.kind === kind ? saved.function : ""} /></label>
      <p>入口函数接收一条问题文本，可以返回回答字符串。</p>
    </> : <label>启动程序和参数<textarea required name="argv" rows={4}
      defaultValue={saved?.kind === kind ? saved.argv.join("\n") : ""}
      placeholder="首行填写程序名或路径，后续每行填写一个参数" /></label>}
  </>;
}

export function AgentAdapterSettings({ onChanged, workflow }: {
  onChanged: () => void;
  workflow?: AgentEvaluationActions;
}) {
  const [data, setData] = useState<Awaited<ReturnType<typeof listAdapterSettings>>>();
  const [refresh, setRefresh] = useState(0);
  const [editing, setEditing] = useState<AdapterSettings>();
  const [selectedId, setSelectedId] = useState("");
  const [kind, setKind] = useState<AgentConnection["kind"]>("http");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const selected = data?.adapters.find(({ id }) => id === selectedId);

  useEffect(() => {
    const controller = new AbortController();
    void listAdapterSettings(controller.signal).then(
      (result) => { if (!controller.signal.aborted) setData(result); },
      (reason: Error) => { if (!controller.signal.aborted) setError(reason.message); },
    );
    return () => controller.abort();
  }, [refresh]);

  function open(item: AdapterSettings) {
    setKind(item.kind);
    setEditing(item);
    setNotice("");
    setError("");
  }

  function updated(result: AdapterSettings) {
    setData((current) => {
      if (!current) return current;
      const others = current.adapters.filter(({ id }) => id !== result.id);
      const adapters = [...others, result].sort((a, b) => a.label.localeCompare(b.label));
      return { ...current, adapters };
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>, item: AdapterSettings) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const read = (name: string) => String(values.get(name) ?? "").trim();
    setBusy(true);
    setError("");
    try {
      const label = read("label");
      const tools = lines(read("tools")).map((line) => {
        const tokens = /^([^:：]+)[:：](.+)$/.exec(line);
        if (!tokens || !tokens[1].trim() || !tokens[2].trim()) {
          throw new Error("工具定义请按每行「工具名：用途」填写。");
        }
        return { name: tokens[1].trim(), description: tokens[2].trim() };
      });
      const result = await saveAdapter({
        id: item.id, version: item.version, label, enabled: values.has("enabled"),
        connection: readConnection(kind, read),
        project: { name: label, description: read("description"), tools, rules: lines(read("rules")) },
        access_token: read("access_token") || (values.has("remove_token") ? null : undefined),
      });
      updated(result);
      setEditing(undefined);
      onChanged();
      if (workflow) setSelectedId(result.id);
      else setNotice(`已保存 ${result.label}。`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  if (data && workflow && selected && !editing) return (
    <AgentEvaluation key={selected.id} {...workflow} agent={selected} admin={data.admin}
      onBack={() => { setSelectedId(""); setError(""); }}
      onEdit={() => open(selected)} onUpdated={updated} />
  );
  const canSave = !localKind(kind) || Boolean(data?.local_runner_ready);
  return (
    <section className={workflow ? "dataset-agent dataset-fields" : "dataset-card dataset-fields"}>
      <div className="settings-bar">
        <h2>智能体</h2>
        {data?.admin && !editing && <button type="button" className="console-secondary settings-create" disabled={busy}
          onClick={() => open(initial)}><ConsoleIcon name="plus" size={16} />添加智能体</button>}
      </div>
      {error && <p role="alert" className="dataset-error">{error} <button className="console-link" type="button" disabled={busy}
        onClick={() => { setError(""); setEditing(undefined); setRefresh((v) => v + 1); }}>刷新</button></p>}
      {(busy || notice) && <p role="status">{busy ? "正在保存…" : notice}</p>}
      {!data && !error && <p>正在加载智能体…</p>}
      {data && !data.adapters.length && !editing && <p>尚未添加智能体。</p>}
      {data?.admin && editing && (
        <form className="dataset-fields" onSubmit={(event) => void submit(event, editing)}>
          <h3>{editing.id ? "编辑智能体" : "添加智能体"}</h3>
          <fieldset disabled={busy} className="dataset-columns">
            <label>名称<input autoFocus required name="label" maxLength={120} defaultValue={editing.label} /></label>
            <label>接入方式<select value={kind} disabled={Boolean(editing.id)}
              onChange={(event) => setKind(event.target.value as AgentConnection["kind"])}>
              {Object.entries(connectionLabels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select></label>
            <ConnectionFields key={kind} kind={kind} saved={editing.connection} />
            {(kind === "http" || kind === "knowledge_base") && data.key_storage_ready && <>
              <label>访问令牌<input name="access_token" type="password" autoComplete="new-password" maxLength={4096}
                required={kind === "knowledge_base" && !editing.has_token}
                placeholder={editing.has_token ? "留空保留已保存的令牌" : kind === "http" ? "可选" : "输入访问令牌"} /></label>
            </>}
            {kind === "http" && editing.has_token && <label><input type="checkbox" name="remove_token" />清除已保存的令牌</label>}
          </fieldset>
          {localKind(kind) && !data.local_runner_ready && <p role="status">请在服务端设置 <code>A2E_LOCAL_AGENT_ROOT</code>，重启后在本机打开网页。</p>}
          {(kind === "http" || kind === "command") && <details className="dataset-case">
            <summary>接入数据格式</summary>
            <p>{kind === "http" ? "接口接收 POST JSON 并返回 JSON。" : "程序从标准输入读取 JSON，从标准输出返回 JSON。"}</p>
            <p>输入 <code>{'{"instruction":"问题","task_id":"用例编号","initial_state":{}}'}</code></p>
            <p>输出 <code>{'{"answer":"回答"}'}</code></p>
          </details>}
          {kind === "knowledge_base" && <p>检索使用访问令牌所属知识库账号的 Embedding 模型。请用同一账号登录并<KnowledgeBaseModelLink />。</p>}
          {kind === "knowledge_base" && !data.key_storage_ready && <p role="status">请在服务端配置 <code>A2E_SECRET</code> 并重启，以保存访问令牌。</p>}
          <fieldset className="dataset-fields" disabled={busy}>
            <label>能力说明<textarea name="description" required maxLength={10000} rows={3}
              defaultValue={editing.project?.description} placeholder="这个智能体能完成哪些任务？" /></label>
            <label>工具定义<textarea name="tools" rows={3}
              defaultValue={editing.project?.tools.map((tool) => `${tool.name}：${tool.description}`).join("\n")}
              placeholder="可选，每行填写「工具名：用途」" /></label>
            <label>规则与参考事实<textarea name="rules" required rows={3} defaultValue={editing.project?.rules.join("\n")}
              placeholder="每行填写一条生成题目和判分时应遵守的规则或事实" /></label>
          </fieldset>
          <div className="settings-bar">
            <label><input type="checkbox" name="enabled" defaultChecked={editing.enabled} disabled={busy} />启用智能体</label>
            <button type="button" className="console-secondary settings-create" disabled={busy}
              onClick={() => { setEditing(undefined); setError(""); }}>取消</button>
            <button type="submit" className="console-primary"
              disabled={busy || !canSave || (kind === "knowledge_base" && !data.key_storage_ready)}>保存智能体</button>
          </div>
        </form>
      )}
      {!editing && data?.adapters.map((item) => <div key={item.id} className="settings-row">
        <div><strong>{item.label}</strong><p>{connectionLabels[item.kind]}</p></div>
        <span className="settings-state" data-tone={item.enabled ? "ready" : "muted"}>{item.enabled ? "已启用" : "已停用"}</span>
        {workflow && <button type="button" className="console-primary" onClick={() => setSelectedId(item.id)}>打开评测</button>}
        {data.admin && <button type="button" className="console-secondary" onClick={() => open(item)}>编辑</button>}
      </div>)}
    </section>
  );
}
