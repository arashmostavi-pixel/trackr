/**
 * Runs heavy browser work (starting a map, drawing a chart) one piece per idle moment,
 * after the page has painted, so it never holds up a frame while something is animating.
 * Pieces run in the order they were queued; each gets its own task.
 */
const queue: (() => void)[] = [];
let scheduled = false;

const idle = (fn: () => void) => {
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(fn, { timeout: 500 });
  else setTimeout(fn, 16); // Safari before 26 has no idle callback
};

function drain() {
  scheduled = false;
  const job = queue.shift();
  job?.();
  if (queue.length) schedule();
}

function schedule() {
  if (scheduled) return;
  scheduled = true;
  // Wait for the next paint first, then for the browser to be idle.
  requestAnimationFrame(() => idle(drain));
}

/** Queues `fn`; returns a function that cancels it if it has not run yet. */
export function whenIdle(fn: () => void): () => void {
  queue.push(fn);
  schedule();
  return () => {
    const i = queue.indexOf(fn);
    if (i >= 0) queue.splice(i, 1);
  };
}
