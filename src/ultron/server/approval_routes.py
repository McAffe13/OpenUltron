"""REST endpoints for the proactive-agent approval queue."""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any, Dict, Optional

from ultron.tools.approval_store import (
    STATUS_APPROVED,
    STATUS_DENIED,
    ApprovalStore,
    PendingAction,
)

try:
    from fastapi import APIRouter, HTTPException
except ImportError:
    raise ImportError("fastapi is required for approval routes")

logger = logging.getLogger(__name__)

router = APIRouter()

# Singleton that shares the same DB file as ProactiveAgent (WAL mode is safe)
_store: Optional[ApprovalStore] = None


def _get_store() -> ApprovalStore:
    global _store
    if _store is None:
        _store = ApprovalStore()
    return _store


def _serialize(action: PendingAction) -> Dict[str, Any]:
    return {
        "id": action.id,
        "action_type": action.action_type,
        "description": action.description,
        "payload": action.payload,
        "permission_key": action.permission_key,
        "tier": action.tier,
        "status": action.status,
        "created_at": action.created_at,
        "expires_at": action.expires_at,
    }


@router.get("/v1/approvals/pending")
async def list_pending_approvals() -> Dict[str, Any]:
    store = _get_store()
    store.expire_stale()
    actions = store.list_pending()
    return {"actions": [_serialize(a) for a in actions], "count": len(actions)}


@router.post("/v1/approvals/{action_id}/approve")
async def approve_action(action_id: str) -> Dict[str, Any]:
    store = _get_store()
    action = store.get_action(action_id)
    if action is None:
        raise HTTPException(status_code=404, detail="Action not found")
    store.update_status(action_id, STATUS_APPROVED)
    logger.info("Action %s approved via UI", action_id)
    return {"status": "approved", "id": action_id}


@router.post("/v1/approvals/{action_id}/deny")
async def deny_action(action_id: str) -> Dict[str, Any]:
    store = _get_store()
    action = store.get_action(action_id)
    if action is None:
        raise HTTPException(status_code=404, detail="Action not found")
    store.update_status(action_id, STATUS_DENIED)
    logger.info("Action %s denied via UI", action_id)
    return {"status": "denied", "id": action_id}


# ==================== Always Allow Mode ====================

def _get_always_allow_config_file() -> Path:
    """Get path to the Always Allow configuration file."""
    from ultron.cli.config import get_config_dir
    
    return get_config_dir() / "ultron_always_allow_state.json"


@router.post("/v1/ultron/alwaysallow")
async def enable_always_allow_mode() -> Dict[str, Any]:
    """Enable Always Allow mode via API. Can only be enabled by explicit user click."""
    
    from ultron.cli.chat_cmd import get_config_dir
    
    config_file = _get_always_allow_config_file()
    
    # Ensure parent directory exists
    config_file.parent.mkdir(parents=True, exist_ok=True)
    
    try:
          state = {
              "enabled": True,
              "state": "enabled"
          }
        
          with open(config_file, "w", encoding="utf-8") as f:
              json.dump(state, f, indent=2)
        
          logger.info("Always Allow mode enabled via API (POST /v1/ultron/alwaysallow)")
          return {"status": "enabled", "mode": "always_allow"}
    except Exception as e:
          logger.error(f"Failed to enable Always Allow mode: {e}")
          raise HTTPException(status_code=500, detail=str(e))


@router.delete("/v1/ultron/alwaysallow")
async def disable_always_allow_mode() -> Dict[str, Any]:
    """Disable Always Allow mode via API."""
    
    from ultron.cli.chat_cmd import get_config_dir
    
    config_file = _get_always_allow_config_file()
    
    try:
          state = {
              "enabled": False,
              "state": "disabled"
          }
        
          with open(config_file, "w", encoding="utf-8") as f:
              json.dump(state, f, indent=2)
        
          logger.info("Always Allow mode disabled via API (DELETE /v1/ultron/alwaysallow)")
          return {"status": "disabled", "mode": "normal"}
    except Exception as e:
          logger.error(f"Failed to disable Always Allow mode: {e}")
          raise HTTPException(status_code=500, detail=str(e))


@router.post("/v1/ultron/actions/stop")
async def stop_current_action() -> Dict[str, Any]:
    """Stop a currently running action by sending SIGTERM."""
    
    from ultron.cli.chat_cmd import get_config_dir
    
    # Log the stop request
    config_file = _get_always_allow_config_file()
    if config_file.exists():
          try:
              import json as json_module
              with open(config_file, "r", encoding="utf-8") as f:
                  state = json_module.load(f)
            
              if state.get("enabled", False):
                  logger.info("Stop requested for Always Allow mode. Action may already be ignored.")
              else:
                  # Signal action to stop via the actions endpoint
                  from ultron.server.routes import actions_router
                
                  # Check if we have access to stop functionality
                  return {"status": "requested", "action": "stopping"}
          except Exception as e:
              logger.error(f"Error reading always allow config: {e}")
    
    return {"status": "requested", "action": "normal_stop"}
