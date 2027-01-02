"""The library: what is saved, who may see it, and the queue that reads it.

A file is saved under the person's folder, and its row says what it is once it has been checked by its bytes. Reading
runs in this server's own workers (two at a time); each step is stored as it finishes, so a restart, or another server
that takes the item over, pays for no step twice. A step that fails for a reason that may pass is tried again, three
times in all; a file that can't be read fails at once, with the reason."""

from __future__ import annotations

import asyncio
import contextlib
import hashlib
import logging
import math
import os
import re
import shutil
from collections.abc import AsyncIterator, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, cast
from uuid import UUID, uuid4

from keystone.agents import Keystone
from keystone.core.errors import KeystoneError
from keystone.models import ConfiguredModels
from keystone.server.errors import Refused
from psycopg.rows import DictRow
from psycopg.types.json import Jsonb

from dezent.database import Database
from dezent.library import media
from dezent.library.media import MediaError
from dezent.library.reading import BATCH, MATCH_FLOOR, TRIES, Eyes, Reading, nearness, parse, vector_bytes, whole
from dezent.library.store import Store
from dezent.settings import Settings

log = logging.getLogger("dezent.library")
MAX_ATTEMPTS = 3
RETRY_S = 20.0
"""Between tries, times the number of the try."""
IDLE_S = 2.0
WORKERS = 2
ALIVE_S = 60.0
MOST_STARTS = 8
"""Times an item is started at all: one that takes the server down with it does not do so for ever."""
FOUND_EACH = 5
UNREADABLE = "[unreadable]"
PARTS_NOTE = "the picture has more parts than are read: the first {n} are"
EXT = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "video/mp4": ".mp4",
    "video/quicktime": ".mov",
    "video/webm": ".webm",
}
NAME_BAD = re.compile(r"[\x00-\x1f\x7f/\\]")
SNIPPET = 300


@dataclass
class Unit:
    """One picture, or one frame of a video: its label for the model, its file, and its second."""

    label: str
    at: float | None
    path: Path | None


