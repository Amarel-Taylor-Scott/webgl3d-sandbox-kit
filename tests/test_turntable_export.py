"""Tests for procedural turntable camera-keyframe and hero scene preset exporter."""

from __future__ import annotations

import json
import math
import subprocess
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "src"))

from webgl3d_sandbox_kit import (
    apply_easing,
    build_turntable_preset,
    export_turntable_preset,
    list_scene_presets,
    load_grid,
    load_turntable_export_grid,
    validate_turntable_preset,
)
from webgl3d_sandbox_kit.cli import main as cli_main


def test_turntable_grid_and_presets_load() -> None:
    grid = load_turntable_export_grid()
    assert grid.schema_id == "universal.turntable_export_grid.v1"
    presets = list_scene_presets()
    assert presets == [
        "elevated_overview",
        "low_angle_reveal",
        "macro_detail_sweep",
        "studio_hero_orbit",
    ]


@pytest.mark.parametrize(
    "preset_id",
    ["studio_hero_orbit", "elevated_overview", "low_angle_reveal", "macro_detail_sweep"],
)
def test_all_presets_deterministic_and_schema_valid(preset_id: str) -> None:
    doc_a = build_turntable_preset(preset_id=preset_id, seed=42071)
    doc_b = build_turntable_preset(preset_id=preset_id, seed=42071)
    assert doc_a == doc_b
    assert doc_a["content_hash"] == doc_b["content_hash"]
    assert doc_a["coordinate_system"] == "right_handed_y_up"
    assert doc_a["orbit_convention"] == "camera_rig_spherical_v1"

    validation = validate_turntable_preset(doc_a)
    assert validation["valid"] is True, validation["errors"]

    thumb = doc_a["thumbnail_spec"]
    assert thumb["schema_id"] == "universal.thumbnail_spec.v1"
    assert thumb["capture_hook"] == "window.__setFrame"
    assert thumb["disk_guard_required"] is True
    assert 0 <= thumb["recommended_keyframe_index"] < doc_a["keyframe_count"]
    assert thumb["camera_position"] == doc_a["keyframes"][thumb["recommended_keyframe_index"]]["position"]


def test_easing_curves_boundary_and_monotonicity() -> None:
    grid = load_turntable_export_grid()
    coeffs = {k: float(v) for k, v in grid.raw_spec["curve_coefficients"].items()}
    for curve in grid.parameters["easing_curve"].bounds.choices:
        assert math.isclose(apply_easing(0.0, curve, coeffs), 0.0, abs_tol=1e-9)
        assert math.isclose(apply_easing(1.0, curve, coeffs), 1.0, abs_tol=1e-9)
        samples = [apply_easing(i / 20.0, curve, coeffs) for i in range(21)]
        assert all(samples[i] <= samples[i + 1] + 1e-12 for i in range(20)), curve

    with pytest.raises(ValueError, match="Unsupported easing"):
        apply_easing(0.5, "bounce_invalid", coeffs)


def test_closed_loop_orbit_matches_start_and_respects_spatial_clamps() -> None:
    spatial = load_grid(REPO_ROOT / "config" / "spatial_3d_grid.json")
    doc = build_turntable_preset(
        preset_id="studio_hero_orbit",
        mode_id="orbit_inspect",
        keyframe_count=17,
        duration_sec=8.0,
        orbit_turns=1.0,
        easing_curve="linear",
        closed_loop=True,
        start_pitch_deg=85.0,
        end_pitch_deg=85.0,
        start_distance=120.0,
        end_distance=120.0,
        start_fov_deg=95.0,
        end_fov_deg=95.0,
    )
    first = doc["keyframes"][0]
    last = doc["keyframes"][-1]
    assert first["timestamp_s"] == 0.0
    assert last["timestamp_s"] == 8.0
    for axis in ("x", "y", "z"):
        assert math.isclose(first["position"][axis], last["position"][axis], abs_tol=1e-4)
        assert math.isclose(first["target"][axis], last["target"][axis], abs_tol=1e-4)

    max_pitch = float(spatial.parameters["camera_max_pitch_deg"].active)
    max_dist = float(spatial.parameters["camera_max_distance"].active)
    assert first["pitch_deg"] == max_pitch
    assert first["distance"] == max_dist
    assert first["fov_deg"] == 95.0


