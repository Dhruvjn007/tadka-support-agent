"""Plays recorded conversations again on the real shop API, without Gemini: uv run python -m evals.replay

The models' answers are fixed, so this finds mistakes in everything around them: tools, limits, checks and the shop.
It cannot tell whether a new instruction makes the assistant better; only evals.run can.
To record again from the passed conversations of a run: uv run python -m evals.replay --save NAME
"""

import asyncio
import json
import sys
from pathlib import Path

from .golden import CASES
from .harness import Recorder, Replay, recorder, running, talk
from .run import load
from .score import problems

FILE = Path(__file__).parent / "recordings.json"
BY_ID = {case.id: case for case in CASES}


def save(names: list[str]) -> None:
    rows = {}
    for name in names:
        rows |= load(name)
    # Held-out conversations stay out, so nobody reads their answers by accident.
    good = {
        i: row["said"] for i, row in rows.items() if i in BY_ID and not BY_ID[i].held_out and not problems(BY_ID[i], row["seen"])
    }
    lines = [f"{json.dumps(i)}: {json.dumps(good[i], ensure_ascii=False)}" for i in sorted(good)]
    FILE.write_text("{\n" + ",\n".join(lines) + "\n}\n", encoding="utf-8", newline="\n")
    print(f"Saved {len(good)} conversations")


async def main() -> int:
    recorded = json.loads(FILE.read_text(encoding="utf-8"))
    chosen = [(BY_ID[i], said) for i, said in recorded.items() if i in BY_ID]
    slots, failed = asyncio.Semaphore(8), 0
    async with running(Replay(), port=5058, small_only=True) as (shop, agent, app, _):

        async def one(case, said):
            nonlocal failed
            async with slots:
                notes = Recorder(said)
                recorder.set(notes)
                try:
                    found = problems(case, await talk(shop, agent, app, case.orders, case.messages))
                except Exception as error:  # noqa: BLE001 - one broken conversation must not stop the rest
                    found = [f"{type(error).__name__}: {error}"]
                if notes.script:
                    found.append("the assistant no longer asks the model for everything that was recorded")
            failed += bool(found)
            print("FAIL" if found else "ok  ", case.id, *(f"\n       ! {problem}" for problem in found))

        await asyncio.gather(*(one(case, said) for case, said in chosen))
    print(f"{len(chosen) - failed} of {len(chosen)} recorded conversations still work")
    return 1 if failed or not chosen else 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    if sys.argv[1:2] == ["--save"]:
        save(sys.argv[2:])
    else:
        sys.exit(asyncio.run(main()))
