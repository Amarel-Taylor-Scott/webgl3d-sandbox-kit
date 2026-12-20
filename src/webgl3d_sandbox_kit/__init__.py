"""Domain-agnostic, grid-governed WebGL 3D sandbox scaffold package."""

from .gates import (
    DomainAgnosticNamingGate,
    EmDashGate,
    TemplateContractGate,
    ZeroHardcodedValuesAstGate,
    run_all_gates,
)
from .grid_runtime import (
    GridLedger,
    NodeGrid,
    NodeParameter,
    ParameterBounds,
    expand_boundary_generation,
    load_grid,
    resolve_active_cell,
    summarize_grid_status,
)
from .scaffold import (
    check_disk_free_bytes,
    init_workspace,
    validate_workspace,
)
from .turntable_export import (
    apply_easing,
    build_turntable_preset,
    compute_orbit_position,
    default_turntable_grid_path,
    export_turntable_preset,
    list_scene_presets,
    load_turntable_export_grid,
    normalize_yaw_deg,
    validate_turntable_preset,
)

__all__ = [
    "DomainAgnosticNamingGate",
    "EmDashGate",
    "GridLedger",
    "NodeGrid",
    "NodeParameter",
    "ParameterBounds",
    "TemplateContractGate",
    "ZeroHardcodedValuesAstGate",
    "apply_easing",
    "build_turntable_preset",
    "check_disk_free_bytes",
    "compute_orbit_position",
    "default_turntable_grid_path",
    "expand_boundary_generation",
    "export_turntable_preset",
    "init_workspace",
    "list_scene_presets",
    "load_grid",
    "load_turntable_export_grid",
    "normalize_yaw_deg",
    "resolve_active_cell",
    "run_all_gates",
    "summarize_grid_status",
    "validate_turntable_preset",
    "validate_workspace",
]
__version__ = "0.1.0"
