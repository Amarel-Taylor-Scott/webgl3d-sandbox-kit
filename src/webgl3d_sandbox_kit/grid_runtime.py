"""Multi-dimensional NodeGrid, ParameterBounds, and GridLedger runtime."""

from __future__ import annotations

import copy
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Mapping


def default_repo_root() -> Path:
    """Return repository root when running from the source layout."""
    return Path(__file__).resolve().parent.parent.parent


def default_grid_path() -> Path:
    """Return canonical configuration settings grid JSON path."""
    pkg_candidate = Path(__file__).resolve().parent / "config" / "spatial_3d_grid.json"
    if pkg_candidate.is_file():
        return pkg_candidate
    return default_repo_root() / "config" / "spatial_3d_grid.json"


@dataclass(frozen=True)
class ParameterBounds:
    """Runtime clamping contract for a single grid parameter axis."""

    param_type: str
    low: int | float | None = None
    high: int | float | None = None
    choices: tuple[Any, ...] = ()

    def clamp(self, value: Any) -> Any:
        """Clamp or validate a candidate value against declared bounds."""
        if self.param_type == "boolean":
            if not isinstance(value, bool):
                raise ValueError(f"Expected boolean value, got {value!r}")
            return value
        if self.param_type == "choice":
            if value not in self.choices:
                raise ValueError(f"Value {value!r} not in allowed choices {self.choices!r}")
            return value
        if self.param_type == "integer_range":
            if isinstance(value, bool) or not isinstance(value, int):
                raise ValueError(f"Expected integer value, got {value!r}")
            bounded = value
            if self.low is not None and bounded < self.low:
                bounded = int(self.low)
            if self.high is not None and bounded > self.high:
                bounded = int(self.high)
            return bounded
        if self.param_type == "float_range":
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                raise ValueError(f"Expected numeric value, got {value!r}")
            bounded_f = float(value)
            if self.low is not None and bounded_f < float(self.low):
                bounded_f = float(self.low)
            if self.high is not None and bounded_f > float(self.high):
                bounded_f = float(self.high)
            return bounded_f
        raise ValueError(f"Unsupported parameter type: {self.param_type!r}")

    def is_saturated(self, value: Any) -> bool:
        """Return True when a numeric parameter touches its low or high ceiling."""
        if self.param_type not in {"integer_range", "float_range"}:
            return False
        if self.low is not None and value <= self.low:
            return True
        if self.high is not None and value >= self.high:
            return True
        return False


@dataclass(frozen=True)
class NodeParameter:
    """Declarative definition for one axis in a NodeGrid."""

    name: str
    bounds: ParameterBounds
    active: Any
    unit: str = ""
    expand_step: int | float | None = None

    @classmethod
    def from_spec(cls, name: str, spec: Mapping[str, Any]) -> "NodeParameter":
        """Build a NodeParameter from a JSON specification mapping."""
        param_type = str(spec["type"])
        choices_raw = spec.get("choices", ())
        bounds = ParameterBounds(
            param_type=param_type,
            low=spec.get("low"),
            high=spec.get("high"),
            choices=tuple(choices_raw),
        )
        active = bounds.clamp(spec["active"])
        return cls(
            name=name,
            bounds=bounds,
            active=active,
            unit=str(spec.get("unit", "")),
            expand_step=spec.get("expand_step"),
        )


@dataclass
class GridLedger:
    """Lifecycle ledger preventing promotion of unverified configuration cells."""

    statuses: tuple[str, ...]
    cells: dict[str, dict[str, Any]] = field(default_factory=dict)

    def register(self, cell_id: str, status: str, regime: str, overrides: Mapping[str, Any]) -> None:
        """Register or replace a cell entry after status validation."""
        if status not in self.statuses:
            raise ValueError(f"Unknown ledger status {status!r} for cell {cell_id!r}")
        self.cells[cell_id] = {
            "status": status,
            "regime": regime,
            "overrides": dict(overrides),
        }

    def transition(self, cell_id: str, target_status: str) -> None:
        """Advance a cell along the lifecycle; promotion strictly requires verification."""
        if cell_id not in self.cells:
            raise KeyError(f"Unknown cell_id: {cell_id!r}")
        if target_status not in self.statuses:
            raise ValueError(f"Unknown target status: {target_status!r}")
        current_status = str(self.cells[cell_id]["status"])
        if target_status == "promoted" and current_status not in {"verified", "promoted"}:
            raise ValueError(
                f"Cannot promote cell {cell_id!r} from {current_status!r}; verification required"
            )
        current_idx = self.statuses.index(current_status)
        target_idx = self.statuses.index(target_status)
        if target_idx < current_idx:
            raise ValueError(
                f"Cannot regress cell {cell_id!r} from {current_status!r} to {target_status!r}"
            )
        self.cells[cell_id]["status"] = target_status

    def status_of(self, cell_id: str) -> str:
        """Return current lifecycle status for a registered cell."""
        if cell_id not in self.cells:
            raise KeyError(f"Unknown cell_id: {cell_id!r}")
        return str(self.cells[cell_id]["status"])


