# backend/tests/test_runs_prefect.py
import ast
import pathlib


def test_runs_module_has_no_celery_import():
    """After migration, api/runs.py must not import celery."""
    src = pathlib.Path("api/runs.py").read_text()
    tree = ast.parse(src)
    for node in ast.walk(tree):
        if isinstance(node, (ast.Import, ast.ImportFrom)):
            names = [a.name for a in getattr(node, "names", [])]
            module = getattr(node, "module", "") or ""
            assert "celery" not in module, "celery import found in api/runs.py"
            for n in names:
                assert "celery" not in n, "celery import found in api/runs.py"

def test_runs_module_references_prefect():
    src = pathlib.Path("api/runs.py").read_text()
    assert "prefect" in src, "api/runs.py should reference prefect"
