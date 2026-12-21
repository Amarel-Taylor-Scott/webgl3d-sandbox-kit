"""Pure-stdlib glTF 2.0 procedural primitive scene exporter and Godot 4 .tscn arena exporter."""

from __future__ import annotations

import base64
import hashlib
import json
import math
import struct
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional

from .grid_runtime import NodeGrid, default_repo_root, load_grid
from .scaffold import resolve_mode_spec


def default_scene_export_grid_path() -> Path:
    """Resolve config/scene_export_grid.json from package or repository root."""
    pkg_candidate = Path(__file__).resolve().parent / "config" / "scene_export_grid.json"
    if pkg_candidate.is_file():
        return pkg_candidate
    return default_repo_root() / "config" / "scene_export_grid.json"


def load_scene_export_grid(grid_path: Optional[Path] = None) -> NodeGrid:
    """Load and validate the scene export NodeGrid."""
    target = Path(grid_path) if grid_path is not None else default_scene_export_grid_path()
    return load_grid(target)


def _constants(grid: NodeGrid) -> Dict[str, Any]:
    raw = grid.raw_spec.get("export_constants", {})
    if not isinstance(raw, dict):
        raise ValueError("Missing export_constants mapping in scene_export_grid.json")
    return raw


def _lcg_next(state: int, multiplier: int, modulus: int) -> tuple[int, float]:
    nxt = (state * multiplier) % modulus
    if nxt <= 0:
        nxt = 1
    return nxt, float(nxt) / float(modulus)


def generate_deterministic_arena_layout(
    *,
    seed: Optional[int] = None,
    mode_id: str = "voxel_volume",
    arena_radius_m: Optional[float] = None,
    pillar_count: Optional[int] = None,
    pillar_height_m: Optional[float] = None,
    pillar_width_m: Optional[float] = None,
    floor_thickness_m: Optional[float] = None,
    export_grid_path: Optional[Path] = None,
) -> Dict[str, Any]:
    """Generate a deterministic seeded 3D arena layout for glTF 2.0 and Godot 4 export."""
    grid = load_scene_export_grid(export_grid_path)
    consts = _constants(grid)
    mode_spec = resolve_mode_spec(mode_id)

    overrides: Dict[str, Any] = {}
    if seed is not None:
        overrides["seed"] = int(seed)
    if arena_radius_m is not None:
        overrides["arena_radius_m"] = float(arena_radius_m)
    if pillar_count is not None:
        overrides["pillar_count"] = int(pillar_count)
    if pillar_height_m is not None:
        overrides["pillar_height_m"] = float(pillar_height_m)
    if pillar_width_m is not None:
        overrides["pillar_width_m"] = float(pillar_width_m)
    if floor_thickness_m is not None:
        overrides["floor_thickness_m"] = float(floor_thickness_m)

    params = grid.resolve_values(overrides=overrides)
    decimals = int(params["round_decimals"])
    radius = float(params["arena_radius_m"])
    count = int(params["pillar_count"])
    base_h = float(params["pillar_height_m"])
    base_w = float(params["pillar_width_m"])
    floor_t = float(params["floor_thickness_m"])
    cam_h = float(params["camera_height_m"])
    cam_d = float(params["camera_distance_m"])

    half = float(consts["half"])
    two = float(consts["two"])
    modulus = int(consts["lcg_modulus"])
    multiplier = int(consts["lcg_multiplier"])
    h_jitter = float(consts["height_jitter_scale"])
    r_jitter = float(consts["radial_jitter_scale"])
    beacon_s = float(consts["beacon_scale"])

    rng_state = int(params["seed"]) % modulus
    if rng_state <= 0:
        rng_state = 1

    floor_span = round(radius * two, decimals)
    entities: List[Dict[str, Any]] = [
        {
            "name": "ArenaFloor",
            "role": "floor",
            "material_index": 0,
            "translation": [0.0, round(-floor_t * half, decimals), 0.0],
            "scale": [floor_span, round(floor_t, decimals), floor_span],
        },
        {
            "name": "BeaconCore",
            "role": "beacon",
            "material_index": 1 + 1,
            "translation": [0.0, round(beacon_s * half, decimals), 0.0],
            "scale": [round(beacon_s, decimals), round(beacon_s, decimals), round(beacon_s, decimals)],
        },
    ]

    for idx in range(count):
        rng_state, u_h = _lcg_next(rng_state, multiplier, modulus)
        rng_state, u_r = _lcg_next(rng_state, multiplier, modulus)
        angle = (math.tau * float(idx)) / float(count)
        ring_r = radius * (1.0 - r_jitter + (two * r_jitter * u_r))
        height = base_h * (1.0 - h_jitter + (two * h_jitter * u_h))
        px = round(math.cos(angle) * ring_r, decimals)
        pz = round(math.sin(angle) * ring_r, decimals)
        py = round(height * half, decimals)
        entities.append(
            {
                "name": f"ArenaPillar_{idx}",
                "role": "pillar",
                "material_index": 1,
                "translation": [px, py, pz],
                "scale": [round(base_w, decimals), round(height, decimals), round(base_w, decimals)],
            }
        )

    layout: Dict[str, Any] = {
        "schema_id": "universal.arena_scene_layout.v1",
        "mode_id": mode_id,
        "title": str(mode_spec["title"]),
        "seed": int(params["seed"]),
        "arena_radius_m": round(radius, decimals),
        "pillar_count": count,
        "camera": {
            "position": [0.0, round(cam_h, decimals), round(cam_d, decimals)],
            "target": [0.0, round(base_h * half, decimals), 0.0],
        },
        "entities": entities,
    }
    prefix_chars = int(params["hash_prefix_chars"])
    canonical = json.dumps(layout, sort_keys=True, separators=(",", ":")).encode("utf-8")
    layout["layout_hash"] = hashlib.sha256(canonical).hexdigest()[:prefix_chars]
    return layout