@dataclass
class NodeGrid:
    """Multi-dimensional configuration grid with cross-parameter constraint checks."""

    schema_id: str
    generation: int
    active_cell_id: str
    parameters: dict[str, NodeParameter]
    constraints: tuple[dict[str, str], ...]
    quality_tiers: dict[str, dict[str, Any]]
    pinned_dependencies: dict[str, dict[str, Any]]
    ledger: GridLedger
    allowed_numeric_identities: tuple[int | float, ...]
    forbidden_domain_tokens: tuple[str, ...]
    raw_spec: dict[str, Any] = field(default_factory=dict)

    def resolve_values(
        self,
        cell_id: str | None = None,
        quality_tier: str | None = None,
        overrides: Mapping[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Resolve clamped parameter values for a cell, quality tier, and optional overrides."""
        resolved: dict[str, Any] = {
            name: param.active for name, param in self.parameters.items()
        }
        chosen_cell = cell_id or self.active_cell_id
        if chosen_cell not in self.ledger.cells:
            raise KeyError(f"Unknown cell_id: {chosen_cell!r}")
        cell_overrides = self.ledger.cells[chosen_cell].get("overrides", {})
        for key, value in cell_overrides.items():
            if key not in self.parameters:
                raise KeyError(f"Unknown parameter {key!r} in cell {chosen_cell!r}")
            resolved[key] = self.parameters[key].bounds.clamp(value)
        chosen_tier = quality_tier or str(resolved.get("quality_tier", ""))
        if chosen_tier:
            if chosen_tier not in self.quality_tiers:
                raise KeyError(f"Unknown quality_tier: {chosen_tier!r}")
            resolved["quality_tier"] = chosen_tier
            for key, value in self.quality_tiers[chosen_tier].items():
                if key not in self.parameters:
                    raise KeyError(f"Unknown parameter {key!r} in quality_tier {chosen_tier!r}")
                resolved[key] = self.parameters[key].bounds.clamp(value)
        if overrides:
            for key, value in overrides.items():
                if key not in self.parameters:
                    raise KeyError(f"Unknown override parameter: {key!r}")
                resolved[key] = self.parameters[key].bounds.clamp(value)
        self.validate_constraints(resolved)
        return resolved

    def validate_constraints(self, values: Mapping[str, Any]) -> None:
        """Enforce all declarative cross-parameter constraints."""
        for rule in self.constraints:
            rule_id = rule["id"]
            left = values[rule["left"]]
            right = values[rule["right"]]
            op = rule["op"]
            if op == "gt" and not (left > right):
                raise ValueError(f"Constraint {rule_id!r} failed: {left!r} > {right!r}")
            if op == "gte" and not (left >= right):
                raise ValueError(f"Constraint {rule_id!r} failed: {left!r} >= {right!r}")
            if op == "lt" and not (left < right):
                raise ValueError(f"Constraint {rule_id!r} failed: {left!r} < {right!r}")
            if op == "lte" and not (left <= right):
                raise ValueError(f"Constraint {rule_id!r} failed: {left!r} <= {right!r}")
            if op == "eq" and not (left == right):
                raise ValueError(f"Constraint {rule_id!r} failed: {left!r} == {right!r}")


def load_grid(grid_path: Path | None = None) -> NodeGrid:
    """Load and validate a NodeGrid JSON specification from disk."""
    path = Path(grid_path) if grid_path is not None else default_grid_path()
    raw = json.loads(path.read_text(encoding="utf-8"))
    statuses = tuple(str(item) for item in raw["ledger_statuses"])
    ledger = GridLedger(statuses=statuses)
    for cell_id, entry in raw["cells"].items():
        ledger.register(
            cell_id=str(cell_id),
            status=str(entry["status"]),
            regime=str(entry.get("regime", "")),
            overrides=entry.get("overrides", {}),
        )
    parameters = {
        str(name): NodeParameter.from_spec(str(name), spec)
        for name, spec in raw["parameters"].items()
    }
    grid = NodeGrid(
        schema_id=str(raw["schema_id"]),
        generation=int(raw["generation"]),
        active_cell_id=str(raw["active_cell_id"]),
        parameters=parameters,
        constraints=tuple(dict(item) for item in raw.get("constraints", ())),
        quality_tiers={
            str(tier): dict(overrides)
            for tier, overrides in raw.get("quality_tiers", {}).items()
        },
        pinned_dependencies={
            str(dep): dict(meta)
            for dep, meta in raw.get("pinned_dependencies", {}).items()
        },
        ledger=ledger,
        allowed_numeric_identities=tuple(raw.get("allowed_numeric_identities", ())),
        forbidden_domain_tokens=tuple(str(tok) for tok in raw.get("forbidden_domain_tokens", ())),
        raw_spec=raw,
    )
    active_status = grid.ledger.status_of(grid.active_cell_id)
    if active_status != "promoted":
        raise ValueError(
            f"Active cell {grid.active_cell_id!r} must be promoted, found {active_status!r}"
        )
    grid.resolve_values()
    return grid


def resolve_active_cell(
    grid: NodeGrid,
    quality_tier: str | None = None,
    overrides: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    """Resolve the active promoted cell with optional quality tier and clamped overrides."""
    return grid.resolve_values(
        cell_id=grid.active_cell_id,
        quality_tier=quality_tier,
        overrides=overrides,
    )


def expand_boundary_generation(
    grid: NodeGrid,
    parameter_name: str,
    observed_value: int | float,
) -> NodeGrid:
    """Create a next-generation NodeGrid when an empirical optimum saturates an axis bound."""
    if parameter_name not in grid.parameters:
        raise KeyError(f"Unknown parameter: {parameter_name!r}")
    param = grid.parameters[parameter_name]
    if param.bounds.param_type not in {"integer_range", "float_range"}:
        raise ValueError(f"Parameter {parameter_name!r} is not expandable")
    if not param.bounds.is_saturated(observed_value):
        return grid

    new_low = param.bounds.low
    new_high = param.bounds.high
    factor = float(grid.parameters["boundary_expansion_factor"].active)
    step = param.expand_step

    if new_high is not None and observed_value >= new_high:
        if step is not None:
            delta = float(step)
            new_high = int(new_high + delta) if param.bounds.param_type == "integer_range" else float(new_high) + delta
        else:
            new_high = int(float(new_high) * factor) if param.bounds.param_type == "integer_range" else float(new_high) * factor
    elif new_low is not None and observed_value <= new_low:
        if step is not None:
            delta = float(step)
            new_low = int(new_low - delta) if param.bounds.param_type == "integer_range" else float(new_low) - delta
        else:
            new_low = int(float(new_low) / factor) if param.bounds.param_type == "integer_range" else float(new_low) / factor

    new_params = dict(grid.parameters)
    new_params[parameter_name] = NodeParameter(
        name=param.name,
        bounds=ParameterBounds(
            param_type=param.bounds.param_type,
            low=new_low,
            high=new_high,
            choices=param.bounds.choices,
        ),
        active=param.active,
        unit=param.unit,
        expand_step=param.expand_step,
    )
    new_raw = copy.deepcopy(grid.raw_spec)
    new_raw["generation"] = grid.generation + 1
    if new_low is not None:
        new_raw["parameters"][parameter_name]["low"] = new_low
    if new_high is not None:
        new_raw["parameters"][parameter_name]["high"] = new_high

    return NodeGrid(
        schema_id=grid.schema_id,
        generation=grid.generation + 1,
        active_cell_id=grid.active_cell_id,
        parameters=new_params,
        constraints=grid.constraints,
        quality_tiers=copy.deepcopy(grid.quality_tiers),
        pinned_dependencies=copy.deepcopy(grid.pinned_dependencies),
        ledger=GridLedger(
            statuses=grid.ledger.statuses,
            cells=copy.deepcopy(grid.ledger.cells),
        ),
        allowed_numeric_identities=grid.allowed_numeric_identities,
        forbidden_domain_tokens=grid.forbidden_domain_tokens,
        raw_spec=new_raw,
    )


def summarize_grid_status(grid: NodeGrid) -> dict[str, Any]:
    """Build a JSON-serializable summary of the configuration grid and cell ledger."""
    return {
        "schema_id": grid.schema_id,
        "generation": grid.generation,
        "active_cell_id": grid.active_cell_id,
        "parameter_count": len(grid.parameters),
        "constraint_count": len(grid.constraints),
        "quality_tiers": sorted(grid.quality_tiers.keys()),
        "pinned_dependencies": grid.pinned_dependencies,
        "cells": {
            cell_id: {
                "status": entry["status"],
                "regime": entry["regime"],
                "override_count": len(entry["overrides"]),
            }
            for cell_id, entry in sorted(grid.ledger.cells.items())
        },
        "resolved_active": grid.resolve_values(),
    }