def test_orbit_math_matches_camera_rig_js_in_node() -> None:
    doc = build_turntable_preset(
        preset_id="elevated_overview",
        mode_id="isometric_board",
        keyframe_count=12,
        seed=1337,
    )
    camera_rig_url = (
        REPO_ROOT / "src" / "webgl3d_sandbox_kit" / "templates" / "core" / "camera_rig.js"
    ).resolve().as_uri()
    script = f"""
import assert from "node:assert/strict";
import {{ syncCameraPosition }} from {json.dumps(camera_rig_url)};

const keyframes = {json.dumps(doc["keyframes"])};
for (const kf of keyframes) {{
  const rig = {{
    yawDeg: kf.yaw_deg,
    pitchDeg: kf.pitch_deg,
    distance: kf.distance,
    target: {{ ...kf.target }},
    position: {{ x: 0, y: 0, z: 0 }},
  }};
  syncCameraPosition(rig);
  for (const axis of ["x", "y", "z"]) {{
    assert.ok(
      Math.abs(rig.position[axis] - kf.position[axis]) < 1e-4,
      `Mismatch at keyframe ${{kf.index}} axis ${{axis}}: js=${{rig.position[axis]}} py=${{kf.position[axis]}}`
    );
  }}
}}
console.log(JSON.stringify({{ ok: true, count: keyframes.length }}));
"""
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", script],
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, f"stdout={proc.stdout}\nstderr={proc.stderr}"
    result = json.loads(proc.stdout.strip())
    assert result["ok"] is True
    assert result["count"] == 12


def test_export_api_cli_and_validator_rejections(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    out_file = tmp_path / "hero.json"
    receipt = export_turntable_preset(
        out_file,
        preset_id="low_angle_reveal",
        mode_id="voxel_volume",
        seed=909,
        thumbnail_width_px=1920,
        thumbnail_height_px=1080,
        thumbnail_format="webp",
    )
    assert out_file.is_file()
    loaded = json.loads(out_file.read_text(encoding="utf-8"))
    assert loaded["content_hash"] == receipt["content_hash"]
    assert loaded["thumbnail_spec"]["width_px"] == 1920
    assert loaded["thumbnail_spec"]["height_px"] == 1080
    assert loaded["thumbnail_spec"]["format"] == "webp"

    cli_out = tmp_path / "cli_orbit.json"
    rc = cli_main(
        [
            "export-turntable",
            str(cli_out),
            "--preset",
            "macro_detail_sweep",
            "--mode",
            "orbit_inspect",
            "--keyframes",
            "10",
            "--duration",
            "5",
            "--easing",
            "smoothstep",
            "--open-loop",
            "--fps-hint",
            "60",
        ]
    )
    assert rc == 0
    cli_payload = json.loads(capsys.readouterr().out)
    assert cli_payload["ok"] is True
    assert cli_payload["receipt"]["keyframe_count"] == 10
    assert cli_payload["receipt"]["closed_loop"] is False

    rc_stdout = cli_main(["export-turntable", "-", "--preset", "studio_hero_orbit", "--keyframes", "6"])
    assert rc_stdout == 0
    streamed = json.loads(capsys.readouterr().out)
    assert validate_turntable_preset(streamed)["valid"] is True

    bad = dict(streamed)
    bad["keyframes"] = [{"index": 0, "timestamp_s": 1.0, "easing": "invalid"}]
    bad["thumbnail_spec"] = {"schema_id": "wrong", "width_px": 0, "height_px": 0}
    check = validate_turntable_preset(bad)
    assert check["valid"] is False
    assert check["errors"]

    with pytest.raises(ValueError, match="Unknown scene preset"):
        build_turntable_preset(preset_id="does_not_exist")
