"""One page with the results of a run and every conversation: uv run python -m evals.page NAME [--held-out]"""

import json
import sys
from html import escape

from .golden import CASES
from .run import RUNS, load, report, share

STYLE = """body{font:15px/1.5 system-ui,sans-serif;max-width:900px;margin:2rem auto;padding:0 1rem;color-scheme:light dark}
table{border-collapse:collapse}td,th{padding:.25rem 1.5rem .25rem 0;text-align:left;border-bottom:1px solid #8885}
td.n{text-align:right;font-variant-numeric:tabular-nums}details{border-bottom:1px solid #8885;padding:.4rem 0}
summary{cursor:pointer}pre{white-space:pre-wrap;font-size:12px;opacity:.8}.why{border-left:3px solid #d33;padding-left:.6rem}"""


def conversation(case, seen: dict, why: list[str]) -> str:
    lines = [f"<p><b>Customer:</b> {escape(q)}<br><b>Assistant:</b> {escape(a)}</p>" for q, a in zip(seen["asked"], seen["replies"], strict=True)]
    steps = "\n".join(json.dumps(step, ensure_ascii=False) for turn in seen["turns"] for step in turn["steps"])
    problems = f"<div class=why>{'<br>'.join(map(escape, why))}</div>" if why else ""
    end = f"Orders before: {', '.join(case.orders) or 'none'}. Cart after: {seen['cart']}. Ticket: {'yes' if seen['ticket'] else 'no'}."
    return (
        f"<details{' open' if why else ''}><summary>{'✗ failed' if why else '✓ passed'} · {escape(case.id)} · {case.kind}</summary>"
        f"{problems}{''.join(lines)}<p>{escape(end)}</p><pre>{escape(steps)}</pre></details>"
    )


def main(name: str, held_out: bool) -> None:
    cases, rows = [case for case in CASES if case.held_out == held_out], load(name)
    result = report(cases, rows, show=False)
    groups = "".join(f"<tr><td>{escape(label)}<td class=n>{share(*numbers)}" for label, numbers in result["groups"].items())
    played = sorted((case for case in cases if case.id in rows), key=lambda case: case.id not in result["failed"])
    body = "".join(conversation(case, rows[case.id]["seen"], result["failed"].get(case.id, [])) for case in played)
    part = "held-out" if held_out else "development"
    page = (
        f"<!DOCTYPE html><html lang=en><meta charset=utf-8><meta name=viewport content='width=device-width'><title>Tadka evals: {escape(name)}</title>"
        f"<style>{STYLE}</style><h1>Run “{escape(name)}”, {part} set</h1>"
        f"<p>{share(result['passed'], result['played'])} passed. {result['of'] - result['played']} of {result['of']} not played yet. "
        f"Rule violations: {len(result['violations'])}.</p>"
        f"<table><tr><th>Group<th>Passed{groups}<tr><td>message sorted right<td class=n>{share(*result['routes'])}</table>"
        f"<h2>Conversations</h2>{body}"
    )
    file = RUNS / f"{name}{'-held-out' if held_out else ''}.html"
    file.write_text(page, encoding="utf-8")
    print(f"\nWritten to {file}")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main(sys.argv[1], "--held-out" in sys.argv)
