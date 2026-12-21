from __future__ import annotations

import logging
import threading
import time

from app.db import SessionLocal
from app.services.queue import claim_next_job, requeue_orphaned_jobs, run_job, update_heartbeat

logger = logging.getLogger("cleepsy.worker")


class WorkerRunner:
    """Single-threaded background worker polling the Postgres job queue."""

    def __init__(self, poll_seconds: float = 2.0, heartbeat_seconds: float = 30.0) -> None:
        self.poll_seconds = poll_seconds
        self.heartbeat_seconds = heartbeat_seconds
        self._stop_event = threading.Event()
        self._thread: threading.Thread | None = None

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._thread = threading.Thread(target=self._loop, name="cleepsy-worker", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()

    def is_alive(self) -> bool:
        return bool(self._thread and self._thread.is_alive())

    def join(self, timeout: float | None = None) -> None:
        if self._thread:
            self._thread.join(timeout=timeout)

    def _loop(self) -> None:
        try:
            with SessionLocal() as db:
                requeued = requeue_orphaned_jobs(db)
                if requeued:
                    logger.info("Requeued %d orphaned job(s) on startup.", requeued)
                update_heartbeat(db)
        except Exception as exc:
            logger.warning("Worker startup check skipped: %s", exc)

        last_heartbeat = time.monotonic()
        while not self._stop_event.is_set():
            try:
                now = time.monotonic()
                if now - last_heartbeat >= self.heartbeat_seconds:
                    with SessionLocal() as db:
                        update_heartbeat(db)
                    last_heartbeat = now

                with SessionLocal() as db:
                    job = claim_next_job(db)
                    if job:
                        logger.info("Running job %s (%s)", job.id, job.type)
                        run_job(db, job)
                        continue
            except Exception as exc:
                logger.warning("Worker poll error: %s", exc)
            self._stop_event.wait(self.poll_seconds)

