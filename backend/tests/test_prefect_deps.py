# backend/tests/test_prefect_deps.py
import pytest

def test_prefect_importable():
    import prefect
    assert prefect.__version__.startswith("3.")