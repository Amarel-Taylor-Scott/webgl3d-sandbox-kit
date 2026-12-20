"""Workspace scaffolding, runtime config generation, validation, and disk-space guard."""

from __future__ import annotations

import json
import os
import shutil
from pathlib import Path
from typing import Any, Callable, Mapping

from .grid_runtime import NodeGrid, default_repo_root, load_grid

TEMPLATES_SUBDIR = "templates"
CORE_SUBDIR = "core"
MODES_SUBDIR = "modes"
SERVE_SCRIPT = "serve.mjs"
RUNTIME_CONFIG_NAME = "runtime_config.json"
MODE_CONFIG_NAME = "mode.json"
AVAILABLE_MODES = ("isometric_board", "voxel_volume", "orbit_inspect")


def templates_root(repo_root: Path | None = None) -> Path:
    """Return path to packaged runtime templates directory."""
    pkg_templates = Path(__file__).resolve().parent / TEMPLATES_SUBDIR
    if pkg_templates.exists():
        return pkg_templates
    base = repo_root if repo_root is not None else default_repo_root()
    return base / "src" / "webgl3d_sandbox_kit" / TEMPLATES_SUBDIR


def list_modes(repo_root: Path | None = None) -> list[str]:
    """Return sorted mode identifiers discovered in template modes directory."""
    modes_dir = templates_root(repo_root) / MODES_SUBDIR
    return sorted(path.stem for path in modes_dir.glob("*.json"))


def resolve_mode_spec(mode_id: str, repo_root: Path | None = None) -> dict[str, Any]:
    """Load a mode JSON specification by identifier."""
    modes_dir = templates_root(repo_root) / MODES_SUBDIR
    mode_path = modes_dir / f"{mode_id}.json"
    if not mode_path.is_file():
        available = ", ".join(list_modes(repo_root))
        raise ValueError(f"Unknown mode {mode_id!r}; available modes: {available}")
    return json.loads(mode_path.read_text(encoding="utf-8"))


def _is_root_mount(target: Path) -> bool:
    resolved = target.resolve()
    while not resolved.exists() and resolved != resolved.parent:
        resolved = resolved.parent
    probe = resolved
    while probe != probe.parent:
        if os.path.ismount(probe):
            return False
        probe = probe.parent
    return True


def check_disk_free_bytes(
    target_path: Path,
    grid: NodeGrid,
    statvfs_fn: Callable[[str], Any] | None = None,
) -> dict[str, Any]:
    """Evaluate free bytes on target_path and enforce stricter floor on root filesystem."""
    resolved = target_path.resolve()
    probe = resolved
    while not probe.exists() and probe != probe.parent:
        probe = probe.parent
    if statvfs_fn is None:
        free_bytes = int(shutil.disk_usage(str(probe)).free)
    else:
        stats = statvfs_fn(str(probe))
        free_bytes = int(stats.f_bavail * stats.f_frsize)
    is_root = _is_root_mount(probe)
    min_default = int(grid.parameters["disk_guard_min_free_bytes"].active)
    min_root = int(grid.parameters["disk_guard_root_min_free_bytes"].active)
    threshold = min_root if is_root else min_default
    allowed = free_bytes >= threshold
    return {
        "target_path": str(resolved),
        "probe_path": str(probe),
        "is_root_filesystem": is_root,
        "free_bytes": free_bytes,
        "min_required_bytes": threshold,
        "allowed": allowed,
        "reason": "ok" if allowed else "insufficient_free_disk_space",
    }


def build_runtime_config(
    grid: NodeGrid,
    mode_id: str,
    seed: int | None = None,
    quality_tier: str | None = None,
    physics_backend: str | None = None,
    capture_dir: Path | None = None,
) -> dict[str, Any]:
    """Build the runtime_config.json payload resolved strictly through the NodeGrid."""
    overrides: dict[str, Any] = {}
    if seed is not None:
        overrides["default_seed"] = int(seed)
    if physics_backend is not None:
        overrides["physics_backend"] = str(physics_backend)
    params = grid.resolve_values(quality_tier=quality_tier, overrides=overrides)
    hash_prefix_chars = int(params["hash_prefix_chars"])
    return {
        "schema_id": "universal.sandbox_3d_runtime_config.v1",
        "grid_schema_id": grid.schema_id,
        "grid_generation": grid.generation,
        "active_cell_id": grid.active_cell_id,
        "mode_id": mode_id,
        "seed": int(params["default_seed"]),
        "hash_prefix_chars": hash_prefix_chars,
        "quality_tier": str(params["quality_tier"]),
        "parameters": params,
        "quality_tiers": grid.quality_tiers,
        "pinned_dependencies": grid.pinned_dependencies,
        "capture": {
            "fps": int(params["capture_frame_rate"]),
            "max_frames": int(params["capture_max_frames"]),
            "max_payload_bytes": int(params["capture_max_payload_bytes"]),
            "disk_guard_min_free_bytes": int(params["disk_guard_min_free_bytes"]),
            "disk_guard_root_min_free_bytes": int(params["disk_guard_root_min_free_bytes"]),
            "target_dir": str(capture_dir) if capture_dir is not None else "",
        },
    }


def _render_index_html(template_text: str, grid: NodeGrid, mode_spec: Mapping[str, Any]) -> str:
    three_dep = grid.pinned_dependencies["three"]
    rapier_dep = grid.pinned_dependencies["rapier3d_compat"]
    rendered = template_text.replace("__MODE_TITLE__", str(mode_spec["title"]))
    rendered = rendered.replace("__THREE_ENTRY_URL__", str(three_dep["entry_url"]))
    rendered = rendered.replace("__THREE_ADDONS_PREFIX__", str(three_dep["addons_prefix"]))
    rendered = rendered.replace("__RAPIER_VERSION__", str(rapier_dep["version"]))
    return rendered


