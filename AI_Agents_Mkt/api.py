"""
Marketing Research Agent REST API (FastAPI).

Run:  uv run uvicorn api:app --reload --port 8000
Docs: http://localhost:8000/docs

If the React frontend has been built (cd frontend && npm run build), this app also
serves it at http://localhost:8000/, so production needs a single process.

Research flow:
  1. POST /api/runs                   start a run            -> {run_id, ...}
  2. GET  /api/runs/{id}/events       live progress (Server-Sent Events):
         step   {node, label, detail, elapsed_s}
         review {profile, competitors}  (only when review=true; the run pauses)
         done   {report_id}
         error  {code, message}
  3. POST /api/runs/{id}/approve      resume a paused run with the approved competitors
  4. GET  /api/reports/{report_id}    the finished briefing (also .../markdown)
"""

import json
import logging
import os
import re
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal

from fastapi import FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import PlainTextResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator

from mkt_agent import briefing_markdown, cache, config
from mkt_agent.report import comparison_rows
from mkt_agent.runs import RunConflict, RunManager
from mkt_agent.schemas import Briefing, CompanyProfile, Competitor, CompetitorReport
from mkt_agent.storage import list_reports, load_report, slugify, state_to_dict

logger = logging.getLogger("mkt_agent.api")

REPORT_ID = re.compile(r"^[A-Za-z0-9_-]+$")
FRONTEND_DIST = Path(os.getenv("FRONTEND_DIST", config.PROJECT_DIR / "frontend" / "dist"))


# ---------- Request / response models ----------


class ResearchRequest(BaseModel):
    company: str = Field(..., min_length=1, max_length=200, examples=["Notion"])
    website: str = Field("", max_length=200, examples=["notion.com"])
    num_competitors: int = Field(config.NUM_COMPETITORS, ge=1, le=config.MAX_COMPETITORS)
    news_days: int = Field(config.NEWS_LOOKBACK_DAYS, ge=7, le=365)
    review: bool = Field(True, description="Pause after discovery so the competitor list can be edited")
    use_cache: bool = Field(True, description=f"Reuse searches and LLM outputs from the last {config.CACHE_TTL_HOURS}h")

    @field_validator("company", "website")
    @classmethod
    def strip(cls, v: str) -> str:
        return v.strip()

    @field_validator("company")
    @classmethod
    def not_blank(cls, v: str) -> str:
        if not v:
            raise ValueError("Enter a company name")
        return v


class ApproveRequest(BaseModel):
    competitors: list[Competitor] = Field(..., min_length=1, max_length=config.MAX_COMPETITORS)

    @field_validator("competitors")
    @classmethod
    def clean(cls, competitors: list[Competitor]) -> list[Competitor]:
        cleaned = [
            Competitor(name=c.name.strip(), website=c.website.strip(), reason=c.reason.strip())
            for c in competitors
            if c.name.strip()
        ]
        if not cleaned:
            raise ValueError("Keep at least one competitor with a name")
        return cleaned


class Step(BaseModel):
    node: str
    label: str
    detail: str
    elapsed_s: float


class Proposal(BaseModel):
    profile: CompanyProfile
    competitors: list[Competitor]


class RunError(BaseModel):
    code: Literal["rate_limit", "pipeline_error"]
    message: str


class RunSettings(BaseModel):
    company: str
    website: str
    num_competitors: int
    news_days: int
    review: bool


class RunSnapshot(BaseModel):
    run_id: str
    status: Literal["running", "review", "done", "error"]
    settings: RunSettings
    steps: list[Step]
    proposal: Proposal | None
    report_id: str | None
    error: RunError | None


class AppConfig(BaseModel):
    model: str
    num_competitors: int
    max_competitors: int
    news_days: int
    cache_ttl_hours: int


class ReportSummary(BaseModel):
    id: str
    company: str
    generated_at: str


class ReportSettings(BaseModel):
    company: str = ""
    website: str = ""
    num_competitors: int | None = None
    news_days: int | None = None


class ReportDetail(BaseModel):
    id: str
    generated_at: str
    settings: ReportSettings
    profile: CompanyProfile
    briefing: Briefing | None
    competitors: list[CompetitorReport]
    comparison: list[dict[str, str]] = Field(description="Side-by-side rows, one per analyzed competitor")


class ClearCacheResponse(BaseModel):
    removed: int


# ---------- App ----------


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.runs = RunManager()
    yield
    await app.state.runs.shutdown()


app = FastAPI(title="Marketing Research Agent API", version="0.3.0", lifespan=lifespan)

# Allow the Vite dev server (and any extra origins set in CORS_ORIGINS, comma-separated).
cors_origins = os.getenv("CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(",")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in cors_origins if o.strip()],
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["*"],
)


