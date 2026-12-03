import { useEffect, useState } from "react";
import {
  getBenchmarkRunOptions,
  isBenchmarkRunActive,
  listBenchmarkRuns,
  type BenchmarkRun,
  type BenchmarkRunOptions,
} from "../api/benchmarkRuns";

export function useBenchmarkRuns() {
  const [options, setOptions] = useState<BenchmarkRunOptions>({});
  const [optionsError, setOptionsError] = useState("");
  const [runs, setRuns] = useState<BenchmarkRun[]>([]);
  const [runsError, setRunsError] = useState("");
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void getBenchmarkRunOptions(controller.signal)
      .then((value) => { if (!controller.signal.aborted) setOptions(value); })
      .catch((error: Error) => { if (!controller.signal.aborted) setOptionsError(error.message); });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;

    async function load() {
      let interval = 5000;
      try {
        const value = await listBenchmarkRuns(controller.signal);
        if (controller.signal.aborted) return;
        setRuns(value);
        setRunsError("");
        if (value.some(isBenchmarkRunActive)) interval = 1500;
      } catch (error) {
        if (!controller.signal.aborted) {
          setRunsError(error instanceof Error ? error.message : String(error));
        }
      } finally {
        if (!controller.signal.aborted) timer = window.setTimeout(() => void load(), interval);
      }
    }

    void load();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [refresh]);

  function track(run: BenchmarkRun) {
    setRuns((current) => [run, ...current.filter((other) => other.id !== run.id)]);
    setRefresh((value) => value + 1);
  }

  return { options, optionsError, runs, runsError, track };
}
