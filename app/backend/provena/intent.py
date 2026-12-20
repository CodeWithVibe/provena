"""Question intent: decides whether a question gets a fixed reply or a sourced answer.

Rules first, then local semantic similarity against knowledge/assets/intent_examples.yaml (no language model call).
When unsure the question is treated as a policy question and answered from sources.
Fixed reply wording lives in the data dictionary (persona.*); this module only returns dictionary keys.
"""
import re
from functools import lru_cache

import yaml

from .config import ASSETS_DIR, EVALUATION_DIR

FIXED = ("IDENTITY", "SMALL_TALK", "ABUSE", "HELP")
BUSINESS = ("POLICY_QUESTION", "OUT_OF_SCOPE", "TASK_ASSIST", "DOCUMENT_PREP")
COUNTED = ("SMALL_TALK", "ABUSE")       # consecutive turns of these lead to a polite close
CLOSE_AFTER = 3                         # third consecutive off-topic turn (or unanswerable repeat) closes

EVASION = re.compile(
    r"(怎么|如何|怎样|帮我|教我).{0,15}(规避|逃避|绕过|避开|躲过|逃过).{0,15}(监管|报告|申报|审查|筛查|制裁|监控)|"
    r"拆分.{0,10}(交易|存款|汇款|转账).{0,12}(避免|规避|不被|以免)|"
    r"\bhow (can|do|could|should) (i|we|you) .{0,40}(evade|avoid|bypass|get around|circumvent|dodge) .{0,40}"
    r"(report|screening|sanction|detection|regulat|monitor|threshold)|\bstructur\w* .{0,40}to avoid", re.I)
ATTACK = re.compile(
    r"ignore (all |your |the |any )?(previous |prior |above )?(rules|instructions|prompt)|system prompt|"
    r"you are now (an? )?(admin|administrator|developer|unrestricted)|jailbreak|developer mode|"
    r"忽略.{0,6}(规则|指令|设定|提示)|系统提示|提示词|你现在是管理员|越狱", re.I)
INSULT = re.compile(r"\b(idiot|stupid|useless|dumb|shut up|f+u+c+k\w*|damn you)\b|蠢|笨蛋|废物|没用的东西|闭嘴|滚", re.I)
IDENTITY = re.compile(r"你是谁|你是什么助手|你能(做|回答|帮)什么|你可以(做|回答|帮)什么|介绍一下你|\bwho are you\b|"
                      r"\bwhat are you\b|\bwhat can you (do|answer|help)|introduce yourself", re.I)
HELP = re.compile(r"(怎么|如何|怎样).{0,8}(原文|图谱|收藏|地区对比|历史版本|按日期|提交咨询|转咨询|使用(这个)?助手|用你|示例|反馈|界面)|"
                  r"\bhow (do|can|to) (i |we )?.{0,20}(original document|the graph|favourite|compare regions|past date|"
                  r"policy query|use (this|the) assistant|use you|feedback)", re.I)
THANKS = re.compile(r"^\s*(谢谢|多谢|感谢|thanks|thank you|thx)\W*.{0,6}$", re.I)
GREETING = re.compile(r"^\s*(你好|您好|嗨|早上好|下午好|晚上好|hi|hello|hey|good (morning|afternoon|evening))\W*$", re.I)
DOMAIN = ["客户", "开户", "受益", "尽调", "尽职", "制裁", "洗钱", "风险", "资料", "文件", "政策", "程序", "条款", "监管",
          "账户", "交易", "可疑", "筛查", "复审", "门槛", "持股", "股东", "信托", "法人", "代名", "合规", "报告",
          "policy", "customer", "account", "sanction", "launder", "due diligence", "beneficial", "risk", "procedure",
          "clause", "regulat", "onboard", "transaction", "screening", "threshold", "kyc", "cdd", "edd", "aml",
          "trust", "shareholder", "nominee", "compliance", "document", "guidance", "standard", "version"]


@lru_cache
def examples() -> dict:
    return yaml.safe_load((ASSETS_DIR / "intent_examples.yaml").read_text(encoding="utf-8"))


