"""Entry point: `python -m lyric_worker`."""

from __future__ import annotations

import argparse
import logging

from .config import Config
from .worker import main_loop, run_single


def main() -> None:
    parser = argparse.ArgumentParser(prog="lyric-worker")
    parser.add_argument("--once", action="store_true", help="process one cut, exit")
    parser.add_argument("--cut", help="cut key to process (implies --once)")
    args = parser.parse_args()
    cfg = Config.from_env()
    logging.basicConfig(
        level=cfg.log_level, format="%(asctime)s %(levelname)s %(name)s %(message)s"
    )
    for noisy in ("httpx", "httpcore", "huggingface_hub"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
    if args.once or args.cut:
        raise SystemExit(0 if run_single(cfg, args.cut) else 3)
    main_loop(cfg)


if __name__ == "__main__":
    main()
