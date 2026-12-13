import type { SpanNode } from "../api/types";
import { pretty } from "./format";

const KIND: Record<string, { c: string; label: string }> = {
  MODEL_ACTIVITY: { c: "#7051ac", label: "聚合模型活动" },
  LLM: { c: "#7c5cff", label: "模型调用" },
  PROMPT: { c: "#9b5de5", label: "提示词" },
  CHAIN: { c: "#1f7ae0", label: "执行步骤" },
  AGENT: { c: "#e83e8c", label: "智能体" },
  TOOL: { c: "#c98f00", label: "工具" },
  RETRIEVER: { c: "#0f9fbc", label: "检索" },
  EMBEDDING: { c: "#7b61ff", label: "向量嵌入" },
  RERANKER: { c: "#45a834", label: "重排序" },
  EVALUATOR: { c: "#7b61ff", label: "评分器" },
  GUARDRAIL: { c: "#e63946", label: "安全检查" },
  UNKNOWN: { c: "#7c8794", label: "未知类型" },
};

const MESSAGE_ROLES: Record<string, string> = {
  system: "系统",
  developer: "开发者",
  user: "用户",
  human: "用户",
  assistant: "助手",
  ai: "助手",
  tool: "工具",
  function: "函数",
};

export function messageRoleLabel(role?: string): string {
  return role ? MESSAGE_ROLES[role] ?? role : "消息";
}

export function spanKindLabel(kind: string): string {
  return KIND[kind]?.label ?? kind;
}

export const INDENT = 34;

export function spanId(span: SpanNode, index: number): string {
  return span.span_id || `span-${index}`;
}

export function semanticSpanKind(span: SpanNode): string {
  if (attrValue(span.attributes ?? {}, "a2e.model_activity.aggregate") === true) return "MODEL_ACTIVITY";
  const recordedKind = String(span.span_kind || "UNKNOWN").trim().toUpperCase() || "UNKNOWN";
  if (recordedKind !== "UNKNOWN") return recordedKind;

  const name = String(span.name || "").trim();
  if (/^execute_tool(?:\b|[._])/i.test(name)) return "TOOL";
  if (/^campaign\.trial\./i.test(name)) return "CHAIN";
  if (/^(?:create|invoke)_agent(?:\b|[._])/i.test(name)) return "AGENT";
  if (/^call_llm(?:\b|[._])/i.test(name)) return "LLM";
  return recordedKind;
}

function humanizeIdentifier(value: string): string {
  const words = value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return words ? `${words.charAt(0).toUpperCase()}${words.slice(1)}` : "执行步骤";
}

const CHAIN_NAME_OVERRIDES: Record<string, string> = {
  kickoff: "启动工作流",
  generate_plan: "生成规划",
  check_todos_available: "检查可用任务",
  initialize_reasoning: "初始化推理",
  check_max_iterations: "检查迭代上限",
  call_llm_native_tools: "调用大语言模型",
  execute_native_tool: "执行工具",
  check_native_todo_completion: "检查任务是否完成",
  increment_and_continue: "进入下一轮",
  continue_iteration: "继续迭代",
  aggregate_tool_results: "汇总工具结果",
  call_tool: "调用工具",
  setup_agent: "初始化智能体",
  run_agent_step: "执行智能体步骤",
  parse_agent_output: "解析智能体输出",
};

function chainStepName(value: string): string {
  return CHAIN_NAME_OVERRIDES[value] || humanizeIdentifier(value);
}

