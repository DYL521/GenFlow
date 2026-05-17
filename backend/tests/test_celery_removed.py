# backend/tests/test_celery_removed.py
import ast
import pathlib

BACKEND = pathlib.Path(__file__).parent.parent

def _imports_in(path: pathlib.Path) -> list[str]:
    src = path.read_text()
    tree = ast.parse(src)
    found = []
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.module:
            found.append(node.module)
        elif isinstance(node, ast.Import):
            for alias in node.names:
                found.append(alias.name)
    return found

def test_main_does_not_import_celery():
    imports = _imports_in(BACKEND / "main.py")
    assert not any("celery" in i for i in imports)

def test_runs_api_does_not_import_celery():
    imports = _imports_in(BACKEND / "api" / "runs.py")
    assert not any("celery" in i for i in imports)

def test_celery_app_file_deleted():
    assert not (BACKEND / "tasks" / "celery_app.py").exists(), \
        "tasks/celery_app.py should be deleted after Prefect migration"

def test_zombie_sweep_file_deleted():
    assert not (BACKEND / "services" / "zombie_sweep.py").exists(), \
        "services/zombie_sweep.py should be deleted after Prefect migration"
