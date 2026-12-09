import { useCallback, useEffect, useReducer, useState } from "react";
import { api } from "./api";
import type { Proposal, RunError, RunStatus, Step } from "./types";

// ---------- Hash routing: #/  ·  #/runs/<id>  ·  #/reports/<id> ----------

export type Route = { kind: "home" } | { kind: "run"; id: string } | { kind: "report"; id: string };

function parseHash(): Route {
  const [, section, id] = window.location.hash.replace(/^#/, "").split("/");
  if (section === "runs" && id) return { kind: "run", id };
  if (section === "reports" && id) return { kind: "report", id: decodeURIComponent(id) };
  return { kind: "home" };
}

export function navigate(route: Route, { replace = false } = {}): void {
  const hash =
    route.kind === "home" ? "#/" : route.kind === "run" ? `#/runs/${route.id}` : `#/reports/${encodeURIComponent(route.id)}`;
  if (replace) {
    history.replaceState(null, "", hash);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  } else {
    window.location.hash = hash;
  }
}

export function useRoute(): Route {
  const [route, setRoute] = useState(parseHash);
  useEffect(() => {
    const onChange = () => setRoute(parseHash());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}

// ---------- Live run state from the SSE stream ----------

export interface RunState {
  status: RunStatus | "connecting";
  steps: Step[];
  proposal: Proposal | null;
  reportId: string | null;
  error: RunError | null;
  connectionLost: boolean;
}

type RunAction =
  | { type: "step"; step: Step }
  | { type: "review"; proposal: Proposal }
  | { type: "resumed" }
  | { type: "done"; reportId: string }
  | { type: "error"; error: RunError }
  | { type: "connection"; lost: boolean };

const initialRun: RunState = {
  status: "connecting",
  steps: [],
  proposal: null,
  reportId: null,
  error: null,
  connectionLost: false,
};

function runReducer(state: RunState, action: RunAction): RunState {
  switch (action.type) {
    case "step":
      return { ...state, status: "running", steps: [...state.steps, action.step], connectionLost: false };
    case "review":
      return { ...state, status: "review", proposal: action.proposal, connectionLost: false };
    case "resumed":
      return { ...state, status: "running", proposal: null };
    case "done":
      return { ...state, status: "done", reportId: action.reportId };
    case "error":
      return { ...state, status: "error", error: action.error };
    case "connection":
      return { ...state, connectionLost: action.lost };
  }
}

/**
 * Follows a run over Server-Sent Events. The server replays every past event on connect,
 * so the state is rebuilt from scratch (e.g. after a page reload) and EventSource's own
 * reconnects resume from Last-Event-ID.
 */
export function useRunStream(runId: string) {
  const [state, dispatch] = useReducer(runReducer, initialRun);

  useEffect(() => {
    const es = new EventSource(api.eventsUrl(runId));
    const on = <T,>(name: string, handle: (data: T) => void) =>
      es.addEventListener(name, (e) => handle(JSON.parse((e as MessageEvent<string>).data) as T));

    es.onopen = () => dispatch({ type: "connection", lost: false });
    on<Step>("step", (step) => dispatch({ type: "step", step }));
    on<Proposal>("review", (proposal) => dispatch({ type: "review", proposal }));
    on<{ report_id: string }>("done", (d) => {
      es.close();
      dispatch({ type: "done", reportId: d.report_id });
    });
    on<RunError>("error", (error) => {
      es.close();
      dispatch({ type: "error", error });
    });
    es.onerror = () => {
      if (es.readyState === EventSource.CLOSED) {
        // The server refused the stream (e.g. 404 after a restart): ask it why
        api.getRun(runId).then(
          () => dispatch({ type: "connection", lost: true }),
          (err: Error) =>
            dispatch({ type: "error", error: { code: "pipeline_error", message: err.message } }),
        );
      } else {
        dispatch({ type: "connection", lost: true }); // EventSource retries by itself
      }
    };
    return () => es.close();
  }, [runId]);

  const markResumed = useCallback(() => dispatch({ type: "resumed" }), []);
  return { ...state, markResumed };
}

// ---------- Persisted settings ----------

export function useLocalStorage<T>(key: string, initial: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = localStorage.getItem(key);
      return stored ? { ...initial, ...JSON.parse(stored) } : initial;
    } catch {
      return initial;
    }
  });
  const save = useCallback(
    (next: T) => {
      setValue(next);
      localStorage.setItem(key, JSON.stringify(next));
    },
    [key],
  );
  return [value, save];
}