export function displaySpanName(span: SpanNode): string {
  if (semanticSpanKind(span) === "MODEL_ACTIVITY") {
    const starts = attrValue(span.attributes ?? {}, "a2e.model_activity.observed_starts");
    return "观测到 " + String(starts) + " 次模型启动";
  }
  const name = String(span.name || "").trim();
  if (!name) return "轨迹节点";

  const flow = name.match(/^Flow_[0-9a-f-]+(?:\.(.+))?$/i);
  if (flow) return flow[1] ? chainStepName(flow[1]) : "智能体工作流";

  const workflowAgent = name.match(/^BaseWorkflowAgent\.(.+)$/i);
  if (workflowAgent) return chainStepName(workflowAgent[1]);
  if (/^FunctionAgent\.run$/i.test(name)) return "运行智能体";
  if (/^campaign\.trial\./i.test(name)) return "评测试验";
  if (/^Task:\s*task_fn$/i.test(name)) return "执行任务";
  if (/^_branch_after_router$/i.test(name)) return "路由结果";
  if (/^router$/i.test(name)) return "请求路由";
  if (/^executor$/i.test(name)) return "执行步骤";
  if (/^turn$/i.test(name)) return "智能体轮次";
  if (/^LangGraph$/i.test(name)) return "图式执行流程";
  if (/^(?:agent\.)?responder$/i.test(name)) return "生成回答";
  if (/^agent\.router$/i.test(name)) return "请求路由";
  if (/^call_llm$/i.test(name)) return "调用大语言模型";

  const tool = name.match(/^execute_tool(?:\s+(.+))?$/i);
  if (tool) return tool[1] ? `执行工具 · ${humanizeIdentifier(tool[1])}` : "执行工具";
  const agent = name.match(/^(create|invoke)_agent(?:\s+(.+))?$/i);
  if (agent) {
    const action = agent[1].toLowerCase() === "create" ? "创建智能体" : "调用智能体";
    return agent[2] ? `${action} · ${humanizeIdentifier(agent[2])}` : action;
  }

  return name;
}

function isInternalSpan(span: SpanNode): boolean {
  const name = String(span.name || "");
  const kind = String(span.span_kind || "").toUpperCase();
  return (
    /^_branch_after_/i.test(name) ||
    /^Task:\s*task_fn$/i.test(name) ||
    (kind === "AGENT" && /^agent\./i.test(name))
  );
}

function nearestVisibleContainer(span: SpanNode, visible: SpanNode[]): string | null {
  const selfId = span.span_id;
  const s0 = +new Date(span.start_time);
  const s1 = +new Date(span.end_time);
  let best: string | null = null;
  let bestDur = Infinity;
  visible.forEach((candidate, i) => {
    const id = spanId(candidate, i);
    if (id === selfId) return;
    const c0 = +new Date(candidate.start_time);
    const c1 = +new Date(candidate.end_time);
    if (c0 <= s0 && c1 >= s1) {
      const dur = c1 - c0;
      if (dur < bestDur) {
        best = id;
        bestDur = dur;
      }
    }
  });
  return best;
}

export function normalizeVisibleSpans(
  spans: SpanNode[],
  { filterInternal = true }: { filterInternal?: boolean } = {},
): SpanNode[] {
  const original = new Map<string, SpanNode>();
  spans.forEach((s, i) => original.set(spanId(s, i), s));
  const visible = filterInternal ? spans.filter((s) => !isInternalSpan(s)) : spans;
  const visibleIds = new Set(visible.map((s, i) => spanId(s, i)));
  return visible.map((s) => {
    let parent = s.parent_id ?? null;
    while (parent && !visibleIds.has(parent)) {
      parent = original.get(parent)?.parent_id ?? null;
    }
    if (!parent && s.parent_id) {
      parent = nearestVisibleContainer(s, visible);
    }
    if (parent === s.parent_id) return s;
    return { ...s, parent_id: parent };
  });
}

function childTime(parent: SpanNode, index: number, total: number): { start_time: string; end_time: string } {
  const start = +new Date(parent.start_time);
  const end = +new Date(parent.end_time);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return { start_time: parent.start_time, end_time: parent.end_time };
  }
  const step = Math.max(1, Math.floor((end - start) / Math.max(1, total)));
  const s = start + step * index;
  const e = Math.min(end, s + Math.max(1, Math.floor(step * 0.7)));
  return { start_time: new Date(s).toISOString(), end_time: new Date(e).toISOString() };
}

interface TraceMessage {
  role?: string;
  content?: unknown;
  tool_calls?: unknown;
  tool_call_id?: unknown;
  name?: string;
  raw?: unknown;
}

function messageText(message: TraceMessage): string {
  if (typeof message.content === "string") return message.content;
  if (message.content != null) return pretty(message.content);
  if (message.tool_calls != null) return pretty(message.tool_calls);
  return pretty(message.raw ?? message);
}

function toolIntentFromAssistant(content: string): { name: string; command: string } | null {
  const match = content.match(/(?:^|\n)(bash|str_replace_editor)\s*\n(?:\1\s*\n)?([\s\S]+)$/i);
  if (!match) return null;
  return { name: match[1], command: match[2].trim() };
}

