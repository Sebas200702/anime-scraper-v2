"""Environment-driven configuration for the sidecar service."""

from __future__ import annotations

import os

MIRURO_DOMAIN: str = os.environ.get("MIRURO_DOMAIN", "miruro.tv")
SIDECAR_PORT: int = int(os.environ.get("SIDECAR_PORT", "8080"))
