import asyncio
import logging
import os
import sys

# Ensure /app (where services/, models/, config.py live) is importable even
# when celery launches signal handlers in a fresh exec context.
_APP_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _APP_DIR not in sys.path:
    sys.path.insert(0, _APP_DIR)

from celery import Celery
from celery.signals import worker_ready

from config import settings

celery_app = Celery(
    "genflow",
    broker=settings.redis_url,
    backend=settings.redis_url,
    include=["tasks.pipeline"]
)

celery_app.conf.update(
    task_serializer="json",
    result_serializer="json",
    accept_content=["json"],
    task_routes={"tasks.pipeline.*": {"queue": "analysis"}},
    worker_prefetch_multiplier=1,
    task_acks_late=True,
)


@worker_ready.connect
def _sweep_zombies_on_worker_start(sender=None, **kwargs):
    """On worker startup, any DB row still marked 'running' is a leftover
    from the previous worker instance — fail it so the user can retry."""
    log = logging.getLogger(__name__)
    try:
        # /app is the worker's CWD but is NOT on sys.path under `celery -A`,
        # so explicit insertion is required for `import services...`.
        if _APP_DIR not in sys.path:
            sys.path.insert(0, _APP_DIR)
        from services.zombie_sweep import sweep_all_running
        loop = asyncio.new_event_loop()
        try:
            summary = loop.run_until_complete(sweep_all_running("worker_ready"))
            log.warning("zombie_sweep on worker start: %s", summary)
        finally:
            loop.close()
    except Exception as e:
        log.warning("zombie_sweep on worker start failed: %s", e)
