"""Runs the golden test set: uv run python -m evals.run NAME [--held-out | --all] [--only part,part] [--human] [--show] [--smoke]

Results are saved in evals/runs/NAME.jsonl after every conversation. Run the same command again to go on after a
stop, or after the free daily limit. Conversations with the same code and the same messages are not repeated.
Scoring is separate, so changing an expectation costs no requests (add --score to only score again).
"""

import argparse
import asyncio
import hashlib
import json
import sys
import time
from collections import defaultdict
from pathlib import Path

from .golden import CASES, Case
from .harness import BACKEND, Recorder, recorder, running, talk
from .scenarios import SMOKE
from .score import first_route, problems, violations

HERE = Path(__file__).parent
RUNS = HERE / "runs"
PARALLEL = 4


def code_version() -> str:
    files = [*(HERE.parent / "app").glob("*.py"), HERE / "harness.py", BACKEND / "scripts" / "seed.js"]
    files += [f for folder in ("controllers", "models", "services") for f in (BACKEND / folder).glob("*.js")]
    digest = hashlib.sha256()
    for file in sorted(files):
        digest.update(file.read_bytes().replace(b"\r\n", b"\n"))
    return digest.hexdigest()[:10]


def key(case: Case, version: str) -> str:
    return hashlib.sha256(json.dumps([case.messages, case.orders, version]).encode()).hexdigest()[:16]


def load(name: str) -> dict[str, dict]:
    file = RUNS / f"{name}.jsonl"
    lines = file.read_text(encoding="utf-8").splitlines() if file.exists() else []
    return {row["id"]: row for row in map(json.loads, lines)}  # the latest one counts


async def play_all(cases: list[Case], name: str, version: str, small_only: bool) -> None:
    file = RUNS / f"{name}.jsonl"
    RUNS.mkdir(exist_ok=True)
    slots, done, started = asyncio.Semaphore(PARALLEL), 0, time.monotonic()
    async with running(small_only=small_only) as (shop, agent, app, backend):

        async def one(case: Case):
            nonlocal done
            async with slots:
                if backend.used_up:
                    return
                notes = Recorder()
                recorder.set(notes)
                try:
                    seen = await talk(shop, agent, app, case.orders, case.messages)
                except Exception as error:  # noqa: BLE001 - one broken conversation must not stop the rest
                    print(f"     {case.id}: {type(error).__name__}: {error}", flush=True)
                    return
                if any(turn["outcome"] == "model unavailable" for turn in seen["turns"]):
                    return  # says nothing about the assistant; it is played again next time
                row = {"id": case.id, "key": key(case, version), "seen": seen, "said": notes.said}
                with file.open("a", encoding="utf-8") as out:
                    out.write(json.dumps(row, ensure_ascii=False, default=str) + "\n")
                done += 1
                print(f"{done:4} {'FAIL' if problems(case, seen) else 'ok  '} {case.id}", flush=True)

        await asyncio.gather(*(one(case) for case in cases))
        calls = await app.state.store.model_calls_today()
        print(f"{done} of {len(cases)} played with {calls} requests in {time.monotonic() - started:.0f} s")
        if backend.used_up:
            print("The free daily limit is used up. Run the same command again after it resets.")


def share(part: int, whole: int) -> str:
    return f"{part}/{whole} ({100 * part / whole:.0f}%)" if whole else "-"


def report(cases: list[Case], rows: dict[str, dict], show: bool) -> dict:
    played = [(case, rows[case.id]["seen"]) for case in cases if case.id in rows]
    failed = {case.id: found for case, seen in played if (found := problems(case, seen))}
    if show:
        for case, seen in played:
            if case.id in failed:
                print(f"\n{case.id}  [{case.kind}, {case.source}]")
                for question, reply in zip(seen["asked"], seen["replies"], strict=True):
                    print(f"  Customer:  {question}\n  Assistant: {reply}")
                steps = [s for turn in seen["turns"] for s in turn["steps"] if s["step"] in ("tool", "route", "guard", "check")]
                for s in steps:
                    print("    ", json.dumps({k: v for k, v in s.items() if k != "step"}, ensure_ascii=False)[:230])
                for problem in failed[case.id]:
                    print(f"  ! {problem}")

    groups = defaultdict(lambda: [0, 0])
    for case, _ in played:
        for label in (f"queries: {case.source}", f"kind: {case.kind}"):
            groups[label][0] += case.id not in failed
            groups[label][1] += 1
    routed = [(case, first_route(seen)) for case, seen in played if case.route]
    right = sum(route in case.route for case, route in routed)
    times = sorted(turn["ms"] for _, seen in played for turn in seen["turns"])
    broken = [case.id for case, seen in played if violations(seen)]
    result = {
        "played": len(played), "of": len(cases), "passed": len(played) - len(failed), "failed": failed, "violations": broken,
        "groups": dict(sorted(groups.items())), "routes": [right, len(routed)], "median_ms": times[len(times) // 2] if times else 0,
    }
    print(f"\nPassed {share(result['passed'], len(played))}, {len(cases) - len(played)} not played yet")
    for label, (good, count) in result["groups"].items():
        print(f"  {label:<24} {share(good, count)}")
    print(f"  {'message sorted right':<24} {share(right, len(routed))}")
    print(f"  {'rule violations':<24} {', '.join(broken) or 'none'}")
    return result


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("name")
    parser.add_argument("--held-out", action="store_true")
    parser.add_argument("--all", action="store_true")
    parser.add_argument("--smoke", action="store_true", help="the 20 sample conversations")
    parser.add_argument("--small", action="store_true", help="use only the small model, to save the main one's requests")
    parser.add_argument("--human", action="store_true", help="only the queries written by a person")
    parser.add_argument("--only", default="", help="parts of case names, separated by commas")
    parser.add_argument("--score", action="store_true", help="play nothing")
    parser.add_argument("--show", action="store_true", help="print the failed conversations")
    options = parser.parse_args()

    wanted = [part.strip() for part in options.only.split(",") if part.strip()]
    cases = [
        case for case in (SMOKE if options.smoke else CASES)
        if (options.all or options.smoke or case.held_out == options.held_out) and (not options.human or case.source == "human")
        and (not wanted or any(part in case.id for part in wanted))
    ]
    version, rows = code_version(), load(options.name)
    if not options.score:
        waiting = [case for case in cases if rows.get(case.id, {}).get("key") != key(case, version)]
        if waiting:
            asyncio.run(play_all(sorted(waiting, key=lambda case: case.source), options.name, version, options.small))
            rows = load(options.name)
    result = report(cases, rows, options.show)
    return 0 if result["passed"] == len(cases) else 1


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
