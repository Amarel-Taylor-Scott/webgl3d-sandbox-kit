"""Tests for pure-stdlib glTF 2.0 procedural scene and Godot 4 .tscn exporters."""

from __future__ import annotations

import base64
import copy
import json
import struct
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "src"))

from webgl3d_sandbox_kit import (
    build_gltf2_procedural_scene,
    build_godot4_arena_tscn,
    cli,
    export_gltf2_scene,
    export_godot4_arena_tscn,
    generate_deterministic_arena_layout,
    load_scene_export_grid,
    validate_gltf2_scene,
)


def test_deterministic_arena_layout_reproducibility() -> None:
    grid = load_scene_export_grid()
    assert grid.schema_id == "universal.scene_export_grid.v1"

    layout_a = generate_deterministic_arena_layout(seed=42071, pillar_count=10, arena_radius_m=18.0)
    layout_b = generate_deterministic_arena_layout(seed=42071, pillar_count=10, arena_radius_m=18.0)
    layout_c = generate_deterministic_arena_layout(seed=42072, pillar_count=10, arena_radius_m=18.0)

    assert layout_a == layout_b
    assert layout_a["layout_hash"] == layout_b["layout_hash"]
    assert layout_a["layout_hash"] != layout_c["layout_hash"]
    # Floor + Beacon + 10 pillars
    assert len(layout_a["entities"]) == 12


def test_gltf2_scene_buffer_decode_and_tamper_detection() -> None:
    layout = generate_deterministic_arena_layout(seed=1337, pillar_count=6)
    doc = build_gltf2_procedural_scene(layout)
    check = validate_gltf2_scene(doc)
    assert check["valid"] is True
    assert check["errors"] == []
    assert check["node_count"] == 8
    assert check["mesh_count"] == 3

    uri = doc["buffers"][0]["uri"]
    prefix = "data:application/octet-stream;base64,"
    assert uri.startswith(prefix)
    raw = base64.b64decode(uri[len(prefix) :])
    assert len(raw) == doc["buffers"][0]["byteLength"]

    pos_view = doc["bufferViews"][0]
    pos_slice = raw[pos_view["byteOffset"] : pos_view["byteOffset"] + pos_view["byteLength"]]
    coords = struct.unpack(f"<{len(pos_slice) // 4}f", pos_slice)
    assert len(coords) == 24 * 3
    assert min(coords) == -0.5
    assert max(coords) == 0.5

    idx_view = doc["bufferViews"][2]
    idx_slice = raw[idx_view["byteOffset"] : idx_view["byteOffset"] + idx_view["byteLength"]]
    indices = struct.unpack(f"<{len(idx_slice) // 2}H", idx_slice)
    assert len(indices) == 36
    assert min(indices) == 0
    assert max(indices) == 23

    tampered = copy.deepcopy(doc)
    tampered["asset"]["version"] = "1.0"
    tampered["buffers"][0]["byteLength"] = 1
    tampered["nodes"][0]["mesh"] = 99
    bad_check = validate_gltf2_scene(tampered)
    assert bad_check["valid"] is False
    assert "invalid_gltf_asset_version" in bad_check["errors"]
    assert "buffer_byte_length_mismatch" in bad_check["errors"]
    assert "node_invalid_mesh_ref:0" in bad_check["errors"]


def test_godot4_arena_tscn_structure_and_export(tmp_path: Path) -> None:
    layout = generate_deterministic_arena_layout(seed=9001, pillar_count=4)
    tscn = build_godot4_arena_tscn(layout, scene_name="UnitTestArena")

    assert "[gd_scene load_steps=6 format=3]" in tscn
    assert '[sub_resource type="BoxMesh" id="BoxMesh_unit"]' in tscn
    assert '[sub_resource type="BoxShape3D" id="BoxShape3D_unit"]' in tscn
    assert '[node name="UnitTestArena" type="Node3D"]' in tscn
    assert f'metadata/layout_hash = "{layout["layout_hash"]}"' in tscn
    assert '[node name="ArenaFloor" type="StaticBody3D" parent="."]' in tscn
    assert '[node name="ArenaPillar_3_Col" type="CollisionShape3D" parent="ArenaPillar_3"]' in tscn

    out_gltf = tmp_path / "arena.gltf"
    gltf_receipt = export_gltf2_scene(out_gltf, seed=9001, pillar_count=4)
    assert out_gltf.is_file()
    assert gltf_receipt["layout_hash"] == layout["layout_hash"]
    assert gltf_receipt["validation"]["valid"] is True

    out_tscn = tmp_path / "arena.tscn"
    tscn_receipt = export_godot4_arena_tscn(out_tscn, seed=9001, pillar_count=4, scene_name="UnitTestArena")
    assert out_tscn.is_file()
    assert tscn_receipt["layout_hash"] == layout["layout_hash"]
    assert tscn_receipt["entity_count"] == 6


def test_cli_export_gltf_and_export_godot(tmp_path: Path, capsys) -> None:
    gltf_out = tmp_path / "cli_scene.gltf"
    rc1 = cli.main(["export-gltf", str(gltf_out), "--seed", "777", "--pillars", "5"])
    assert rc1 == 0
    payload1 = json.loads(capsys.readouterr().out)
    assert payload1["ok"] is True
    assert gltf_out.is_file()

    rc2 = cli.main(["export-gltf", "-", "--seed", "777", "--pillars", "5"])
    assert rc2 == 0
    stdout_gltf = json.loads(capsys.readouterr().out)
    assert stdout_gltf["asset"]["version"] == "2.0"
    assert len(stdout_gltf["nodes"]) == 7

    tscn_out = tmp_path / "cli_scene.tscn"
    rc3 = cli.main(["export-godot", str(tscn_out), "--seed", "777", "--pillars", "5", "--scene-name", "CliArena"])
    assert rc3 == 0
    payload3 = json.loads(capsys.readouterr().out)
    assert payload3["ok"] is True
    assert tscn_out.is_file()

    rc4 = cli.main(["export-godot", "-", "--seed", "777", "--pillars", "5", "--scene-name", "CliArena"])
    assert rc4 == 0
    stdout_tscn = capsys.readouterr().out
    assert '[node name="CliArena" type="Node3D"]' in stdout_tscn
