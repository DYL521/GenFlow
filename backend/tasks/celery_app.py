from celery import Celery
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
