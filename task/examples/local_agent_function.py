"""Invoke one Python entry point in the agent's own environment."""

import asyncio
import inspect
import json
import runpy
import sys
from contextlib import redirect_stdout
from pathlib import Path


async def main() -> None:
    script = Path(sys.argv[1]).resolve()
    instruction = json.load(sys.stdin)["instruction"]
    sys.path.insert(0, str(Path.cwd()))
    sys.path.insert(0, str(script.parent))
    with redirect_stdout(sys.stderr):
        namespace = runpy.run_path(str(script))
        answer = namespace[sys.argv[2]](instruction)
        if inspect.isawaitable(answer):
            answer = await answer
    json.dump({"answer": answer} if isinstance(answer, str) else answer, sys.stdout, allow_nan=False)


if __name__ == "__main__":
    asyncio.run(main())
