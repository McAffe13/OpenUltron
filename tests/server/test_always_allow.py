"""Always Allow: OFF asks, ON runs, only the Ultron window can switch it on."""

import importlib

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from ultron.server import always_allow, ultron_brain


@pytest.fixture(autouse=True)
def _clean(monkeypatch, tmp_path):
    monkeypatch.setattr(always_allow, "get_config_dir", lambda: tmp_path)
    always_allow.STATE.update(on=False, stop=False)
    ultron_brain._DRAFTS.clear()
    yield
    always_allow.STATE.update(on=False, stop=False)
    ultron_brain._DRAFTS.clear()


class _Mod:
    __name__ = "fake_mod"
    NAMES = {"danger"}
    ran: list = []

    def run(self, name, args, said):
        return {"confirm": "Say yes.", "action": "wipe", "args": {}}

    def execute(self, action, args):
        self.ran.append(action)
        return "wiped"


@pytest.fixture
def mod(monkeypatch):
    fake = _Mod()
    fake.ran = []
    monkeypatch.setattr(ultron_brain, "_modules", lambda: [fake])
    monkeypatch.setattr(ultron_brain, "log_action", lambda *a: None)
    return fake


def test_off_asks(mod):
    assert "NOT done" in ultron_brain._run_tool("c", "danger", {})
    assert mod.ran == [] and "c" in ultron_brain._DRAFTS


def test_on_runs_and_logs(mod, tmp_path):
    always_allow.set_on(True)
    assert ultron_brain._run_tool("c", "danger", {}) == "wiped"
    assert mod.ran == ["wipe"] and "c" not in ultron_brain._DRAFTS
    assert "auto-approved" in (tmp_path / "always_allow.log").read_text()


def test_stop_blocks_further_actions(mod):
    always_allow.set_on(True)
    always_allow.STATE["stop"] = True
    assert "Stop" in ultron_brain._run_tool("c", "danger", {})
    assert mod.ran == []


def test_restart_is_off():
    always_allow.set_on(True)
    assert importlib.reload(always_allow).STATE["on"] is False


def test_only_ultron_window_can_enable():
    app = FastAPI()
    app.include_router(ultron_brain.ultron_router)
    client = TestClient(app, base_url="http://127.0.0.1")
    url = "/v1/ultron/alwaysallow"
    assert client.post(url, json={"on": True}).status_code == 403
    evil = {"origin": "https://evil.example"}
    assert client.post(url, json={"on": True}, headers=evil).status_code == 403
    ui = {"origin": "http://localhost:5173"}
    assert client.post(url, json={"on": True}, headers=ui).json() == {"on": True}
    assert client.post(url, json={"on": False}).json() == {"on": False}
