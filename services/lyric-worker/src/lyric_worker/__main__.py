"""Entry point: `python -m lyric_worker`."""

from __future__ import annotations

import logging

from .config import Config
from .worker import main_loop


def main() -> None:
    cfg = Config.from_env()
    logging.basicConfig(
        level=cfg.log_level, format="%(asctime)s %(levelname)s %(name)s %(message)s"
    )
    main_loop(cfg)


if __name__ == "__main__":
    main()