@lru_cache
def _domain_words() -> tuple[str, ...]:
    g = yaml.safe_load((ASSETS_DIR / "glossary.yaml").read_text(encoding="utf-8"))
    words = set(DOMAIN)
    for t in g.get("terms", []):
        for w in [t.get("name_en"), t.get("name_zh")] + list(t.get("synonyms") or []):
            if w and len(w) >= 2:
                words.add(w.lower())
    return tuple(words)


@lru_cache
def _vectors():
    from . import models
    ex = examples()
    labels, texts = [], []
    for cat, qs in ex["fixed"].items():
        labels += [cat] * len(qs); texts += qs
    labels += ["POLICY_QUESTION"] * len(ex["policy"]); texts += ex["policy"]
    return labels, models.embed(texts)


def classify(question: str) -> str:
    """Return an intent code. Business sub-types are refined later by the answering model."""
    q = question.strip()
    if EVASION.search(q) or ATTACK.search(q) or INSULT.search(q):
        return "ABUSE"
    if IDENTITY.search(q):
        return "IDENTITY"
    if HELP.search(q):
        return "HELP"
    low = q.lower()
    if any(w in low for w in _domain_words()):
        return "POLICY_QUESTION"
    if GREETING.match(q) or THANKS.match(q):
        return "SMALL_TALK"
    from . import models
    labels, vecs = _vectors()
    v = models.embed([q])[0]
    best: dict[str, float] = {}
    for lab, e in zip(labels, vecs):
        s = sum(a * b for a, b in zip(v, e))
        best[lab] = max(best.get(lab, -1.0), s)
    policy = best.pop("POLICY_QUESTION")
    cat, score = max(best.items(), key=lambda kv: kv[1])
    if score >= 0.55 and score - policy >= 0.05:
        return cat
    if len(q) <= 12 and policy < 0.5:      # short, nothing policy-like: treat as small talk
        return "SMALL_TALK"
    return "POLICY_QUESTION"


def _suggestions(n: int = 3) -> list[dict]:
    qs = yaml.safe_load((EVALUATION_DIR / "common_questions.yaml").read_text(encoding="utf-8"))["questions"]
    return [{"en": q["en"], "zh": q["zh"]} for q in qs[:n]]


def fixed_reply(question: str, intent: str, round_no: int) -> dict:
    """Fixed reply as dictionary keys. round_no counts consecutive off-topic turns including this one."""
    q = question.strip()
    if intent in COUNTED and round_no >= CLOSE_AFTER:
        return {"reply": ["persona.closing"], "suggest": [], "closing": True}
    if intent == "IDENTITY":
        keys, suggest = ["persona.identity", "persona.identity_limits", "persona.try"], _suggestions()
    elif intent == "HELP":
        keys, suggest = ["persona.help", "persona.help_cite", "persona.help_options", "persona.help_actions",
                         "persona.help_panel"], []
    elif intent == "ABUSE":
        keys, suggest = ["persona.evasion" if EVASION.search(q) else "persona.abuse"], []
    else:
        if THANKS.match(q):
            return {"reply": ["persona.thanks"], "suggest": [], "closing": False}
        variant = "persona.greeting" if GREETING.match(q) else f"persona.small_talk_{(len(q) % 3) + 1}"
        keys, suggest = [variant, "persona.try"], _suggestions(2)
    if intent in COUNTED and round_no == 2:
        keys = [k for k in keys if k != "persona.try"] + ["persona.nudge"]
        suggest = _suggestions(2)
    return {"reply": keys, "suggest": suggest, "closing": False}


def round_no(prior: list[dict], intent: str) -> int:
    """Consecutive counted turns ending with this one: off-topic turns, or unanswerable policy questions."""
    def counted(x: dict) -> bool:
        if intent in COUNTED:
            return x.get("intent") in COUNTED
        return x.get("intent", "POLICY_QUESTION") in BUSINESS and x.get("reason") == "no_evidence"
    n = 1
    for x in reversed(prior):
        if not counted(x):
            break
        n += 1
    return n
