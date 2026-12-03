import { useEffect, useState } from "react";
import { getDiagnostics } from "../lib/bridge";

interface ErrorScreenProps {
  error: Error | null;
}

export function ErrorScreen({ error }: ErrorScreenProps) {
  const [diagnostics, setDiagnostics] = useState<string>("Loading local diagnostics…");
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");

  useEffect(() => {
    void getDiagnostics().then(setDiagnostics);
  }, []);

  const copyDiagnostics = async () => {
    const text = [
      "RMD error report",
      error ? `${error.message}\n${error.stack ?? ""}` : "No error details captured.",
      "--- local error log ---",
      diagnostics,
    ].join("\n");

    try {
      await navigator.clipboard.writeText(text);
      setCopyState("copied");
    } catch {
      // Clipboard API can be unavailable in a restricted WebView; use a selection fallback.
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const copied = document.execCommand("copy");
      document.body.removeChild(area);
      setCopyState(copied ? "copied" : "failed");
    }
  };

  return (
    <div className="app-shell error-screen" role="alert">
      <div className="error-screen-card">
        <h1>RMD ran into a problem</h1>
        <p>
          Your files have not been changed. The details were saved to a local log only — RMD never
          sends them anywhere.
        </p>
        {error && <pre className="error-screen-message">{error.message}</pre>}
        <div className="error-screen-actions">
          <button type="button" className="rh-btn rh-btn--primary" onClick={() => void copyDiagnostics()}>
            {copyState === "copied" ? "Diagnostics copied" : "Copy diagnostics"}
          </button>
          <button
            type="button"
            className="rh-btn rh-btn--ghost"
            onClick={() => window.location.reload()}
          >
            Reload RMD
          </button>
        </div>
        {copyState === "failed" && (
          <p className="error-screen-hint">Clipboard access was blocked; select the text below.</p>
        )}
        <details className="error-screen-details">
          <summary>Local diagnostics</summary>
          <pre>{diagnostics}</pre>
        </details>
      </div>
    </div>
  );
}