def _pad_bytes(data: bytes, align: int) -> bytes:
    rem = len(data) % align
    if rem == 0:
        return data
    return data + (b"\x00" * (align - rem))


def build_gltf2_procedural_scene(
    layout: Mapping[str, Any],
    *,
    export_grid_path: Optional[Path] = None,
) -> Dict[str, Any]:
    """Build a self-contained glTF 2.0 JSON document with base64-embedded binary mesh buffers."""
    grid = load_scene_export_grid(export_grid_path)
    consts = _constants(grid)

    positions: List[List[float]] = [list(v) for v in consts["unit_box_positions"]]
    normals: List[List[float]] = [list(v) for v in consts["unit_box_normals"]]
    indices: List[int] = [int(i) for i in consts["unit_box_indices"]]
    align = int(consts["padding_alignment_bytes"])
    float_type = int(consts["float_component_type"])
    ushort_type = int(consts["ushort_component_type"])
    array_target = int(consts["array_buffer_target"])
    elem_target = int(consts["element_array_buffer_target"])
    vec3_n = int(consts["vec3_components"])

    pos_buf = bytearray()
    for vx, vy, vz in positions:
        pos_buf.extend(struct.pack("<fff", float(vx), float(vy), float(vz)))
    pos_bytes = _pad_bytes(bytes(pos_buf), align)

    norm_buf = bytearray()
    for nx, ny, nz in normals:
        norm_buf.extend(struct.pack("<fff", float(nx), float(ny), float(nz)))
    norm_bytes = _pad_bytes(bytes(norm_buf), align)

    idx_buf = bytearray()
    for idx_val in indices:
        idx_buf.extend(struct.pack("<H", int(idx_val)))
    idx_raw_len = len(idx_buf)
    idx_bytes = _pad_bytes(bytes(idx_buf), align)

    combined = pos_bytes + norm_bytes + idx_bytes
    b64_uri = "data:application/octet-stream;base64," + base64.b64encode(combined).decode("ascii")

    min_pos = [min(float(v[axis]) for v in positions) for axis in range(vec3_n)]
    max_pos = [max(float(v[axis]) for v in positions) for axis in range(vec3_n)]
    min_norm = [min(float(v[axis]) for v in normals) for axis in range(vec3_n)]
    max_norm = [max(float(v[axis]) for v in normals) for axis in range(vec3_n)]

    materials = [
        {
            "name": "MatFloor",
            "pbrMetallicRoughness": {
                "baseColorFactor": list(consts["floor_rgba"]),
                "metallicFactor": float(consts["floor_metallic"]),
                "roughnessFactor": float(consts["floor_roughness"]),
            },
        },
        {
            "name": "MatPillar",
            "pbrMetallicRoughness": {
                "baseColorFactor": list(consts["pillar_rgba"]),
                "metallicFactor": float(consts["pillar_metallic"]),
                "roughnessFactor": float(consts["pillar_roughness"]),
            },
        },
        {
            "name": "MatBeacon",
            "pbrMetallicRoughness": {
                "baseColorFactor": list(consts["beacon_rgba"]),
                "metallicFactor": float(consts["beacon_metallic"]),
                "roughnessFactor": float(consts["beacon_roughness"]),
            },
        },
    ]

    meshes = [
        {
            "name": f"UnitBoxMesh_{mat_idx}",
            "primitives": [
                {
                    "attributes": {"POSITION": 0, "NORMAL": 1},
                    "indices": 1 + 1,
                    "material": mat_idx,
                }
            ],
        }
        for mat_idx in range(len(materials))
    ]

    nodes: List[Dict[str, Any]] = []
    for entity in layout.get("entities", []):
        mat_idx = int(entity.get("material_index", 0))
        if mat_idx < 0 or mat_idx >= len(meshes):
            mat_idx = 0
        nodes.append(
            {
                "name": str(entity["name"]),
                "mesh": mat_idx,
                "translation": [float(c) for c in entity["translation"]],
                "scale": [float(c) for c in entity["scale"]],
            }
        )

    pos_offset = 0
    norm_offset = len(pos_bytes)
    idx_offset = len(pos_bytes) + len(norm_bytes)

    return {
        "asset": {
            "version": str(consts["gltf_version"]),
            "generator": str(consts["generator_name"]),
            "extras": {
                "mode_id": str(layout.get("mode_id", "voxel_volume")),
                "seed": int(layout.get("seed", 0)),
                "layout_hash": str(layout.get("layout_hash", "")),
            },
        },
        "scene": 0,
        "scenes": [{"name": "DeterministicArena", "nodes": list(range(len(nodes)))}],
        "nodes": nodes,
        "materials": materials,
        "meshes": meshes,
        "buffers": [{"uri": b64_uri, "byteLength": len(combined)}],
        "bufferViews": [
            {
                "buffer": 0,
                "byteOffset": pos_offset,
                "byteLength": len(pos_bytes),
                "target": array_target,
            },
            {
                "buffer": 0,
                "byteOffset": norm_offset,
                "byteLength": len(norm_bytes),
                "target": array_target,
            },
            {
                "buffer": 0,
                "byteOffset": idx_offset,
                "byteLength": idx_raw_len,
                "target": elem_target,
            },
        ],
        "accessors": [
            {
                "bufferView": 0,
                "componentType": float_type,
                "count": len(positions),
                "type": "VEC3",
                "min": min_pos,
                "max": max_pos,
            },
            {
                "bufferView": 1,
                "componentType": float_type,
                "count": len(normals),
                "type": "VEC3",
                "min": min_norm,
                "max": max_norm,
            },
            {
                "bufferView": 1 + 1,
                "componentType": ushort_type,
                "count": len(indices),
                "type": "SCALAR",
                "min": [min(indices)],
                "max": [max(indices)],
            },
        ],
    }


