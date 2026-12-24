"""Divide the test modules between the jobs of a hosted run, and hold them to the whole suite.

`tests/parallel.py --shard I/N` runs the part `split` gives job I of N. Each job works
its part out by itself from the same checkout, so the parts of one N are disjoint and
together are every module given: a module the weights do not name is still in one of
them. A job that passed leaves a receipt, the modules it ran with the seconds of each,
beside its coverage data. `tests/parallel.py --join` reads all of them and compares
what ran with the suite, since a job missing from the workflow or an artifact that was
not uploaded would otherwise leave modules unrun and the run green.

The weights are the seconds a hosted runner took, kept in `WEIGHTS` for the modules of
`HEAVY` seconds and more: the rest are alike enough for one figure, `LIGHT`, and a
table of them all would go stale with every change. A stale weight makes the jobs
uneven and loses nothing. `tests/parallel.py --reweigh DIR` writes the table again
from the receipts of a run.

This file imports nothing of the repository, so `tests/parallel.py` may import it
without the `tests` package, whose import moves the environment.
"""

from __future__ import annotations

import json
from collections import Counter
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import NamedTuple

#: Seconds by module, for the modules of `HEAVY` seconds and more.
WEIGHTS = Path(__file__).resolve().parent / "shard_seconds.json"
HEAVY = 30
#: What a module that `WEIGHTS` does not name counts for, about the average of those.
LIGHT = 8
#: The receipt's name, in the directory of the coverage data it stands for.
RECEIPT = "shard.json"


class Shard(NamedTuple):
    """Job `part` of `parts`, counted from 1."""

    part: int
    parts: int


@dataclass(frozen=True)
class Receipt:
    """The modules one job ran, all of which passed, with the seconds of each."""

    shard: Shard
    seconds: Mapping[str, float]


def parse(text: str) -> Shard:
    """`2/4` as a `Shard`; anything but a job of that many is a `ValueError`."""

    index, slash, count = text.partition("/")
    if not (slash and index.isdecimal() and count.isdecimal()):
        raise ValueError(f"{text!r} is not I/N, such as 2/4")
    shard = Shard(int(index), int(count))
    if not 1 <= shard.part <= shard.parts:
        raise ValueError(f"{text!r} names no shard: I goes from 1 to N")
    return shard


def read_weights(path: Path = WEIGHTS) -> dict[str, float]:
    return dict(json.loads(path.read_text(encoding="utf-8")))


def split(modules: Iterable[str], count: int, weights: Mapping[str, float]) -> list[list[str]]:
    """`modules` in `count` parts of about the same weight: each, the heaviest first, to the lightest."""

    parts: list[list[str]] = [[] for _ in range(count)]
    loads = [0.0] * count
    for module in sorted(set(modules), key=lambda name: (-weights.get(name, LIGHT), name)):
        lightest = loads.index(min(loads))
        parts[lightest].append(module)
        loads[lightest] += weights.get(module, LIGHT)
    return parts


def write_receipt(path: Path, receipt: Receipt) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    record = {**receipt.shard._asdict(), "seconds": dict(receipt.seconds)}
    path.write_text(json.dumps(record, indent=1, sort_keys=True), encoding="utf-8", newline="\n")


def read_receipts(directory: Path) -> dict[Path, Receipt]:
    """Every receipt under `directory`, by its file."""

    found = {}
    for path in sorted(directory.rglob(RECEIPT)):
        record = json.loads(path.read_text(encoding="utf-8"))
        found[path] = Receipt(Shard(record["part"], record["parts"]), record["seconds"])
    return found


def complaints(receipts: Sequence[Receipt], suite: Iterable[str]) -> list[str]:
    """What keeps `receipts` from standing for one run of the whole `suite`; empty when they do."""

    if not receipts:
        return ["no shard left a receipt"]
    said = []
    counts = sorted({receipt.shard.parts for receipt in receipts})
    if len(counts) > 1:
        said.append(f"the shards are of different divisions: into {', '.join(map(str, counts))}")
    came = Counter(receipt.shard.part for receipt in receipts)
    absent = [str(index) for index in range(1, counts[-1] + 1) if index not in came]
    if absent:
        said.append(f"no receipt of shard {', '.join(absent)} of {counts[-1]}")
    ran = Counter(module for receipt in receipts for module in receipt.seconds)
    expected = set(suite)
    for what, modules in (
        ("ran in no shard", expected - set(ran)),
        ("ran and is not in the suite", set(ran) - expected),
        ("ran in more than one shard", {module for module, times in ran.items() if times > 1}),
    ):
        said += [f"{module} {what}" for module in sorted(modules)]
    return said


def reweigh(receipts: Iterable[Receipt], path: Path = WEIGHTS) -> dict[str, float]:
    """Write the modules of `HEAVY` seconds and more in `receipts` as the weights, and answer them."""

    heavy = {
        module: round(seconds)
        for receipt in receipts
        for module, seconds in sorted(receipt.seconds.items())
        if seconds >= HEAVY
    }
    text = json.dumps(heavy, indent=2, sort_keys=True)
    path.write_text(f"{text}\n", encoding="utf-8", newline="\n")
    return dict(heavy)
