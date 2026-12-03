import { forwardRef, useImperativeHandle, useMemo, useRef } from "react";

export interface MarkdownPreviewHandle {
  scrollToHeading: (id: string) => void;
  setScrollRatio: (ratio: number) => void;
}

interface MarkdownPreviewProps {
  html: string;
  variant: "split" | "read" | "quicklook";
  metaLine?: string;
  onScrollProgress?: (pct: number) => void;
  truncated?: boolean;
  renderedLines?: number;
  totalLines?: number;
  onShowMore?: () => void;
}

export const MarkdownPreview = forwardRef<MarkdownPreviewHandle, MarkdownPreviewProps>(
  function MarkdownPreview(
    { html, variant, metaLine, onScrollProgress, truncated, renderedLines, totalLines, onShowMore },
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
      if (!metaLine) return html;
      const metaHtml = `<div class="markdown-paper-meta">${metaLine}</div>`;
      const h1End = html.indexOf("</h1>");
      if (h1End !== -1) {
        return html.slice(0, h1End + 5) + metaHtml + html.slice(h1End + 5);
      }
      return metaHtml + html;
    }, [html, metaLine]);

    const handleScroll = () => {
      if (!onScrollProgress || !containerRef.current) return;
      const el = containerRef.current;
      const maxScroll = el.scrollHeight - el.clientHeight;
      if (maxScroll <= 0) {
        onScrollProgress(100);
        return;
      }
      onScrollProgress(Math.round((el.scrollTop / maxScroll) * 100));
    };

    return (
      <div
        ref={containerRef}
        className={`markdown-paper markdown-paper--${variant}`}
        onScroll={handleScroll}
      >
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
      </div>
    );
  }
);
