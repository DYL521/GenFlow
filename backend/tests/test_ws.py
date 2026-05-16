import pytest
import json
from unittest.mock import patch, MagicMock, AsyncMock

@pytest.mark.asyncio
async def test_ws_connects(client):
    async with client.websocket_connect("/ws/projects/fake-id/progress") as ws:
        data = await ws.receive_text()
        msg = json.loads(data)
        assert msg["type"] == "connected"
