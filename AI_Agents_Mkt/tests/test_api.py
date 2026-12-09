"""REST API tests (FastAPI TestClient), running against the fake Keenable + fake LLM."""

import json
import time

import groq
import httpx
import pytest
from fastapi.testclient import TestClient

from api import app
from mkt_agent import cache, config


@pytest.fixture
def client(fake_keenable, fake_llm):
    with TestClient(app) as c:  # the context manager runs the lifespan (RunManager)
        yield c


def read_sse(client: TestClient, run_id: str, stop_at: str | None = None, **headers) -> list[tuple[int, str, dict]]:
    """Collect (id, event, data) from the run's SSE stream, until it ends or `stop_at` arrives."""
    events, current = [], {}
    with client.stream("GET", f"/api/runs/{run_id}/events", headers=headers) as resp:
        assert resp.status_code == 200
        assert resp.headers["content-type"].startswith("text/event-stream")
        for line in resp.iter_lines():
            if line.startswith(("id:", "event:", "data:")):
                key, _, value = line.partition(": ")
                current[key] = value
            elif not line and "event" in current:
                events.append((int(current["id"]), current["event"], json.loads(current["data"])))
                if current["event"] == stop_at:
                    break
                current = {}
    return events


def wait_for_status(client: TestClient, run_id: str, status: str, timeout: float = 10) -> dict:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        snap = client.get(f"/api/runs/{run_id}").json()
        if snap["status"] == status:
            return snap
        time.sleep(0.02)
    raise AssertionError(f"run never reached {status!r}: {snap}")


def start(client: TestClient, **body) -> dict:
    resp = client.post("/api/runs", json={"company": "Trello", "website": "trello.com", **body})
    assert resp.status_code == 202, resp.text
    return resp.json()


def test_health_and_config(client):
    assert client.get("/api/health").json() == {"status": "ok"}
    cfg = client.get("/api/config").json()
    assert cfg["max_competitors"] == config.MAX_COMPETITORS
    assert cfg["num_competitors"] == config.NUM_COMPETITORS


@pytest.mark.parametrize(
    "body",
    [{"company": "   "}, {"company": "X", "num_competitors": config.MAX_COMPETITORS + 1}, {"company": "X", "news_days": 1}],
)
def test_invalid_research_request_is_rejected(client, body):
    assert client.post("/api/runs", json=body).status_code == 422


def test_missing_api_keys_returns_503(client, monkeypatch):
    monkeypatch.setattr(config, "GROQ_API_KEY", "")
    resp = client.post("/api/runs", json={"company": "Trello"})
    assert resp.status_code == 503
    assert "GROQ_API_KEY" in resp.json()["detail"]


def test_run_without_review_streams_steps_then_done(client):
    run = start(client, review=False, num_competitors=2)
    assert run["status"] == "running"

    events = read_sse(client, run["run_id"])
    types = [t for _, t, _ in events]
    assert types[-1] == "done" and "review" not in types
    nodes = [d["node"] for _, t, d in events if t == "step"]
    assert nodes[:2] == ["profile_company", "discover_competitors"]
    assert nodes.count("research_competitor") == 2 and nodes[-1] == "compile_briefing"
    assert [i for i, _, _ in events] == list(range(1, len(events) + 1))

    discover = next(d for _, t, d in events if t == "step" and d["node"] == "discover_competitors")
    assert discover["detail"] == "Asana, Monday.com"

    report_id = events[-1][2]["report_id"]
    snap = client.get(f"/api/runs/{run['run_id']}").json()
    assert snap["status"] == "done" and snap["report_id"] == report_id

    report = client.get(f"/api/reports/{report_id}").json()
    assert report["profile"]["name"] == "Trello"
    assert [c["competitor"]["name"] for c in report["competitors"]] == ["Asana", "Monday.com"]
    assert [row["Competitor"] for row in report["comparison"]] == ["Asana", "Monday.com"]
    assert report["briefing"]["executive_summary"] == "Summary."


def test_review_pauses_then_approve_resumes_with_edited_list(client):
    run = start(client, review=True, num_competitors=3)
    run_id = run["run_id"]

    paused = read_sse(client, run_id, stop_at="review")
    _, kind, proposal = paused[-1]
    assert kind == "review"
    assert [c["name"] for c in proposal["competitors"]] == ["Asana", "Monday.com", "Jira"]
    snap = client.get(f"/api/runs/{run_id}").json()
    assert snap["status"] == "review" and snap["proposal"]["profile"]["name"] == "Trello"

    edited = [{"name": " Asana ", "website": "asana.com", "reason": ""}, {"name": "", "website": "", "reason": ""},
              {"name": "Linear", "website": "linear.app", "reason": "Added"}]
    resp = client.post(f"/api/runs/{run_id}/approve", json={"competitors": edited})
    assert resp.status_code == 202 and resp.json()["status"] == "running"

    # Resume the stream where it paused (as a reconnecting EventSource would)
    rest = read_sse(client, run_id, **{"Last-Event-ID": str(paused[-1][0])})
    assert rest[0][0] == paused[-1][0] + 1
    assert rest[0][2]["node"] == "review_competitors" and rest[0][2]["detail"] == "Asana, Linear"
    assert rest[-1][1] == "done"
    researched = [d["detail"] for _, t, d in rest if t == "step" and d["node"] == "research_competitor"]
    assert sorted(researched) == ["Asana: done", "Linear: done"]

    report = client.get(f"/api/reports/{rest[-1][2]['report_id']}").json()
    assert [c["competitor"]["name"] for c in report["competitors"]] == ["Asana", "Linear"]


