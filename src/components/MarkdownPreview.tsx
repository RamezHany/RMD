import {
  forwardRef,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  type MouseEvent,
} from "react";
import { confirmOpenExternalUrl, openExternalUrl } from "../lib/bridge";
import { LoadingIndicator } from "./LoadingIndicator";

export interface MarkdownPreviewHandle {
  scrollToHeading: (id: string) => void;
  setScrollRatio: (ratio: number) => void;
}

interface MarkdownPreviewProps {
  html: string;
  variant: "split" | "read" | "quicklook";
  /** Separate mixed-direction strings so bidi text cannot run into Latin text. */
  metaLine?: string[];
  onScrollProgress?: (pct: number) => void;
  truncated?: boolean;
  renderedLines?: number;
  totalLines?: number;
  onShowMore?: () => void;
  loading?: boolean;
}

export const MarkdownPreview = forwardRef<MarkdownPreviewHandle, MarkdownPreviewProps>(
  function MarkdownPreview(
    {
      html,
      variant,
      metaLine,
      onScrollProgress,
      truncated,
      renderedLines,
      totalLines,
      onShowMore,
      loading = false,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement>(null);

    useImperativeHandle(ref, () => ({
      scrollToHeading(id: string) {
        const container = containerRef.current;
        if (!container) return;
        const target = container.querySelector<HTMLElement>(`[id="${CSS.escape(id)}"]`);
        if (target) {
          target.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      },
      setScrollRatio(ratio: number) {
        const el = containerRef.current;
        if (!el) return;
        const max = el.scrollHeight - el.clientHeight;
        el.scrollTop = Math.max(0, Math.min(1, ratio)) * Math.max(0, max);
      },
    }));

    const renderedWithMeta = useMemo(() => {
      if (!metaLine?.length) return html;
      const escape = (value: string) =>
        value
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;");
      const parts = metaLine
        .map((part, index) => {
          const separator = index < metaLine.length - 1 ? " · " : "";
          return `<span dir="auto" class="bidi-isolate">${escape(part)}</span>${separator}`;
        })
        .join("");
      const metaHtml = `<div class="markdown-paper-meta">${parts}</div>`;
      const h1End = html.indexOf("</h1>");
      if (h1End !== -1) {
        return html.slice(0, h1End + 5) + metaHtml + html.slice(h1End + 5);
      }
      return metaHtml + html;
    }, [html, metaLine]);

    const reportScroll = () => {
      if (!onScrollProgress || !containerRef.current) return;
      const el = containerRef.current;
      const maxScroll = el.scrollHeight - el.clientHeight;
      onScrollProgress(
        maxScroll <= 0 ? 100 : Math.round((el.scrollTop / maxScroll) * 100)
      );
    };

    // Short documents never fire a scroll event. Report once on load and again
    // when the paper or the window size changes.
    useLayoutEffect(() => {
      const el = containerRef.current;
      if (!el || !onScrollProgress) return;
      reportScroll();
      const observer = new ResizeObserver(reportScroll);
      observer.observe(el);
      return () => observer.disconnect();
    }, [html, metaLine, onScrollProgress]);

    const handleClick = (e: MouseEvent<HTMLDivElement>) => {
      const anchor = (e.target as HTMLElement).closest("a[href]");
      if (!anchor) return;
      const href = anchor.getAttribute("href") ?? "";
      if (/^https?:\/\//i.test(href)) {
        e.preventDefault();
        void (async () => {
          if (await confirmOpenExternalUrl(href)) await openExternalUrl(href);
        })();
        return;
      }
      if (href.startsWith("#") && href.length > 1) {
        e.preventDefault();
        const target = containerRef.current?.querySelector<HTMLElement>(
          `[id="${CSS.escape(href.slice(1))}"]`
        );
        target?.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    };

    const showLoader = loading && !html;

    return (
      <div
        ref={containerRef}
        className={`markdown-paper markdown-paper--${variant}${showLoader ? " markdown-paper--loading" : ""}`}
        onScroll={reportScroll}
        onClick={handleClick}
        aria-busy={loading || undefined}
      >
        {showLoader ? (
          <LoadingIndicator label="Rendering preview…" fill />
        ) : (
          <>
            <div dangerouslySetInnerHTML={{ __html: renderedWithMeta }} />
            {truncated && (
              <div className="preview-truncated-notice">
                <span>
                  Preview shows the first {(renderedLines ?? 0).toLocaleString()} of{" "}
                  {(totalLines ?? 0).toLocaleString()} lines.
                </span>
                <button type="button" onClick={onShowMore}>
                  Show more
                </button>
              </div>
            )}
          </>
        )}
      </div>
    );
  }
);
