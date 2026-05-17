# backend/tests/test_prefect_flows.py
import pytest

def test_flows_module_importable():
    from flows.pipeline import pipeline_flow, step_flow
    assert callable(pipeline_flow)
    assert callable(step_flow)

def test_flows_are_prefect_flows():
    from prefect.flows import Flow
    from flows.pipeline import pipeline_flow, step_flow
    assert isinstance(pipeline_flow, Flow)
    assert isinstance(step_flow, Flow)
