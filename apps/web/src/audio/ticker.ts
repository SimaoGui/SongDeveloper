export interface Ticker { start(): void; stop(): void; dispose(): void }

const INTERVAL_MS = 25;

export function createTicker(onTick: () => void): Ticker {
  let fallback: ReturnType<typeof setInterval> | undefined;
  let worker: Worker | null = null;
  try {
    worker = new Worker(new URL("./ticker.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = onTick;
    worker.onerror = () => { worker = null; if (running) start(); };
  } catch { worker = null; }
  let running = false;
  const start = () => {
    running = true;
    if (worker) worker.postMessage(INTERVAL_MS);
    else { clearInterval(fallback); fallback = setInterval(onTick, INTERVAL_MS); }
  };
  return {
    start,
    stop: () => { running = false; worker?.postMessage(0); clearInterval(fallback); },
    dispose: () => { running = false; worker?.terminate(); worker = null; clearInterval(fallback); },
  };
}
