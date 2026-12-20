"""Procedural turntable camera-keyframe and hero scene preset exporter."""

from __future__ import annotations

import hashlib
import json
import math
from pathlib import Path
from typing import Any, Mapping

from .grid_runtime import NodeGrid, default_repo_root, load_grid
from .scaffold import resolve_mode_spec

KEYFRAME_REQUIRED_KEYS = (
    "index",
    "timestamp_s",
    "normalized_t",
    "eased_t",
    "easing",
    "position",
    "target",
    "fov_deg",
    "yaw_deg",
    "pitch_deg",
    "distance",
)
THUMBNAIL_REQUIRED_KEYS = (
    "schema_id",
    "width_px",
    "height_px",
    "aspect_ratio",
    "format",
    "recommended_keyframe_index",
    "recommended_timestamp_s",
    "camera_position",
    "camera_target",
    "fov_deg",
    "safe_margin_ratio",
    "transparent_background",
    "capture_hook",
    "capture_frame_index",
    "disk_guard_required",
)


def default_turntable_grid_path() -> Path:
    """Resolve config/turntable_export_grid.json from package or repo root."""
    pkg_candidate = Path(__file__).resolve().parent / "config" / "turntable_export_grid.json"
    if pkg_candidate.is_file():
        return pkg_candidate
    return default_repo_root() / "config" / "turntable_export_grid.json"


def load_turntable_export_grid(grid_path: Path | None = None) -> NodeGrid:
    """Load and validate the turntable export NodeGrid."""
    target = Path(grid_path) if grid_path is not None else default_turntable_grid_path()
    return load_grid(target)


def list_scene_presets(grid_path: Path | None = None) -> list[str]:
    """Return sorted scene preset identifiers declared in turntable_export_grid.json."""
    export_grid = load_turntable_export_grid(grid_path)
    presets = export_grid.raw_spec.get("presets", {})
    if not isinstance(presets, dict):
        raise ValueError("turntable_export_grid.json presets section must be an object")
    return sorted(str(name) for name in presets.keys())


def _curve_coeffs(export_grid: NodeGrid) -> dict[str, float]:
    raw_coeffs = export_grid.raw_spec.get("curve_coefficients", {})
    if not isinstance(raw_coeffs, dict):
        raise ValueError("Missing curve_coefficients mapping in turntable_export_grid.json")
    return {str(k): float(v) for k, v in raw_coeffs.items()}


