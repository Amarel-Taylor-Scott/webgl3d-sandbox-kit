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

__all__ = [
    "DomainAgnosticNamingGate",
    "EmDashGate",
    "GridLedger",
    "NodeGrid",
    "NodeParameter",
    "ParameterBounds",
    "TemplateContractGate",
    "ZeroHardcodedValuesAstGate",
    "check_disk_free_bytes",
    "expand_boundary_generation",
    "init_workspace",
    "load_grid",
    "resolve_active_cell",
    "run_all_gates",
    "summarize_grid_status",
    "validate_workspace",
]
__version__ = "0.1.0"
