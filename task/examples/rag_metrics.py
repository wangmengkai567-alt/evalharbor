"""Score the retrieval and timing evidence recorded by the knowledge base adapter."""

from math import isfinite
from typing import Any

from a2e.client.resources.experiments.evaluators import create_evaluator


def _measurements(output: dict[str, Any] | None) -> dict[str, Any]:
    values = output.get("rag_measurements") if output else None
    return values if isinstance(values, dict) else {}


@create_evaluator()
def rag_recall_at_k(output: dict[str, Any] | None, expected: dict[str, Any]) -> dict[str, Any]:
    relevant = expected.get("relevant_document_ids")
    if not relevant:
        return {"label": "unscored", "explanation": "测试用例未标注相关文档 ID。"}
    measurements = _measurements(output)
    retrieved = measurements.get("retrieved_document_ids")
    k = measurements.get("top_k")
    if not isinstance(retrieved, list) or type(k) is not int or k < 1:
        return {"label": "unscored", "explanation": "未记录首轮检索的有序命中。"}
    gold = set(relevant)
    matched = len(gold.intersection(retrieved[:k]))
    return {
        "score": matched / len(gold),
        "explanation": f"首轮检索前 {k} 个分块命中 {matched} / {len(gold)} 份相关文档。",
        "metadata": {"k": k, "matched": matched, "relevant": len(gold)},
    }


def _latency(output: dict[str, Any] | None, key: str, explanation: str) -> dict[str, Any]:
    if not output or output.get("status") != "ok" or output.get("error"):
        return {"label": "unscored", "explanation": "问答未成功完成。"}
    value = _measurements(output).get(key)
    if type(value) not in (int, float) or not isfinite(value) or value < 0:
        return {"label": "unscored", "explanation": "缺少有效的问答时间观测。"}
    return {"score": value, "explanation": f"{explanation} · {value:.1f} ms"}


@create_evaluator()
def rag_ttft_ms(output: dict[str, Any] | None) -> dict[str, Any]:
    return _latency(output, "ttft_ms", "发出请求至收到首段可见回答")


@create_evaluator()
def rag_end_to_end_latency_ms(output: dict[str, Any] | None) -> dict[str, Any]:
    return _latency(output, "end_to_end_ms", "发出请求至收到最终问答结果")
