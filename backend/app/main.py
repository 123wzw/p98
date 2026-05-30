from fastapi import FastAPI, Depends, HTTPException, UploadFile, File, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, StreamingResponse
from sqlalchemy.orm import Session
from typing import List, Dict
import os
import shutil
import struct
from datetime import datetime
import uuid

from .database import engine, get_db, Base
from . import models, schemas
from . import tasks
from .websocket_manager import manager
from . import photo_quality
from . import depth_query
from pydantic import BaseModel as PydanticBaseModel

Base.metadata.create_all(bind=engine)

app = FastAPI(title="NeRF Indoor Scene Reconstruction")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

os.makedirs(os.getenv("UPLOAD_DIR", "./uploads"), exist_ok=True)
os.makedirs(os.getenv("MODELS_DIR", "./models"), exist_ok=True)

app.mount("/uploads", StaticFiles(directory=os.getenv("UPLOAD_DIR", "./uploads")), name="uploads")
app.mount("/models", StaticFiles(directory=os.getenv("MODELS_DIR", "./models")), name="models")

@app.post("/api/scenes", response_model=schemas.Scene)
def create_scene(scene: schemas.SceneCreate, db: Session = Depends(get_db)):
    db_scene = models.Scene(name=scene.name)
    db.add(db_scene)
    db.commit()
    db.refresh(db_scene)
    return db_scene

@app.get("/api/scenes", response_model=List[schemas.Scene])
def get_scenes(db: Session = Depends(get_db)):
    return db.query(models.Scene).all()

@app.get("/api/scenes/{scene_id}", response_model=schemas.Scene)
def get_scene(scene_id: int, db: Session = Depends(get_db)):
    scene = db.query(models.Scene).filter(models.Scene.id == scene_id).first()
    if not scene:
        raise HTTPException(status_code=404, detail="Scene not found")
    return scene

@app.delete("/api/scenes/{scene_id}")
def delete_scene(scene_id: int, db: Session = Depends(get_db)):
    scene = db.query(models.Scene).filter(models.Scene.id == scene_id).first()
    if not scene:
        raise HTTPException(status_code=404, detail="Scene not found")
    
    scene_dir = os.path.join(os.getenv("UPLOAD_DIR", "./uploads"), str(scene_id))
    if os.path.exists(scene_dir):
        shutil.rmtree(scene_dir)
    
    model_dir = os.path.join(os.getenv("MODELS_DIR", "./models"), str(scene_id))
    if os.path.exists(model_dir):
        shutil.rmtree(model_dir)
    
    db.delete(scene)
    db.commit()
    return {"message": "Scene deleted"}

@app.post("/api/scenes/{scene_id}/photos", response_model=List[schemas.Photo])
async def upload_photos(scene_id: int, files: List[UploadFile] = File(...), db: Session = Depends(get_db)):
    scene = db.query(models.Scene).filter(models.Scene.id == scene_id).first()
    if not scene:
        raise HTTPException(status_code=404, detail="Scene not found")
    
    scene_dir = os.path.join(os.getenv("UPLOAD_DIR", "./uploads"), str(scene_id))
    os.makedirs(scene_dir, exist_ok=True)
    
    max_order = db.query(models.Photo).filter(models.Photo.scene_id == scene_id).count()
    uploaded_photos = []
    
    for idx, file in enumerate(files):
        file_ext = os.path.splitext(file.filename)[1]
        unique_filename = f"{uuid.uuid4()}{file_ext}"
        file_path = os.path.join(scene_dir, unique_filename)
        
        with open(file_path, "wb") as buffer:
            shutil.copyfileobj(file.file, buffer)
        
        photo = models.Photo(
            scene_id=scene_id,
            filename=file.filename,
            file_path=file_path,
            order=max_order + idx
        )
        db.add(photo)
        uploaded_photos.append(photo)
    
    db.commit()
    for photo in uploaded_photos:
        db.refresh(photo)
    
    return uploaded_photos

@app.get("/api/scenes/{scene_id}/photos", response_model=List[schemas.Photo])
def get_photos(scene_id: int, db: Session = Depends(get_db)):
    photos = db.query(models.Photo).filter(models.Photo.scene_id == scene_id).order_by(models.Photo.order).all()
    return photos

@app.delete("/api/photos/{photo_id}")
def delete_photo(photo_id: int, db: Session = Depends(get_db)):
    photo = db.query(models.Photo).filter(models.Photo.id == photo_id).first()
    if not photo:
        raise HTTPException(status_code=404, detail="Photo not found")
    
    if os.path.exists(photo.file_path):
        os.remove(photo.file_path)
    
    db.delete(photo)
    db.commit()
    return {"message": "Photo deleted"}

@app.post("/api/photos/reorder")
def reorder_photos(reorder_data: Dict[int, int], db: Session = Depends(get_db)):
    for photo_id, new_order in reorder_data.items():
        photo = db.query(models.Photo).filter(models.Photo.id == photo_id).first()
        if photo:
            photo.order = new_order
    
    db.commit()
    return {"message": "Photos reordered"}

@app.post("/api/scenes/{scene_id}/train", response_model=schemas.TrainingTask)
def start_training(scene_id: int, db: Session = Depends(get_db)):
    scene = db.query(models.Scene).filter(models.Scene.id == scene_id).first()
    if not scene:
        raise HTTPException(status_code=404, detail="Scene not found")
    
    photo_count = db.query(models.Photo).filter(models.Photo.scene_id == scene_id).count()
    if photo_count < 5:
        raise HTTPException(status_code=400, detail="At least 5 photos are required for training")
    
    scene.status = "training"
    scene.training_progress = 0.0
    
    task = tasks.train_nerf_task.delay(scene_id)
    
    training_task = models.TrainingTask(
        scene_id=scene_id,
        task_id=task.id,
        status="started",
        started_at=datetime.utcnow()
    )
    db.add(training_task)
    db.commit()
    db.refresh(training_task)
    
    return training_task