def validate_gltf2_scene(
    gltf_doc: Mapping[str, Any],
    *,
    export_grid_path: Optional[Path] = None,
) -> Dict[str, Any]:
    """Validate glTF 2.0 version, embedded base64 buffer bounds, accessors, and node references."""
    grid = load_scene_export_grid(export_grid_path)
    consts = _constants(grid)
    errors: List[str] = []

    asset = gltf_doc.get("asset")
    if not isinstance(asset, Mapping) or str(asset.get("version")) != str(consts["gltf_version"]):
        errors.append("invalid_gltf_asset_version")

    buffers = gltf_doc.get("buffers")
    decoded_len = 0
    if not isinstance(buffers, list) or not buffers:
        errors.append("missing_buffers")
    else:
        buf0 = buffers[0]
        uri = str(buf0.get("uri", ""))
        prefix = "data:application/octet-stream;base64,"
        if not uri.startswith(prefix):
            errors.append("buffer_uri_not_embedded_base64")
        else:
            raw = base64.b64decode(uri[len(prefix) :])
            decoded_len = len(raw)
            if decoded_len != int(buf0.get("byteLength", -1)):
                errors.append("buffer_byte_length_mismatch")

    views = gltf_doc.get("bufferViews") or []
    for idx, view in enumerate(views):
        off = int(view.get("byteOffset", -1))
        blen = int(view.get("byteLength", -1))
        if off < 0 or blen <= 0 or (off + blen) > decoded_len:
            errors.append(f"buffer_view_out_of_bounds:{idx}")

    nodes = gltf_doc.get("nodes") or []
    meshes = gltf_doc.get("meshes") or []
    for idx, node in enumerate(nodes):
        m_idx = node.get("mesh")
        if m_idx is not None and (not isinstance(m_idx, int) or m_idx < 0 or m_idx >= len(meshes)):
            errors.append(f"node_invalid_mesh_ref:{idx}")

    return {
        "valid": not errors,
        "errors": errors,
        "node_count": len(nodes),
        "mesh_count": len(meshes),
        "buffer_bytes": decoded_len,
    }


