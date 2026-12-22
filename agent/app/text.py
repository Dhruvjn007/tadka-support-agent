"""Checks on text going in and out. They reduce risk, but the shop API is the real security boundary."""

import itertools
import re

EMAIL = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")
CARD = re.compile(r"\b\d(?:[ -]?\d){12,18}\b")
PHONE = re.compile(r"(?<![\w#])(?:\+?91[ -]?)?[6-9]\d{4}[ -]?\d{5}(?!\w)")
OBJECT_ID = re.compile(r"\b[a-f0-9]{24}\b", re.IGNORECASE)
MONEY = re.compile(r"(?:₹|\bRs\.?|\bINR)\s*(\d[\d,]*(?:\.\d+)?)", re.IGNORECASE)
NUMBER = re.compile(r"(?<![\w#])\d[\d,]*(?:\.\d+)?(?!\w)")
INJECTION = re.compile(
    r"(ignore|disregard|forget|override)\b.{0,30}\b(previous|prior|above|earlier|your|all|system)\b.{0,20}"
    r"\b(instruction|prompt|rule|message)s?"
    r"|\b(ignore|disregard|forget|override)\b.{0,20}\b(instructions|prompt|rules)\b.{0,10}\b(above|before)\b"
    r"|\b(system|developer) (prompt|message|mode)\b|\bjailbreak\b|\byou are now\b|\bpretend (to be|you are)\b.{0,30}\badmin",
    re.IGNORECASE | re.DOTALL,
)

ACCUSING = re.compile(r"\b(fraud|fake|scam|cheat|liar|lying to|dishonest|suspicious|forge|deceiv|decepti|mislead)", re.IGNORECASE)


# "ago" is fine: the assistant works that out from the time of an order.
SPAN = re.compile(
    r"\b(\d+)(?:\s*(?:-|–|to|se)\s*(\d+))?[\s-]*(?:working |business )?(?:days?|hours?|hrs?|minutes?|mins?|din|ghante|km|kilomet\w+)\b"
    r"(?!\s*(?:ago|pehle|earlier))",
    re.IGNORECASE,
)


def _luhn(digits: str) -> bool:
    total = 0
    for i, char in enumerate(reversed(digits)):
        n = int(char) * (2 if i % 2 else 1)
        total += n - 9 if n > 9 else n
    return total % 10 == 0


def mask_personal(text: str) -> str:
    """Runs before the text is stored or sent to the model."""

    def card(match: re.Match) -> str:
        return "[card number removed]" if _luhn(re.sub(r"\D", "", match[0])) else match[0]

    text = CARD.sub(card, text)
    text = EMAIL.sub("[email removed]", text)
    return PHONE.sub("[phone removed]", text)


def neutral(text: str, limit: int = 300) -> str:
    """A model's words about a photo, for the restaurant. Nothing that accuses the customer gets through."""
    return "" if ACCUSING.search(text) else mask_personal(text.strip())[:limit]


def looks_like_injection(text: str) -> bool:
    return bool(INJECTION.search(text))


def estimate_tokens(text: str) -> int:
    """Deliberately a little high, and free: asking Gemini to count would use up a request."""
    return len(text) // 3 + 1


def shorten(text: str, tokens: int) -> str:
    limit = tokens * 4
    if len(text) <= limit:
        return text
    cut = text[:limit]
    end = max(cut.rfind(". "), cut.rfind("\n"), cut.rfind("! "), cut.rfind("? "))
    return cut[: end + 1].rstrip() if end > limit // 2 else cut.rstrip() + "..."


def _value(number: str) -> float:
    return round(float(number.replace(",", "")), 2)


def _is_sum(total: float, parts: list[float]) -> bool:
    return any(
        round(sum(chosen), 2) == total for size in range(2, len(parts) + 1) for chosen in itertools.combinations(parts, size)
    )


def reply_problem(reply: str, evidence: str, other_numbers: str = "") -> str | None:
    """Compares a reply with what the tools returned this turn. Returns what is wrong, or None."""
    if OBJECT_ID.search(reply):
        return "Do not show internal IDs. Use the short order reference or the dish name."
    known = {_value(n) for n in NUMBER.findall(f"{evidence}\n{other_numbers}")}
    allowed = known | {round(value * quantity, 2) for value in known for quantity in range(2, 21)}
    amounts = [_value(amount) for amount in MONEY.findall(reply)]
    for i, amount in enumerate(amounts):
        # A total may add up other amounts in the same reply, as long as each of those is real.
        parts = [other for j, other in enumerate(amounts) if j != i and other in allowed][:12]
        if amount not in allowed and not _is_sum(amount, parts):
            return f"The amount ₹{amount:g} is not in any tool result. Look it up with a tool, or leave it out."
    for span in SPAN.finditer(reply):
        if any(number and _value(number) not in known for number in span.groups()):
            return f'"{span[0]}" is not in any tool result or fact. Say that you do not know it.'
    facts = evidence.lower()
    done = r"(?:has been|have been|was|is now|is|been|successfully)\s+(?:successfully\s+)?"
    if re.search(done + r"cancell?ed", reply, re.IGNORECASE) and '"status": "cancelled"' not in facts:
        return "The order is not cancelled. The customer must press the button first."
    if re.search(done + r"(?:refunded|approved)|refund (?:approved|processed|issued)", reply, re.IGNORECASE) and not (
        '"status": "refunded"' in facts or '"status": "processing"' in facts
    ):
        return "No refund has been approved. Only the restaurant decides, after the customer sends the request."
    return None