class Library:
    def __init__(
        self, db: Database, keystone: Keystone, settings: Settings, folder: Path, transport: Any = None
    ) -> None:
        self.db = db
        self.store = Store(db)
        self.folder = folder
        self.quota = int(settings.library_quota_gb * 1024**3)
        self.eyes = Eyes(cast(ConfiguredModels, keystone.models), settings, transport)
        self._wake = asyncio.Event()
        self._thumbs = asyncio.Semaphore(2)
        self._workers: list[asyncio.Task[None]] = []

    # --- the queue ---------------------------------------------------------------------------------------------------

    async def open(self) -> None:
        self.folder.mkdir(parents=True, exist_ok=True)
        self._workers = [asyncio.create_task(self._work(), name=f"library-worker-{i}") for i in range(WORKERS)]

    async def close(self) -> None:
        for task in self._workers:
            task.cancel()
        for task in self._workers:
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await task
        self._workers = []

    async def _work(self) -> None:
        while True:
            try:
                row = await self.store.claim()
            except Exception:
                log.exception("the library queue could not be read")
                await asyncio.sleep(IDLE_S)
                continue
            if row is None:
                self._wake.clear()
                with contextlib.suppress(TimeoutError):
                    await asyncio.wait_for(self._wake.wait(), IDLE_S)
                continue
            await self._read(row)

    def wake(self) -> None:
        self._wake.set()

    # --- saving ------------------------------------------------------------------------------------------------------

    async def save(
        self,
        owner: UUID,
        name: str,
        chunks: AsyncIterator[bytes],
        declared: int | None,
        *,
        source: str = "upload",
        source_address: str | None = None,
    ) -> tuple[DictRow, bool]:
        """The item for a file sent by a person, and whether it is new. A file they already have is not kept twice.
        `source` and `source_address` say where it came from (a computer's folder, see sources.py)."""
        used = await self.store.used(owner)
        if declared is not None and (declared > media.VIDEO_BYTES or used + declared > self.quota):
            raise _too_big(declared, used, self.quota)
        folder = self.folder / str(owner)
        folder.mkdir(parents=True, exist_ok=True)
        tmp = folder / f"{uuid4().hex}.part"
        digest, size, head, kind = hashlib.sha256(), 0, b"", None
        try:
            with open(tmp, "wb") as out:  # noqa: ASYNC230 - chunks of up to 64 KB, written as they come
                async for chunk in chunks:
                    size += len(chunk)
                    if size > media.VIDEO_BYTES or used + size > self.quota:
                        raise _too_big(size, used, self.quota)
                    if len(head) < 64:
                        head += chunk[: 64 - len(head)]
                    if kind is None and len(head) >= 12:
                        kind = media.kind_of(head)
                        if kind is None:
                            raise Refused(422, "library.type", "this is not a JPEG, PNG, WebP, MP4, MOV or WebM file")
                    if kind == "picture" and size > media.PICTURE_BYTES:
                        raise _too_big(size, used, self.quota, limit=media.PICTURE_BYTES)
                    digest.update(chunk)
                    out.write(chunk)
            if size == 0:
                raise Refused(422, "library.empty", "the file is empty")
            if kind is None:
                kind = media.kind_of(head)
                if kind is None:
                    raise Refused(422, "library.type", "this is not a JPEG, PNG, WebP, MP4, MOV or WebM file")
            sha = digest.hexdigest()
            found = await self.store.by_hash(owner, sha)
            if found is not None:
                tmp.unlink(missing_ok=True)
                return found, False
            try:
                probed = await media.probe(tmp)
                if kind == "video" and not probed.seconds and head.startswith(media.WEBM):
                    await media.remux(tmp, ready := tmp.with_suffix(".whole.part"))  # recorded in a browser: no length
                    os.replace(ready, tmp)
                    size, probed = tmp.stat().st_size, await media.probe(tmp)
                width, height, seconds = media.check(probed, kind)
            except MediaError as exc:
                raise Refused(422, "library.unreadable", exc.message, fix=exc.fix) from exc
        except BaseException:
            tmp.unlink(missing_ok=True)
            tmp.with_suffix(".whole.part").unlink(missing_ok=True)
            raise
        media_type, ext = _format(kind, head)
        item = uuid4()
        rel = f"{owner}/{item}{ext}"
        os.replace(tmp, self.folder / rel)
        row = await self.store.add_item(
            owner,
            {
                "id": item,
                "sha256": sha,
                "name": _name(name),
                "kind": kind,
                "media_type": media_type,
                "bytes": size,
                "width": width,
                "height": height,
                "seconds": seconds,
                "path": rel,
                "source": source,
                "source_address": source_address,
                "read_with": _json(self.eyes.read_with()),
            },
        )
        if row is None:  # the same file arrived at the same moment, from this person
            (self.folder / rel).unlink(missing_ok=True)
            found = await self.store.by_hash(owner, sha)
            if found is None:
                raise Refused(409, "library.busy", "the file was saved at the same moment: send it again")
            return found, False
        self.wake()
        return row, True

    # --- reading one item --------------------------------------------------------------------------------------------

    async def _read(self, row: DictRow) -> None:
        item, owner = row["id"], row["owner"]
        work = self.folder / str(owner) / "work" / str(item)
        if row["attempts"] > MOST_STARTS:
            await self.store.fail(item, "reading it was started many times and never ended")
            return
        alive = asyncio.create_task(self._alive(item))
        try:
            await self._steps(row, work)
        except asyncio.CancelledError:
            with contextlib.suppress(Exception):
                await self.store.give_back(item)
            raise
        except MediaError as exc:
            await self.store.fail(item, exc.message)
        except Exception as exc:  # a step that may pass on another try
            problem = _why(exc)[:400]
            if row["attempts"] < MAX_ATTEMPTS:
                log.warning("reading %s failed, tried again: %s", item, problem)
                await self.store.retry_later(item, problem, RETRY_S * row["attempts"])
            else:
                log.warning("reading %s failed for good: %s", item, problem)
                await self.store.fail(item, problem)
        finally:
            alive.cancel()
            shutil.rmtree(work, ignore_errors=True)

    async def _alive(self, item: UUID) -> None:
        while True:
            await asyncio.sleep(ALIVE_S)
            with contextlib.suppress(Exception):
                await self.store.alive(item)

    async def _steps(self, row: DictRow, work: Path) -> None:
        item, owner = row["id"], row["owner"]
        path = self.folder / row["path"]
        work.mkdir(parents=True, exist_ok=True)  # noqa: ASYNC240 - a folder, made at once
        done = await self.store.steps_done(item)
        notes: list[str] = []
        units, sound = await self._plan(row, path, work, notes)
        batches = [units[i : i + BATCH] for i in range(0, len(units), BATCH)]
        pieces = math.ceil((row["seconds"] or 0.0) / 30) if sound else 0
        expected = len(batches) + pieces + 1
        readings: list[Reading] = []
        for b, batch in enumerate(batches):
            step = f"seen:{b}"
            if step in done:
                continue
            for u in batch:
                if u.path is None and u.at is not None:  # a frame is made when its batch is read, not before
                    u.path = await media.frame(path, u.at, work / f"frame-{u.at:09.3f}.jpg")
            parts = [(u.label, await asyncio.to_thread(_read_bytes, u.path)) for u in batch if u.path is not None]
            reading = await self._ask(str(owner), parts)
            first = batch[0].at
            if reading is None:
                await self.store.add_pieces(item, step, [(0, first, "seen", UNREADABLE)])
            else:
                readings.append(reading)
                await self.store.add_pieces(item, step, _rows_of(reading, first))
            await self.store.renew(item, _progress(len(done) + b + 1, expected))
        skipped = await self.store.unreadable(item, UNREADABLE)  # those of an earlier try too
        spoken_ok = True
        if sound:
            spoken_ok = await self._hear(item, path, row["seconds"], done, notes, expected, len(done))
        await self._finish(row, readings, notes, skipped, sound, spoken_ok, len(units), len(batches))

    async def _plan(self, row: DictRow, path: Path, work: Path, notes: list[str]) -> tuple[list[Unit], bool]:
        if row["kind"] == "picture":
            parts, more = await media.picture_parts(path, work)
            if more:
                notes.append(PARTS_NOTE.format(n=len(parts)))
            return [
                Unit(f"Picture part {i + 1} of {len(parts)}:" if len(parts) > 1 else "Picture:", None, p)
                for i, p in enumerate(parts)
            ], False
        probed = await media.probe(path)
        if not probed.has_sound:
            notes.append("no sound track: nothing was said in it")
        samples = await media.samples(path, row["seconds"] or 0.0)
        times = media.pick_frames(samples)
        return [Unit(f"Frame at {at:.1f} seconds:", at, None) for at in times], probed.has_sound

    async def _ask(self, owner: str, parts: list[tuple[str, bytes]]) -> Reading | None:
        """What the model reads from these pictures; asked once more when its answer is not the fixed shape."""
        question = "Read what is shown and answer in the fixed shape."
        for attempt in range(TRIES):
            text = await self.eyes.look(
                owner,
                parts,
                question
                if attempt == 0
                else question + " Your last answer was not one JSON object in that shape: answer "
                "again with that object only.",
            )
            reading = parse(text)
            if reading is not None:
                return reading
        return None

    async def _hear(
        self,
        item: UUID,
        path: Path,
        seconds: float | None,
        done: set[str],
        notes: list[str],
        expected: int,
        before: int,
    ) -> bool:
        """The speech, piece by piece; False when the sound is not read because no hearing model is set."""
        if not self.eyes.sound_read:
            notes.append("the sound was not read: no hearing model is set (DEZENT_HEARING_MODEL)")
            return False
        index = 0
        async for piece in media.sound(path, seconds or 0.0):
            step = f"spoken:{index}"
            if step not in done:
                heard = await self.eyes.hear(piece.wav)
                await self.store.add_pieces(item, step, [(0, piece.at, "spoken", heard.text.strip()[:4000])])
                await self.store.renew(item, _progress(before + index + 1, expected))
            index += 1
        return True

    async def _finish(
        self,
        row: DictRow,
        readings: list[Reading],
        notes: list[str],
        skipped: int,
        sound: bool,
        spoken_ok: bool,
        parts: int,
        batches: int,
    ) -> None:
        item = row["id"]
        seen, spoken = await self.store.reading_text(item)
        if len(readings) == 1 and batches == 1 and skipped == 0 and not spoken:
            final = readings[0]  # one reading is the whole: no request is spent on it again
        else:
            final = whole(await self._merge(str(row["owner"]), seen, spoken), await self.store.details(item))
        await self.store.add_pieces(item, "final", [(0, None, "summary", f"{final.title}\n{final.summary}".strip())])
        await self._embed_pending(item)
        problems = list(notes)
        if skipped:
            problems.append(f"{skipped} part(s) could not be read")
        sound_state = "none" if not sound else "read" if spoken_ok else "not read"
        status = "partly" if skipped or not spoken_ok else "done"
        details = final.model_dump() | {"notes": notes, "sound": sound_state, "parts": parts}
        problem = "; ".join(problems)[:1000] or None
        if status == "partly" and problem is None:
            problem = "part of the item could not be read"
        await self.store.finish(
            item,
            {
                "status": status,
                "problem": problem,
                "progress": 100,
                "title": final.title[:300] or None,
                "summary": final.summary[:4000] or None,
                "details": details,
                "tags": [t[:60] for t in final.tags[:30]],
                "read_with": self.eyes.read_with(),
            },
        )

    async def _merge(self, owner: str, seen: list[str], spoken: list[str]) -> Reading:
        """One whole made from the readings and the speech, each asked once more when the answer is not the shape."""
        for _ in range(TRIES):
            final = parse(await self.eyes.merge(owner, seen, spoken))
            if final is not None:
                return final
        raise ValueError("the model's answer was not the fixed shape, twice")

    async def _embed_pending(self, item: UUID) -> None:
        """Vectors for the pieces that have none, when an embedding model is set.

        A failure costs only search by meaning."""
        if self.eyes.embedding_id is None:
            return
        try:
            while rows := await self.store.unembedded(item, 64):
                vectors = await self.eyes.embed([str(r["text"]) for r in rows])
                await self.store.set_vectors(
                    item, [(r["step"], int(r["n"]), vector_bytes(v)) for r, v in zip(rows, vectors, strict=True)]
                )
        except Exception as exc:
            log.warning("vectors for %s were not made: %s", item, exc)

    # --- what people and agents see -----------------------------------------------------------------------------------

    def shown(self, row: DictRow, found: list[dict[str, Any]] | None = None) -> dict[str, Any]:
        item = str(row["id"])
        out: dict[str, Any] = {
            "id": item,
            "name": row["name"],
            "kind": row["kind"],
            "media_type": row["media_type"],
            "bytes": row["bytes"],
            "width": row["width"],
            "height": row["height"],
            "seconds": row["seconds"],
            "added_at": row["added_at"].isoformat(),
            "source": row["source"],
            "source_address": row["source_address"],
            "status": row["status"],
            "problem": row["problem"],
            "progress": row["progress"],
            "attempts": row["attempts"],
            "title": row["title"],
            "summary": row["summary"],
            "tags": list(row["tags"] or []),
            "read_with": row["read_with"] or {},
            "file": f"/api/library/items/{item}/file" if row["path"] is not None else None,
            "thumb": f"/api/library/items/{item}/thumb",
        }
        if found is not None:
            out["found"] = found
        return out

    async def detail(self, owner: UUID, item: UUID) -> dict[str, Any] | None:
        row = await self.store.item(owner, item)
        if row is None:
            return None
        pieces = await self.store.pieces(item)
        return self.shown(row) | {
            "details": row["details"] or {},
            "pieces": [
                {"n": p["n"], "step": p["step"], "what": p["what"], "at_seconds": p["at_seconds"], "text": p["text"]}
                for p in pieces
            ],
        }

    async def until_read(self, owner: UUID, item: UUID, seconds: float) -> dict[str, Any] | None:
        """The item once it has been read, or as it is after so many seconds."""
        end = asyncio.get_running_loop().time() + seconds
        while True:
            row = await self.store.item(owner, item)
            if row is None:
                return None
            if row["status"] not in ("waiting", "reading") or asyncio.get_running_loop().time() > end:
                return await self.detail(owner, item)
            await asyncio.sleep(0.5)

    async def listing(
        self,
        owner: UUID,
        *,
        q: str | None,
        kind: str | None,
        status: str | None,
        tag: str | None,
        cursor: str | None,
        limit: int,
    ) -> dict[str, Any]:
        offset = int(cursor) if cursor and cursor.isdigit() else 0
        if q and q.strip():
            found, more = await self.search(
                owner, q.strip(), kind=kind, status=status, tag=tag, offset=offset, limit=limit
            )
            items = [self.shown(row, hits) for row, hits in found]
        else:
            rows = await self.store.items(owner, kind=kind, status=status, tag=tag, offset=offset, limit=limit + 1)
            more = len(rows) > limit
            items = [self.shown(r) for r in rows[:limit]]
        counts = await self.store.counts(owner)
        return {
            "items": items,
            "next": str(offset + limit) if more else None,
            "counts": counts,
            "bytes": await self.store.used(owner),
            "most_bytes": self.quota,
            "models": {
                "vision": self.eyes.vision_id or None,
                "hearing": self.eyes.hearing_id,
                "embedding": self.eyes.embedding_id,
            },
        }

    async def search(
        self,
        owner: UUID,
        q: str,
        *,
        kind: str | None,
        status: str | None = None,
        tag: str | None,
        offset: int = 0,
        limit: int = 20,
    ) -> tuple[list[tuple[DictRow, list[dict[str, Any]]]], bool]:
        """Items that match the question, best first, each with its best pieces. Words always count; meaning counts
        where an embedding model is set (cosine similarity, at least MATCH_FLOOR)."""
        scores: dict[tuple[str, str, int], tuple[float, DictRow]] = {}
        for r in await self.store.search_words(owner, q, kind=kind, status=status, tag=tag, limit=400):
            rank = float(r["rank"])
            scores[(str(r["item"]), r["step"], int(r["n"]))] = (0.5 + 0.5 * rank / (1 + rank), r)
        if self.eyes.embedding_id is not None:
            try:
                query = (await self.eyes.embed([q]))[0]
                rows = await self.store.vectors(owner, kind=kind, status=status, tag=tag)
                if rows:
                    sims = await asyncio.to_thread(nearness, [r["vector"] for r in rows], query)
                    for i in sorted(range(len(rows)), key=lambda k: -sims[k])[:400]:
                        if sims[i] < MATCH_FLOOR:
                            break
                        r = rows[i]
                        key = (str(r["item"]), r["step"], int(r["n"]))
                        best = max(sims[i], scores.get(key, (0.0, r))[0])
                        scores[key] = (best, r)
            except Exception as exc:
                log.warning("search by meaning was not used: %s", exc)
        if not scores:  # a whole question rarely has all its words in one place
            for r in await self.store.search_words(
                owner, q, kind=kind, status=status, tag=tag, limit=400, any_word=True
            ):
                scores[(str(r["item"]), r["step"], int(r["n"]))] = (float(r["rank"]), r)
        by_item: dict[str, list[tuple[float, DictRow]]] = {}
        for (item, _, _), (score, r) in scores.items():
            by_item.setdefault(item, []).append((score, r))
        ranked = sorted(by_item.items(), key=lambda kv: -max(s for s, _ in kv[1]))
        page = ranked[offset : offset + limit + 1]
        more = len(page) > limit
        page = page[:limit]
        found_rows = {str(r["id"]): r for r in await self.store.by_ids(owner, [UUID(i) for i, _ in page])}
        out = []
        for item, hits in page:
            if item not in found_rows:
                continue
            top = sorted(hits, key=lambda h: -h[0])[:FOUND_EACH]
            found = [
                {
                    "text": str(r["text"])[:SNIPPET],
                    "at_seconds": r["at_seconds"],
                    "what": r["what"],
                    "score": round(score, 3),
                }
                for score, r in top
            ]
            out.append((found_rows[item], found))
        return out, more

    async def file(self, owner: UUID, item: UUID) -> tuple[Path, str] | None:
        row = await self.store.item(owner, item)
        if row is None:
            return None
        if row["path"] is None:
            raise _gone(404)
        return self.folder / row["path"], row["media_type"]

    async def thumb(self, owner: UUID, item: UUID) -> Path | None:
        row = await self.store.item(owner, item)
        if row is None:
            return None
        out = self.folder / str(owner) / "thumbs" / f"{item}.jpg"
        if not out.is_file():
            if row["path"] is None:  # the file is gone, and no thumbnail was made before it: there is none now
                return None
            out.parent.mkdir(parents=True, exist_ok=True)
            at = 0.0 if row["kind"] == "picture" else min(1.0, (row["seconds"] or 0.0) / 2)
            try:
                async with self._thumbs:
                    await media.frame(self.folder / row["path"], at, out, side=320)
            except MediaError:
                return None
        return out

    async def again(self, owner: UUID, item: UUID) -> bool:
        row = await self.store.item(owner, item)
        if row is None or row["status"] == "reading":
            return False
        if row["path"] is None:
            raise _gone(409)
        ok = await self.store.again(owner, item, fresh=row["status"] in ("done", "partly"))
        self.wake()
        return ok

    async def delete(self, owner: UUID, item: UUID) -> bool:
        there, rel = await self.store.delete(owner, item)
        if rel is not None:
            self._remove(owner, rel, None)
        (self.folder / str(owner) / "thumbs" / f"{item}.jpg").unlink(missing_ok=True)
        return there

    async def drop_file(self, owner: UUID, item: UUID) -> None:
        """Delete the file of an item that was read, keeping the item, its details and its thumbnail. Nothing once the
        file is gone already."""
        row = await self.store.item(owner, item)
        if row is None or row["path"] is None:
            return
        with contextlib.suppress(MediaError, OSError):  # the thumbnail is made now, while the file is there
            await self.thumb(owner, item)
        await self.store.drop_path(owner, item)
        self._remove(owner, str(row["path"]), None)

    async def delete_all(self, owner: UUID) -> int:
        paths = await self.store.delete_all(owner)
        for rel in paths:
            self._remove(owner, rel, None)
        shutil.rmtree(self.folder / str(owner) / "thumbs", ignore_errors=True)
        return len(paths)

    def _remove(self, owner: UUID, rel: str, item: UUID | None) -> None:
        (self.folder / rel).unlink(missing_ok=True)
        if item is not None:
            (self.folder / str(owner) / "thumbs" / f"{item}.jpg").unlink(missing_ok=True)

    def estimate(self, pictures: int, videos: Sequence[float]) -> int:
        """Model requests for pictures (one each) and videos of these lengths: their frames a few at a time, the speech
        in pieces of 30 seconds, and the last request that makes the whole. The worst case: the most frames each can
        have."""
        total = pictures
        for seconds in videos:
            frames = min(media.FRAMES, max(1, math.ceil(seconds * media.SAMPLE_FPS)))
            total += math.ceil(frames / BATCH) + math.ceil(seconds / 30) + 1
        return total


