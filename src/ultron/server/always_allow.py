"""Always Allow: run actions without asking for a spoken or typed "yes".

Kept in memory only, so it is OFF after every restart. Only the HTTP route the
Ultron window calls can switch it; no model tool or voice command does.
"""

from __future__ import annotations

import json
import logging
import time

from ultron.core.paths import get_config_dir

logger = logging.getLogger(__name__)

STATE = {"on": False, "stop": False}


def log(event: str, detail: object = "") -> None:
    line = {"ts": time.strftime("%Y-%m-%d %H:%M:%S"), "event": event, "detail": detail}
    try:
        with open(get_config_dir() / "always_allow.log", "a", encoding="utf-8") as f:
            f.write(json.dumps(line, ensure_ascii=False, default=str) + "\n")
    except OSError:
        logger.warning("Always Allow log write failed", exc_info=True)


def set_on(on: bool) -> None:
    STATE["on"] = on
    log("enabled" if on else "disabled")
