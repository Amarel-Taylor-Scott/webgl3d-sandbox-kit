"""Conformance gates and NodeGrid lifecycle tests."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT / "src"))

from webgl3d_sandbox_kit import (
    DomainAgnosticNamingGate,
    ZeroHardcodedValuesAstGate,
    expand_boundary_generation,
    load_grid,
    resolve_active_cell,
    run_all_gates,
)


def test_all_conformance_gates_pass() -> None:
    report = run_all_gates(REPO_ROOT)
    assert report == {
        "zero_hardcoded_values": [],
        "domain_agnostic_naming": [],
        "em_dash_free": [],
        "template_contract": [],
    }


def test_ast_gate_rejects_magic_literal(tmp_path: Path) -> None:
    bad_file = tmp_path / "sample_bad.py"
    bad_file.write_text("def compute(x):\n    return x * 17\n", encoding="utf-8")
    gate = ZeroHardcodedValuesAstGate(allowed_identities=(0, 1, -1, 0.0, 1.0))
    violations = gate.scan_file(bad_file)
    assert len(violations) == 1
    assert "17" in violations[0]


def test_ast_gate_allows_identities_and_negative_one(tmp_path: Path) -> None:
    ok_file = tmp_path / "sample_ok.py"
    ok_file.write_text(
        "def ident(flag):\n"
        "    a = 0\n"
        "    b = 1\n"
        "    c = -1\n"
        "    d = 0.0\n"
        "    e = 1.0\n"
        "    return (a, b, c, d, e, True, False, '') if flag else ()\n",
        encoding="utf-8",
    )
    gate = ZeroHardcodedValuesAstGate(allowed_identities=(0, 1, -1, 0.0, 1.0))
    assert gate.scan_file(ok_file) == []


def test_naming_gate_rejects_vertical_token(tmp_path: Path) -> None:
    src_dir = tmp_path / "src"
    src_dir.mkdir()
    (src_dir / "clean_module.py").write_text("class MortgageRouter:\n    pass\n", encoding="utf-8")
    (tmp_path / "config").mkdir()
    (tmp_path / "config" / "g.json").write_text(
        json.dumps({"schema_id": "universal.test.v1"}), encoding="utf-8"
    )
    (tmp_path / "tests").mkdir()
    gate = DomainAgnosticNamingGate(forbidden_tokens=("mortgage", "minecraft"))
    violations = gate.scan_repo(tmp_path)
    assert any("mortgage" in v for v in violations)


def test_grid_clamping_and_ledger_promotion_gate() -> None:
    grid = load_grid(REPO_ROOT / "config" / "spatial_3d_grid.json")
    clamped = resolve_active_cell(grid, overrides={"camera_fov_deg": 999.0, "chunk_size_cells": 2})
    assert clamped["camera_fov_deg"] == grid.parameters["camera_fov_deg"].bounds.high
    assert clamped["chunk_size_cells"] == grid.parameters["chunk_size_cells"].bounds.low

    with pytest.raises(ValueError, match="verification required"):
        grid.ledger.transition("proposed_wide_chunk_v1", "promoted")

    grid.ledger.transition("high_detail_v1", "promoted")
    assert grid.ledger.status_of("high_detail_v1") == "promoted"


def test_grid_boundary_auto_expansion() -> None:
    grid = load_grid(REPO_ROOT / "config" / "spatial_3d_grid.json")
    old_high = grid.parameters["chunk_size_cells"].bounds.high
    expanded = expand_boundary_generation(grid, "chunk_size_cells", old_high)
    assert expanded.generation == grid.generation + 1
    assert expanded.parameters["chunk_size_cells"].bounds.high > old_high
    unchanged = expand_boundary_generation(grid, "chunk_size_cells", 16)
    assert unchanged.generation == grid.generation
