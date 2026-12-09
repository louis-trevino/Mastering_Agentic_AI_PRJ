import { useEffect, useMemo, useState } from "react";
import { formatDateTime } from "../format";
import type { ReportSummary } from "../types";

interface Props {
  open: boolean;
  reports: ReportSummary[];
  activeId: string | null;
  cacheTtlHours?: number;
  onClose: () => void;
  onOpen: (id: string) => void;
  onClearCache: () => void;
}

export default function ReportsDrawer({ open, reports, activeId, cacheTtlHours, onClose, onOpen, onClearCache }: Props) {
  const [filter, setFilter] = useState("");

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? reports.filter((r) => r.company.toLowerCase().includes(q)) : reports;
  }, [reports, filter]);

  return (
    <>
      <div className={`scrim ${open ? "scrim-open" : ""}`} onClick={onClose} aria-hidden />
      <aside className={`drawer ${open ? "drawer-open" : ""}`} aria-label="Saved reports" aria-hidden={!open}>
        <div className="drawer-head">
          <h2>Saved reports</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        {reports.length > 0 && (
          <input
            className="input"
            placeholder="Filter by company…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        )}
        <ul className="report-list">
          {shown.map((r) => (
            <li key={r.id}>
              <button className={`report-item ${r.id === activeId ? "active" : ""}`} onClick={() => onOpen(r.id)}>
                <span className="report-company">{r.company}</span>
                <span className="report-date">{formatDateTime(r.generated_at)}</span>
              </button>
            </li>
          ))}
        </ul>
        {reports.length === 0 && <p className="muted">Finished briefings are saved on the server and listed here.</p>}
        {reports.length > 0 && shown.length === 0 && <p className="muted">No report matches “{filter}”.</p>}

        <div className="drawer-foot">
          <button className="btn btn-ghost btn-sm" onClick={onClearCache}>
            Clear research cache
          </button>
          <p className="muted small">
            Searches and LLM outputs are cached{cacheTtlHours ? ` for ${cacheTtlHours}h` : ""} so repeated research
            costs no tokens.
          </p>
        </div>
      </aside>
    </>
  );
}
