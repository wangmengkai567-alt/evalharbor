import { useEffect, useMemo, useState } from "react";
import { getExperimentContext, getExperimentJson } from "../api/experiments";
import type { ExperimentContext, ExperimentRecord, ExperimentSummary } from "../api/types";
import { dbTestedAgentModelNamesForSelection } from "../utils/dbIdentity";
import { experimentRunCount } from "../utils/eval";
import { applyModelPricing } from "../utils/pricing";

interface Result {
  records: ExperimentRecord[];
  context: ExperimentContext;
}

export function useExperimentResult(exp: ExperimentSummary | null) {
  const [loaded, setLoaded] = useState<{ key: string; result?: Result; error?: string }>();
  const [attempt, setAttempt] = useState(0);
  const count = exp ? experimentRunCount(exp) : 0;
  const key = exp && count ? JSON.stringify([exp.id, exp.result_summary.revision, count, attempt]) : null;

  useEffect(() => {
    if (!key || !exp) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load(experiment: ExperimentSummary, requestKey: string) {
      try {
        const records = await getExperimentJson(experiment.id, signal);
        signal.throwIfAborted();
        const context = await getExperimentContext(experiment, records, signal);
        if (!signal.aborted) setLoaded({ key: requestKey, result: { records, context } });
      } catch (error) {
        if (!signal.aborted) setLoaded({
          key: requestKey,
          error: `加载实验结果失败。${error instanceof Error ? error.message : String(error)}`,
        });
      }
    }
    void load(exp, key);
    return () => controller.abort();
    // Other experiments can change during polling. Only reload this result on revision change.
  }, [key]);

  const current = loaded?.key === key ? loaded : undefined;
  const result = current?.result;
  const context = result?.context ?? null;
  const models = useMemo(
    () => dbTestedAgentModelNamesForSelection(exp, context, result?.records ?? []),
    [exp, context, result],
  );
  const model = models[0];
  const records = useMemo(() => applyModelPricing(result?.records ?? [], model), [result, model]);
  return {
    records, context, count, models, ready: Boolean(result), error: current?.error,
    retry: () => setAttempt((value) => value + 1),
  };
}
