export const WORKSPACE_PAGES = ["tasks", "experiments", "trace", "evaluation", "datasets", "settings"] as const;
export type WorkspacePage = typeof WORKSPACE_PAGES[number];
export type ConsolePage = WorkspacePage | "home";
export const RUN_FILTERS = {
  all: "全部运行",
  failed: "执行失败",
  unscored: "未评分",
  low: "低分",
  "missing-trace": "缺轨迹",
} as const;

export type RunFilter = keyof typeof RUN_FILTERS;
export interface RunTarget {
  exampleId: string;
  repetition: string;
}

export interface RunQuery {
  target: RunTarget | null;
  filter: RunFilter;
  order: "original" | "asc" | "desc";
  threshold: number;
}

export const COMPARISON_FILTERS = {
  all: "全部样本", common: "共有样本", paired: "有效配对", missing: "缺失样本",
  excluded: "未能配对", low: "低分样本", issues: "异常样本",
} as const;

export interface ComparisonQuery {
  ids: string[];
  focus?: string;
  filter: keyof typeof COMPARISON_FILTERS;
  sort: "change" | "id";
  page: number;
}

type NavigationChanges = Partial<RunQuery> & { comparison?: ComparisonQuery; replace?: boolean };

export interface RouteState {
  comparison?: ComparisonQuery;
  page: ConsolePage;
  targetId: string | null;
  runs: RunQuery;
}

export type Navigate = (
  page: ConsolePage,
  id?: string,
  changes?: NavigationChanges,
) => void;

const initialRuns: RunQuery = { target: null, filter: "all", order: "original", threshold: 0.5 };

export const PAGE_LABELS = {
  home: "首页",
  tasks: "评测任务",
  experiments: "实验管理",
  trace: "执行轨迹",
  evaluation: "评估分析",
  datasets: "智能体评测",
  settings: "系统设置",
} satisfies Record<ConsolePage, string>;

export function isWorkspacePage(page: string): page is WorkspacePage {
  return WORKSPACE_PAGES.some((item) => item === page);
}

export function isResultPage(page: ConsolePage | null): page is "trace" | "evaluation" {
  return page === "trace" || page === "evaluation";
}

export function readRoute(url = new URL(window.location.href)): RouteState {
  const params = url.searchParams;
  const view = params.get("view") ?? "";
  const experimentId = params.get("experimentId");
  const page = isWorkspacePage(view) ? view : experimentId ? "trace" : params.has("workspace") ? "tasks" : "home";
  const ids = [...new Set(params.getAll("compare").filter(Boolean))];
  const scope = params.get("scope");
  const index = Number(params.get("offsetPage"));
  const comparison: ComparisonQuery | undefined = ids.length >= 2 ? {
    ids,
    focus: params.get("compareExample") ?? undefined,
    filter: scope && Object.hasOwn(COMPARISON_FILTERS, scope) ? scope as ComparisonQuery["filter"] : "all",
    sort: params.get("orderBy") === "id" ? "id" : "change",
    page: Number.isSafeInteger(index) && index > 0 ? index : 1,
  } : undefined;
  if (!isResultPage(page)) {
    return { page, comparison, targetId: page === "datasets" ? params.get("datasetId") : page === "experiments" ? params.get("jobId") : null, runs: initialRuns };
  }

  const filter = params.get("filter");
  const order = params.get("sort");
  const threshold = params.get("threshold")?.trim();
  // Keep incomplete links explicit so they cannot silently open the first run.
  const target = params.has("exampleId") || params.has("repetition")
    ? { exampleId: params.get("exampleId") ?? "", repetition: params.get("repetition") ?? "" }
    : null;
  return {
    page,
    comparison,
    targetId: experimentId,
    runs: {
      target,
      filter: filter && Object.hasOwn(RUN_FILTERS, filter) ? filter as RunFilter : "all",
      order: order === "asc" || order === "desc" ? order : "original",
      threshold: threshold && Number.isFinite(Number(threshold)) ? Number(threshold) : initialRuns.threshold,
    },
  };
}

export function routeUrl(page: ConsolePage, id?: string, changes?: NavigationChanges): URL {
  const url = new URL(window.location.href);
  const current = readRoute(url);
  const params = url.searchParams;
  for (const key of ["workspace", "jobId", "experimentId", "datasetId", "exampleId", "repetition", "filter", "sort", "threshold", "compare", "scope", "orderBy", "offsetPage", "compareExample"]) {
    params.delete(key);
  }
  const comparison = changes?.comparison ?? (isResultPage(page) && isResultPage(current.page)
    && (!id || current.comparison?.ids.includes(id)) ? current.comparison : undefined);
  if (comparison) {
    for (const selected of comparison.ids) params.append("compare", selected);
    if (comparison.focus) params.set("compareExample", comparison.focus);
    if (comparison.filter !== "all") params.set("scope", comparison.filter);
    if (comparison.sort !== "change") params.set("orderBy", comparison.sort);
    if (comparison.page > 1) params.set("offsetPage", String(comparison.page));
  }
  if (page === "home") params.delete("view");
  else params.set("view", page);
  if (page === "experiments" && id) params.set("jobId", id);
  if (page === "datasets" && id) params.set("datasetId", id);
  if (isResultPage(page)) {
    const sameExperiment = isResultPage(current.page) && (!id || !current.targetId || current.targetId === id);
    const experimentId = id ?? (sameExperiment ? current.targetId : null);
    const runs = { ...(sameExperiment ? current.runs : initialRuns), ...changes };
    if (experimentId) params.set("experimentId", experimentId);
    if (runs.target) {
      params.set("exampleId", runs.target.exampleId);
      params.set("repetition", runs.target.repetition);
    }
    if (runs.filter !== "all") params.set("filter", runs.filter);
    if (runs.order !== "original") params.set("sort", runs.order);
    if (runs.threshold !== initialRuns.threshold) params.set("threshold", String(runs.threshold));
  }
  return url;
}
