"""CLI entry point for webgl3d-sandbox-kit (init, validate, serve, grid-status)."""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path
from typing import Sequence

from .grid_runtime import load_grid, summarize_grid_status
from .scaffold import (
    AVAILABLE_MODES,
    SERVE_SCRIPT,
    init_workspace,
    validate_workspace,
)
from .scene_export import (
    build_gltf2_procedural_scene,
    build_godot4_arena_tscn,
    export_gltf2_scene,
    export_godot4_arena_tscn,
    generate_deterministic_arena_layout,
    validate_gltf2_scene,
)
from .turntable_export import (
    build_turntable_preset,
    export_turntable_preset,
    list_scene_presets,
    load_turntable_export_grid,
    validate_turntable_preset,
)


def _dump_json(payload: object, indent: int) -> None:
    print(json.dumps(payload, indent=indent, sort_keys=True))


def build_parser() -> argparse.ArgumentParser:
    """Create the CLI argument parser."""
    parser = argparse.ArgumentParser(
        prog="webgl3d-sandbox-kit",
        description="Scaffold, validate, inspect, and serve grid-governed WebGL 3D sandboxes.",
    )
    parser.add_argument(
        "--grid",
        type=Path,
        default=None,
        help="Optional override path to spatial_3d_grid.json",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    init_cmd = sub.add_parser("init", help="Scaffold a runnable 3D sandbox workspace.")
    init_cmd.add_argument("destination", type=Path, help="Target workspace directory.")
    init_cmd.add_argument(
        "--mode",
        choices=AVAILABLE_MODES,
        default="voxel_volume",
        help="Initial playable sandbox mode.",
    )
    init_cmd.add_argument("--seed", type=int, default=None, help="Deterministic generation seed.")
    init_cmd.add_argument("--quality-tier", type=str, default=None, help="Quality tier override.")
    init_cmd.add_argument(
        "--physics-backend",
        choices=("builtin_deterministic", "rapier_optional"),
        default=None,
        help="Physics engine slot selection.",
    )
    init_cmd.add_argument("--force", action="store_true", help="Allow overwriting non-empty dir.")

    val_cmd = sub.add_parser("validate", help="Validate a scaffolded workspace directory.")
    val_cmd.add_argument("workspace", type=Path, help="Workspace directory to validate.")

    srv_cmd = sub.add_parser("serve", help="Serve a scaffolded workspace via Node serve.mjs.")
    srv_cmd.add_argument("workspace", type=Path, help="Workspace directory to serve.")
    srv_cmd.add_argument("--port", type=int, default=None, help="TCP port override.")
    srv_cmd.add_argument("--host", type=str, default="127.0.0.1", help="Bind address.")
    srv_cmd.add_argument(
        "--capture-dir",
        type=Path,
        default=None,
        help="Optional capture output directory protected by the disk-space guard.",
    )

    sub.add_parser("grid-status", help="Emit active NodeGrid parameters and cell ledger.")

    export_cmd = sub.add_parser(
        "export-turntable",
        help="Export procedural turntable camera keyframes, scene preset, and thumbnail spec JSON.",
    )
    export_cmd.add_argument("output", type=str, help="Destination JSON file path, or '-' for stdout.")
    export_cmd.add_argument(
        "--preset",
        dest="preset_id",
        type=str,
        default=None,
        choices=list_scene_presets(),
        help="Scene turntable preset identifier.",
    )
    export_cmd.add_argument("--mode", choices=AVAILABLE_MODES, default=None, help="Sandbox mode scene source.")
    export_cmd.add_argument("--seed", type=int, default=None, help="Deterministic generation seed.")
    export_cmd.add_argument("--quality-tier", type=str, default=None, help="Quality tier override.")
    export_cmd.add_argument("--keyframes", dest="keyframe_count", type=int, default=None, help="Number of keyframes.")
    export_cmd.add_argument("--duration", dest="duration_sec", type=float, default=None, help="Orbit duration in seconds.")
    export_cmd.add_argument("--turns", dest="orbit_turns", type=float, default=None, help="Orbit revolutions.")
    export_cmd.add_argument(
        "--easing",
        dest="easing_curve",
        type=str,
        default=None,
        choices=list(load_turntable_export_grid().parameters["easing_curve"].bounds.choices),
        help="Easing curve name.",
    )
    export_cmd.add_argument("--start-yaw", dest="start_yaw_deg", type=float, default=None, help="Start yaw in degrees.")
    export_cmd.add_argument("--start-pitch", dest="start_pitch_deg", type=float, default=None, help="Start pitch in degrees.")
    export_cmd.add_argument("--end-pitch", dest="end_pitch_deg", type=float, default=None, help="End pitch in degrees.")
    export_cmd.add_argument("--start-distance", type=float, default=None, help="Start orbit radius in meters.")
    export_cmd.add_argument("--end-distance", type=float, default=None, help="End orbit radius in meters.")
    export_cmd.add_argument("--start-fov", dest="start_fov_deg", type=float, default=None, help="Start FOV in degrees.")
    export_cmd.add_argument("--end-fov", dest="end_fov_deg", type=float, default=None, help="End FOV in degrees.")
    export_cmd.add_argument("--thumb-width", dest="thumbnail_width_px", type=int, default=None, help="Thumbnail width in px.")
    export_cmd.add_argument("--thumb-height", dest="thumbnail_height_px", type=int, default=None, help="Thumbnail height in px.")
    export_cmd.add_argument(
        "--thumb-format",
        dest="thumbnail_format",
        choices=("png", "webp", "jpeg"),
        default=None,
        help="Thumbnail image format.",
    )
    export_cmd.add_argument("--fps-hint", type=int, default=None, help="Frame rate hint for thumbnail capture index.")
    export_cmd.add_argument("--open-loop", action="store_true", help="Mark exported orbit as non-looping.")
    export_cmd.add_argument("--turntable-grid", type=Path, default=None, help="Optional turntable export grid JSON.")

    gltf_cmd = sub.add_parser(
        "export-gltf",
        help="Export a self-contained glTF 2.0 procedural primitive arena scene.",
    )
    gltf_cmd.add_argument("output", type=str, help="Destination .gltf path, or '-' for stdout.")
    gltf_cmd.add_argument("--mode", choices=AVAILABLE_MODES, default="voxel_volume", help="Sandbox mode identifier.")
    gltf_cmd.add_argument("--seed", type=int, default=None, help="Deterministic layout seed.")
    gltf_cmd.add_argument("--arena-radius", dest="arena_radius_m", type=float, default=None, help="Arena radius in meters.")
    gltf_cmd.add_argument("--pillars", dest="pillar_count", type=int, default=None, help="Number of arena pillars.")
    gltf_cmd.add_argument("--scene-grid", type=Path, default=None, help="Optional scene_export_grid.json path.")

    godot_cmd = sub.add_parser(
        "export-godot",
        help="Export a deterministic Godot 4 .tscn arena scene with colliders and lighting.",
    )
    godot_cmd.add_argument("output", type=str, help="Destination .tscn path, or '-' for stdout.")
    godot_cmd.add_argument("--mode", choices=AVAILABLE_MODES, default="voxel_volume", help="Sandbox mode identifier.")
    godot_cmd.add_argument("--seed", type=int, default=None, help="Deterministic layout seed.")
    godot_cmd.add_argument("--arena-radius", dest="arena_radius_m", type=float, default=None, help="Arena radius in meters.")
    godot_cmd.add_argument("--pillars", dest="pillar_count", type=int, default=None, help="Number of arena pillars.")
    godot_cmd.add_argument(
        "--scene-name",
        type=str,
        default="DeterministicArena",
        help="Root Godot Node3D scene name.",
    )
    godot_cmd.add_argument("--scene-grid", type=Path, default=None, help="Optional scene_export_grid.json path.")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    """Execute CLI subcommand and return process exit code."""
    parser = build_parser()
    args = parser.parse_args(argv)
    grid = load_grid(args.grid)
    indent = int(grid.parameters["json_indent_spaces"].active)

    if args.command == "grid-status":
        _dump_json(summarize_grid_status(grid), indent=indent)
        return 0

    if args.command == "init":
        try:
            receipt = init_workspace(
                destination=args.destination,
                mode_id=args.mode,
                seed=args.seed,
                quality_tier=args.quality_tier,
                physics_backend=args.physics_backend,
                grid_path=args.grid,
                force=bool(args.force),
            )
        except (ValueError, FileExistsError, KeyError) as exc:
            _dump_json({"ok": False, "error": str(exc)}, indent=indent)
            return 1
        _dump_json({"ok": True, "receipt": receipt}, indent=indent)
        return 0

    if args.command == "validate":
        report = validate_workspace(args.workspace, grid_path=args.grid)
        _dump_json(report, indent=indent)
        return 0 if report["valid"] else 1

    if args.command == "serve":
        workspace = args.workspace.resolve()
        serve_script = workspace / SERVE_SCRIPT
        if not serve_script.is_file():
            _dump_json(
                {"ok": False, "error": f"Missing {SERVE_SCRIPT} in {workspace}"},
                indent=indent,
            )
            return 1
        port = args.port if args.port is not None else int(grid.parameters["serve_port"].active)
        cmd = [
            "node",
            str(serve_script),
            "--root",
            str(workspace),
            "--host",
            str(args.host),
            "--port",
            str(port),
        ]
        if args.capture_dir is not None:
            cmd.extend(["--capture-dir", str(args.capture_dir.resolve())])
        result = subprocess.run(cmd, check=False)
        return 0 if result.returncode == 0 else 1

    if args.command == "export-turntable":
        closed_loop = False if args.open_loop else None
        export_kwargs = {
            "preset_id": args.preset_id,
            "mode_id": args.mode,
            "seed": args.seed,
            "quality_tier": args.quality_tier,
            "keyframe_count": args.keyframe_count,
            "duration_sec": args.duration_sec,
            "orbit_turns": args.orbit_turns,
            "easing_curve": args.easing_curve,
            "closed_loop": closed_loop,
            "start_yaw_deg": args.start_yaw_deg,
            "start_pitch_deg": args.start_pitch_deg,
            "end_pitch_deg": args.end_pitch_deg,
            "start_distance": args.start_distance,
            "end_distance": args.end_distance,
            "start_fov_deg": args.start_fov_deg,
            "end_fov_deg": args.end_fov_deg,
            "thumbnail_width_px": args.thumbnail_width_px,
            "thumbnail_height_px": args.thumbnail_height_px,
            "thumbnail_format": args.thumbnail_format,
            "fps_hint": args.fps_hint,
            "spatial_grid_path": args.grid,
            "export_grid_path": args.turntable_grid,
        }
        try:
            if args.output == "-":
                payload = build_turntable_preset(**export_kwargs)
                check = validate_turntable_preset(payload, export_grid_path=args.turntable_grid)
                if not check["valid"]:
                    _dump_json({"ok": False, "errors": check["errors"]}, indent=indent)
                    return 1
                _dump_json(payload, indent=indent)
                return 0
            receipt = export_turntable_preset(Path(args.output), **export_kwargs)
        except (ValueError, KeyError, FileNotFoundError) as exc:
            _dump_json({"ok": False, "error": str(exc)}, indent=indent)
            return 1
        _dump_json({"ok": True, "receipt": receipt}, indent=indent)
        return 0

    if args.command == "export-gltf":
        try:
            if args.output == "-":
                layout = generate_deterministic_arena_layout(
                    seed=args.seed,
                    mode_id=args.mode,
                    arena_radius_m=args.arena_radius_m,
                    pillar_count=args.pillar_count,
                    export_grid_path=args.scene_grid,
                )
                doc = build_gltf2_procedural_scene(layout, export_grid_path=args.scene_grid)
                check = validate_gltf2_scene(doc, export_grid_path=args.scene_grid)
                if not check["valid"]:
                    _dump_json({"ok": False, "errors": check["errors"]}, indent=indent)
                    return 1
                _dump_json(doc, indent=indent)
                return 0
            receipt = export_gltf2_scene(
                Path(args.output),
                seed=args.seed,
                mode_id=args.mode,
                arena_radius_m=args.arena_radius_m,
                pillar_count=args.pillar_count,
                export_grid_path=args.scene_grid,
            )
        except (ValueError, KeyError, FileNotFoundError) as exc:
            _dump_json({"ok": False, "error": str(exc)}, indent=indent)
            return 1
        _dump_json({"ok": True, "receipt": receipt}, indent=indent)
        return 0

    if args.command == "export-godot":
        try:
            if args.output == "-":
                layout = generate_deterministic_arena_layout(
                    seed=args.seed,
                    mode_id=args.mode,
                    arena_radius_m=args.arena_radius_m,
                    pillar_count=args.pillar_count,
                    export_grid_path=args.scene_grid,
                )
                sys.stdout.write(
                    build_godot4_arena_tscn(
                        layout,
                        scene_name=args.scene_name,
                        export_grid_path=args.scene_grid,
                    )
                )
                return 0
            receipt = export_godot4_arena_tscn(
                Path(args.output),
                seed=args.seed,
                mode_id=args.mode,
                arena_radius_m=args.arena_radius_m,
                pillar_count=args.pillar_count,
                scene_name=args.scene_name,
                export_grid_path=args.scene_grid,
            )
        except (ValueError, KeyError, FileNotFoundError) as exc:
            _dump_json({"ok": False, "error": str(exc)}, indent=indent)
            return 1
        _dump_json({"ok": True, "receipt": receipt}, indent=indent)
        return 0

    parser.print_help(sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
