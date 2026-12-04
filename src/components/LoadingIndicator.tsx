interface LoadingIndicatorProps {
  label?: string;
  /** Fill the parent instead of sitting inline. */
  fill?: boolean;
}

/** Visible busy state so a blank surface is never mistaken for a freeze. */
export function LoadingIndicator({
  label = "Loading…",
  fill = false,
}: LoadingIndicatorProps) {
  return (
    <div
      className={`app-loader ${fill ? "app-loader--fill" : ""}`}
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <span className="app-loader__spinner" aria-hidden="true" />
      <span className="app-loader__label">{label}</span>
    </div>
  );
}
