"""GenFlow Step Plugin SDK — standard contract for community R / Python steps (v2.0.0)."""
from __future__ import annotations

from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, Field


class PluginParamDef(BaseModel):
    key: str
    type: Literal["int", "float", "bool", "str", "select"]
    default: object
    label: Dict[str, str]
    options: Optional[List[str]] = None


class StepPluginManifest(BaseModel):
    """Standard declarative Step Plugin Contract.

    Any plugin receives an annotated Seurat/AnnData object + ``params.json``
    and emits ``audit.json``, optional ``warnings.json``, and declared tables/figures.
    """

    id: str = Field(pattern=r"^[a-z0-9][a-z0-9_-]{1,48}$")
    name: Dict[str, str]
    version: str
    description: Dict[str, str]
    runtime: Literal["r", "python"]
    entrypoint: str
    after_step: int = Field(ge=1, le=11)
    input_artifact: str = Field(default="06_annotated.rds")
    params_schema: List[PluginParamDef] = Field(default_factory=list)
    outputs: List[str] = Field(default_factory=list)
    author: str = Field(default="Community")
    enabled_by_default: bool = Field(default=False)
