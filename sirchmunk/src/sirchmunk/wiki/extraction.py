"""Immutable structural blocks with offsets into one normalized extraction."""

from __future__ import annotations

import hashlib
import re


_HEADING = re.compile(r"^(#{1,6})\s+(.+)$")


def split_blocks(text: str, version_id: str) -> list[dict]:
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    lines = text.splitlines(keepends=True)
    pieces: list[dict] = []
    heading: list[str] = []
    pending_start = 0
    offset = 0

    def add(end: int) -> None:
        value = text[pending_start:end]
        if value.strip():
            pieces.append({"block_id": "b_" + hashlib.sha256(f"{version_id}:{pending_start}:{end}".encode()).hexdigest()[:24],
                           "text": value, "start": pending_start, "end": end,
                           "heading_path": list(heading), "ordinal": len(pieces)})

    for line in lines:
        match = _HEADING.match(line.rstrip("\n"))
        if match and offset > pending_start:
            add(offset)
            pending_start = offset
        if match:
            level = len(match.group(1))
            heading = heading[:level - 1] + [match.group(2).strip()]
        elif not line.strip() and offset > pending_start:
            add(offset)
            pending_start = offset + len(line)
        offset += len(line)
    if pending_start < len(text):
        add(len(text))
    return pieces
