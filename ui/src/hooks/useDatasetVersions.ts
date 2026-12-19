import { useEffect, useState } from "react";
import { listSavedDatasetVersions, type SavedDatasetVersion } from "../api/generatedDatasets";

export function useDatasetVersions(datasetId: string) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    key: string; versions?: SavedDatasetVersion[]; error?: string;
  }>();
  const key = JSON.stringify([datasetId, attempt]);

  useEffect(() => {
    if (!datasetId) return;
    const controller = new AbortController();
    void listSavedDatasetVersions(datasetId, controller.signal).then(
      (versions) => { if (!controller.signal.aborted) setResult({ key, versions }); },
      (error: Error) => { if (!controller.signal.aborted) setResult({ key, error: error.message }); },
    );
    return () => controller.abort();
  }, [datasetId, key]);

  const current = result?.key === key ? result : undefined;
  return { versions: current?.versions, error: current?.error, retry: () => setAttempt((value) => value + 1) };
}
