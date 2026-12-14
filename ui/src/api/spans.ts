import { fetchJSON } from "./client";
import type { SpanNode } from "./types";

interface ApiSpan {
  id?: string;
  span_id?: string;
  name?: string;
  context?: { trace_id?: string; span_id?: string };
  span_kind?: string;
  parent_id?: string | null;
  parent_span_id?: string | null;
  start_time?: string;
  end_time?: string;
  attributes?: Record<string, unknown>;
  events?: unknown[];
  status_code?: string;
  status_message?: string;
}

function normalizeSpan(raw: ApiSpan): SpanNode {
  return {
    span_id: raw.context?.span_id ?? raw.span_id ?? raw.id ?? "",
    trace_id: raw.context?.trace_id,
    parent_id: raw.parent_id ?? raw.parent_span_id ?? null,
    name: raw.name ?? "",
    span_kind: raw.span_kind,
    start_time: raw.start_time ?? "",
    end_time: raw.end_time ?? "",
    attributes: raw.attributes,
    events: raw.events,
    status_code: raw.status_code,
    status_message: raw.status_message,
  };
}

export async function getTraceSpans(project: string, traceId: string, signal?: AbortSignal): Promise<SpanNode[]> {
  const p = encodeURIComponent(project);
  const spans: ApiSpan[] = [];
  let cursor: string | null | undefined = null;
  do {
    const params = new URLSearchParams({ trace_id: traceId, limit: "1000" });
    if (cursor) params.set("cursor", cursor);
    const data = await fetchJSON<{ data?: ApiSpan[]; next_cursor?: string | null }>(
      `/v1/projects/${p}/spans?${params.toString()}`,
      { signal },
    );
    spans.push(...(data.data ?? []));
    cursor = data.next_cursor;
  } while (cursor);
  return spans
    .map(normalizeSpan)
    .filter((span) => span.span_id)
    .sort((a, b) => +new Date(a.start_time) - +new Date(b.start_time));
}
