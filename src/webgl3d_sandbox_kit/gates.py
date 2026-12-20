"""Mechanical conformance gates for magic literals, naming, prose, and templates."""

from __future__ import annotations

import ast
import json
import re
from pathlib import Path
from typing import Iterable

from .grid_runtime import NodeGrid, load_grid

EM_DASH_CHAR = "\u2014"


def _iter_source_files(root: Path, suffixes: tuple[str, ...]) -> list[Path]:
    found: list[Path] = []
    for suffix in suffixes:
        for path in sorted(root.rglob(f"*{suffix}")):
            if any(part.startswith(".") and part != ".github" for part in path.relative_to(root).parts):
                continue
            if "__pycache__" in path.parts or "node_modules" in path.parts:
                continue
            found.append(path)
    return sorted(set(found))


def _tokenize_identifier(text: str) -> set[str]:
    lowered = re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", text).lower()
    raw_parts = [part for part in re.split(r"[^a-z0-9]+", lowered) if part]
    tokens = set(raw_parts)
    tokens.add("_".join(raw_parts))
    return tokens


class ZeroHardcodedValuesAstGate:
    """Fail closed when operational Python code contains non-identity numeric literals."""

    def __init__(self, allowed_identities: Iterable[int | float]) -> None:
        self.allowed_identities = tuple((type(val), val) for val in allowed_identities)

    def _is_allowed_number(self, value: int | float) -> bool:
        pair = (type(value), value)
        return pair in self.allowed_identities

    def scan_file(self, path: Path) -> list[str]:
        """Return violation strings for a single Python source file."""
        source = path.read_text(encoding="utf-8")
        tree = ast.parse(source, filename=str(path))
        violations: list[str] = []
        for node in ast.walk(tree):
            if isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.USub):
                operand = node.operand
                if isinstance(operand, ast.Constant) and isinstance(operand.value, (int, float)) and not isinstance(operand.value, bool):
                    negated = -operand.value
                    if not self._is_allowed_number(negated):
                        violations.append(
                            f"{path.name}:{node.lineno}: disallowed numeric literal {negated!r}"
                        )
                    continue
            if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)) and not isinstance(node.value, bool):
                if not self._is_allowed_number(node.value):
                    violations.append(
                        f"{path.name}:{node.lineno}: disallowed numeric literal {node.value!r}"
                    )
        return violations

    def scan_directory(self, directory: Path) -> list[str]:
        """Scan every Python file beneath a directory tree."""
        violations: list[str] = []
        for py_file in sorted(directory.rglob("*.py")):
            if "__pycache__" in py_file.parts:
                continue
            violations.extend(self.scan_file(py_file))
        return violations