def runs(request: Request) -> RunManager:
    return request.app.state.runs


def get_run(request: Request, run_id: str):
    run = runs(request).get(run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="Run not found (it may have expired or the server restarted)")
    return run


def report_path(report_id: str) -> Path:
    path = config.REPORTS_DIR / f"{report_id}.json"
    if not REPORT_ID.match(report_id) or not path.is_file():
        raise HTTPException(status_code=404, detail="Report not found")
    return path


@app.get("/api/health")
def health() -> dict:
    return {"status": "ok"}


@app.get("/api/config", response_model=AppConfig)
def get_config() -> AppConfig:
    return AppConfig(
        model=config.GROQ_MODEL,
        num_competitors=config.NUM_COMPETITORS,
        max_competitors=config.MAX_COMPETITORS,
        news_days=config.NEWS_LOOKBACK_DAYS,
        cache_ttl_hours=config.CACHE_TTL_HOURS,
    )


# ---------- Runs ----------


@app.post("/api/runs", response_model=RunSnapshot, status_code=202)
async def start_run(req: ResearchRequest, request: Request) -> dict:
    try:
        config.check_config()
    except RuntimeError as e:
        raise HTTPException(status_code=503, detail=str(e))
    run = runs(request).start(
        req.company,
        req.website,
        num_competitors=req.num_competitors,
        news_days=req.news_days,
        review=req.review,
        use_cache=req.use_cache,
    )
    return run.snapshot()


@app.get("/api/runs/{run_id}", response_model=RunSnapshot)
def run_status(run_id: str, request: Request) -> dict:
    return get_run(request, run_id).snapshot()


@app.post("/api/runs/{run_id}/approve", response_model=RunSnapshot, status_code=202)
async def approve_run(run_id: str, req: ApproveRequest, request: Request) -> dict:
    get_run(request, run_id)
    try:
        run = runs(request).approve(run_id, [c.model_dump() for c in req.competitors])
    except RunConflict as e:
        raise HTTPException(status_code=409, detail=str(e))
    return run.snapshot()


@app.delete("/api/runs/{run_id}", status_code=204)
async def cancel_run(run_id: str, request: Request) -> None:
    if not runs(request).cancel(run_id):
        raise HTTPException(status_code=404, detail="Run not found")


@app.get(
    "/api/runs/{run_id}/events",
    response_class=StreamingResponse,
    responses={200: {"content": {"text/event-stream": {}}, "description": "Server-Sent Events stream"}},
)
async def run_events(
    run_id: str,
    request: Request,
    after: Annotated[int, Query(ge=0, description="Replay only events after this id")] = 0,
    last_event_id: Annotated[str | None, Header()] = None,
) -> StreamingResponse:
    """Replays the run's events, then streams new ones until the run is done or failed.
    A reconnecting EventSource sends Last-Event-ID and resumes where it left off."""
    get_run(request, run_id)
    if last_event_id and last_event_id.isdigit():
        after = max(after, int(last_event_id))

    async def stream():
        yield "retry: 3000\n\n"
        async for event in runs(request).events(run_id, after):
            if await request.is_disconnected():
                return
            if event is None:
                yield ": keepalive\n\n"
            else:
                yield f"id: {event.id}\nevent: {event.type}\ndata: {json.dumps(event.data)}\n\n"

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


# ---------- Saved reports ----------


@app.get("/api/reports", response_model=list[ReportSummary])
def reports() -> list[ReportSummary]:
    return [ReportSummary(id=r.path.stem, company=r.company, generated_at=r.generated_at) for r in list_reports()]


@app.get("/api/reports/{report_id}", response_model=ReportDetail)
def report(report_id: str) -> dict:
    state = load_report(report_path(report_id))
    return {**state_to_dict(state), "id": report_id, "comparison": comparison_rows(state["reports"])}


@app.get("/api/reports/{report_id}/markdown", response_class=PlainTextResponse)
def report_markdown(report_id: str) -> PlainTextResponse:
    state = load_report(report_path(report_id))
    filename = f"{slugify(state['profile'].name)}-competitors.md"
    return PlainTextResponse(
        briefing_markdown(state),
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# ---------- Cache ----------


@app.delete("/api/cache", response_model=ClearCacheResponse)
def clear_cache() -> ClearCacheResponse:
    return ClearCacheResponse(removed=cache.clear())


# ---------- Built React frontend (optional; mounted last so /api/* wins) ----------


def mount_frontend(target: FastAPI, dist: Path) -> bool:
    """Serve the built single-page app from `dist` at /, if it has been built."""
    if not (dist / "index.html").is_file():
        return False
    target.mount("/", StaticFiles(directory=dist, html=True), name="frontend")
    return True


mount_frontend(app, FRONTEND_DIST)
