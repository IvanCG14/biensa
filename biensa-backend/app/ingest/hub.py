"""Difusión en memoria hacia WebSockets, por código de sujeto. Cola por cliente con descarte del más antiguo (cliente lento no frena la ingesta)."""
import asyncio
from collections import defaultdict


class Hub:
    def __init__(self):
        self._subs: dict[str, set[asyncio.Queue]] = defaultdict(set)

    def subscribe(self, code: str, q: asyncio.Queue): self._subs[code].add(q)

    def unsubscribe(self, code: str, q: asyncio.Queue):
        self._subs[code].discard(q)
        if not self._subs[code]:
            self._subs.pop(code, None)

    def publish(self, code: str | None, event: dict):
        if not code:
            return
        for q in list(self._subs.get(code, ())):
            if q.full():
                try: q.get_nowait()
                except asyncio.QueueEmpty: pass
            q.put_nowait(event)