class DomainAgnosticNamingGate:
    """Fail closed when paths, schema IDs, or AST symbols embed vertical/franchise names."""

    def __init__(self, forbidden_tokens: Iterable[str]) -> None:
        self.forbidden_tokens = tuple(tok.lower() for tok in forbidden_tokens)

    def _check_text(self, label: str, text: str) -> list[str]:
        violations: list[str] = []
        lowered = text.lower()
        ident_tokens = _tokenize_identifier(text)
        for token in self.forbidden_tokens:
            if "_" in token:
                if token in lowered:
                    violations.append(f"{label}: forbidden token {token!r}")
            elif token in ident_tokens:
                violations.append(f"{label}: forbidden token {token!r}")
        return violations

    def scan_repo(self, repo_root: Path) -> list[str]:
        """Scan config, src, and tests for forbidden domain-specific identifiers."""
        violations: list[str] = []
        scan_dirs = [repo_root / "config", repo_root / "src", repo_root / "tests"]
        for base in scan_dirs:
            if not base.exists():
                continue
            for path in sorted(base.rglob("*")):
                if "__pycache__" in path.parts or "node_modules" in path.parts:
                    continue
                if path.suffix in {".pyc", ".pyo"}:
                    continue
                rel = str(path.relative_to(repo_root))
                violations.extend(self._check_text(f"path:{rel}", path.stem))
                if path.is_file() and path.suffix == ".json":
                    data = json.loads(path.read_text(encoding="utf-8"))
                    if isinstance(data, dict) and "schema_id" in data:
                        violations.extend(
                            self._check_text(f"schema:{rel}", str(data["schema_id"]))
                        )
                if path.is_file() and path.suffix == ".py":
                    tree = ast.parse(path.read_text(encoding="utf-8"), filename=rel)
                    for node in ast.walk(tree):
                        if isinstance(node, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
                            violations.extend(
                                self._check_text(f"symbol:{rel}:{node.lineno}", node.name)
                            )
        return violations


class EmDashGate:
    """Verify repository text assets omit em dash punctuation."""

    def scan_repo(self, repo_root: Path) -> list[str]:
        """Scan source, config, workflow, template, and docs for em dashes."""
        violations: list[str] = []
        suffixes = (".py", ".js", ".mjs", ".json", ".html", ".md", ".yml", ".yaml", ".toml")
        for path in _iter_source_files(repo_root, suffixes):
            text = path.read_text(encoding="utf-8")
            if EM_DASH_CHAR in text:
                violations.append(f"{path.relative_to(repo_root)}: contains em dash character")
        return violations


class TemplateContractGate:
    """Verify required template files, modes, headless purity, and pinned import map."""

    REQUIRED_CORE_FILES = (
        "index.html",
        "main.js",
        "kernel3d.js",
        "camera_rig.js",
        "collision3d.js",
        "volume_gen.js",
        "materials_proc.js",
        "kiln.js",
        "env_lighting.js",
        "hud3d.js",
        "audio_foley3d.js",
    )
    HEADLESS_MODULES = (
        "kiln.js",
        "kernel3d.js",
        "collision3d.js",
        "volume_gen.js",
        "camera_rig.js",
    )
    REQUIRED_MODES = (
        "isometric_board.json",
        "voxel_volume.json",
        "orbit_inspect.json",
    )

    def __init__(self, grid: NodeGrid) -> None:
        self.grid = grid

    def scan_repo(self, repo_root: Path) -> list[str]:
        """Validate template completeness, headless purity, and pinned dependency wiring."""
        violations: list[str] = []
        templates_dir = repo_root / "src" / "webgl3d_sandbox_kit" / "templates"
        core_dir = templates_dir / "core"
        modes_dir = templates_dir / "modes"

        if not (templates_dir / "serve.mjs").is_file():
            violations.append("Missing template file: serve.mjs")
        for name in self.REQUIRED_CORE_FILES:
            if not (core_dir / name).is_file():
                violations.append(f"Missing core template file: {name}")

        mode_files = sorted(modes_dir.glob("*.json")) if modes_dir.exists() else []
        expected_modes = int(self.grid.parameters["expected_mode_count"].active)
        if len(mode_files) != expected_modes:
            violations.append(
                f"Expected {expected_modes} mode templates, found {len(mode_files)}"
            )
        for mode_name in self.REQUIRED_MODES:
            mode_path = modes_dir / mode_name
            if not mode_path.is_file():
                violations.append(f"Missing mode template: {mode_name}")
            else:
                mode_data = json.loads(mode_path.read_text(encoding="utf-8"))
                for key in ("schema_id", "mode_id", "camera_mode", "title", "palette"):
                    if key not in mode_data:
                        violations.append(f"Mode {mode_name} missing required key {key!r}")

        for module_name in self.HEADLESS_MODULES:
            module_path = core_dir / module_name
            if not module_path.is_file():
                continue
            source = module_path.read_text(encoding="utf-8")
            for forbidden in ("from 'three'", 'from "three"', "document.", "window."):
                if forbidden in source:
                    violations.append(
                        f"Headless module {module_name} contains forbidden reference {forbidden!r}"
                    )

        index_path = core_dir / "index.html"
        if index_path.is_file():
            index_html = index_path.read_text(encoding="utf-8")
            three_dep = self.grid.pinned_dependencies["three"]
            three_version = str(three_dep["version"])
            entry_url = str(three_dep["entry_url"])
            addons_prefix = str(three_dep["addons_prefix"])
            if f"three@{three_version}" not in entry_url:
                violations.append(f"grid pinned entry_url missing three@{three_version}")
            if f"three@{three_version}" not in addons_prefix:
                violations.append(f"grid pinned addons_prefix missing three@{three_version}")
            if "__THREE_ENTRY_URL__" not in index_html or "__THREE_ADDONS_PREFIX__" not in index_html:
                violations.append("index.html missing pinned Three.js importmap placeholder tokens")
            if 'type="importmap"' not in index_html:
                violations.append("index.html missing ESM importmap script block")

        main_path = core_dir / "main.js"
        if main_path.is_file():
            main_src = main_path.read_text(encoding="utf-8")
            for marker in ("__setFrame", "__SANDBOX_3D_PHYSICS_ADAPTER__", "__save_frame"):
                if marker not in main_src:
                    violations.append(f"main.js missing expected hook marker {marker!r}")

        readme_path = repo_root / "README.md"
        min_readme_chars = int(self.grid.parameters["min_readme_chars"].active)
        if not readme_path.is_file() or len(readme_path.read_text(encoding="utf-8")) < min_readme_chars:
            violations.append("README.md missing or below configured minimum length")

        return violations


def run_all_gates(repo_root: Path, grid: NodeGrid | None = None) -> dict[str, list[str]]:
    """Execute every mechanical conformance gate and return violations keyed by gate."""
    resolved_grid = grid if grid is not None else load_grid(repo_root / "config" / "spatial_3d_grid.json")
    ast_gate = ZeroHardcodedValuesAstGate(resolved_grid.allowed_numeric_identities)
    naming_gate = DomainAgnosticNamingGate(resolved_grid.forbidden_domain_tokens)
    em_dash_gate = EmDashGate()
    template_gate = TemplateContractGate(resolved_grid)
    return {
        "zero_hardcoded_values": ast_gate.scan_directory(repo_root / "src" / "webgl3d_sandbox_kit"),
        "domain_agnostic_naming": naming_gate.scan_repo(repo_root),
        "em_dash_free": em_dash_gate.scan_repo(repo_root),
        "template_contract": template_gate.scan_repo(repo_root),
    }
