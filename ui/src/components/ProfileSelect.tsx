import { useEffect, useState } from "react";
import { listProfiles, purposes, type ProfileChoice, type ProfileList, type Purpose } from "../api/modelProfiles";

export function useProfiles(active = true) {
  const [data, setData] = useState<ProfileList>();
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    setError("");
    setData(undefined);
    listProfiles(controller.signal).then(
      (result) => { if (!controller.signal.aborted) setData(result); },
      (reason: Error) => { if (!controller.signal.aborted) setError(reason.message); },
    );
    return () => controller.abort();
  }, [active, revision]);
  return { data, error, reload: () => setRevision((value) => value + 1) };
}

export function ProfileSelect({ state, purpose, value, onChange, excludeModel, optional }: {
  state: ReturnType<typeof useProfiles>;
  purpose: Purpose;
  value?: ProfileChoice;
  onChange: (choice?: ProfileChoice) => void;
  excludeModel?: string;
  optional?: boolean;
}) {
  const { data, error, reload } = state;
  const profiles = data?.profiles.filter((p) => p.enabled && p.configured && p.allowed && p.purpose === purpose && p.model !== excludeModel);
  const selected = profiles?.find((p) => p.id === value?.id && p.version === value.version);
  return (
    <label>{purposes[purpose]}{excludeModel && "（已排除生成模型）"}
      <select required={!optional} value={selected?.id ?? ""} onChange={(event) => {
        const profile = profiles?.find((p) => p.id === event.target.value);
        onChange(profile && { id: profile.id, version: profile.version });
      }}>
        <option value="">{error ? "加载失败" : !profiles ? "正在加载…" : !profiles.length
          ? data?.can_edit ? "请在系统设置中添加或启用" + purposes[purpose] : "暂无可用配置"
          : value && !selected ? "原配置已失效，请重新选择" : optional ? "按指标需要选择" : "请选择配置"}</option>
        {profiles?.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.model} · v{p.version}</option>)}
      </select>
      {error && <span role="alert">{error} <button type="button" onClick={reload}>重试</button></span>}
    </label>
  );
}
