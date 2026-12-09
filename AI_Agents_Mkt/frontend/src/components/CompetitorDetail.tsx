import { formatDate, hostname, siteUrl } from "../format";
import type { CompetitorReport } from "../types";

export function FreePlanBadge({ value }: { value: string }) {
  const tone = value === "Yes" ? "good" : value === "No" ? "bad" : value === "Free trial only" ? "warn" : "muted";
  return <span className={`badge badge-${tone}`}>{value}</span>;
}

function List({ items, empty = "None found" }: { items: string[]; empty?: string }) {
  return items.length ? (
    <ul className="bullets">
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  ) : (
    <p className="muted">{empty}</p>
  );
}

export default function CompetitorDetail({ report }: { report: CompetitorReport }) {
  const { competitor, card, sources } = report;

  return (
    <div className="panel competitor-detail">
      <header className="detail-head">
        <div>
          <h3>
            <span className="rank-pill">#{report.rank}</span> {competitor.name}
          </h3>
          {competitor.website && (
            <a href={siteUrl(competitor.website)} target="_blank" rel="noreferrer" className="muted">
              {competitor.website} ↗
            </a>
          )}
        </div>
        {competitor.reason && <p className="reason">{competitor.reason}</p>}
      </header>

      {!card ? (
        <div className="banner banner-error">Analysis failed: {report.error}</div>
      ) : (
        <>
          <p className="overview">{card.overview}</p>

          <div className="stats">
            <div className="stat">
              <span className="stat-label">Starting price</span>
              <span className="stat-value">{card.starting_price || "Unknown"}</span>
            </div>
            <div className="stat">
              <span className="stat-label">Free plan</span>
              <span className="stat-value">
                <FreePlanBadge value={card.free_plan} />
              </span>
            </div>
            <div className="stat stat-wide">
              <span className="stat-label">Target segment</span>
              <span className="stat-value stat-text">{card.market_positioning.target_segment || "Unknown"}</span>
            </div>
          </div>

          <section className="detail-section">
            <h4>Pricing</h4>
            {card.pricing.length > 0 ? (
              <div className="table-wrap">
                <table className="table table-compact">
                  <thead>
                    <tr>
                      <th>Plan</th>
                      <th>Price</th>
                      <th>Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {card.pricing.map((tier, i) => (
                      <tr key={i}>
                        <td>
                          <strong>{tier.plan}</strong>
                        </td>
                        <td className="nowrap">{tier.price}</td>
                        <td>{tier.details}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted">No pricing tiers found.</p>
            )}
            {card.pricing_notes && <p className="note">{card.pricing_notes}</p>}
          </section>

          <div className="two-col">
            <section className="detail-section">
              <h4>Core features</h4>
              <List items={card.core_features} />
            </section>
            <section className="detail-section">
              <h4>Market positioning</h4>
              <p>
                <strong>Value proposition:</strong> {card.market_positioning.value_proposition}
              </p>
              <h5>Differentiators</h5>
              <List items={card.market_positioning.differentiators} />
            </section>
          </div>

          <div className="two-col">
            <section className="detail-section sw sw-good">
              <h4>Strengths</h4>
              <List items={card.strengths} />
            </section>
            <section className="detail-section sw sw-bad">
              <h4>Weaknesses</h4>
              <List items={card.weaknesses} />
            </section>
          </div>

          <section className="detail-section">
            <h4>Recent news</h4>
            {card.recent_news.length ? (
              <ul className="news">
                {card.recent_news.map((n, i) => (
                  <li key={i}>
                    <span className="news-date">{formatDate(n.date)}</span>
                    <div>
                      {n.url ? (
                        <a href={n.url} target="_blank" rel="noreferrer" className="news-headline">
                          {n.headline}
                        </a>
                      ) : (
                        <span className="news-headline">{n.headline}</span>
                      )}
                      <p className="muted">{n.summary}</p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">No recent news found.</p>
            )}
          </section>
        </>
      )}

      {sources.length > 0 && (
        <details className="sources">
          <summary>Sources ({sources.length})</summary>
          <ul>
            {sources.map((url) => (
              <li key={url}>
                <a href={url} target="_blank" rel="noreferrer" title={url}>
                  <span className="source-host">{hostname(url)}</span> {url}
                </a>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
