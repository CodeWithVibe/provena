"""OpenAI-compatible LLM access (default: Alibaba Cloud Bailian) with a token ledger.

Domestic endpoint: direct connection (no system proxy) over IPv4, because IPv6 connects hang under WSL.
"""
import json
import time

import httpx
from openai import OpenAI

from . import db
from .config import settings

LEDGER_SQL = """CREATE TABLE IF NOT EXISTS llm_usage (
    id bigserial PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT now(), purpose text NOT NULL,
    model text NOT NULL, prompt_tokens integer NOT NULL, completion_tokens integer NOT NULL, ms integer NOT NULL)"""


class LLMUnavailable(RuntimeError):
    pass


_client: OpenAI | None = None


def configured() -> bool:
    """True when an answer model service is set in .env; without one the assistant runs in offline demo mode."""
    st = settings()
    return bool(st.llm_api_key and st.llm_base_url)


def client() -> OpenAI:
    global _client
    st = settings()
    if not st.llm_api_key or not st.llm_base_url:
        raise LLMUnavailable("error.llm_not_configured")
    if _client is None:
        http = httpx.Client(trust_env=False, timeout=120,
                            transport=httpx.HTTPTransport(local_address="0.0.0.0", retries=1))
        _client = OpenAI(api_key=st.llm_api_key, base_url=st.llm_base_url, http_client=http)
    return _client


def chat_json(messages: list[dict], purpose: str, model: str | None = None, max_tokens: int = 1500) -> dict:
    """One chat completion returning a JSON object; usage is recorded in the ledger."""
    model = model or settings().answer_model
    for attempt in (1, 2):                     # one retry when the reply is not valid JSON
        out = _once(messages, purpose, model, max_tokens)
        if out is not None:
            return out
    return {}


def _once(messages: list[dict], purpose: str, model: str, max_tokens: int) -> dict | None:
    t0 = time.time()
    try:
        r = client().chat.completions.create(model=model, messages=messages, temperature=0.1,
                                             max_tokens=max_tokens, response_format={"type": "json_object"})
    except LLMUnavailable:
        raise
    except Exception as e:  # network, quota or provider errors
        raise LLMUnavailable("error.llm_failed") from e
    u = r.usage
    with db.connect() as conn:
        conn.execute(LEDGER_SQL)
        conn.execute("INSERT INTO llm_usage (purpose, model, prompt_tokens, completion_tokens, ms) VALUES (%s,%s,%s,%s,%s)",
                     (purpose, model, u.prompt_tokens if u else 0, u.completion_tokens if u else 0, int((time.time() - t0) * 1000)))
    text = r.choices[0].message.content or ""
    start, end = text.find("{"), text.rfind("}")
    try:
        return json.loads(text[start:end + 1]) if start >= 0 else None
    except json.JSONDecodeError:
        return None


def usage_total() -> int:
    with db.connect() as conn:
        conn.execute(LEDGER_SQL)
        return conn.execute("SELECT coalesce(sum(prompt_tokens + completion_tokens), 0) AS n FROM llm_usage").fetchone()["n"]