def _clamp_value(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def _lerp(start: float, end: float, t: float) -> float:
    return start + (end - start) * t


def normalize_yaw_deg(yaw_deg: float, half_turn_deg: float, full_turn_deg: float) -> float:
    """Normalize yaw angle into (-half_turn_deg, half_turn_deg], matching camera_rig.js."""
    wrapped = math.fmod(yaw_deg, full_turn_deg)
    if wrapped > half_turn_deg:
        wrapped -= full_turn_deg
    if wrapped <= -half_turn_deg:
        wrapped += full_turn_deg
    return 0.0 if wrapped == 0.0 else wrapped


def apply_easing(t: float, curve: str, coefficients: Mapping[str, float]) -> float:
    """Evaluate a deterministic easing curve over unit interval [0.0, 1.0]."""
    u = _clamp_value(float(t), 0.0, 1.0)
    half = float(coefficients["half"])
    two = float(coefficients["two"])
    three = float(coefficients["three"])
    four = float(coefficients["four"])

    if curve == "linear":
        return u
    if curve == "ease_in_out_sine":
        return -(math.cos(math.pi * u) - 1.0) * half
    if curve == "ease_in_out_cubic":
        if u < half:
            return four * u * u * u
        tail = -two * u + two
        return 1.0 - math.pow(tail, three) * half
    if curve == "ease_out_quart":
        inv = 1.0 - u
        return 1.0 - math.pow(inv, four)
    if curve == "smoothstep":
        return u * u * (three - two * u)
    raise ValueError(f"Unsupported easing curve: {curve!r}")


def compute_orbit_position(
    target: Mapping[str, float],
    yaw_deg: float,
    pitch_deg: float,
    distance: float,
    half_turn_deg: float,
) -> dict[str, float]:
    """Compute right-handed Y-up spherical orbit camera position matching camera_rig.js."""
    deg_to_rad = math.pi / half_turn_deg
    yaw = yaw_deg * deg_to_rad
    pitch = pitch_deg * deg_to_rad
    cos_p = math.cos(pitch)
    sin_p = math.sin(pitch)
    return {
        "x": float(target["x"]) + distance * cos_p * math.sin(yaw),
        "y": float(target["y"]) + distance * sin_p,
        "z": float(target["z"]) + distance * cos_p * math.cos(yaw),
    }


def _round_vec(vec: Mapping[str, float], decimals: int) -> dict[str, float]:
    return {
        "x": round(float(vec["x"]), decimals),
        "y": round(float(vec["y"]), decimals),
        "z": round(float(vec["z"]), decimals),
    }


def _resolve_target_vector(
    params: Mapping[str, Any],
    mode_spec: Mapping[str, Any],
    explicit_target: tuple[float, float, float] | None,
) -> tuple[float, float, float]:
    if explicit_target is not None:
        tx, ty, tz = explicit_target
        return (float(tx), float(ty), float(tz))
    def_cam = mode_spec.get("default_camera", {})
    if isinstance(def_cam, dict) and isinstance(def_cam.get("target"), list):
        seq = def_cam["target"]
        tx, ty, tz = seq
        return (float(tx), float(ty), float(tz))
    return (float(params["target_x"]), float(params["target_y"]), float(params["target_z"]))


def build_turntable_preset(
    *,
    preset_id: str | None = None,
    mode_id: str | None = None,
    seed: int | None = None,
    quality_tier: str | None = None,
    keyframe_count: int | None = None,
    duration_sec: float | None = None,
    orbit_turns: float | None = None,
    easing_curve: str | None = None,
    closed_loop: bool | None = None,
    start_yaw_deg: float | None = None,
    start_pitch_deg: float | None = None,
    end_pitch_deg: float | None = None,
    start_distance: float | None = None,
    end_distance: float | None = None,
    start_fov_deg: float | None = None,
    end_fov_deg: float | None = None,
    target: tuple[float, float, float] | None = None,
    thumbnail_width_px: int | None = None,
    thumbnail_height_px: int | None = None,
    thumbnail_format: str | None = None,
    fps_hint: int | None = None,
    spatial_grid_path: Path | None = None,
    export_grid_path: Path | None = None,
) -> dict[str, Any]:
    """Build a validated, deterministic turntable camera-keyframe and hero scene preset."""
    spatial_grid = load_grid(spatial_grid_path)
    export_grid = load_turntable_export_grid(export_grid_path)
    coeffs = _curve_coeffs(export_grid)
    half_turn_deg = float(coeffs["half_turn_deg"])
    full_turn_deg = float(coeffs["full_turn_deg"])

    presets = export_grid.raw_spec.get("presets", {})
    chosen_preset = preset_id or str(export_grid.parameters["preset_id"].active)
    if chosen_preset not in presets:
        available = ", ".join(sorted(presets.keys()))
        raise ValueError(f"Unknown scene preset {chosen_preset!r}; available: {available}")
    preset_spec = dict(presets[chosen_preset])

    chosen_mode = mode_id or str(preset_spec.get("default_mode_id", "orbit_inspect"))
    mode_spec = resolve_mode_spec(chosen_mode)

    overrides: dict[str, Any] = dict(preset_spec.get("overrides", {}))
    explicit_map: dict[str, Any] = {
        "keyframe_count": keyframe_count,
        "duration_sec": duration_sec,
        "orbit_turns": orbit_turns,
        "easing_curve": easing_curve,
        "closed_loop": closed_loop,
        "start_yaw_deg": start_yaw_deg,
        "start_pitch_deg": start_pitch_deg,
        "end_pitch_deg": end_pitch_deg,
        "start_distance": start_distance,
        "end_distance": end_distance,
        "start_fov_deg": start_fov_deg,
        "end_fov_deg": end_fov_deg,
        "thumbnail_width_px": thumbnail_width_px,
        "thumbnail_height_px": thumbnail_height_px,
        "thumbnail_format": thumbnail_format,
        "fps_hint": fps_hint,
    }
    for key, value in explicit_map.items():
        if value is not None:
            overrides[key] = value
    if target is not None:
        tx, ty, tz = target
        overrides["target_x"] = float(tx)
        overrides["target_y"] = float(ty)
        overrides["target_z"] = float(tz)

    export_params = export_grid.resolve_values(overrides=overrides)
    spatial_overrides: dict[str, Any] = {}
    if seed is not None:
        spatial_overrides["default_seed"] = int(seed)
    spatial_params = spatial_grid.resolve_values(quality_tier=quality_tier, overrides=spatial_overrides)

    min_pitch = float(spatial_params["camera_min_pitch_deg"])
    max_pitch = float(spatial_params["camera_max_pitch_deg"])
    min_dist = float(spatial_params["camera_min_distance"])
    max_dist = float(spatial_params["camera_max_distance"])
    fov_low = float(spatial_grid.parameters["camera_fov_deg"].bounds.low or 0.0)
    fov_high = float(spatial_grid.parameters["camera_fov_deg"].bounds.high or full_turn_deg)

    resolved_count = int(export_params["keyframe_count"])
    resolved_duration = float(export_params["duration_sec"])
    resolved_turns = float(export_params["orbit_turns"])
    resolved_easing = str(export_params["easing_curve"])
    resolved_loop = bool(export_params["closed_loop"])
    resolved_fps = int(export_params["fps_hint"])
    decimals = int(export_params["round_decimals"])
    yaw_origin = float(export_params["start_yaw_deg"])
    pitch_start = _clamp_value(float(export_params["start_pitch_deg"]), min_pitch, max_pitch)
    pitch_end = _clamp_value(float(export_params["end_pitch_deg"]), min_pitch, max_pitch)
    pitch_osc = float(export_params["pitch_oscillation_deg"])
    dist_start = _clamp_value(float(export_params["start_distance"]), min_dist, max_dist)
    dist_end = _clamp_value(float(export_params["end_distance"]), min_dist, max_dist)
    fov_start = _clamp_value(float(export_params["start_fov_deg"]), fov_low, fov_high)
    fov_end = _clamp_value(float(export_params["end_fov_deg"]), fov_low, fov_high)
    bob_amp = float(export_params["target_bob_amplitude"])
    bob_cycles = int(export_params["target_bob_cycles"])

    base_tx, base_ty, base_tz = _resolve_target_vector(export_params, mode_spec, target)
    denom = float(resolved_count - 1) if resolved_count > 1 else 1.0

    keyframes: list[dict[str, Any]] = []
    for idx in range(resolved_count):
        raw_t = float(idx) / denom
        eased_t = apply_easing(raw_t, resolved_easing, coeffs)
        yaw_deg = normalize_yaw_deg(
            yaw_origin + resolved_turns * full_turn_deg * eased_t,
            half_turn_deg,
            full_turn_deg,
        )
        pitch_wave = math.sin(math.tau * raw_t) * pitch_osc
        pitch_deg = _clamp_value(_lerp(pitch_start, pitch_end, eased_t) + pitch_wave, min_pitch, max_pitch)
        distance = _clamp_value(_lerp(dist_start, dist_end, eased_t), min_dist, max_dist)
        fov_deg = _clamp_value(_lerp(fov_start, fov_end, eased_t), fov_low, fov_high)
        bob_offset = math.sin(math.tau * float(bob_cycles) * raw_t) * bob_amp
        frame_target = {"x": base_tx, "y": base_ty + bob_offset, "z": base_tz}
        pos = compute_orbit_position(frame_target, yaw_deg, pitch_deg, distance, half_turn_deg)
        keyframes.append(
            {
                "index": idx,
                "timestamp_s": round(raw_t * resolved_duration, decimals),
                "normalized_t": round(raw_t, decimals),
                "eased_t": round(eased_t, decimals),
                "easing": resolved_easing,
                "position": _round_vec(pos, decimals),
                "target": _round_vec(frame_target, decimals),
                "fov_deg": round(fov_deg, decimals),
                "yaw_deg": round(yaw_deg, decimals),
                "pitch_deg": round(pitch_deg, decimals),
                "distance": round(distance, decimals),
            }
        )

    thumb_frac = float(export_params["thumbnail_keyframe_fraction"])
    thumb_idx = min(resolved_count - 1, max(0, int(round(thumb_frac * float(resolved_count - 1)))))
    thumb_kf = keyframes[thumb_idx]
    thumb_w = int(export_params["thumbnail_width_px"])
    thumb_h = int(export_params["thumbnail_height_px"])
    aspect_ratio = round(float(thumb_w) / float(thumb_h), decimals)

    thumbnail_spec: dict[str, Any] = {
        "schema_id": "universal.thumbnail_spec.v1",
        "width_px": thumb_w,
        "height_px": thumb_h,
        "aspect_ratio": aspect_ratio,
        "format": str(export_params["thumbnail_format"]),
        "recommended_keyframe_index": thumb_idx,
        "recommended_timestamp_s": thumb_kf["timestamp_s"],
        "camera_position": dict(thumb_kf["position"]),
        "camera_target": dict(thumb_kf["target"]),
        "fov_deg": thumb_kf["fov_deg"],
        "safe_margin_ratio": float(export_params["thumbnail_safe_margin_ratio"]),
        "transparent_background": bool(export_params["thumbnail_transparent_bg"]),
        "capture_hook": "window.__setFrame",
        "capture_frame_index": int(round(float(thumb_kf["timestamp_s"]) * float(resolved_fps))),
        "disk_guard_required": True,
    }

    scene_payload: dict[str, Any] = {
        "preset_label": str(preset_spec.get("label", chosen_preset)),
        "preset_description": str(preset_spec.get("description", "")),
        "mode_id": chosen_mode,
        "title": str(mode_spec["title"]),
        "camera_mode": str(mode_spec["camera_mode"]),
        "backdrop_style": str(preset_spec.get("backdrop_style", "cyclorama_gradient")),
        "palette": dict(mode_spec["palette"]),
        "lighting": dict(mode_spec.get("lighting", {})),
        "generation": dict(mode_spec.get("generation", {})),
        "quality_tier": str(spatial_params["quality_tier"]),
        "three_version": str(spatial_grid.pinned_dependencies["three"]["version"]),
    }

    payload: dict[str, Any] = {
        "schema_id": "universal.turntable_scene_preset.v1",
        "grid_schema_id": export_grid.schema_id,
        "grid_generation": export_grid.generation,
        "coordinate_system": "right_handed_y_up",
        "orbit_convention": "camera_rig_spherical_v1",
        "preset_id": chosen_preset,
        "mode_id": chosen_mode,
        "seed": int(spatial_params["default_seed"]),
        "duration_sec": resolved_duration,
        "keyframe_count": resolved_count,
        "closed_loop": resolved_loop,
        "fps_hint": resolved_fps,
        "orbit_params": {
            "orbit_turns": resolved_turns,
            "start_yaw_deg": yaw_origin,
            "start_pitch_deg": pitch_start,
            "end_pitch_deg": pitch_end,
            "pitch_oscillation_deg": pitch_osc,
            "start_distance": dist_start,
            "end_distance": dist_end,
            "start_fov_deg": fov_start,
            "end_fov_deg": fov_end,
            "easing_curve": resolved_easing,
            "target_bob_amplitude": bob_amp,
            "target_bob_cycles": bob_cycles,
        },
        "scene": scene_payload,
        "keyframes": keyframes,
        "thumbnail_spec": thumbnail_spec,
    }
    prefix_chars = int(export_params["hash_prefix_chars"])
    canonical = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    payload["content_hash"] = hashlib.sha256(canonical).hexdigest()[:prefix_chars]
    return payload


def validate_turntable_preset(
    payload: Mapping[str, Any],
    export_grid_path: Path | None = None,
) -> dict[str, Any]:
    """Validate an exported turntable camera-keyframe and scene preset JSON document."""
    export_grid = load_turntable_export_grid(export_grid_path)
    errors: list[str] = []
    if payload.get("schema_id") != "universal.turntable_scene_preset.v1":
        errors.append("Unexpected or missing schema_id")
    keyframes = payload.get("keyframes")
    min_kf = int(export_grid.parameters["keyframe_count"].bounds.low or 1)
    if not isinstance(keyframes, list) or len(keyframes) < min_kf:
        errors.append(f"keyframes must be a list of at least {min_kf} items")
    else:
        allowed_easings = set(export_grid.parameters["easing_curve"].bounds.choices)
        prev_ts: float | None = None
        for expected_idx, frame in enumerate(keyframes):
            if not isinstance(frame, Mapping):
                errors.append(f"Keyframe {expected_idx} must be an object")
                continue
            for key in KEYFRAME_REQUIRED_KEYS:
                if key not in frame:
                    errors.append(f"Keyframe {expected_idx} missing required key {key!r}")
            if frame.get("index") != expected_idx:
                errors.append(f"Keyframe index mismatch at {expected_idx}")
            ts = float(frame.get("timestamp_s", -1))
            if ts < 0.0:
                errors.append(f"Keyframe {expected_idx} timestamp_s must be non-negative")
            if prev_ts is not None and ts < prev_ts:
                errors.append(f"Keyframe {expected_idx} timestamp_s is not monotonic")
            prev_ts = ts
            if frame.get("easing") not in allowed_easings:
                errors.append(f"Keyframe {expected_idx} has unknown easing {frame.get('easing')!r}")
            for vec_key in ("position", "target"):
                vec = frame.get(vec_key)
                if not isinstance(vec, Mapping) or not all(axis in vec for axis in ("x", "y", "z")):
                    errors.append(f"Keyframe {expected_idx} {vec_key} must contain x, y, z")

    thumb = payload.get("thumbnail_spec")
    if not isinstance(thumb, Mapping):
        errors.append("Missing thumbnail_spec object")
    else:
        for key in THUMBNAIL_REQUIRED_KEYS:
            if key not in thumb:
                errors.append(f"thumbnail_spec missing required key {key!r}")
        if thumb.get("schema_id") != "universal.thumbnail_spec.v1":
            errors.append("thumbnail_spec schema_id mismatch")
        if int(thumb.get("width_px", 0)) <= 0 or int(thumb.get("height_px", 0)) <= 0:
            errors.append("thumbnail_spec dimensions must be positive")

    return {"valid": len(errors) == 0, "errors": errors}


def export_turntable_preset(
    output_path: Path,
    **kwargs: Any,
) -> dict[str, Any]:
    """Generate, validate, and write a turntable camera-keyframe preset JSON file."""
    payload = build_turntable_preset(**kwargs)
    check = validate_turntable_preset(payload, export_grid_path=kwargs.get("export_grid_path"))
    if not check["valid"]:
        raise ValueError(f"Generated turntable preset failed validation: {check['errors']}")
    export_grid = load_turntable_export_grid(kwargs.get("export_grid_path"))
    indent = int(export_grid.parameters["json_indent_spaces"].active)
    target = Path(output_path).resolve()
    target.parent.mkdir(parents=True, exist_ok=True)
    raw = json.dumps(payload, indent=indent, sort_keys=True) + "\n"
    target.write_text(raw, encoding="utf-8")
    return {
        "output_path": str(target),
        "preset_id": payload["preset_id"],
        "mode_id": payload["mode_id"],
        "seed": payload["seed"],
        "keyframe_count": payload["keyframe_count"],
        "duration_sec": payload["duration_sec"],
        "closed_loop": payload["closed_loop"],
        "content_hash": payload["content_hash"],
        "thumbnail_spec": payload["thumbnail_spec"],
    }
