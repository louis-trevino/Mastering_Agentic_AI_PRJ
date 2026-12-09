# Marketing Research Agent

## Project Description

### The Marketing Research Agent

By Luis C Trevino, 2026.

The Marketing Research Agent runs a competitive market research pipeline for a company. It discovers the company's top competitors, gathers fresh web and news data about each one with the Keenable search engine, and turns the findings into structured competitor analysis cards plus a briefing.

The workflow stops once the report is produced. It does not send emails, save to databases or take any business action.

Built with Python, LangGraph, LangChain, Groq (`openai/gpt-oss-120b`) and the Keenable Search API (over MCP). The web app is a React + TypeScript frontend (Vite) talking to a FastAPI REST backend.

![Marketing Research Agent: home](Mkt_Research_web_app_01.png)

![Marketing Research Agent: briefing](Mkt_Research_web_app_02.png)

![Marketing Research Agent: competitor card](Mkt_Research_web_app_03.png)

## Agents

| Agent | Role |
|---|---|
| Company Profiler | Identifies the target company (industry, products) so discovery searches for the right business |
| Agent 1: Competitor Discovery | Finds the company's top competitors with Keenable searches |
| Competitor review (human-in-the-loop) | Pauses the run so you can edit, add or remove competitors before research starts (optional) |
| Agent 2: Competitor Reporter | Runs targeted Keenable searches per competitor: pricing, features, reviews and recent news |
| Agent 3: Competitor Analysis | Extracts pricing, core features, market positioning, recent news, strengths and weaknesses into a structured card |
| Orchestrator | LangGraph graph that coordinates the pipeline, researches competitors in parallel and compiles the briefing |

```
profile_company -> discover_competitors -> review_competitors -> research_competitor (x N, parallel) -> compile_briefing
```

```mermaid
graph TD;
    Prof(Profiler) --> Dis(Discovery) --> Rev(Reviewer)
    Rev --> Res(Researcher) --> Par([x N, parallel]) --> Com(Compile Briefing)
```

## Architecture

```mermaid
graph LR;
    UI["React + TypeScript<br/>(frontend/)"] -- "REST (JSON)" --> API["FastAPI<br/>(api.py)"]
    API -- "Server-Sent Events<br/>(live progress)" --> UI
    API --> Runs["Run manager<br/>(mkt_agent/runs.py)"]
    Runs --> Graph["LangGraph pipeline<br/>(mkt_agent/orchestrator.py)"]
    Graph --> Groq[(Groq LLM)]
    Graph --> Keenable[(Keenable search)]
    API --> Reports[("reports/<br/>Markdown + JSON")]
```

| Folder / file | What it is |
|---|---|
| `mkt_agent/` | The agents, the LangGraph pipeline, caching and report storage (no UI code) |
| `mkt_agent/runs.py` | Keeps research runs in memory, runs each one as a background task and records its progress events |
| `api.py` | FastAPI app: the REST endpoints, the SSE progress stream, and (once built) the React app at `/` |
| `frontend/` | React 19 + TypeScript single-page app built with Vite |
| `reports/` | Saved briefings, one `.json` + `.md` pair per run |

A research run takes 1-3 minutes, so the frontend does not wait on a single request. It starts a run, then follows its progress over Server-Sent Events. When review is on, the run pauses after discovery; the frontend shows the competitor list, and the approved list is posted back to resume the same run.

## Setup