def export_gltf2_scene(
    output_path: Path,
    *,
    seed: Optional[int] = None,
    mode_id: str = "voxel_volume",
    arena_radius_m: Optional[float] = None,
    pillar_count: Optional[int] = None,
    export_grid_path: Optional[Path] = None,
) -> Dict[str, Any]:
    """Generate, validate, and write a self-contained glTF 2.0 procedural arena scene."""
    grid = load_scene_export_grid(export_grid_path)
    indent = int(grid.parameters["json_indent_spaces"].active)
    layout = generate_deterministic_arena_layout(
        seed=seed,
        mode_id=mode_id,
        arena_radius_m=arena_radius_m,
        pillar_count=pillar_count,
        export_grid_path=export_grid_path,
    )
    doc = build_gltf2_procedural_scene(layout, export_grid_path=export_grid_path)
    check = validate_gltf2_scene(doc, export_grid_path=export_grid_path)
    if not check["valid"]:
        raise ValueError(f"glTF 2.0 validation failed: {check['errors']}")
    dest = Path(output_path).resolve()
    dest.parent.mkdir(parents=True, exist_ok=True)
    raw = json.dumps(doc, indent=indent, sort_keys=True) + "\n"
    dest.write_text(raw, encoding="utf-8")
    return {
        "output_path": str(dest),
        "schema_id": "universal.gltf2_scene_export_receipt.v1",
        "layout_hash": layout["layout_hash"],
        "sha256": hashlib.sha256(raw.encode("utf-8")).hexdigest(),
        "validation": check,
    }


def _color_literal(rgba: List[float]) -> str:
    r, g, b, a = rgba
    return f"Color({r}, {g}, {b}, {a})"


