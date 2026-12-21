"""Standalone worker entrypoint: `python run_worker.py`."""

from __future__ import annotations

import logging
import signal
import sys
import time

from app.services.worker import WorkerRunner

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
logger = logging.getLogger("cleepsy.worker")


def main() -> int:
    runner = WorkerRunner()

    def _stop(_signum: int, _frame: object) -> None:
        logger.info("Shutdown signal received; finishing current job...")
        runner.stop()

    signal.signal(signal.SIGTERM, _stop)
    signal.signal(signal.SIGINT, _stop)

    runner.start()
    logger.info("Cleepsy Python worker started.")
    try:
        while runner.is_alive():
            time.sleep(0.5)
    except KeyboardInterrupt:
        runner.stop()
    runner.join(timeout=25)
    logger.info("Cleepsy Python worker stopped.")
    return 0


if __name__ == "__main__":
    sys.exit(main())

