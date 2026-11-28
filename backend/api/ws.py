import asyncio
import json

from beanie import PydanticObjectId
from fastapi import APIRouter, Path, Query, WebSocket, WebSocketDisconnect
from redis.asyncio import Redis as AsyncRedis

from config import settings
from models.project import Project
from models.user import User
from services.jwt_service import decode_token

router = APIRouter()


async def _authorize_project_ws(project_id: str, token: str) -> tuple[bool, int]:
    """Return (authorized, close_code) for a project WebSocket connection."""
    try:
        payload = decode_token(token)
        user_id = payload.get("sub")
        if not user_id:
            return False, 4001
        user_oid = PydanticObjectId(user_id)
    except Exception:
        return False, 4001

    user = await User.get(user_oid)
    if not user:
        return False, 4001

    try:
        proj_oid = PydanticObjectId(project_id)
    except Exception:
        return False, 4003

    proj = await Project.get(proj_oid)
    if not proj or proj.user_id != user.id:
        return False, 4003

    return True, 0


@router.websocket("/ws/projects/{project_id}/progress")
async def ws_progress(
    websocket: WebSocket,
    project_id: str = Path(description="项目 ID"),
    token: str = Query(description="JWT access token，用于鉴权"),
):
    """Stream pipeline progress to the client.

    The handler races three concerns so it ALWAYS exits promptly:
      • forward pubsub messages to the client
      • detect client-side disconnect (via websocket.receive)
      • react to server shutdown (asyncio.CancelledError from uvicorn reload/stop)

    Without this race, `pubsub.listen()` blocks on the redis socket and the
    coroutine ignores cancellation — hot-reload hangs forever on
    "Waiting for background tasks to complete".
    """
    ok, close_code = await _authorize_project_ws(project_id, token)
    if not ok:
        await websocket.close(code=close_code)
        return

    await websocket.accept()
    await websocket.send_text(json.dumps({"type": "connected", "project_id": project_id}))

    redis = AsyncRedis.from_url(settings.redis_url)
    pubsub = redis.pubsub()
    # Two channels:
    #   progress:{pid}     — low-volume status events (running/done/failed/...)
    #   logs:{pid}:{step}  — high-volume per-step log line frames
    # They're separated so a chatty step's log stream cannot drown out
    # progress events. The frontend distinguishes by the `type` field
    # already present in every frame.
    await pubsub.subscribe(f"progress:{project_id}")
    await pubsub.psubscribe(f"logs:{project_id}:*")

    async def forward_progress():
        # get_message is cancellation-friendly (short timeout, then loops).
        # It returns both subscribe ("message") and pattern-subscribe
        # ("pmessage") frames; both carry the payload in `data`.
        while True:
            msg = await pubsub.get_message(ignore_subscribe_messages=True, timeout=1.0)
            if msg is None:
                continue
            if msg.get("type") not in ("message", "pmessage"):
                continue
            data = msg["data"]
            if isinstance(data, bytes):
                data = data.decode()
            await websocket.send_text(data)

    async def watch_client():
        # Any inbound frame OR disconnect ends this coroutine.
        while True:
            await websocket.receive_text()

    forward_task = asyncio.create_task(forward_progress(), name="ws-progress-forward")
    watch_task = asyncio.create_task(watch_client(), name="ws-progress-watch")
    try:
        done, pending = await asyncio.wait(
            {forward_task, watch_task},
            return_when=asyncio.FIRST_COMPLETED,
        )
        # If one task ended (disconnect or error), cancel the other.
        for t in pending:
            t.cancel()
        # Surface real exceptions but swallow client disconnects.
        for t in done:
            exc = t.exception()
            if exc and not isinstance(exc, (WebSocketDisconnect, asyncio.CancelledError)):
                raise exc
    except asyncio.CancelledError:
        # Server is shutting down — propagate after cleanup.
        forward_task.cancel()
        watch_task.cancel()
        raise
    except WebSocketDisconnect:
        pass
    finally:
        for t in (forward_task, watch_task):
            if not t.done():
                t.cancel()
                try:
                    await t
                except (asyncio.CancelledError, Exception):
                    pass
        try:
            await pubsub.unsubscribe(f"progress:{project_id}")
        except Exception:
            pass
        try:
            await pubsub.punsubscribe(f"logs:{project_id}:*")
        except Exception:
            pass
        try:
            await pubsub.aclose()
        except Exception:
            pass
        try:
            await redis.aclose()
        except Exception:
            pass
