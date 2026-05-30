from fastapi import WebSocket
from typing import Dict, List
import json

class ConnectionManager:
    def __init__(self):
        self.active_connections: Dict[int, List[WebSocket]] = {}

    async def connect(self, websocket: WebSocket, scene_id: int):
        await websocket.accept()
        if scene_id not in self.active_connections:
            self.active_connections[scene_id] = []
        self.active_connections[scene_id].append(websocket)

    def disconnect(self, websocket: WebSocket, scene_id: int):
        if scene_id in self.active_connections:
            self.active_connections[scene_id].remove(websocket)
            if len(self.active_connections[scene_id]) == 0:
                del self.active_connections[scene_id]

    async def send_progress(self, scene_id: int, data: dict):
        if scene_id in self.active_connections:
            for connection in self.active_connections[scene_id]:
                await connection.send_text(json.dumps(data))

manager = ConnectionManager()