@app.get("/api/scenes/{scene_id}/training-status")
def get_training_status(scene_id: int, db: Session = Depends(get_db)):
    scene = db.query(models.Scene).filter(models.Scene.id == scene_id).first()
    if not scene:
        raise HTTPException(status_code=404, detail="Scene not found")
    
    return {
        "status": scene.status,
        "progress": scene.training_progress,
        "model_path": scene.model_path
    }

@app.websocket("/ws/training/{scene_id}")
async def websocket_training(websocket: WebSocket, scene_id: int, db: Session = Depends(get_db)):
    await manager.connect(websocket, scene_id)
    try:
        scene = db.query(models.Scene).filter(models.Scene.id == scene_id).first()
        if scene:
            await manager.send_progress(scene_id, {
                "progress": scene.training_progress,
                "status": scene.status,
                "message": "Connected"
            })
        
        while True:
            data = await websocket.receive_text()
    except WebSocketDisconnect:
        manager.disconnect(websocket, scene_id)


@app.get("/api/models/{scene_id}/header")
def get_model_header(scene_id: int):
    model_dir = os.path.join(os.getenv("MODELS_DIR", "./models"), str(scene_id))
    header_path = os.path.join(model_dir, "nerf_model.bin")
    if not os.path.exists(header_path):
        raise HTTPException(status_code=404, detail="Model not found")
    return FileResponse(header_path, media_type="application/octet-stream")


@app.get("/api/models/{scene_id}/chunk/{chunk_idx}")
def get_model_chunk(scene_id: int, chunk_idx: int):
    model_dir = os.path.join(os.getenv("MODELS_DIR", "./models"), str(scene_id))
    chunk_path = os.path.join(model_dir, f"chunk_{chunk_idx:04d}.bin")
    if not os.path.exists(chunk_path):
        raise HTTPException(status_code=404, detail="Chunk not found")
    return FileResponse(chunk_path, media_type="application/octet-stream")


@app.get("/api/models/{scene_id}/lod_low")
def get_model_lod_low(scene_id: int):
    model_dir = os.path.join(os.getenv("MODELS_DIR", "./models"), str(scene_id))
    lod_path = os.path.join(model_dir, "lod_low.bin")
    if not os.path.exists(lod_path):
        raise HTTPException(status_code=404, detail="LOD model not found")
    return FileResponse(lod_path, media_type="application/octet-stream")


@app.get("/api/models/{scene_id}/cameras")
def get_model_cameras(scene_id: int):
    model_dir = os.path.join(os.getenv("MODELS_DIR", "./models"), str(scene_id))
    cam_path = os.path.join(model_dir, "cameras.json")
    if not os.path.exists(cam_path):
        raise HTTPException(status_code=404, detail="Camera params not found")
    return FileResponse(cam_path, media_type="application/json")


@app.post("/api/scenes/{scene_id}/analyze-photos")
def analyze_photos(scene_id: int, db: Session = Depends(get_db)):
    scene = db.query(models.Scene).filter(models.Scene.id == scene_id).first()
    if not scene:
        raise HTTPException(status_code=404, detail="Scene not found")
    
    photos = db.query(models.Photo).filter(models.Photo.scene_id == scene_id).all()
    if not photos:
        raise HTTPException(status_code=400, detail="No photos to analyze")
    
    photo_data = [
        {"id": p.id, "filename": p.filename, "file_path": p.file_path}
        for p in photos
    ]
    
    result = photo_quality.analyze_scene_photos(photo_data)
    return result


@app.post("/api/scenes/{scene_id}/cleanup-bad-photos")
def cleanup_bad_photos(scene_id: int, photo_ids: List[int], db: Session = Depends(get_db)):
    scene = db.query(models.Scene).filter(models.Scene.id == scene_id).first()
    if not scene:
        raise HTTPException(status_code=404, detail="Scene not found")
    
    deleted_count = 0
    for photo_id in photo_ids:
        photo = db.query(models.Photo).filter(models.Photo.id == photo_id).first()
        if photo and photo.scene_id == scene_id:
            if os.path.exists(photo.file_path):
                os.remove(photo.file_path)
            db.delete(photo)
            deleted_count += 1
    
    db.commit()
    return {"deleted": deleted_count}


class DepthQueryRequest(PydanticBaseModel):
    camera_position: List[float]
    camera_direction: List[float]

class DistanceQueryRequest(PydanticBaseModel):
    point1: List[float]
    point2: List[float]

@app.post("/api/models/{scene_id}/depth")
def query_model_depth(scene_id: int, req: DepthQueryRequest):
    model_dir = os.path.join(os.getenv("MODELS_DIR", "./models"), str(scene_id))
    if not os.path.exists(model_dir):
        raise HTTPException(status_code=404, detail="Model not found")
    
    result = depth_query.query_depth(
        scene_id=scene_id,
        camera_position=tuple(req.camera_position),
        camera_direction=tuple(req.camera_direction),
        model_dir=model_dir
    )
    
    if result is None:
        raise HTTPException(status_code=404, detail="No depth data available for this ray")
    
    return result

@app.post("/api/models/{scene_id}/distance")
def compute_model_distance(scene_id: int, req: DistanceQueryRequest):
    model_dir = os.path.join(os.getenv("MODELS_DIR", "./models"), str(scene_id))
    if not os.path.exists(model_dir):
        raise HTTPException(status_code=404, detail="Model not found")
    
    result = depth_query.compute_distance(
        scene_id=scene_id,
        point1=tuple(req.point1),
        point2=tuple(req.point2),
        model_dir=model_dir
    )
    
    return result