def test_approve_validation_and_conflicts(client):
    run_id = start(client, review=True)["run_id"]
    wait_for_status(client, run_id, "review")

    blank = {"competitors": [{"name": " ", "website": "", "reason": ""}]}
    assert client.post(f"/api/runs/{run_id}/approve", json=blank).status_code == 422
    assert client.post(f"/api/runs/{run_id}/approve", json={"competitors": []}).status_code == 422

    ok = {"competitors": [{"name": "Asana", "website": "asana.com", "reason": "x"}]}
    assert client.post(f"/api/runs/{run_id}/approve", json=ok).status_code == 202
    wait_for_status(client, run_id, "done")
    assert client.post(f"/api/runs/{run_id}/approve", json=ok).status_code == 409
    assert client.post("/api/runs/nope/approve", json=ok).status_code == 404


def test_cancel_run(client):
    run_id = start(client, review=True)["run_id"]
    wait_for_status(client, run_id, "review")
    assert client.delete(f"/api/runs/{run_id}").status_code == 204
    assert client.get(f"/api/runs/{run_id}").status_code == 404
    assert client.get(f"/api/runs/{run_id}/events").status_code == 404
    assert client.delete(f"/api/runs/{run_id}").status_code == 404


def test_failed_competitor_is_reported_but_run_completes(client, fake_llm):
    fake_llm.fail_for = {"Asana"}
    events = read_sse(client, start(client, review=False, num_competitors=2)["run_id"])
    details = [d["detail"] for _, t, d in events if t == "step" and d["node"] == "research_competitor"]
    assert "Asana: failed (RuntimeError: analysis failed for Asana)" in details
    assert events[-1][1] == "done"


def test_rate_limit_becomes_error_event(client, fake_llm):
    request = httpx.Request("POST", "https://api.groq.com")
    fake_llm.rate_limit_error = groq.RateLimitError(
        "Rate limit reached", response=httpx.Response(429, request=request), body=None
    )
    run_id = start(client, review=False, num_competitors=1)["run_id"]
    events = read_sse(client, run_id)
    _, kind, data = events[-1]
    assert kind == "error" and data["code"] == "rate_limit"
    snap = client.get(f"/api/runs/{run_id}").json()
    assert snap["status"] == "error" and snap["error"]["code"] == "rate_limit"


def test_reports_list_markdown_and_missing(client):
    events = read_sse(client, start(client, review=False, num_competitors=1)["run_id"])
    report_id = events[-1][2]["report_id"]

    listed = client.get("/api/reports").json()
    assert [r["id"] for r in listed] == [report_id] and listed[0]["company"] == "Trello"

    md = client.get(f"/api/reports/{report_id}/markdown")
    assert md.status_code == 200
    assert md.headers["content-type"].startswith("text/markdown")
    assert 'filename="trello-competitors.md"' in md.headers["content-disposition"]
    assert md.text.startswith("# Competitive Briefing: Trello")

    assert client.get("/api/reports/does-not-exist").status_code == 404
    assert client.get("/api/reports/..%2F..%2Fpyproject").status_code == 404


def test_clear_cache(client):
    cache.put("llm", "k1", {"x": 1})  # the fakes bypass the cache, so seed entries directly
    cache.put("keenable", "k2", [])
    assert client.delete("/api/cache").json()["removed"] == 2
    assert client.delete("/api/cache").json()["removed"] == 0


def test_built_frontend_is_served_next_to_the_api(tmp_path):
    from fastapi import FastAPI

    from api import mount_frontend

    target = FastAPI()
    target.get("/api/ping")(lambda: {"pong": True})
    assert not mount_frontend(target, tmp_path)  # nothing built yet: nothing mounted

    (tmp_path / "index.html").write_text("<div id=root></div>", encoding="utf-8")
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets" / "app.js").write_text("console.log(1)", encoding="utf-8")
    assert mount_frontend(target, tmp_path)

    with TestClient(target) as c:
        assert c.get("/").text == "<div id=root></div>"
        assert c.get("/assets/app.js").text == "console.log(1)"
        assert c.get("/api/ping").json() == {"pong": True}
