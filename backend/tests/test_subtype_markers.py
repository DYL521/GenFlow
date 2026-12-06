"""Unit tests for backend single-source subtype marker configurations (Steps 9-11)."""

import pytest

from models.project import DEFAULT_SUBTYPE_CONFIGS, Project


@pytest.fixture(autouse=True)
def setup_db():
    """Override session-level MongoDB fixture; these tests are pure in-memory."""
    yield


def _bare_project(step_params: dict | None = None) -> Project:
    proj = Project.model_construct(
        name="test-proj",
        owner_id="u1",
        step_params=step_params or {},
        tissue_preset="liver",
        param_defaults_version=2,
    )
    return proj


def test_default_subtype_configs_cover_steps_9_10_11():
    for step in ("9", "10", "11"):
        cfg = DEFAULT_SUBTYPE_CONFIGS[step]
        assert cfg["target_cell_types"]
        assert cfg["markers"]
        assert all(len(genes) > 0 for genes in cfg["markers"].values())
    assert "M1" in DEFAULT_SUBTYPE_CONFIGS["11"]["polarization_markers"]
    assert "M2" in DEFAULT_SUBTYPE_CONFIGS["11"]["polarization_markers"]


def test_project_get_subtype_config_defaults_and_overrides():
    proj = _bare_project()
    assert not proj.has_custom_subtype_markers(9)
    cfg9 = proj.get_subtype_config(9)
    assert cfg9["is_custom"] is False
    assert cfg9["target_cell_types"] == ["EC", "LSEC"]
    assert "Artery EC" in cfg9["markers"]

    # Custom override for Step 11 including custom SAMac & polarization module
    proj_custom = _bare_project({
        "11": {
            "subtype_markers": {"SAMac": ["TREM2", "CD9", "SPP1"], "Kupffer": ["VSIG4", "TIMD4"]},
            "target_cell_types": ["Macrophage", "Monocyte"],
            "polarization_markers": {"Phagocytosis": ["CD68", "MERTK", "MARCO"]},
        }
    })
    assert proj_custom.has_custom_subtype_markers(11)
    cfg11 = proj_custom.get_subtype_config(11)
    assert cfg11["is_custom"] is True
    assert cfg11["target_cell_types"] == ["Macrophage", "Monocyte"]
    assert list(cfg11["markers"].keys()) == ["SAMac", "Kupffer"]
    assert list(cfg11["polarization_markers"].keys()) == ["Phagocytosis"]


def test_subtype_step_payload_and_validation():
    from fastapi import HTTPException

    from api.annotation import _subtype_step_payload, _validate_subtype_step

    assert _validate_subtype_step(9) == "9"
    assert _validate_subtype_step(11) == "11"
    with pytest.raises(HTTPException) as exc:
        _validate_subtype_step(6)
    assert exc.value.status_code == 400

    proj = _bare_project()
    p11 = _subtype_step_payload(proj, 11)
    assert p11["step"] == 11
    assert p11["is_custom"] is False
    assert "M1" in p11["polarization_markers"]
    assert "M2" in p11["default_polarization_markers"]
