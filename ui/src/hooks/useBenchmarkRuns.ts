import { useEffect, useState } from "react";
import {
  getCapabilities,
  isBenchmarkRunActive,
  listBenchmarkRuns,
  listGeneratedAdapters,
  type BenchmarkRun,
  type Capabilities,
  type RunAgentOption,
} from "../api/benchmarkRuns";

export function useBenchmarkRuns() {
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
  const [revision, setRevision] = useState(0);
  const [optionsError, setOptionsError] = useState("");
  const [adapterRevision, setAdapterRevision] = useState(0);
  const [adapters, setAdapters] = useState<RunAgentOption[] | null>(null);
  const [adaptersError, setAdaptersError] = useState("");
  const [runs, setRuns] = useState<BenchmarkRun[]>([]);
  const [runsError, setRunsError] = useState("");
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setCapabilities(null);
    setOptionsError("");
    void getCapabilities(controller.signal)
      .then((value) => { if (!controller.signal.aborted) setCapabilities(value); })
      .catch((error: Error) => { if (!controller.signal.aborted) setOptionsError(error.message); });
    return () => controller.abort();
  }, [revision]);

  useEffect(() => {
    const controller = new AbortController();
    setAdaptersError("");
    void listGeneratedAdapters(controller.signal)
      .then((value) => { if (!controller.signal.aborted) setAdapters(value); })
      .catch((error: Error) => { if (!controller.signal.aborted) setAdaptersError(error.message); });
    return () => controller.abort();
  }, [adapterRevision]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    let previous = "";

    async function load() {
      let interval = 5000;
      try {
        const value = await listBenchmarkRuns(controller.signal);
        if (controller.signal.aborted) return;
        const snapshot = JSON.stringify(value);
        if (snapshot !== previous) {
          previous = snapshot;
          setRuns(value);
        }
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

  return {
    capabilities, options: capabilities?.options ?? null, optionsError,
    adapters, adaptersError, runs, runsError, track,
    refreshCapabilities: () => setRevision((value) => value + 1),
    refreshAdapters: () => {
      setAdapterRevision((value) => value + 1);
      setRevision((value) => value + 1);
    },
  };
}
