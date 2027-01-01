import { setTimeout as delay } from "node:timers/promises";
import { ApiError } from "../lib/httpError.js";

export async function runGoogleLookups(
  ids: string[],
  rate: number,
  concurrency: number,
  fill: (id: string) => Promise<unknown>
) {
  const controller = new AbortController();
  const nativeFetch = globalThis.fetch;
  const interval = 60_000 / rate;
  let stopped: string | undefined;
  let lastRequest = -Infinity;
  let pauseUntil = 0;
  let next = 0;
  let processed = 0;
  let requests = 0;
  const statuses: Record<number, number> = {};

  function stop(reason: string) {
    if (stopped) return;
    stopped = reason;
    // Requests already sent can still complete and commit their results.
    controller.abort();
  }
  const interrupt = () => stop("Interrupted");
  const sleep = (ms: number) => delay(ms, undefined, { signal: controller.signal });
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", interrupt);
  globalThis.fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.origin !== "https://places.googleapis.com") return nativeFetch(input, init);
    for (;;) {
      if (stopped) throw new Error(stopped);
      const now = performance.now();
      const wait = Math.max(lastRequest + interval, pauseUntil) - now;
      if (wait <= 0) {
        lastRequest = now;
        break;
      }
      await sleep(wait);
    }
    requests++;
    const response = await nativeFetch(input, init);
    statuses[response.status] = (statuses[response.status] ?? 0) + 1;
    if (response.status === 429) {
      const seconds = Number(response.headers.get("retry-after"));
      const backoff = Number.isFinite(seconds) && seconds > 0 ? Math.max(60, seconds) : 60;
      pauseUntil = Math.max(pauseUntil, performance.now() + backoff * 1_000);
    }
    return response;
  };

  async function worker() {
    while (!stopped && next < ids.length) {
      const id = ids[next++]!;
      for (let attempt = 0; !stopped; attempt++) {
        try {
          await fill(id);
          processed++;
          if (processed % 100 === 0) console.log(JSON.stringify({ processed, requests, statuses }));
          break;
        } catch (error) {
          if (stopped) return;
          const status = error instanceof ApiError ? error.status : undefined;
          // A provider could become ineligible after the queue was built.
          if (status === 404) break;
          if (attempt >= 2 || (status !== 429 && status !== 503)) {
            stop(`Lookup stopped after an error${status ? ` (HTTP ${status})` : ""}`);
            return;
          }
          const backoff = status === 429 ? 60_000 : 2_000 * 2 ** attempt;
          await sleep(backoff).catch(() => undefined);
        }
      }
    }
  }

  try {
    await Promise.all(Array.from({ length: concurrency }, worker));
    return { processed, requests, statuses, stopped };
  } finally {
    globalThis.fetch = nativeFetch;
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
  }
}
