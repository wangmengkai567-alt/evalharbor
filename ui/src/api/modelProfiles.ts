import { fetchJSON } from "./client";

export const purposes = {
  generator: "测试集生成模型",
  judge: "裁判模型",
};

export type Purpose = keyof typeof purposes;
export interface ProfileChoice { id: string; version: number }
export interface ProfileSnapshot extends ProfileChoice {
  name: string;
  purpose: Purpose;
  provider: string;
  model: string;
}
export interface ModelProfile extends ProfileSnapshot {
  base_url?: string;
  enabled: boolean;
  configured: boolean;
}
export interface ProfileList {
  admin: boolean;
  adapter_admin: boolean;
  key_storage_ready: boolean;
  profiles: ModelProfile[];
}

const path = "/v1/a2e/model-profiles";

export function listProfiles(signal: AbortSignal) {
  return fetchJSON<ProfileList>(path, { signal });
}

function write<T>(url: string, method: string, body: unknown) {
  return fetchJSON<T>(url, {
    method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
}

export function saveProfile(profile: ModelProfile, apiKey: string) {
  const { id, name, purpose, model, base_url, enabled, version } = profile;
  return write<ModelProfile>(id ? path + "/" + id : path, id ? "PUT" : "POST", {
    name, purpose, model, base_url, enabled, api_key: apiKey || undefined,
    version: id ? version : undefined,
  });
}

export function setProfileStatus({ id, enabled, version }: ModelProfile) {
  return write<ModelProfile>(path + "/" + id, "PATCH", { enabled: !enabled, version });
}

export const checkLabels = {
  ok: "连接正常，用途所需能力已通过检查。",
  authentication_failed: "认证失败，请检查 API Key 与服务权限。",
  unreachable: "服务地址不可达，请检查地址和网络。",
  timeout: "连接超时，请稍后重试。",
  rate_limited: "服务限流，请检查额度或稍后重试。",
  capability_mismatch: "能力不匹配，请核对模型和所需的输出格式。",
};

export function checkProfile(id: string) {
  return write<{ status: keyof typeof checkLabels }>(path + "/" + id + "/check", "POST", {});
}

export function saveAdapter(id: string, label: string, enabled: boolean) {
  return write("/v1/a2e/generated-adapters/" + encodeURIComponent(id), "PUT", { label, enabled });
}
