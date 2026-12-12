/** Shown the instant a tab is clicked, while the server prepares the page. */
export default function Loading() {
  return (
    <div className="route-loading" role="status" aria-live="polite">
      <div className="sk sk-title" />
      <div className="sk-row"><div className="sk sk-pill" /><div className="sk sk-pill" /><div className="sk sk-pill" /></div>
      <div className="sk sk-block" />
      <div className="sk sk-line" /><div className="sk sk-line" /><div className="sk sk-line short" />
      <span className="sr">Loading</span>
    </div>
  );
}
