interface Props {
  model?: string;
  reportCount: number;
  onHome: () => void;
  onOpenReports: () => void;
}

export default function Header({ model, reportCount, onHome, onOpenReports }: Props) {
  return (
    <header className="topbar">
      <button className="brand" onClick={onHome} title="Start a new research">
        <span className="brand-mark" aria-hidden>
          🔎
        </span>
        <span>
          <span className="brand-name">Marketing Research Agent</span>
          <span className="brand-tag">Competitive intelligence, researched by agents</span>
        </span>
      </button>
      <nav className="topbar-actions">
        {model && (
          <span className="chip chip-muted" title="LLM used by the agents">
            {model}
          </span>
        )}
        <button className="btn btn-ghost" onClick={onOpenReports}>
          Saved reports {reportCount > 0 && <span className="count">{reportCount}</span>}
        </button>
        <button className="btn btn-primary" onClick={onHome}>
          New research
        </button>
      </nav>
    </header>
  );
}
