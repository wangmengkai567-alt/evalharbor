import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { SpanNode } from "../api/types";
import { clearSpotlight, trackSpotlight } from "../utils/spotlight";
import { fmtMs, prettyReadable } from "../utils/format";
import {
  attrValue,
  buildTree,
  collectMessages,
  displaySpanName,
  expandTraceConversationSpans,
  isTraceRootNode,
  kindColor,
  kindSummary,
  messageRoleLabel,
  normalizeVisibleSpans,
  semanticSpanKind,
  spanId,
  spanKindLabel,
  tokenTotal,
  toTime,
  trunc,
  type TreeNode,
} from "../utils/spanTree";

function SpanDetail({ span }: { span: SpanNode }) {
  const a = span.attributes ?? {};
  const kind = semanticSpanKind(span).toLowerCase();
  const inMsgs = collectMessages(a, "llm.input_messages");
  const outMsgs = collectMessages(a, "llm.output_messages");
  const inp = attrValue(a, "input.value") ?? attrValue(a, "input");
  const outp = attrValue(a, "output.value") ?? attrValue(a, "output");
  const showsInputMessages = (kind === "llm" || kind === "prompt") && inMsgs.length > 0;
  const showsOutputMessages = kind === "llm" && outMsgs.length > 0;

  return (
    <div>
      {kind === "model_activity" && (
        <div className="detail-sec">
          <p className="card-label">{displaySpanName(span)}</p>
          <p>活动区间 · 首次启动至收到最终结果 · {fmtMs(Number(attrValue(a, "a2e.model_activity.duration_ms")))}</p>
          <p>Token 总量 · {String(attrValue(a, "a2e.model_activity.total_tokens") ?? "未知")}</p>
          <p>Token 来源 · {attrValue(a, "a2e.model_activity.token_source") === "usage.actual_total_tokens"
            ? "SSE 最终结果 usage.actual_total_tokens" : "服务未提供"}</p>
          <p className="muted">单次调用耗时未知。Token 总量只在运行级计入一次。</p>
        </div>
      )}
      {showsInputMessages ? (
        <div className="detail-sec">
          <p className="card-label">输入消息</p>
          {inMsgs.map((m, i) => (
            <div key={i} className="msg">
              <div className="msg-role">{messageRoleLabel(m.role)}</div>
              <div className="msg-content">{trunc(prettyReadable(m.content ?? m))}</div>
            </div>
          ))}
        </div>
      ) : null}
      {showsOutputMessages ? (
        <div className="detail-sec">
          <p className="card-label">输出消息</p>
          {outMsgs.map((m, i) => (
            <div key={i} className="msg">
              <div className="msg-role">{messageRoleLabel(m.role)}</div>
              <div className="msg-content">{trunc(prettyReadable(m.content ?? m))}</div>
            </div>
          ))}
        </div>
      ) : null}
      {!(showsInputMessages || showsOutputMessages) ? (
        <>
          {inp != null ? (
            <div className="detail-sec">
              <p className="card-label">输入</p>
              <pre className="json">{trunc(prettyReadable(inp))}</pre>
            </div>
          ) : null}
          {outp != null ? (
            <div className="detail-sec">
              <p className="card-label">输出</p>
              <pre className="json">{trunc(prettyReadable(outp))}</pre>
            </div>
          ) : null}
        </>
      ) : null}
      <div className="detail-sec">
        <details className="raw">
          <summary>全部属性</summary>
          <pre className="json">{prettyReadable(a)}</pre>
        </details>
      </div>
    </div>
  );
}

