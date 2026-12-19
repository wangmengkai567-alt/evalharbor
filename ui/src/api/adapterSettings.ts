import { fetchJSON } from "./client";

export interface AdapterSettings {
  id: string;
  version: number;
  label: string;
  enabled: boolean;
  knowledge_base_ids: number[];
}

interface AdapterList {
  admin: boolean;
  key_storage_ready: boolean;
  adapters: AdapterSettings[];
}

const path = "/v1/a2e/adapter-settings";

export function listAdapterSettings(signal: AbortSignal) {
  return fetchJSON<AdapterList>(path, { signal });
}

export function saveAdapter({ id, version, ...settings }: AdapterSettings, accessToken = "") {
  return fetchJSON<AdapterSettings>(id ? path + "/" + encodeURIComponent(id) : path, {
    method: id ? "PUT" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      ...settings, version: id ? version : undefined, access_token: accessToken || undefined,
    }),
  });
}
