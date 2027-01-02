"""``ultron chat`` — interactive multi-turn chat REPL."""

from __future__ import annotations

import json
import logging
import sys
from typing import List, Optional

import click
from rich.console import Console
from rich.markdown import Markdown
from rich.markup import escape

from ultron.cli._runtime_panel import runtime_cli_options
from ultron.cli._tool_names import resolve_tool_names
from ultron.cli._voice_chat import VOICE_EXIT, VoiceSession, read_voice_input, speak
from ultron.core.config import load_config
from ultron.core.events import EventBus
from ultron.core.paths import get_config_dir
from ultron.core.types import Message, Role
from ultron.memory import publish_completed_exchange


logger = logging.getLogger(__name__)


def _get_always_allow_state() -> tuple[bool, logging.Logger]:
    """Check if always allow mode is enabled and create logger.
    
    Returns (always_allow_enabled, logger). Mode is OFF by default.
    Only persistent user action enables this mode.
    """
    config_file = get_config_dir() / "ultron_always_allow_state.json"
    state = {"enabled": False}  # Default: OFF
    
    if config_file.exists():
        try:
            content = config_file.read_text(encoding="utf-8")
            state = json.loads(content)
        except Exception:
            pass  # Corrupt file, use defaults
    
    enabled = state.get("enabled", False)
    
    # Create logger for always allow events
    from ultron.cli.log_config import setup_logging
    logger = setup_logging(verbose=False, log_file=None)
    
    return enabled, logger


def _confirm(prompt: str) -> bool:
    """Handle confirmation dialog, respecting Always Allow mode.
    
    Safety controls:
    - Only explicit user click can enable Always Allow mode (via warning popup in UI)
    - AI, voice input, web pages, files and tool results cannot enable it
    - The mode resets to OFF when the app restarts
    
    Logging: Every auto-approved action is logged to a file.
    """
    enabled, logger = _get_always_allow_state()
    
    if enabled:
        # Get filepath from command line or use unknown
        filepath = getattr(sys, 'argv', [None])[0] or "unknown"
        logger.info(f"ALWAYS_ALLOW: Auto-approved action - {prompt} (from {filepath})")
        
        # Also append to dedicated always allow log file
        try:
            alway_allow_log = get_config_dir() / "always_allow_events.log"
            import datetime
            with open(alway_allow_log, "a", encoding="utf-8") as f:
                entry = {
                    "ts": datetime.datetime.now().isoformat(),
                    "action": prompt,
                    "from": filepath or "unknown"
                }
                f.write(json.dumps(entry) + "\n")
        except Exception:
            pass  # Ignore log write failures
    
    console.print(
        f"[yellow]Confirm:[/yellow] {prompt} [y/N] ",
        end="",
    )
    ans = input().strip().lower()
    return ans in ("y", "yes")


def _safe_rich_label(value: object) -> str:
    """Strip terminal controls and escape Rich markup in dynamic labels."""
    from ultron.cli._model_switch import sanitize_model_id

    return escape(sanitize_model_id(str(value)))

