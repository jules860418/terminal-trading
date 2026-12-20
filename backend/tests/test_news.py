from types import SimpleNamespace

import pytest

from app.providers import rss
from app.providers.base import DataStatus, ProviderError, Quote
from app.services import news as svc

RSS = b"""<?xml version="1.0"?><rss version="2.0"><channel><title>T</title>
<item><title>Fed holds rates &amp; signals patience</title><link>https://ex.com/a</link>
<pubDate>Wed, 26 Nov 2026 19:00:00 GMT</pubDate><description>&lt;p&gt;The Federal Reserve kept rates unchanged.&lt;/p&gt;</description></item>
<item><title>No date item</title><link>https://ex.com/b</link></item>
<item><title>Apple beats estimates</title><link>https://news.google.com/rss/articles/x</link><source url="https://reuters.com">Reuters</source>
<pubDate>Thu, 27 Nov 2026 08:00:00 GMT</pubDate></item>
</channel></rss>"""


def test_parse_rss_keeps_source_date_link():
    items = rss.parse(RSS, "Marchés", "Flux test")
    assert [i["title"] for i in items] == ["Fed holds rates & signals patience", "No date item", "Apple beats estimates"]
    assert items[0]["published"] == "2026-11-26T19:00:00+00:00"
    assert items[0]["summary"] == "The Federal Reserve kept rates unchanged."
    assert items[1]["published"] is None
    assert items[2]["source"] == "Reuters (via Google Actualités)"


def test_parse_garbage_raises():
    with pytest.raises(ProviderError):
        rss.parse(b"<html>pas un flux", "x", "y")


def test_merge_dedupes_and_sorts_newest_first():
    a = {"items": rss.parse(RSS, "Marchés", "A")}
    b = {"items": [dict(a["items"][2], id="other", source="B")]}  # même titre, autre lien
    out = svc.merge([a, b], 10)
    assert [i["title"] for i in out] == ["Apple beats estimates", "Fed holds rates & signals patience", "No date item"]


def test_quote_verification_tolerates_quotes_and_case():
    src = "Le groupe a annoncé « une hausse de 12 % du chiffre d'affaires » au troisième trimestre."
    assert svc.quote_found("une hausse de 12 % du chiffre d’affaires", src)
    assert not svc.quote_found("une hausse de 15 % du chiffre d'affaires", src)
    assert not svc.quote_found("hausse", src)  # trop court pour prouver quoi que ce soit


def test_feed_failure_is_reported_not_fatal(monkeypatch):
    svc.cache._data.clear()
    def fake(cat, source, url):
        if source == "BCE":
            raise ProviderError("BCE : flux injoignable")
        return rss.parse(RSS, cat, source)
    monkeypatch.setattr(svc.rss, "fetch", fake)
    out = svc.feed("Macro & banques centrales")
    bce = next(f for f in out["feeds"] if f["source"] == "BCE")
    assert bce["ok"] is False and "injoignable" in bce["error"]
    assert len(out["items"]) == 3


def test_analyze_verifies_facts_and_tickers(monkeypatch):
    store = {}
    monkeypatch.setattr(svc, "_cached", lambda k: store.get(k))
    monkeypatch.setattr(svc, "_store", lambda k, m, p: store.__setitem__(k, p))
    text = "Apple reported revenue of $102 billion for the quarter, up 8% year over year. " * 10
    monkeypatch.setattr(svc.rss, "article_text", lambda url: text)
    monkeypatch.setattr(svc.market, "yahoo_quote", lambda t: Quote(symbol=t, name="Apple Inc.", price=230.0, currency="USD", change=1.0,
        change_pct=0.004, perf={}, perf_unit="pct", source="Yahoo Finance", status=DataStatus.delayed) if t == "AAPL"
        else Quote(symbol=t, perf={}, perf_unit="pct", source="Yahoo Finance", status=DataStatus.unavailable, error="introuvable"))
    parsed = svc.NewsAnalysis(
        summary="Apple publie un CA en hausse.", sectors=["Technologie"],
        companies=[svc.Company(name="Apple", ticker="aapl", impact="Résultats"), svc.Company(name="Inventée", ticker="ZZZZ", impact="?")],
        facts=[svc.Fact(statement="CA de 102 Md$", quote="revenue of $102 billion for the quarter"),
               svc.Fact(statement="Marge record", quote="record gross margin of 48%")],
        interpretations=["Pourrait soutenir le titre"], bull_case="...", bear_case="...", confidence="moyenne", limits="...")
    calls = []
    class FakeMessages:
        def parse(self, **kw):
            calls.append(kw)
            return SimpleNamespace(stop_reason="end_turn", parsed_output=parsed, usage=SimpleNamespace(input_tokens=1000, output_tokens=500))
    monkeypatch.setattr(svc.claude_ai, "client", lambda: SimpleNamespace(messages=FakeMessages()))
    monkeypatch.setattr(svc.claude_ai, "model", lambda: "claude-opus-5-5")
    item = {"id": "abc", "title": "Apple results", "link": "https://ex.com/a", "summary": "", "source": "X", "published": None}
    out = svc.analyze(item)
    assert out["basis"] == "article" and out["cached"] is False
    assert [f["verified"] for f in out["facts"]] == [True, False]
    m = {c["name"]: c["market"] for c in out["companies"]}
    assert m["Apple"]["verified"] and m["Apple"]["price"] == 230.0
    assert m["Inventée"]["verified"] is False
    assert out["usage"]["estimated_cost_usd"] == pytest.approx(0.014)
    assert "<document>" in calls[0]["messages"][0]["content"] and calls[0]["output_format"] is svc.NewsAnalysis
    again = svc.analyze(item)
    assert again["cached"] is True and len(calls) == 1


def test_analyze_without_key_gives_clear_error(monkeypatch):
    monkeypatch.setattr(svc, "_cached", lambda k: None)
    monkeypatch.setattr(svc.claude_ai, "get_settings", lambda: SimpleNamespace(anthropic_api_key="", anthropic_model=""))
    with pytest.raises(ProviderError, match="ANTHROPIC_API_KEY"):
        svc.analyze({"id": "x", "title": "t", "link": "https://ex.com"})
