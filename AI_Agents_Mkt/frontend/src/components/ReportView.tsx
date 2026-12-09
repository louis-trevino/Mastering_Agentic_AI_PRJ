import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { downloadFile, formatDateTime, siteUrl, slugify } from "../format";
import { navigate } from "../hooks";
import type { ReportDetail } from "../types";
import CompetitorDetail, { FreePlanBadge } from "./CompetitorDetail";

export default function ReportView({ reportId }: { reportId: string }) {
  const [report, setReport] = useState<ReportDetail | null>(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState(0);
  const competitorsRef = useRef<HTMLElement>(null);

  useEffect(() => {
    api.report(reportId).then(setReport, (err: Error) => setError(err.message));
  }, [reportId]);

  if (error)
    return (
      <div className="panel panel-error narrow">
        <h2>Couldn't open this report</h2>
        <p className="error-text">{error}</p>
        <button className="btn btn-primary" onClick={() => navigate({ kind: "home" })}>
          Back to search
        </button>
      </div>
    );
  if (!report)
    return (
      <p className="muted center">
        <span className="spinner" aria-hidden /> Loading briefing…
      </p>
    );

  const { profile, briefing, competitors, comparison } = report;
  const slug = slugify(profile.name);
  const downloadJson = () => {
    const { id: _id, comparison: _rows, ...saved } = report; // same shape as the saved .json file
    downloadFile(`${slug}-competitors.json`, JSON.stringify(saved, null, 2), "application/json");
  };
  const openCompetitor = (name: string) => {
    const index = competitors.findIndex((c) => c.competitor.name === name);
    if (index >= 0) setSelected(index);
    competitorsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const columns = comparison.length ? Object.keys(comparison[0]) : [];
  const current = competitors[selected];

  return (
    <article className="report">
      <header className="report-hero">
        <div>
          <span className="eyebrow">Competitive briefing</span>
          <h1>{profile.name}</h1>
          <div className="meta">
            {profile.industry && <span className="chip">{profile.industry}</span>}
            {profile.website && (
              <a className="chip chip-link" href={siteUrl(profile.website)} target="_blank" rel="noreferrer">
                {profile.website} ↗
              </a>
            )}
            <span className="chip chip-muted">Generated {formatDateTime(report.generated_at)}</span>
            {report.settings.news_days && (
              <span className="chip chip-muted">News from the last {report.settings.news_days} days</span>
            )}
          </div>
          <p className="report-description">{profile.description}</p>
        </div>
        <div className="report-actions">
          <a className="btn btn-ghost btn-sm" href={api.markdownUrl(report.id)} download>
            ⬇ Markdown
          </a>
          <button className="btn btn-ghost btn-sm" onClick={downloadJson}>
            ⬇ JSON
          </button>
        </div>
      </header>

      {briefing && (
        <section className="briefing-grid">
          <div className="panel summary">
            <h2 className="panel-title">Executive summary</h2>
            <p className="summary-text">{briefing.executive_summary}</p>
          </div>
          <div className="panel">
            <h2 className="panel-title">Key takeaways</h2>
            <ol className="takeaways">
              {briefing.key_takeaways.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ol>
          </div>
          <div className="panel">
            <h2 className="panel-title">Pricing comparison</h2>
            <p>{briefing.pricing_comparison}</p>
          </div>
        </section>
      )}

      <section className="panel">
        <h2 className="panel-title">Comparison at a glance</h2>
        {comparison.length === 0 ? (
          <p className="muted">No competitors could be analyzed.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  {columns.map((c) => (
                    <th key={c}>{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {comparison.map((row) => (
                  <tr key={row.Competitor} className="clickable" onClick={() => openCompetitor(row.Competitor)}>
                    {columns.map((c) => (
                      <td key={c}>
                        {c === "Competitor" ? (
                          <strong>{row[c]}</strong>
                        ) : c === "Free plan" ? (
                          <FreePlanBadge value={row[c]} />
                        ) : (
                          row[c]
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {competitors.length > 0 && (
        <section className="competitors" ref={competitorsRef}>
          <h2 className="section-title">Competitor analysis</h2>
          <div className="competitors-layout">
            <nav className="competitor-rail" aria-label="Competitors">
              {competitors.map((c, i) => (
                <button
                  key={c.rank}
                  className={`rail-item ${i === selected ? "active" : ""}`}
                  onClick={() => setSelected(i)}
                >
                  <span className="rail-rank">{c.rank}</span>
                  <span className="rail-body">
                    <span className="rail-name">{c.competitor.name}</span>
                    <span className="rail-sub">
                      {c.card ? c.card.starting_price || "Pricing unknown" : <span className="error-text">Failed</span>}
                    </span>
                  </span>
                </button>
              ))}
            </nav>
            {current && <CompetitorDetail key={current.rank} report={current} />}
          </div>
        </section>
      )}
    </article>
  );
}
