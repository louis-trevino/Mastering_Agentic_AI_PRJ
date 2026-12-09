"""In-process manager for research runs driven over the REST API.

A run goes through one or two pipeline "legs":

    start  -> running --(review enabled)--> review --approve()--> running -> done
                     \\-------------------(no review)-------------------/   \\-> error

Each leg runs as an asyncio task that drives stream_research(). Every progress
message is appended to the run's event history; SSE subscribers replay the history
(from Last-Event-ID) and then wait for new events, so a client can reconnect
without missing anything.

Runs live in memory only: a server restart drops in-flight runs (finished briefings
are saved to reports/ and survive).
"""

import asyncio
import time
import uuid
from contextlib import aclosing
from dataclasses import dataclass, field
from typing import Any, AsyncIterator, Literal

import groq

from .orchestrator import make_checkpointer, research_inputs, stream_research
from .storage import save_report

RunStatus = Literal["running", "review", "done", "error"]

STEP_LABELS = {
    "profile_company": "Company Profiler: profiled the target company",
    "discover_competitors": "Agent 1 - Competitor Discovery: found competitors",
    "review_competitors": "Competitor list approved",
    "research_competitor": "Agents 2+3 - Reporter & Analysis: finished a competitor card",
    "compile_briefing": "Orchestrator: compiled the briefing",
}

RATE_LIMIT_MESSAGE = (
    "Groq's rate limit was reached. On the free tier, openai/gpt-oss-120b allows "
    "200k tokens/day (about 5 runs of 3 competitors)."
)

RUN_TTL_SECONDS = 2 * 3600  # finished or abandoned runs are forgotten after this


class RunConflict(Exception):
    """The run is not in a state that allows the requested action."""


@dataclass
class Event:
    id: int
    type: str  # step | review | done | error
    data: dict[str, Any]


@dataclass
class Run:
    id: str
    settings: dict[str, Any]
    use_cache: bool
    status: RunStatus = "running"
    events: list[Event] = field(default_factory=list)
    proposal: dict | None = None
    report_id: str | None = None
    error: dict | None = None
    created: float = field(default_factory=time.time)
    updated: float = field(default_factory=time.time)
    checkpointer: Any = field(default_factory=make_checkpointer)
    task: asyncio.Task | None = None
    _started: float = field(default_factory=time.perf_counter)
    _changed: asyncio.Event = field(default_factory=asyncio.Event)

    @property
    def finished(self) -> bool:
        return self.status in ("done", "error")

    def emit(self, type_: str, data: dict) -> None:
        self.events.append(Event(len(self.events) + 1, type_, data))
        self.updated = time.time()
        # Wake every waiting subscriber, then arm a fresh Event for the next change
        self._changed.set()
        self._changed = asyncio.Event()

    def snapshot(self) -> dict:
        return {
            "run_id": self.id,
            "status": self.status,
            "settings": self.settings,
            "steps": [e.data for e in self.events if e.type == "step"],
            "proposal": self.proposal,
            "report_id": self.report_id,
            "error": self.error,
        }


def step_event(node: str, output: dict, elapsed: float) -> dict:
    """Describe one finished graph node for the UI."""
    detail = ""
    output = output or {}
    if node in ("discover_competitors", "review_competitors") and output.get("competitors"):
        detail = ", ".join(c.name for c in output["competitors"])
    elif node == "research_competitor":
        report = output["reports"][0]
        detail = f"{report.competitor.name}: " + ("done" if report.card else f"failed ({report.error})")
    return {"node": node, "label": STEP_LABELS.get(node, node), "detail": detail, "elapsed_s": round(elapsed, 1)}


class RunManager:
    def __init__(self, ttl_seconds: float = RUN_TTL_SECONDS):
        self.runs: dict[str, Run] = {}
        self.ttl = ttl_seconds

    def get(self, run_id: str) -> Run | None:
        return self.runs.get(run_id)

    def start(
        self,
        company: str,
        website: str = "",
        *,
        num_competitors: int,
        news_days: int,
        review: bool,
        use_cache: bool,
    ) -> Run:
        self._purge()
        settings = {
            "company": company,
            "website": website,
            "num_competitors": num_competitors,
            "news_days": news_days,
            "review": review,
        }
        run = Run(id=uuid.uuid4().hex, settings=settings, use_cache=use_cache)
        self.runs[run.id] = run
        inputs = research_inputs(company, website, num_competitors=num_competitors, news_days=news_days, review=review)
        run.task = asyncio.create_task(self._drive(run, inputs=inputs))
        return run

    def approve(self, run_id: str, competitors: list[dict]) -> Run:
        run = self.runs.get(run_id)
        if run is None:
            raise KeyError(run_id)
        if run.status != "review":
            raise RunConflict(f"Run is '{run.status}', not waiting for review")
        run.status, run.proposal = "running", None
        run.task = asyncio.create_task(self._drive(run, resume=competitors))
        return run

    def cancel(self, run_id: str) -> bool:
        run = self.runs.pop(run_id, None)
        if run is None:
            return False
        if run.task and not run.task.done():
            run.task.cancel()
        run._changed.set()  # release subscribers; they see the run is gone
        return True

    async def shutdown(self) -> None:
        tasks = [r.task for r in self.runs.values() if r.task and not r.task.done()]
        for t in tasks:
            t.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
        self.runs.clear()

    async def events(self, run_id: str, after: int = 0) -> AsyncIterator[Event | None]:
        """Replay events with id > after, then follow live ones. Ends once the run is
        finished (or removed). Yields None after `keepalive` seconds of silence."""
        run = self.runs.get(run_id)
        if run is None:
            return
        idx = max(after, 0)
        while True:
            while idx < len(run.events):
                yield run.events[idx]
                idx += 1
            if run.finished or self.runs.get(run_id) is not run:
                return
            changed = run._changed
            try:
                await asyncio.wait_for(changed.wait(), timeout=15)
            except TimeoutError:
                yield None  # keepalive

    async def _drive(self, run: Run, **stream_args) -> None:
        """Run one pipeline leg and record its outcome on the run."""
        try:
            events = stream_research(
                thread_id=run.id, checkpointer=run.checkpointer, use_cache=run.use_cache, **stream_args
            )
            # aclosing() shuts the stream (and its Keenable MCP session) down in this task
            async with aclosing(events):
                async for kind, data in events:
                    if kind == "update":
                        for node, output in data.items():
                            run.emit("step", step_event(node, output, time.perf_counter() - run._started))
                    elif kind == "review":
                        run.status, run.proposal = "review", data
                        run.emit("review", data)
                        return
                    else:  # done
                        path = await asyncio.to_thread(save_report, data)
                        run.status, run.report_id = "done", path.stem
                        run.emit("done", {"report_id": run.report_id})
                        return
            raise RuntimeError("Pipeline ended without a result")
        except asyncio.CancelledError:
            raise
        except groq.RateLimitError as e:
            self._fail(run, "rate_limit", f"{RATE_LIMIT_MESSAGE} Details: {e}")
        except Exception as e:  # surfaced to the client; the server keeps running
            self._fail(run, "pipeline_error", f"{type(e).__name__}: {e}")

    @staticmethod
    def _fail(run: Run, code: str, message: str) -> None:
        run.status, run.error = "error", {"code": code, "message": message}
        run.emit("error", run.error)

    def _purge(self) -> None:
        cutoff = time.time() - self.ttl
        for run_id in [r.id for r in self.runs.values() if r.updated < cutoff]:
            self.cancel(run_id)