def build_godot4_arena_tscn(
    layout: Mapping[str, Any],
    *,
    scene_name: str = "DeterministicArena",
    export_grid_path: Optional[Path] = None,
) -> str:
    """Build a deterministic Godot 4.3+ .tscn scene with BoxMesh, colliders, lighting, and camera."""
    grid = load_scene_export_grid(export_grid_path)
    consts = _constants(grid)
    fmt_ver = int(consts["godot_format_version"])
    load_steps = int(consts["godot_load_steps"])

    lines: List[str] = [
        f'[gd_scene load_steps={load_steps} format={fmt_ver}]',
        "",
        '[sub_resource type="BoxMesh" id="BoxMesh_unit"]',
        "size = Vector3(1, 1, 1)",
        "",
        '[sub_resource type="BoxShape3D" id="BoxShape3D_unit"]',
        "size = Vector3(1, 1, 1)",
        "",
        '[sub_resource type="StandardMaterial3D" id="Mat_0"]',
        f'albedo_color = {_color_literal(list(consts["floor_rgba"]))}',
        f'metallic = {float(consts["floor_metallic"])}',
        f'roughness = {float(consts["floor_roughness"])}',
        "",
        '[sub_resource type="StandardMaterial3D" id="Mat_1"]',
        f'albedo_color = {_color_literal(list(consts["pillar_rgba"]))}',
        f'metallic = {float(consts["pillar_metallic"])}',
        f'roughness = {float(consts["pillar_roughness"])}',
        "",
        '[sub_resource type="StandardMaterial3D" id="Mat_2"]',
        f'albedo_color = {_color_literal(list(consts["beacon_rgba"]))}',
        f'metallic = {float(consts["beacon_metallic"])}',
        f'roughness = {float(consts["beacon_roughness"])}',
        "",
        '[sub_resource type="Environment" id="Environment_arena"]',
        "background_mode = 1",
        "ambient_light_energy = 1.0",
        "",
        f'[node name="{scene_name}" type="Node3D"]',
        f'metadata/layout_hash = "{layout.get("layout_hash", "")}"',
        f'metadata/seed = {int(layout.get("seed", 0))}',
        "",
        '[node name="WorldEnvironment" type="WorldEnvironment" parent="."]',
        'environment = SubResource("Environment_arena")',
        "",
        '[node name="SunLight" type="DirectionalLight3D" parent="."]',
        "transform = Transform3D(1, 0, 0, 0, 0.7071, 0.7071, 0, -0.7071, 0.7071, 0, 12, 8)",
        "shadow_enabled = true",
        "",
    ]

    cam = layout.get("camera", {})
    cx, cy, cz = cam.get("position", [0.0, 1.0, 1.0])
    lines.extend(
        [
            '[node name="ArenaCamera" type="Camera3D" parent="."]',
            f"transform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, {cx}, {cy}, {cz})",
            "current = true",
            "",
        ]
    )

    for entity in layout.get("entities", []):
        ename = str(entity["name"])
        mat_idx = int(entity.get("material_index", 0))
        tx, ty, tz = entity["translation"]
        sx, sy, sz = entity["scale"]
        lines.extend(
            [
                f'[node name="{ename}" type="StaticBody3D" parent="."]',
                f"transform = Transform3D({sx}, 0, 0, 0, {sy}, 0, 0, 0, {sz}, {tx}, {ty}, {tz})",
                "",
                f'[node name="{ename}_Mesh" type="MeshInstance3D" parent="{ename}"]',
                'mesh = SubResource("BoxMesh_unit")',
                f'surface_material_override/0 = SubResource("Mat_{mat_idx}")',
                "",
                f'[node name="{ename}_Col" type="CollisionShape3D" parent="{ename}"]',
                'shape = SubResource("BoxShape3D_unit")',
                "",
            ]
        )

    return "\n".join(lines)


def export_godot4_arena_tscn(
    output_path: Path,
    *,
    seed: Optional[int] = None,
    mode_id: str = "voxel_volume",
    arena_radius_m: Optional[float] = None,
    pillar_count: Optional[int] = None,
    scene_name: str = "DeterministicArena",
    export_grid_path: Optional[Path] = None,
) -> Dict[str, Any]:
    """Generate and write a deterministic Godot 4 .tscn arena scene file."""
    layout = generate_deterministic_arena_layout(
        seed=seed,
        mode_id=mode_id,
        arena_radius_m=arena_radius_m,
        pillar_count=pillar_count,
        export_grid_path=export_grid_path,
    )
    tscn_text = build_godot4_arena_tscn(
        layout,
        scene_name=scene_name,
        export_grid_path=export_grid_path,
    )
    dest = Path(output_path).resolve()
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(tscn_text, encoding="utf-8")
    return {
        "output_path": str(dest),
        "schema_id": "universal.godot4_tscn_export_receipt.v1",
        "scene_name": scene_name,
        "layout_hash": layout["layout_hash"],
        "entity_count": len(layout["entities"]),
        "sha256": hashlib.sha256(tscn_text.encode("utf-8")).hexdigest(),
    }
