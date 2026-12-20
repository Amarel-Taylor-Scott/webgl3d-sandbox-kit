"""Tests for CLI commands, multi-mode scaffolding, validation, disk guard, and serve.mjs."""

from __future__ import annotations

import base64
import json
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path
from types import SimpleNamespace

import pytest

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "src"))

from webgl3d_sandbox_kit import (
    check_disk_free_bytes,
    init_workspace,
    load_grid,
    validate_workspace,
)
from webgl3d_sandbox_kit.cli import main as cli_main


def test_cli_grid_status(capsys: pytest.CaptureFixture[str]) -> None:
    rc = cli_main(["grid-status"])
    assert rc == 0
    payload = json.loads(capsys.readouterr().out)
    assert payload["schema_id"] == "universal.spatial_3d_sandbox_grid.v1"
    assert payload["active_cell_id"] == "balanced_stage_v1"
    assert payload["pinned_dependencies"]["three"]["version"] == "0.187.0"


@pytest.mark.parametrize("mode_id", ["isometric_board", "voxel_volume", "orbit_inspect"])
def test_cli_init_and_validate_all_modes(
    tmp_path: Path, capsys: pytest.CaptureFixture[str], mode_id: str
) -> None:
    dest = tmp_path / f"ws_{mode_id}"
    rc = cli_main(["init", str(dest), "--mode", mode_id, "--seed", "1337"])
    assert rc == 0
    init_out = json.loads(capsys.readouterr().out)
    assert init_out["ok"] is True
    assert init_out["receipt"]["mode_id"] == mode_id
    assert init_out["receipt"]["seed"] == 1337

    rc_val = cli_main(["validate", str(dest)])
    assert rc_val == 0
    val_out = json.loads(capsys.readouterr().out)
    assert val_out["valid"] is True
    assert val_out["errors"] == []

    html = (dest / "index.html").read_text(encoding="utf-8")
    assert "three@0.187.0" in html
    assert "__THREE_ENTRY_URL__" not in html


def test_validate_rejects_corrupted_workspace(tmp_path: Path) -> None:
    dest = tmp_path / "broken_ws"
    init_workspace(dest, mode_id="voxel_volume")
    (dest / "kernel3d.js").unlink()
    cfg_path = dest / "runtime_config.json"
    cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
    cfg["pinned_dependencies"]["three"]["version"] = "0.0.0"
    cfg_path.write_text(json.dumps(cfg), encoding="utf-8")

    report = validate_workspace(dest)
    assert report["valid"] is False
    assert any("kernel3d.js" in err for err in report["errors"])
    assert any("version mismatch" in err for err in report["errors"])


def test_disk_guard_refuses_low_free_space_root() -> None:
    grid = load_grid(REPO_ROOT / "config" / "spatial_3d_grid.json")
    low_stat = SimpleNamespace(f_bavail=100, f_frsize=4096)
    verdict = check_disk_free_bytes(Path("/"), grid, statvfs_fn=lambda _p: low_stat)
    assert verdict["allowed"] is False
    assert verdict["is_root_filesystem"] is True
    assert verdict["reason"] == "insufficient_free_disk_space"

    high_stat = SimpleNamespace(f_bavail=10_000_000, f_frsize=4096)
    ok_verdict = check_disk_free_bytes(Path("/"), grid, statvfs_fn=lambda _p: high_stat)
    assert ok_verdict["allowed"] is True


def test_serve_mjs_endpoints_and_disk_guard_507(tmp_path: Path) -> None:
    ws = tmp_path / "served_ws"
    cap_dir = tmp_path / "caps"
    init_workspace(ws, mode_id="orbit_inspect", seed=99)

    proc = subprocess.Popen(
        [
            "node",
            str(ws / "serve.mjs"),
            "--root",
            str(ws),
            "--host",
            "127.0.0.1",
            "--port",
            "0",
            "--capture-dir",
            str(cap_dir),
            "--min-free-bytes",
            "1",
            "--root-min-free-bytes",
            "1",
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        ready_line = proc.stdout.readline()
        ready = json.loads(ready_line)
        base_url = ready["url"].rstrip("/")

        with urllib.request.urlopen(f"{base_url}/health", timeout=5) as resp:
            assert resp.status == 200
            health = json.loads(resp.read().decode("utf-8"))
            assert health["ok"] is True
            assert health["mode_id"] == "orbit_inspect"

        with urllib.request.urlopen(f"{base_url}/", timeout=5) as resp:
            assert resp.status == 200
            assert "importmap" in resp.read().decode("utf-8")

        with urllib.request.urlopen(f"{base_url}/kernel3d.js", timeout=5) as resp:
            assert resp.status == 200
            assert "javascript" in resp.headers["Content-Type"]

        png_stub = base64.b64encode(b"\x89PNG\r\n\x1a\nstub").decode("ascii")
        save_req = urllib.request.Request(
            f"{base_url}/__save_frame",
            data=json.dumps({"frame": 7, "base64Png": png_stub}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(save_req, timeout=5) as resp:
            assert resp.status == 200
            saved = json.loads(resp.read().decode("utf-8"))
            assert saved["ok"] is True
            assert Path(saved["path"]).is_file()
    finally:
        proc.terminate()
        proc.wait(timeout=5)

    huge_floor = str(10**18)
    proc_guard = subprocess.Popen(
        [
            "node",
            str(ws / "serve.mjs"),
            "--root",
            str(ws),
            "--host",
            "127.0.0.1",
            "--port",
            "0",
            "--capture-dir",
            str(cap_dir),
            "--min-free-bytes",
            huge_floor,
            "--root-min-free-bytes",
            huge_floor,
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    try:
        ready = json.loads(proc_guard.stdout.readline())
        base_url = ready["url"].rstrip("/")
        with pytest.raises(urllib.error.HTTPError) as exc_info:
            urllib.request.urlopen(f"{base_url}/__capture_guard", timeout=5)
        assert exc_info.value.code == 507

        save_req = urllib.request.Request(
            f"{base_url}/__save_frame",
            data=json.dumps({"frame": 1, "base64Png": png_stub}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with pytest.raises(urllib.error.HTTPError) as save_exc:
            urllib.request.urlopen(save_req, timeout=5)
        assert save_exc.value.code == 507
    finally:
        proc_guard.terminate()
        proc_guard.wait(timeout=5)
