"""Tests for the declarative JSON tissue preset registry and dynamic subtype slots (v1.2.0)."""
from __future__ import annotations

from beanie import PydanticObjectId

from models.project import DEFAULT_SUBTYPE_CONFIGS, TISSUE_PRESETS, Project
from models.tissue_registry import load_tissue_presets


def _make_project(tissue_preset: str = "liver", step_params: dict | None = None) -> Project:
    return Project.model_construct(
        id=PydanticObjectId(),
        user_id=PydanticObjectId(),
        name=f"test-{tissue_preset}",
        tissue_preset=tissue_preset,
        step_params=step_params or {},
        step_cache=[],
    )


def test_declarative_presets_include_all_core_tissues():
    presets = load_tissue_presets()
    for expected in ("liver", "pbmc", "tme", "lung", "brain", "kidney", "generic"):
        assert expected in presets
        assert expected in TISSUE_PRESETS
        p = presets[expected]
        assert isinstance(p["label"], dict) and "zh" in p["label"] and "en" in p["label"]
        assert len(p["markers"]) >= 6
        assert isinstance(p["subtype_steps"], list)


def test_liver_preset_preserves_backwards_compatible_defaults():
    proj = _make_project("liver")
    cfg9 = proj.get_subtype_config(9)
    cfg10 = proj.get_subtype_config(10)
    cfg11 = proj.get_subtype_config(11)

    assert cfg9["target_cell_types"] == DEFAULT_SUBTYPE_CONFIGS["9"]["target_cell_types"]
    assert cfg10["target_cell_types"] == DEFAULT_SUBTYPE_CONFIGS["10"]["target_cell_types"]
    assert cfg11["target_cell_types"] == DEFAULT_SUBTYPE_CONFIGS["11"]["target_cell_types"]
    assert "M1" in cfg11["polarization_markers"]
    assert "M2" in cfg11["module_markers"]
    assert not cfg9["is_custom"]


def test_non_liver_preset_loads_tissue_specific_subtype_slots():
    tme = _make_project("tme")
    slot9 = tme.get_subtype_config(9)
    slot10 = tme.get_subtype_config(10)
    slot11 = tme.get_subtype_config(11)

    assert slot9["target_cell_types"] == ["T_cell"]
    assert "CD8 Exhausted" in slot9["markers"]
    assert "Exhaustion" in slot9["module_markers"]
    assert slot10["target_cell_types"] == ["CAF"]
    assert slot11["target_cell_types"] == ["Macrophage"]
    assert not slot9["is_custom"]


def test_dynamic_slot_user_overrides_and_v12_default_params():
    proj = _make_project(
        "brain",
        step_params={
            "9": {
                "slot_label": "Reactive Microglia",
                "target_cell_types": ["Microglia"],
                "module_markers": {"Phagocytosis": ["TREM2", "CD68", "C1QA"]},
            }
        },
    )
    cfg9 = proj.get_subtype_config(9)
    assert cfg9["is_custom"] is True
    assert cfg9["slot_label"] == "Reactive Microglia"
    assert cfg9["target_cell_types"] == ["Microglia"]
    assert cfg9["module_markers"] == {"Phagocytosis": ["TREM2", "CD68", "C1QA"]}

    p2 = proj.get_step_params(2)
    p4 = proj.get_step_params(4)
    p6 = proj.get_step_params(6)
    p9 = proj.get_step_params(9)
    assert p2["dissociation_score"] is True
    assert p4["compute_lisi"] is True
    assert p6["milo_enable"] is True
    assert p9["module_score_method"] == "ucell"
    assert p9["trajectory_enable"] is True