Backend (Python 3.12+, [uv](https://docs.astral.sh/uv/)):

```
uv sync
```

Add your API keys to a `.env` file in this folder:

```
GROQ_API_KEY=...
KEENABLE_API_KEY=...
```

Optionally, set `GROQ_MODEL` to use a different Groq model (default `openai/gpt-oss-120b`).

Frontend (a current Node.js LTS, e.g. 22 or later):

```
cd frontend
npm install
```

## Run the Web App

### Development: two processes, with hot reload

From the `AI_Agents_Mkt` folder, start the API:

```
uv run uvicorn api:app --reload --port 8000
```

In a second terminal, start the frontend:

```
cd frontend
npm run dev
```

Open http://localhost:5173. The dev frontend calls the API at `http://localhost:8000`; set `VITE_API_URL` in `frontend/.env` to change it (see `frontend/.env.example`). To allow other frontend origins, set `CORS_ORIGINS` (comma-separated) for the API.

> `--reload` restarts the API whenever Python code changes, which drops any research run that is in progress. Saved briefings are not affected.

### Production: one process

Build the frontend once, then run only the API. FastAPI serves the built app from `frontend/dist` at `/`:

```
cd frontend && npm run build && cd ..
uv run uvicorn api:app --port 8000
```

Open http://localhost:8000. Set `FRONTEND_DIST` to serve the build from another folder.

## Using the App

1. **Research:** enter a company and, optionally, its website (it helps the agents pick the right company). The settings under the search box are kept in your browser:
   - the number of competitors (1-5)
   - the news window (7-365 days)
   - whether to review the competitors before the research runs
   - whether to use cached results
2. **Progress:** a pipeline view shows which agent is working, next to a live activity log. You can cancel a run. Reloading the page reconnects to the run without losing progress.
3. **Review** (if on): the profiled company is shown with the discovered competitors. Edit, add or remove competitors, then **Approve & research**, or **Start over**.
4. **Briefing:** the executive summary, key takeaways, pricing comparison, a "Comparison at a glance" table (starting price, free plan, target segment, key differentiator and latest news), and one structured card per competitor (pricing tiers, core features, positioning, strengths and weaknesses, recent news, sources). Click a table row to jump to that competitor. Download the briefing as Markdown or JSON.

Every finished briefing is saved to `reports/` as Markdown + JSON. **Saved reports** in the top bar lists past briefings so you can reopen them. Each page has its own link (`#/reports/<id>`), so you can bookmark a briefing.

## REST API

Interactive documentation: http://localhost:8000/docs.

| Method & path | Purpose |
|---|---|
| `GET /api/config` | Defaults and limits for the settings (model, competitors, news window, cache TTL) |
| `POST /api/runs` | Start a research run: `{company, website, num_competitors, news_days, review, use_cache}` -> `{run_id, status, ...}` |
| `GET /api/runs/{id}/events` | Live progress as Server-Sent Events (see below) |
| `GET /api/runs/{id}` | The run's current status, steps, review proposal, report id or error |
| `POST /api/runs/{id}/approve` | Resume a run paused for review: `{competitors: [{name, website, reason}]}` |
| `DELETE /api/runs/{id}` | Cancel a run |
| `GET /api/reports` | Saved briefings, newest first |
| `GET /api/reports/{id}` | One briefing as structured JSON, plus the comparison table rows |
| `GET /api/reports/{id}/markdown` | One briefing as a Markdown download |
| `DELETE /api/cache` | Clear the search and LLM cache |

The event stream sends these events:

| Event | Data |
|---|---|
| `step` | `{node, label, detail, elapsed_s}`, one per finished pipeline step |
| `review` | `{profile, competitors}`: the run is paused, waiting for `approve` |
| `done` | `{report_id}`: the briefing is saved; fetch it from `/api/reports/{report_id}` |
| `error` | `{code, message}`, where `code` is `rate_limit` or `pipeline_error` |

Each event has an `id`. On connect, the stream replays the run's past events, and a reconnecting client resumes from `Last-Event-ID`. Runs are kept in memory, so a server restart drops runs that are in progress; idle runs are discarded after 2 hours.

## Caching

Keenable search results and LLM outputs are cached in `.cache/mkt_agent/` for 6 hours. If you research the same company again within that window, the run reuses them and costs no Groq tokens or Keenable requests. To force fresh research, turn off "Use cached results", pass `--no-cache` on the command line, or click "Clear research cache" in the Saved reports panel.

## Run from the Command Line

```
py -m mkt_agent "Notion" notion.com
py -m mkt_agent "Linear" -n 2 --news-days 30 --review
```

The briefing is printed as Markdown to stdout, and progress goes to stderr. It is also saved to `reports/`; use `--no-save` to skip that and `--no-cache` to force fresh research.

## Run the Tests

The test suite replaces Groq and Keenable with fakes, so it makes no network calls and spends no tokens. It covers the pipeline (including the review pause and resume), the REST API and its event stream, report rendering, saving, caching, and Keenable throttling and retries.

```
uv sync
uv run pytest
```

Type-check and build the frontend:

```
cd frontend
npm run build
```

## Limits

- **Groq free tier:** `openai/gpt-oss-120b` allows 8k tokens/minute and 200k tokens/day. A run with 3 competitors uses about 40k tokens and takes 2-3 minutes, so you get about 5 runs per day.
- **Keenable:** 10 requests/second per organization. The client throttles itself to 8/second and retries when a request is rejected.

## Sample Input

Company: `Notion`, website: `notion.com`
