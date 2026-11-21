import json

import pytest


@pytest.mark.skip(reason="httpx.AsyncClient lacks websocket_connect; "
                         "port to fastapi.testclient.TestClient (sync) or httpx_ws")
async def test_ws_connects(client):
    async with client.websocket_connect("/ws/projects/fake-id/progress") as ws:
        data = await ws.receive_text()
        msg = json.loads(data)
        assert msg["type"] == "connected"
