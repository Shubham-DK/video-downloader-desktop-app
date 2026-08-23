import { useCallback, useEffect, useRef } from "react";

// `window.api.onJobUpdate` is a single global push channel keyed by jobId —
// only one listener should ever be attached. This hook owns that
// subscription and fans each incoming patch out to whichever card
// registered for that jobId, mirroring the `jobHandlers` map in
// the pre-React download page. Instantiate it exactly once (in
// DownloadPage) and hand `registerJob`/`unregisterJob` down to the cards.
export function useJobRegistry() {
  const handlers = useRef(new Map());

  useEffect(() => {
    const unsubscribe = window.api.onJobUpdate((data) => {
      const { jobId, ...patch } = data;
      const handler = handlers.current.get(jobId);
      if (handler) handler(patch);
    });
    return unsubscribe;
  }, []);

  const registerJob = useCallback((jobId, handler) => {
    handlers.current.set(jobId, handler);
  }, []);

  const unregisterJob = useCallback((jobId) => {
    handlers.current.delete(jobId);
  }, []);

  return { registerJob, unregisterJob };
}

// Starts a download/convert job and streams its progress back through
// `callbacks`. Mirrors the legacy startJob()/handleJobPatch() pair: `callFn`
// is `window.api.startDownload` or `window.api.startConvert`, `payload` is
// the fixed request body (retries reuse the exact same payload, they don't
// re-read live input values). Callers keep their own retry closure.
export async function runJob({ callFn, payload, registerJob, unregisterJob, onStatus, callbacks }) {
  const { onError, onProgress, onDone, onStarted } = callbacks;

  let result;
  try {
    result = await callFn(payload);
  } catch (e) {
    onError?.("Something went wrong starting the job.");
    return;
  }
  if (result.error) {
    onError?.(result.error);
    return;
  }

  const jobId = result.job_id;
  // Handed back so the card can cancel this job if the user dismisses it.
  onStarted?.(jobId);
  registerJob(jobId, (patch) => {
    if (patch.status === "done") {
      unregisterJob(jobId);
      onStatus?.(`Saved ${patch.filename}`, "ok");
      onDone?.(patch);
    } else if (patch.status === "error") {
      unregisterJob(jobId);
      onStatus?.(patch.error || "Job failed.", "error");
      onError?.(patch.error || "Something failed.");
    } else {
      const percent = patch.percent != null ? patch.percent : 0;
      const label = patch.label || "Working…";
      onStatus?.(label, "busy");
      onProgress?.(percent, label);
    }
  });
}
