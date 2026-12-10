export const WORKSPACE_PAGES = ["tasks", "experiments", "trace", "evaluation", "datasets"] as const;
export type WorkspacePage = typeof WORKSPACE_PAGES[number];
export type ConsolePage = WorkspacePage | "home";
export type Navigate = (page: ConsolePage, experimentId?: string) => void;

export const PAGE_LABELS = {
  home: "首页",
  tasks: "评测任务",
  experiments: "实验管理",
  trace: "执行轨迹",
  evaluation: "评估分析",
  datasets: "测试集管理",
} satisfies Record<ConsolePage, string>;

export function isWorkspacePage(page: string): page is WorkspacePage {
  return WORKSPACE_PAGES.some((item) => item === page);
}

export function isResultPage(page: ConsolePage | null): page is "trace" | "evaluation" {
  return page === "trace" || page === "evaluation";
}

export function readRoute(): { page: ConsolePage; targetId: string | null } {
  const params = new URLSearchParams(window.location.search);
  const view = params.get("view") ?? "";
  const experimentId = params.get("experimentId");
  if (isWorkspacePage(view)) {
    return { page: view, targetId: view === "datasets" ? params.get("datasetId") : isResultPage(view) ? experimentId : null };
  }
  if (experimentId) return { page: "trace", targetId: experimentId };
  return { page: params.has("workspace") ? "tasks" : "home", targetId: null };
}
