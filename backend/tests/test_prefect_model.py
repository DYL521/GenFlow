# backend/tests/test_prefect_model.py
import pytest
from models.run import PipelineRun

def test_pipeline_run_has_prefect_field():
    """PipelineRun must carry the Prefect flow run ID for cancel/status lookups."""
    fields = PipelineRun.model_fields
    assert "prefect_flow_run_id" in fields

def test_pipeline_run_celery_field_optional():
    """celery_task_id kept as Optional for backward compat with migrated docs."""
    fields = PipelineRun.model_fields
    assert "celery_task_id" in fields
    assert fields["celery_task_id"].default is None

def test_config_has_prefect_url():
    from config import settings
    assert hasattr(settings, "prefect_api_url")
