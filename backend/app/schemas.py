from pydantic import BaseModel
from datetime import datetime
from typing import List, Optional

class PhotoBase(BaseModel):
    filename: str
    order: int

class PhotoCreate(PhotoBase):
    pass

class Photo(PhotoBase):
    id: int
    scene_id: int
    file_path: str
    uploaded_at: datetime

    class Config:
        from_attributes = True

class SceneBase(BaseModel):
    name: str

class SceneCreate(SceneBase):
    pass

class Scene(SceneBase):
    id: int
    created_at: datetime
    status: str
    training_progress: float
    model_path: Optional[str] = None
    photos: List[Photo] = []

    class Config:
        from_attributes = True

class TrainingTaskBase(BaseModel):
    scene_id: int

class TrainingTask(TrainingTaskBase):
    id: int
    task_id: str
    status: str
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    error_message: Optional[str] = None

    class Config:
        from_attributes = True

class TrainingProgress(BaseModel):
    scene_id: int
    progress: float
    status: str
    message: str