def init_workspace(
    destination: Path,
    mode_id: str = "voxel_volume",
    seed: int | None = None,
    quality_tier: str | None = None,
    physics_backend: str | None = None,
    grid_path: Path | None = None,
    force: bool = False,
) -> dict[str, Any]:
    """Scaffold a standalone runnable 3D sandbox workspace for the requested mode."""
    grid = load_grid(grid_path)
    mode_spec = resolve_mode_spec(mode_id)
    dest = Path(destination).resolve()
    if dest.exists() and any(dest.iterdir()) and not force:
        raise FileExistsError(
            f"Destination {dest} is not empty; pass force=True to overwrite"
        )
    dest.mkdir(parents=True, exist_ok=True)
    tpl_root = templates_root()
    core_dir = tpl_root / CORE_SUBDIR
    modes_dir = tpl_root / MODES_SUBDIR

    indent = int(grid.parameters["json_indent_spaces"].active)
    for item in sorted(core_dir.iterdir()):
        if not item.is_file():
            continue
        target = dest / item.name
        if item.name == "index.html":
            rendered_html = _render_index_html(
                item.read_text(encoding="utf-8"), grid, mode_spec
            )
            target.write_text(rendered_html, encoding="utf-8")
        else:
            shutil.copy2(item, target)

    modes_out = dest / MODES_SUBDIR
    modes_out.mkdir(parents=True, exist_ok=True)
    for mode_file in sorted(modes_dir.glob("*.json")):
        shutil.copy2(mode_file, modes_out / mode_file.name)

    shutil.copy2(tpl_root / SERVE_SCRIPT, dest / SERVE_SCRIPT)

    (dest / MODE_CONFIG_NAME).write_text(
        json.dumps(mode_spec, indent=indent, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    runtime_cfg = build_runtime_config(
        grid=grid,
        mode_id=mode_id,
        seed=seed,
        quality_tier=quality_tier,
        physics_backend=physics_backend,
    )
    (dest / RUNTIME_CONFIG_NAME).write_text(
        json.dumps(runtime_cfg, indent=indent, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    return {
        "destination": str(dest),
        "mode_id": mode_id,
        "seed": runtime_cfg["seed"],
        "quality_tier": runtime_cfg["quality_tier"],
        "physics_backend": runtime_cfg["parameters"]["physics_backend"],
        "file_count": len([p for p in dest.rglob("*") if p.is_file()]),
    }


def validate_workspace(workspace_dir: Path, grid_path: Path | None = None) -> dict[str, Any]:
    """Validate a scaffolded workspace for completeness, config bounds, and hooks."""
    grid = load_grid(grid_path)
    root = Path(workspace_dir).resolve()
    errors: list[str] = []
    required_files = (
        "index.html",
        "main.js",
        "kernel3d.js",
        "camera_rig.js",
        "collision3d.js",
        "volume_gen.js",
        "materials_proc.js",
        "env_lighting.js",
        "hud3d.js",
        "audio_foley3d.js",
        SERVE_SCRIPT,
        RUNTIME_CONFIG_NAME,
        MODE_CONFIG_NAME,
    )
    for rel in required_files:
        if not (root / rel).is_file():
            errors.append(f"Missing required workspace file: {rel}")

    # A workspace generated before the optional finishes existed is still valid.
    material_path = root / "materials_proc.js"
    if material_path.is_file() and "./kiln.js" in material_path.read_text(encoding="utf-8"):
        if not (root / "kiln.js").is_file():
            errors.append("Missing required workspace file: kiln.js")

    runtime_path = root / RUNTIME_CONFIG_NAME
    if runtime_path.is_file():
        try:
            runtime_cfg = json.loads(runtime_path.read_text(encoding="utf-8"))
            if "parameters" not in runtime_cfg or not isinstance(runtime_cfg["parameters"], dict):
                errors.append("runtime_config.json missing parameters object")
            else:
                grid.resolve_values(overrides=runtime_cfg["parameters"])
            if "pinned_dependencies" not in runtime_cfg:
                errors.append("runtime_config.json missing pinned_dependencies")
            else:
                expected_ver = str(grid.pinned_dependencies["three"]["version"])
                actual_ver = str(runtime_cfg["pinned_dependencies"].get("three", {}).get("version", ""))
                if actual_ver != expected_ver:
                    errors.append(
                        f"Three.js version mismatch: expected {expected_ver}, got {actual_ver}"
                    )
        except (ValueError, KeyError, json.JSONDecodeError) as exc:
            errors.append(f"Invalid runtime_config.json: {exc}")

    mode_path = root / MODE_CONFIG_NAME
    if mode_path.is_file():
        try:
            mode_cfg = json.loads(mode_path.read_text(encoding="utf-8"))
            for key in ("schema_id", "mode_id", "camera_mode", "title", "palette"):
                if key not in mode_cfg:
                    errors.append(f"mode.json missing required key: {key}")
        except json.JSONDecodeError as exc:
            errors.append(f"Invalid mode.json: {exc}")

    index_path = root / "index.html"
    if index_path.is_file():
        html = index_path.read_text(encoding="utf-8")
        if 'type="importmap"' not in html:
            errors.append("index.html missing importmap")
        if "__THREE_ENTRY_URL__" in html:
            errors.append("index.html contains unrendered placeholder token")

    return {
        "workspace": str(root),
        "valid": len(errors) == 0,
        "errors": errors,
    }
