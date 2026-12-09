import { type FormEvent, useState } from "react";
import { api } from "../api";
import { formatDateTime } from "../format";
import { navigate } from "../hooks";
import type { AppConfig, ReportSummary, ResearchSettings } from "../types";

interface Props {
  config: AppConfig | null;
  settings: ResearchSettings;
  onSettingsChange: (s: ResearchSettings) => void;
  recentReports: ReportSummary[];
}

export default function HomeView({ config, settings, onSettingsChange, recentReports }: Props) {
  const [company, setCompany] = useState("");
  const [website, setWebsite] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (patch: Partial<ResearchSettings>) => onSettingsChange({ ...settings, ...patch });
  const max = config?.max_competitors ?? 5;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!company.trim()) {
      setError("Enter a company name.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const run = await api.startRun({ company: company.trim(), website: website.trim(), ...settings });
      navigate({ kind: "run", id: run.run_id });
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="home">
      <section className="hero">
        <h1>Who are you up against?</h1>
        <p className="lead">
          Name a company. The agents profile it, discover its top competitors and build analysis cards covering
          pricing, core features, market positioning and recent news. Research only: they take no actions.
        </p>

        <form className="search-card" onSubmit={submit}>
          <div className="search-row">
            <label className="field grow">
              <span>Company</span>
              <input
                className="input input-lg"
                placeholder="e.g. Notion"
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                autoFocus
              />
            </label>
            <label className="field">
              <span>
                Website <em>(optional, helps disambiguate)</em>
              </span>
              <input
                className="input input-lg"
                placeholder="e.g. notion.com"
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
              />
            </label>
            <button className="btn btn-primary btn-lg" type="submit" disabled={busy}>
              {busy ? "Starting…" : "Run research"}
            </button>
          </div>

          <div className="settings">
            <label className="setting">
              <span className="setting-label">
                Competitors <strong>{settings.num_competitors}</strong>
              </span>
              <input
                type="range"
                min={1}
                max={max}
                value={Math.min(settings.num_competitors, max)}
                onChange={(e) => set({ num_competitors: Number(e.target.value) })}
              />
              <span className="hint">Each adds ~10k tokens and ~40s</span>
            </label>
            <label className="setting">
              <span className="setting-label">
                News window <strong>{settings.news_days} days</strong>
              </span>
              <input
                type="range"
                min={7}
                max={365}
                value={settings.news_days}
                onChange={(e) => set({ news_days: Number(e.target.value) })}
              />
              <span className="hint">How far back to look for news</span>
            </label>
            <Switch
              label="Review competitors"
              hint="Edit the list before research"
              checked={settings.review}
              onChange={(review) => set({ review })}
            />
            <Switch
              label="Use cached results"
              hint={`Reuse the last ${config?.cache_ttl_hours ?? 6}h of research`}
              checked={settings.use_cache}
              onChange={(use_cache) => set({ use_cache })}
            />
          </div>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
        </form>
      </section>

      {recentReports.length > 0 && (
        <section className="recent">
          <h2 className="section-title">Recent briefings</h2>
          <div className="recent-grid">
            {recentReports.map((r) => (
              <button key={r.id} className="recent-card" onClick={() => navigate({ kind: "report", id: r.id })}>
                <span className="recent-company">{r.company}</span>
                <span className="muted small">{formatDateTime(r.generated_at)}</span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function Switch(props: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="setting switch-setting">
      <span className="switch">
        <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} />
        <span className="switch-track" aria-hidden />
      </span>
      <span>
        <span className="setting-label">{props.label}</span>
        <span className="hint">{props.hint}</span>
      </span>
    </label>
  );
}
