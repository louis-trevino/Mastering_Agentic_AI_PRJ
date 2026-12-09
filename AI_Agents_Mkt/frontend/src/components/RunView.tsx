import { useEffect, useState } from "react";
import { api } from "../api";
import { formatElapsed } from "../format";
import { navigate, useRunStream } from "../hooks";
import type { Competitor, PipelineNode, Step } from "../types";
import ReviewPanel from "./ReviewPanel";

interface Props {
  runId: string;
  maxCompetitors: number;
  onFinished: (reportId: string) => void;
}

type StageState = "pending" | "active" | "waiting" | "done";

const STAGES: { node: PipelineNode; title: string; agent: string }[] = [
  { node: "profile_company", title: "Profile the company", agent: "Company Profiler" },
  { node: "discover_competitors", title: "Discover competitors", agent: "Agent 1 · Competitor Discovery" },
  { node: "review_competitors", title: "Review the list", agent: "You" },
  { node: "research_competitor", title: "Research & analyze", agent: "Agents 2 + 3 · Reporter & Analysis" },
  { node: "compile_briefing", title: "Compile the briefing", agent: "Orchestrator" },
];

const names = (step?: Step) => (step?.detail ? step.detail.split(", ") : []);

export default function RunView({ runId, maxCompetitors, onFinished }: Props) {
  const run = useRunStream(runId);
  const [cancelling, setCancelling] = useState(false);
  const [company, setCompany] = useState("");
  const [approved, setApproved] = useState(false);

  useEffect(() => {
    api.getRun(runId).then((snap) => setCompany(snap.settings.company), () => undefined);
  }, [runId]);

  useEffect(() => {
    if (run.status === "done" && run.reportId) onFinished(run.reportId);
  }, [run.status, run.reportId, onFinished]);

  const find = (node: PipelineNode) => run.steps.find((s) => s.node === node);
  const researched = run.steps.filter((s) => s.node === "research_competitor");
  const total = names(find("review_competitors")).length || names(find("discover_competitors")).length;

  const isDone = (node: PipelineNode) =>
    node === "research_competitor"
      ? total > 0 && researched.length >= total
      : Boolean(find(node)) || (node === "review_competitors" && approved);
  const firstOpen = STAGES.findIndex((s) => !isDone(s.node));
  const stageState = (node: PipelineNode, index: number): StageState => {
    if (isDone(node)) return "done";
    if (node === "review_competitors" && run.status === "review") return "waiting";
    return run.status === "running" && index === firstOpen ? "active" : "pending";
  };

  const cancel = async () => {
    setCancelling(true);
    await api.cancelRun(runId).catch(() => undefined);
    navigate({ kind: "home" });
  };

  const approve = async (competitors: Competitor[]) => {
    await api.approveRun(runId, competitors);
    setApproved(true);
    run.markResumed();
  };

  if (run.status === "error" && run.error) {
    const rateLimited = run.error.code === "rate_limit";
    return (
      <div className="panel panel-error narrow">
        <h2>{rateLimited ? "Groq rate limit reached" : "Research failed"}</h2>
        <p className="error-text">{run.error.message}</p>
        {rateLimited && (
          <p className="muted">
            Wait for the quota to reset, or re-run with <strong>Use cached results</strong> on so finished steps are
            reused.
          </p>
        )}
        <button className="btn btn-primary" onClick={() => navigate({ kind: "home" })}>
          Back to search
        </button>
      </div>
    );
  }

  return (
    <div className="run">
      {run.status === "review" && run.proposal ? (
        <ReviewPanel
          proposal={run.proposal}
          maxCompetitors={maxCompetitors}
          onApprove={approve}
          onStartOver={cancel}
        />
      ) : (
        <div className="run-head">
          <div>
            <h1>{run.status === "done" ? "Opening the briefing…" : `Researching${company ? ` ${company}` : ""}…`}</h1>
            <p className="muted">
              Usually 1–3 minutes. You can leave this page open in the background; progress is kept on the server.
            </p>
          </div>
          <button className="btn btn-ghost" onClick={cancel} disabled={cancelling}>
            {cancelling ? "Cancelling…" : "Cancel"}
          </button>
        </div>
      )}

      {run.connectionLost && (
        <div className="banner banner-warn" role="status">
          Lost the connection to the server. Reconnecting…
        </div>
      )}

      <div className="run-grid">
        <section className="panel">
          <h2 className="panel-title">Pipeline</h2>
          <ol className="stepper">
            {STAGES.map((stage, i) => {
              const state = stageState(stage.node, i);
              let note = "";
              if (stage.node === "discover_competitors") note = names(find(stage.node)).join(" · ");
              if (stage.node === "research_competitor" && (researched.length || state === "active"))
                note = `${researched.length}${total ? ` of ${total}` : ""} competitors analyzed`;
              if (stage.node === "review_competitors" && state === "waiting") note = "Waiting for your approval";
              return (
                <li key={stage.node} className={`stage stage-${state}`}>
                  <span className="stage-dot" aria-hidden>
                    {state === "done" ? "✓" : i + 1}
                  </span>
                  <div>
                    <div className="stage-title">{stage.title}</div>
                    <div className="stage-agent">{stage.agent}</div>
                    {note && <div className="stage-note">{note}</div>}
                    {stage.node === "research_competitor" && total > 0 && (
                      <div className="progress">
                        <div className="progress-bar" style={{ width: `${(researched.length / total) * 100}%` }} />
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </section>

        <section className="panel">
          <h2 className="panel-title">Activity</h2>
          {run.steps.length === 0 ? (
            <p className="muted">
              <span className="spinner" aria-hidden /> Starting the agents…
            </p>
          ) : (
            <ul className="log">
              {run.steps.map((s, i) => (
                <li key={i}>
                  <span className="log-time">{formatElapsed(s.elapsed_s)}</span>
                  <span>
                    {s.label}
                    {s.detail && (
                      <>
                        : <strong className={s.detail.includes("failed (") ? "error-text" : ""}>{s.detail}</strong>
                      </>
                    )}
                  </span>
                </li>
              ))}
              {run.status === "running" && (
                <li className="log-pending">
                  <span className="spinner" aria-hidden /> Working…
                </li>
              )}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