export function expandTraceConversationSpans(spans: SpanNode[]): SpanNode[] {
  const hasToolSpans = spans.some((s) => semanticSpanKind(s) === "TOOL");
  const expanded: SpanNode[] = [...spans];
  const seenSyntheticIds = new Set(expanded.map((s, i) => spanId(s, i)));
  for (const span of spans) {
    const kind = semanticSpanKind(span);
    const attrs = span.attributes ?? {};
    if (kind !== "LLM") continue;
    const parent = span.span_id;
    const inputMessages = collectMessages(attrs, "llm.input_messages");
    const outputMessages = collectMessages(attrs, "llm.output_messages");
    const syntheticCount = (inputMessages.length ? 1 : 0) + outputMessages.length;
    if (inputMessages.length) {
      const inputId = `${parent}:input-messages`;
      if (!seenSyntheticIds.has(inputId)) {
        seenSyntheticIds.add(inputId);
        expanded.push({
          span_id: inputId,
          parent_id: parent,
          name: `模型输入 · ${inputMessages.length} 条消息`,
          span_kind: "PROMPT",
          ...childTime(span, 1, syntheticCount + 2),
          attributes: { "llm.input_messages": inputMessages },
          synthetic: true,
        });
      }
    }
    outputMessages.forEach((message, index) => {
      const role = message.role || "message";
      const text = messageText(message);
      const timeIndex = index + (inputMessages.length ? 2 : 1);
      const time = childTime(span, timeIndex, syntheticCount + 2);
      const messageId = `${parent}:output-message:${index}`;
      if (seenSyntheticIds.has(messageId)) return;
      seenSyntheticIds.add(messageId);
      expanded.push({
        span_id: messageId,
        parent_id: parent,
        name: `模型输出 · ${messageRoleLabel(message.role)}`,
        span_kind: "LLM",
        ...time,
        attributes: { output: text, role },
        synthetic: true,
      });
      if (!hasToolSpans) {
        const toolIntent = toolIntentFromAssistant(text);
        if (toolIntent) {
          const toolTime = childTime(span, timeIndex + 1, syntheticCount + 2);
          const toolId = `${parent}:tool-intent:${index}`;
          if (seenSyntheticIds.has(toolId)) return;
          seenSyntheticIds.add(toolId);
          expanded.push({
            span_id: toolId,
            parent_id: messageId,
            name: `工具调用意图 · ${toolIntent.name}`,
            span_kind: "TOOL",
            ...toolTime,
            attributes: { input: toolIntent.command },
            synthetic: true,
          });
        }
      }
    });
  }
  return expanded;
}

export const expandCompactTraceSpans = expandTraceConversationSpans;

