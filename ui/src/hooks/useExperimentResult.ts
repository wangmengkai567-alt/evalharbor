import { useEffect, useMemo, useState } from "react";
import { getExperimentJson } from "../api/experiments";
import type { ExperimentRecord, ExperimentSummary } from "../api/types";
import { dbTestedAgentModelNamesForSelection } from "../utils/dbIdentity";
import { experimentRunCount } from "../utils/eval";
import { applyModelPricing } from "../utils/pricing";

export function useExperimentResult(exp: ExperimentSummary | null) {
  const [loaded, setLoaded] = useState<{ key: string; records?: ExperimentRecord[]; error?: string }>();
  const [attempt, setAttempt] = useState(0);
  const count = exp ? experimentRunCount(exp) : 0;
  const id = count ? exp?.id : undefined;
  const key = id && JSON.stringify([id, exp?.result_summary.revision, count, attempt]);

  useEffect(() => {
    if (!id || !key) return;
    const controller = new AbortController();
    const { signal } = controller;
    getExperimentJson(id, signal).then(
      (records) => { if (!signal.aborted) setLoaded({ key, records }); },
      (error) => {
        if (!signal.aborted) setLoaded({
          key, error: `加载实验结果失败。${error instanceof Error ? error.message : String(error)}`,
        });
      },
    );
    return () => controller.abort();
  }, [id, key]);

  const current = loaded?.key === key ? loaded : undefined;
  const raw = current?.records;
  const models = useMemo(() => dbTestedAgentModelNamesForSelection(exp, raw ?? []), [exp, raw]);
  const model = models[0];
  const records = useMemo(() => applyModelPricing(raw ?? [], model), [raw, model]);
  return {
    records, count, models, ready: Boolean(raw), error: current?.error,
    retry: () => setAttempt((value) => value + 1),
  };
}
