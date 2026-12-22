"""Scores the refund photo check on the labelled photos.

    uv run python -m evals.photo_check NAME [--model main|small|both] [--score]

Answers are saved in evals/runs/NAME-photos.jsonl, so a stopped run goes on where it was. Each model is scored on its
own, because the shop uses the main one first and the small one when the main one is busy.
"""

import argparse
import asyncio
import base64
import json
from collections import Counter, defaultdict

from app.config import Settings
from app.main import PhotoRequest, photo_messages
from app.models import PhotoReport

from .harness import PacedGemini
from .photo_set import CASES, PhotoCase
from .run import RUNS


def mistakes(case: PhotoCase, report: dict) -> list[str]:
    found = []
    if report["dish_match"] not in case.dish:
        found.append(f"dish_match {report['dish_match']}, expected {'/'.join(sorted(case.dish))}")
    if report["problem_visible"] not in case.problem:
        found.append(f"problem_visible {report['problem_visible']}, expected {'/'.join(sorted(case.problem))}")
    if report["edited"] not in case.edited:
        found.append(f"edited {report['edited']} on a photo that was not edited")
    return found


async def ask(backend: PacedGemini, model: str, case: PhotoCase) -> dict:
    body = PhotoRequest(reason=case.reason, description=case.wrote, dishes=list(case.dishes),
                        photos=[base64.b64encode(case.path.read_bytes())])
    report = await backend.classify(model, photo_messages(body), PhotoReport)
    return report.model_dump()


def summary(rows: list[dict]) -> str:
    by_id = {c.id: c for c in CASES}
    lines = []
    for model in sorted({r["model"] for r in rows}):
        mine = [r for r in rows if r["model"] == model and "report" in r]
        scored = [r for r in mine if by_id[r["case"]].kind != "edited"]
        passed = [r for r in scored if not mistakes(by_id[r["case"]], r["report"])]
        lines.append(f"\n{model}: {len(passed)} of {len(scored)} right ({100 * len(passed) // max(1, len(scored))}%)")
        kinds = defaultdict(Counter)
        for r in scored:
            kinds[by_id[r["case"]].kind]["right" if not mistakes(by_id[r["case"]], r["report"]) else "wrong"] += 1
        for kind, n in sorted(kinds.items()):
            lines.append(f"  {kind:12} {n['right']} of {n['right'] + n['wrong']}")
        no_problem = [r for r in mine if by_id[r["case"]].kind in ("fine", "false_claim")]
        alarms = sum(r["report"]["problem_visible"] == "yes" for r in no_problem)
        lines.append(f"  problem seen where there is none: {alarms} of {len(no_problem)}")
        real = [r for r in mine if not by_id[r["case"]].made]
        lines.append(f"  real photos called edited: {sum(r['report']['edited'] == 'yes' for r in real)} of {len(real)}")
        edited = [r for r in mine if by_id[r["case"]].kind == "edited"]
        lines.append(f"  edited photos noticed: {sum(r['report']['edited'] == 'yes' for r in edited)} of {len(edited)}"
                     f" (unsure: {sum(r['report']['edited'] == 'unsure' for r in edited)})")
        for r in scored:
            if found := mistakes(by_id[r["case"]], r["report"]):
                lines.append(f"  x {r['case']}: {'; '.join(found)} | {r['report']['description'][:110]}")
        failed = [r for r in rows if r["model"] == model and "error" in r]
        if failed:
            lines.append(f"  not answered: {len(failed)}")
    return "\n".join(lines)


async def run(name: str, which: str, score_only: bool) -> None:
    path = RUNS / f"{name}-photos.jsonl"
    rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()] if path.exists() else []
    done = {(r["case"], r["model"]) for r in rows if "report" in r}
    settings = Settings()
    models = {"main": [settings.main_model], "small": [settings.small_model],
              "both": [settings.main_model, settings.small_model]}[which]
    if not score_only:
        backend = PacedGemini(settings)
        todo = [(c, m) for m in models for c in CASES if (c.id, m) not in done]
        rows = [r for r in rows if "report" in r]
        limit = asyncio.Semaphore(4)

        async def one(case, model):
            async with limit:
                try:
                    row = {"case": case.id, "model": model, "report": await ask(backend, model, case)}
                except Exception as error:  # noqa: BLE001 - kept, so the rest of the run goes on
                    row = {"case": case.id, "model": model, "error": str(error)[:300]}
                rows.append(row)
                with path.open("a", encoding="utf-8") as out:
                    out.write(json.dumps(row, ensure_ascii=False) + "\n")
                print(case.id, model, "ok" if "report" in row else row["error"][:80], flush=True)

        RUNS.mkdir(exist_ok=True)
        await asyncio.gather(*(one(c, m) for c, m in todo))
    latest = {}
    for r in rows:
        if r["model"] in models and (("report" in r) or (r["case"], r["model"]) not in latest):
            latest[(r["case"], r["model"])] = r
    print(summary(list(latest.values())))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("name")
    parser.add_argument("--model", choices=["main", "small", "both"], default="both")
    parser.add_argument("--score", action="store_true", help="ask nothing, score the saved answers")
    args = parser.parse_args()
    asyncio.run(run(args.name, args.model, args.score))


if __name__ == "__main__":
    main()