export function fmtMs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} 毫秒`;
  return `${(ms / 1000).toFixed(2)} 秒`;
}

export function kindColor(kind?: string): string {
  const k = (kind || "UNKNOWN").toUpperCase();
  return (KIND[k] ?? KIND.UNKNOWN).c;
}

export function kindSummary(spans: SpanNode[]): string {
  const counts: Record<string, number> = {};
  spans.forEach((s) => {
    const k = semanticSpanKind(s);
    counts[k] = (counts[k] || 0) + 1;
  });
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([k, n]) => `${spanKindLabel(k)} ${n} 条`)
    .join(" · ");
}

export function attrValue(attrs: Record<string, unknown>, path: string): unknown {
  if (attrs[path] != null) return attrs[path];
  const parts = path.split(".");
  let cur: unknown = attrs;
  for (const part of parts) {
    if (!cur || typeof cur !== "object") return null;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

export function collectMessages(
  attrs: Record<string, unknown>,
  prefix: string,
): TraceMessage[] {
  const nested = attrValue(attrs, prefix);
  if (Array.isArray(nested)) {
    return nested.map((m: Record<string, unknown>) => ({
      role: (m?.message as { role?: string })?.role ?? (m?.role as string),
      content: (m?.message as { content?: unknown })?.content ?? m?.content,
      tool_calls: (m?.message as { tool_calls?: unknown })?.tool_calls ?? m?.tool_calls,
      tool_call_id: (m?.message as { tool_call_id?: unknown })?.tool_call_id ?? m?.tool_call_id,
      name: (m?.message as { name?: string })?.name ?? (m?.name as string),
      raw: m,
    }));
  }
  if (Array.isArray(attrs[prefix])) {
    return (attrs[prefix] as Record<string, unknown>[]).map((m) => ({
      role: (m?.message as { role?: string })?.role ?? (m?.role as string),
      content: (m?.message as { content?: unknown })?.content ?? m?.content,
      tool_calls: (m?.message as { tool_calls?: unknown })?.tool_calls ?? m?.tool_calls,
      tool_call_id: (m?.message as { tool_call_id?: unknown })?.tool_call_id ?? m?.tool_call_id,
      name: (m?.message as { name?: string })?.name ?? (m?.name as string),
      raw: m,
    }));
  }
  const out: (TraceMessage | undefined)[] = [];
  Object.keys(attrs).forEach((key) => {
    const m = key.match(
      new RegExp(`^${prefix.replace(".", "\\.")}\\.(\\d+)\\.message\\.(role|content|tool_calls|tool_call_id|name)$`),
    );
    if (!m) return;
    const idx = +m[1];
    out[idx] ||= {};
    if (m[2] === "role") out[idx]!.role = String(attrs[key]);
    else if (m[2] === "content") out[idx]!.content = attrs[key];
    else if (m[2] === "tool_calls") out[idx]!.tool_calls = attrs[key];
    else if (m[2] === "tool_call_id") out[idx]!.tool_call_id = attrs[key];
    else out[idx]!.name = String(attrs[key]);
  });
  return out.filter(Boolean) as TraceMessage[];
}

export function tokenTotal(attrs: Record<string, unknown> = {}): number | null {
  const total = attrValue(attrs, "llm.token_count.total");
  if (typeof total === "number") return total;
  const prompt = (attrValue(attrs, "llm.token_count.prompt") as number) || 0;
  const completion = (attrValue(attrs, "llm.token_count.completion") as number) || 0;
  return prompt || completion ? prompt + completion : null;
}

export function trunc(s: string, n = 1600): string {
  return s.length > n ? `${s.slice(0, n)}…（已截断）` : s;
}

export interface TreeNode {
  span: SpanNode;
  children: TreeNode[];
  rangeStart: number;
  rangeEnd: number;
}

export function buildTree(spans: SpanNode[]): { roots: TreeNode[]; t0: number; total: number } {
  const byId = new Map<string, TreeNode>();
  spans.forEach((s, i) => {
    const start = toTime(s.start_time);
    const end = Math.max(start, toTime(s.end_time));
    byId.set(spanId(s, i), { span: s, children: [], rangeStart: start, rangeEnd: end });
  });
  const roots: TreeNode[] = [];
  spans.forEach((s, i) => {
    const node = byId.get(spanId(s, i))!;
    const parent = s.parent_id ? byId.get(s.parent_id) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  });
  const start = (n: TreeNode) => +new Date(n.span.start_time);
  const sortRec = (n: TreeNode) => {
    n.children.sort((a, b) => start(a) - start(b));
    n.children.forEach(sortRec);
  };
  roots.sort((a, b) => start(a) - start(b));
  roots.forEach(sortRec);

  const rangeRec = (n: TreeNode): { start: number; end: number } => {
    let rangeStart = n.rangeStart;
    let rangeEnd = n.rangeEnd;
    for (const child of n.children) {
      const childRange = rangeRec(child);
      rangeStart = Math.min(rangeStart, childRange.start);
      rangeEnd = Math.max(rangeEnd, childRange.end);
    }
    n.rangeStart = rangeStart;
    n.rangeEnd = Math.max(rangeStart, rangeEnd);
    return { start: n.rangeStart, end: n.rangeEnd };
  };
  roots.forEach(rangeRec);

  const t0 = Math.min(...roots.map((n) => n.rangeStart));
  const t1 = Math.max(...roots.map((n) => n.rangeEnd));
  return { roots, t0, total: Math.max(1, t1 - t0) };
}

export function isTraceRootNode(node: TreeNode): boolean {
  return /^LangGraph$/i.test(String(node.span.name || ""));
}

export function toTime(value: string): number {
  const parsed = +new Date(value);
  return Number.isFinite(parsed) ? parsed : 0;
}
