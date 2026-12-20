import json
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from app.services import research as svc
from app.services import research_tools as rt


def test_number_check_accepts_rounding_scales_and_percent_fractions():
    data = [{"price": 231.4567, "revenue": 391035000000.0, "gross_margin": 0.4621, "perf_pct": {"1Y": 12.345}, "rate": 4.33}]
    ans = ("## Données quantitatives\nCours 231,46 $ (Yahoo, 27/11/2026), CA de 391,0 Md$, marge brute 46,2 %, "
           "+12,3 % sur 1 an, taux 4,33 %. SMA 200 et RSI 14 en 2025. Chiffre inventé : 87,5 %.")
    r = svc.check_numbers(ans, data)
    assert r["missing"] == ["87,5"]
    assert r["checked"] == 6


def test_number_check_french_thousands_separator():
    r = svc.check_numbers("Capitalisation : 3 456 Md$, emplois : 227 k", [{"mc": 3.456e12, "payems": 227.0}])
    assert r["missing"] == []


def test_sections_detection():
    txt = "\n".join(f"## {s}\nx" for s in svc.SECTIONS[:-1])
    assert svc.sections_present(txt) == svc.SECTIONS[:-1]


def test_tool_input_validation_blocks_execution():
    ok, res = rt.run("get_quotes", {"symbols": []})
    assert not ok and "INVALID_INPUT" in res
    ok, res = rt.run("nope", {})
    assert not ok


def test_technical_tool_on_synthetic_history(monkeypatch):
    idx = pd.bdate_range(end="2026-11-27", periods=520)
    c = pd.Series(100 * np.exp(np.cumsum(np.random.default_rng(3).normal(0.0005, 0.01, len(idx)))), index=idx)
    df = pd.DataFrame({"Open": c, "High": c * 1.01, "Low": c * 0.99, "Close": c, "Volume": 1e6}, index=idx)
    monkeypatch.setattr(rt.yahoo, "history", lambda s, p, i: (df, {"currency": "USD"}))
    ok, res = rt.run("get_technical_analysis", {"symbol": "test"})
    assert ok and res["symbol"] == "TEST" and 0 < res["rsi14"] < 100
    assert res["last_bar_date"] == "2026-11-27" and set(res["sma"]) == {"20", "50", "100", "200"}
    json.dumps(res)  # sérialisable


class FakeStream:
    def __init__(self, final, texts):
        self.final, self.texts = final, texts

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def __iter__(self):
        for t in self.texts:
            yield SimpleNamespace(type="content_block_delta", delta=SimpleNamespace(type="text_delta", text=t))

    def get_final_message(self):
        return self.final


def test_ask_runs_tools_then_answers(monkeypatch):
    answer = "\n".join(f"## {s}\nCours 231,46 USD." for s in svc.SECTIONS)
    tool_msg = SimpleNamespace(stop_reason="tool_use", usage=SimpleNamespace(input_tokens=100, output_tokens=20),
                               content=[SimpleNamespace(type="tool_use", id="t1", name="get_quotes", input={"symbols": ["AAPL"]})])
    final_msg = SimpleNamespace(stop_reason="end_turn", usage=SimpleNamespace(input_tokens=300, output_tokens=200),
                                content=[SimpleNamespace(type="text", text=answer)])
    seq = [FakeStream(tool_msg, []), FakeStream(final_msg, [answer[:20], answer[20:]])]
    sent = []
    def stream(**kw):
        sent.append([dict(m) for m in kw["messages"]])
        assert all(t.get("eager_input_streaming") for t in kw["tools"])
        return seq.pop(0)
    monkeypatch.setattr(svc.claude_ai, "client", lambda: SimpleNamespace(messages=SimpleNamespace(stream=stream)))
    monkeypatch.setattr(svc.claude_ai, "model", lambda: "claude-opus-5-5")
    monkeypatch.setitem(rt.TOOLS, "get_quotes", (lambda a: {"quotes": [{"symbol": "AAPL", "price": 231.4567}], "source": "Yahoo", "retrieved_at": "x"},) + rt.TOOLS["get_quotes"][1:])
    events = [json.loads(e[6:]) for e in svc.ask("Que penser d'Apple ?", [])]
    types = [e["type"] for e in events]
    assert types[:3] == ["step", "tool", "tool_result"] and types[-1] == "done"
    done = events[-1]
    assert done["answer"] == answer and done["number_check"]["missing"] == []
    assert done["sections"] == svc.SECTIONS and done["tools_used"][0]["ok"]
    assert sent[1][-1]["content"][0]["tool_use_id"] == "t1"


def test_ask_refusal_and_missing_key(monkeypatch):
    monkeypatch.setattr(svc.claude_ai, "get_settings", lambda: SimpleNamespace(anthropic_api_key="", anthropic_model=""))
    events = [json.loads(e[6:]) for e in svc.ask("x?", [])]
    assert events[0]["type"] == "error" and "ANTHROPIC_API_KEY" in events[0]["message"]