function TraceNodeRow({
  node,
  t0,
  total,
  open,
  onToggle,
  kidsCollapsed,
  onToggleKids,
  reveal,
}: {
  node: TreeNode;
  t0: number;
  total: number;
  open: boolean;
  onToggle: () => void;
  kidsCollapsed: boolean;
  onToggleKids: () => void;
  reveal?: TraceReveal;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (reveal?.target !== node) return;
    const frame = requestAnimationFrame(() => {
      trigger.current?.focus({ preventScroll: true });
      trigger.current?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [node, reveal]);
  const s = node.span;
  const durMs = Math.max(0, node.rangeEnd - node.rangeStart);
  const offPct = ((node.rangeStart - t0) / total) * 100;
  const widPct = Math.max(1.5, (durMs / total) * 100);
  const kind = semanticSpanKind(s);
  const color = kindColor(kind);
  const isErr = String(s.status_code).toUpperCase() === "ERROR";
  const hasKids = node.children.length > 0;
  const tokens = kind === "MODEL_ACTIVITY" ? null : tokenTotal(s.attributes ?? {});

  return (
    <>
      <div className={`trace-node${open ? " sel" : ""}`} data-error={isErr || undefined}
        style={{ ["--kind-color" as string]: color }}>
        <button ref={trigger} type="button" className="trace-node-toggle" aria-expanded={open} onClick={onToggle}
          aria-label={`${spanKindLabel(kind)} · ${displaySpanName(s)} · ${fmtMs(durMs)}${isErr ? " · 出错" : ""}`} />
        <div className="trace-node-rail">
          <span className="trace-node-dot" />
        </div>
        <div className="trace-node-body">
          <div className="trace-node-top">
            <span className="trace-kind">{spanKindLabel(kind)}</span>
            <span className="trace-node-name">{displaySpanName(s)}</span>
          </div>
        </div>
        <div className="trace-node-time">
          <div className="trace-time-meta">
            <span className="trace-node-meta">
              {kind === "MODEL_ACTIVITY" ? "活动区间 " : ""}{fmtMs(durMs)}
              {tokens ? ` · ${tokens} 个词元` : ""}
            </span>
            {isErr ? <span className="trace-status err">出错</span> : null}
            {!isErr && String(s.status_code).toUpperCase() === "OK" ? (
              <span className="trace-status ok">成功</span>
            ) : null}
          </div>
          <div className="trace-mini-track">
            <div className="bar" style={{ left: `${offPct}%`, width: `${widPct}%`, background: color }} />
          </div>
        </div>
        <button
          type="button"
          className={`trace-twist${hasKids ? "" : " hidden"}${kidsCollapsed ? " collapsed" : ""}`}
          aria-label={kidsCollapsed ? "展开子节点" : "收起子节点"}
          aria-expanded={hasKids ? !kidsCollapsed : undefined}
          onClick={onToggleKids}
        >
          ▾
        </button>
      </div>
      {open ? (
        <div className="node-detail">
          <SpanDetail span={s} />
        </div>
      ) : null}
    </>
  );
}

interface TraceReveal {
  target: TreeNode;
  ancestors: Set<TreeNode>;
}

function traceErrorPath(nodes: TreeNode[]): TreeNode[] | undefined {
  for (const node of nodes) {
    const childPath = traceErrorPath(node.children);
    if (childPath) return [node, ...childPath];
    if (!node.span.synthetic && String(node.span.status_code).toUpperCase() === "ERROR") return [node];
  }
}

function TreeItem({
  node,
  level,
  index,
  t0,
  total,
  isLast,
  reveal,
}: {
  node: TreeNode;
  level: number;
  index: number;
  t0: number;
  total: number;
  isLast: boolean;
  reveal?: TraceReveal;
}) {
  const [open, setOpen] = useState(false);
  const [kidsCollapsed, setKidsCollapsed] = useState(false);
  const hasKids = node.children.length > 0;
  useLayoutEffect(() => {
    if (reveal?.ancestors.has(node)) setKidsCollapsed(false);
    if (reveal?.target === node) setOpen(true);
  }, [node, reveal]);

  return (
    <li
      className={`trace-flow-item ${level ? "child" : "root"} ${isTraceRootNode(node) ? "flow-root" : ""} ${isLast ? "last" : ""}`}
      style={{ ["--level" as string]: level, ["--i" as string]: index }}
    >
      {level > 0 ? (
        <>
          <span className="trace-edge" />
          {!isLast ? (
            <span className="trace-edge-cont" />
          ) : null}
        </>
      ) : null}
      <TraceNodeRow
        node={node}
        reveal={reveal}
        t0={t0}
        total={total}
        open={open}
        onToggle={() => setOpen(!open)}
        kidsCollapsed={kidsCollapsed}
        onToggleKids={() => setKidsCollapsed(!kidsCollapsed)}
      />
      {hasKids ? (
        <ul className={`node-kids trace-flow-kids${kidsCollapsed ? " collapsed" : ""}`}>
          {node.children.map((c, i) => (
            <TreeItem
              key={spanId(c.span, i)}
              node={c}
              level={level + 1}
              index={i}
              t0={t0}
              total={total}
              isLast={i === node.children.length - 1}
              reveal={reveal}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function GlobalTraceAxis({ spans, t0, total }: { spans: SpanNode[]; t0: number; total: number }) {
  const timed = spans
    .map((span, i) => {
      const start = toTime(span.start_time);
      const end = Math.max(start, toTime(span.end_time));
      return { span, id: spanId(span, i), start, end };
    })
    .filter((item) => item.end >= item.start && item.end - t0 >= 0)
    .sort((a, b) => a.start - b.start);

  const timePercent = (time: number) => Math.max(0, Math.min(100, (time - t0) / total * 100));

  return (
    <div className="trace-global-axis" aria-label="完整执行时间轴">
      <div className="trace-global-meta">
        <span>0 毫秒</span>
        <span>{fmtMs(total)}</span>
      </div>
      <div className="trace-global-track">
        {timed.map((item) => {
          const kind = semanticSpanKind(item.span);
          const left = timePercent(item.start);
          const right = timePercent(item.end);
          const width = Math.max(0.35, right - left);
          return (
            <span
              key={item.id}
              className="trace-global-seg"
              title={`${spanKindLabel(kind)} · ${displaySpanName(item.span)} · ${fmtMs(item.end - item.start)}`}
              style={{
                left: `${left}%`,
                width: `${width}%`,
                ["--segment-color" as string]: kindColor(kind),
              }}
            />
          );
        })}
        {timed.filter(({ span }) => String(span.status_code).toUpperCase() === "ERROR").map(({ span, id, end }) =>
          <span key={id} className="trace-global-error" title={displaySpanName(span) + " · 出错"} style={{ left: timePercent(end) + "%" }} />)}
      </div>
    </div>
  );
}

export function SpanTree({ spans }: { spans: SpanNode[] }) {
  const { realVisible, roots, t0, total, syntheticCount, errors, errorPath } = useMemo(() => {
    const realVisible = normalizeVisibleSpans(spans, { filterInternal: false });
    const visible = normalizeVisibleSpans(expandTraceConversationSpans(spans), { filterInternal: false });
    const tree = buildTree(visible);
    return {
      ...tree,
      realVisible,
      syntheticCount: Math.max(0, visible.length - realVisible.length),
      errors: realVisible.filter((span) => String(span.status_code).toUpperCase() === "ERROR").length,
      errorPath: traceErrorPath(tree.roots),
    };
  }, [spans]);
  const [reveal, setReveal] = useState<TraceReveal>();
  return (
    <div className="trace-flow">
      <div className="trace-overview console-ink-surface console-spotlight"
        onPointerMove={trackSpotlight} onPointerLeave={clearSpotlight}>
        <div className="trace-flow-head">
          <div>
            <h3 className="trace-flow-title">智能体执行过程</h3>
            <p className="trace-flow-sub">
              {realVisible.length} 个轨迹节点{syntheticCount ? ` · ${syntheticCount} 个消息节点` : ""} · {kindSummary(realVisible)}
            </p>
          </div>
          {errorPath && <button type="button" className="trace-error-jump"
            onClick={() => setReveal({ target: errorPath[errorPath.length - 1], ancestors: new Set(errorPath.slice(0, -1)) })}>
            定位异常 · {errors} 个节点
          </button>}
        </div>
        <GlobalTraceAxis spans={realVisible} t0={t0} total={total} />
      </div>
      <ul className="trace-flow-list">
        {roots.map((n, i) => (
          <TreeItem
            key={spanId(n.span, i)}
            node={n}
            level={0}
            index={i}
            t0={t0}
            total={total}
            isLast={i === roots.length - 1}
            reveal={reveal}
          />
        ))}
      </ul>
    </div>
  );
}
