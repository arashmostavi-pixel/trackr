/**
 * Background work run by the web server itself (rent reminders, RO e-Factura sync), so no
 * separate scheduler is needed. The timers live in instrumentation-node.ts, loaded only in the
 * Node.js runtime.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startTimers } = await import("./instrumentation-node");
    await startTimers();
  }
}
