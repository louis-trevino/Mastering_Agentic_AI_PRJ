import { useState } from "react";
import { siteUrl } from "../format";
import type { Competitor, Proposal } from "../types";

interface Props {
  proposal: Proposal;
  maxCompetitors: number;
  onApprove: (competitors: Competitor[]) => Promise<void>;
  onStartOver: () => void;
}

const blank: Competitor = { name: "", website: "", reason: "" };

export default function ReviewPanel({ proposal, maxCompetitors, onApprove, onStartOver }: Props) {
  const { profile } = proposal;
  const [rows, setRows] = useState<Competitor[]>(proposal.competitors);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const approved = rows
    .map((r) => ({ name: r.name.trim(), website: r.website.trim(), reason: r.reason.trim() }))
    .filter((r) => r.name);
  const tooMany = approved.length > maxCompetitors;

  const update = (i: number, patch: Partial<Competitor>) =>
    setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      await onApprove(approved);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <section className="panel review">
      <div className="review-profile">
        <div>
          <span className="eyebrow">Target company</span>
          <h1>{profile.name}</h1>
          <p className="muted">
            {profile.industry}
            {profile.website && (
              <>
                {" · "}
                <a href={siteUrl(profile.website)} target="_blank" rel="noreferrer">
                  {profile.website}
                </a>
              </>
            )}
          </p>
          <p>{profile.description}</p>
          {profile.main_products.length > 0 && (
            <div className="chips">
              {profile.main_products.map((p) => (
                <span key={p} className="chip">
                  {p}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="review-head">
        <div>
          <h2>Review competitors</h2>
          <p className="muted small">
            Edit, add or remove competitors, then approve. A website domain helps the agents find the right company.
            Up to {maxCompetitors}.
          </p>
        </div>
      </div>

      <div className="competitor-editor">
        <div className="editor-row editor-header" aria-hidden>
          <span>#</span>
          <span>Competitor</span>
          <span>Website (domain)</span>
          <span>Why it competes</span>
          <span />
        </div>
        {rows.map((row, i) => (
          <div className="editor-row" key={i}>
            <span className="rank">{i + 1}</span>
            <input
              className="input"
              aria-label="Competitor name"
              placeholder="Name"
              value={row.name}
              onChange={(e) => update(i, { name: e.target.value })}
            />
            <input
              className="input"
              aria-label="Website"
              placeholder="example.com"
              value={row.website}
              onChange={(e) => update(i, { website: e.target.value })}
            />
            <input
              className="input"
              aria-label="Why it competes"
              placeholder="Why it competes"
              value={row.reason}
              onChange={(e) => update(i, { reason: e.target.value })}
            />
            <button
              className="icon-btn"
              aria-label={`Remove ${row.name || "row"}`}
              onClick={() => setRows(rows.filter((_, j) => j !== i))}
            >
              ✕
            </button>
          </div>
        ))}
        <button
          className="btn btn-ghost btn-sm add-row"
          onClick={() => setRows([...rows, { ...blank }])}
          disabled={rows.length >= maxCompetitors}
        >
          + Add competitor
        </button>
      </div>

      {tooMany && <p className="form-error">Please keep at most {maxCompetitors} competitors.</p>}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      <div className="actions">
        <button className="btn btn-primary" onClick={submit} disabled={busy || approved.length === 0 || tooMany}>
          {busy ? "Starting…" : `Approve & research ${approved.length} competitor${approved.length === 1 ? "" : "s"}`}
        </button>
        <button className="btn btn-ghost" onClick={onStartOver} disabled={busy}>
          Start over
        </button>
      </div>
    </section>
  );
}
