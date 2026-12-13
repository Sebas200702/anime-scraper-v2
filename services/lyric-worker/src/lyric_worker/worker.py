"""Polling loop: claim one cut, process it, persist, back off when idle."""

from __future__ import annotations

import logging
import os
import signal
import threading
import time

from .audio import PermanentError
from .config import Config
from .db import Database
from .models import Outcome
from .pipeline import process
from .status import next_state_on_error
from .asr_select import make_transcriber, make_translator

log = logging.getLogger(__name__)


def next_delay(current: float, found_job: bool, cfg: Config) -> float:
    """Idle backoff: reset to the minimum after work, double up to the maximum."""
    if found_job:
        return cfg.poll_min_s
    return min(max(current, cfg.poll_min_s) * 2, cfg.poll_max_s)


def open_database(cfg: Config):
    """psycopg by default; `LYRIC_WORKER_DB=psql` shells out to psql (dev)."""
    if os.environ.get("LYRIC_WORKER_DB") == "psql":
        from .psql_db import PsqlDatabase

        return PsqlDatabase(cfg.database_url, cfg.max_attempts, cfg.retry_delay_s)
    return Database(cfg.database_url, cfg.max_attempts, cfg.retry_delay_s)


def run_once(db, cfg: Config, transcriber, cut_key: str | None = None) -> bool:
    db.sweep_exhausted()
    job = db.claim_cut(cut_key) if cut_key else db.claim()
    if job is None:
        return False
    log.info("claimed cut %s (id=%s attempt=%s)", job.cut_key, job.id, job.attempts)
    try:
        outcome = process(
            job, cfg, db, transcriber,
            lambda: make_translator(cfg),
        )  # fmt: skip
        db.finish(job.id, outcome)
        log.info("cut %s -> %s (%.2f)", job.cut_key, outcome.status,
                 outcome.confidence or 0.0)  # fmt: skip
    except Exception as error:  # noqa: BLE001 - every failure is recorded
        permanent = isinstance(error, PermanentError)
        state = next_state_on_error(job.attempts, cfg.max_attempts, permanent)
        message = f"{type(error).__name__}: {error}"[:500]
        log.warning("cut %s failed (%s): %s", job.cut_key, state, message)
        if state == "failed":
            db.finish(job.id, Outcome("failed", error=message))
        else:
            db.release(job.id, "pending", message)
    return True


def main_loop(cfg: Config) -> None:
    stop = threading.Event()
    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, lambda *_: stop.set())
    transcriber = make_transcriber(cfg)
    delay = cfg.poll_min_s
    db = None
    while not stop.is_set():
        try:
            if db is None:
                db = open_database(cfg)
            found = run_once(db, cfg, transcriber)
        except Exception:  # noqa: BLE001 - connection loss etc.; reconnect
            log.exception("worker cycle failed")
            if db is not None:
                try:
                    db.close()
                except Exception:  # noqa: BLE001
                    pass
            db, found = None, False
        delay = next_delay(delay, found, cfg)
        if not found:
            stop.wait(delay)
        else:
            time.sleep(0)
    if db is not None:
        db.close()


def run_single(cfg: Config, cut_key: str | None) -> bool:
    """One-shot: process the given cut (or the next pending one) and return."""
    db = open_database(cfg)
    try:
        return run_once(db, cfg, make_transcriber(cfg), cut_key)
    finally:
        db.close()