def _why(exc: Exception) -> str:
    """What went wrong, for the person: an engine's error in its own words, any other by its kind."""
    if isinstance(exc, KeystoneError):
        return f"{exc.message}: {exc.fix}" if exc.fix else exc.message
    return f"{type(exc).__name__}: {exc}"


def _too_big(size: int, used: int, quota: int, limit: int | None = None) -> Refused:
    if limit is not None:
        return Refused(413, "library.too_big", f"a picture may be {limit // (1024 * 1024)} MB at most")
    if used + size > quota:
        return Refused(413, "library.quota", "the library is full: remove something or ask for a bigger quota")
    return Refused(413, "library.too_big", f"a video may be {media.VIDEO_BYTES // (1024 * 1024)} MB at most")


def _gone(status: int) -> Refused:
    return Refused(
        status,
        "library.gone",
        "the recording was deleted after it was read: its details and thumbnail are kept",
        fix="watch the page again for a new recording",
    )


def _format(kind: str, head: bytes) -> tuple[str, str]:
    if kind == "picture":
        if head.startswith(b"\x89PNG"):
            media_type = "image/png"
        elif head.startswith(b"\xff\xd8"):
            media_type = "image/jpeg"
        else:
            media_type = "image/webp"
    else:
        media_type = (
            "video/webm"
            if head.startswith(media.WEBM)
            else ("video/quicktime" if head[8:12] == b"qt  " else "video/mp4")
        )
    return media_type, EXT[media_type]


def _name(raw: str) -> str:
    return NAME_BAD.sub("", raw).strip()[:200] or "untitled"


def _rows_of(reading: Reading, first: float | None) -> list[tuple[int, float | None, str, str]]:
    """The pieces of one reading: what it says as a whole, then each detail with its second. In a video the details
    stand by themselves, each at its second; in a picture they are in the whole as well, to be found together."""
    head = reading.lines() if first is None else [x for x in (reading.title, reading.summary) if x]
    rows: list[tuple[int, float | None, str, str]] = [(0, first, "seen", "\n".join(head)[:4000])]
    for n, (text, at, kind) in enumerate(reading.details(), start=1):
        at = first if at is None else at
        rows.append((n, at, "text", f"{kind}: {text}"[:600]))
    return rows


def _progress(done: int, expected: int) -> int:
    return min(99, int(100 * done / max(1, expected)))


def _json(value: dict[str, Any]) -> Jsonb:
    return Jsonb(value)


def _read_bytes(path: Path | None) -> bytes:
    assert path is not None
    return path.read_bytes()
