import asyncio
import json
from fastapi import APIRouter, WebSocket, WebSocketDisconnect, Query
from redis.asyncio import Redis as AsyncRedis
from config import settings
from services.jwt_service import decode_token

router = APIRouter()

@router.websocket("/ws/projects/{project_id}/progress")
async def ws_progress(
    websocket: WebSocket,
    project_id: str,
    token: str = Query(...),
):
    try:
        decode_token(token)
    except Exception:
        await websocket.close(code=4001)
        return

    await websocket.accept()
    await websocket.send_text(json.dumps({"type": "connected", "project_id": project_id}))

    redis = AsyncRedis.from_url(settings.redis_url)
    pubsub = redis.pubsub()
    await pubsub.subscribe(f"progress:{project_id}")

    try:
        async for message in pubsub.listen():
            if message["type"] == "message":
                data = message["data"]
                if isinstance(data, bytes):
                    data = data.decode()
                await websocket.send_text(data)
    except WebSocketDisconnect:
        pass
    finally:
        await pubsub.unsubscribe(f"progress:{project_id}")
        await redis.aclose()
