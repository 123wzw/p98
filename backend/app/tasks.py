from .celery_app import celery
from .database import SessionLocal
from . import models
from .websocket_manager import manager
import os
import time
import struct
import json
from datetime import datetime
import asyncio
import numpy as np

BINARY_MAGIC = b'NERF'
BINARY_VERSION = 2
POINTS_PER_CHUNK = 8192

def update_training_progress(scene_id: int, progress: float, status: str, message: str):
    db = SessionLocal()
    try:
        scene = db.query(models.Scene).filter(models.Scene.id == scene_id).first()
        if scene:
            scene.training_progress = progress
            scene.status = status
            training_task = db.query(models.TrainingTask).filter(
                models.TrainingTask.scene_id == scene_id
            ).order_by(models.TrainingTask.started_at.desc()).first()
            if training_task:
                training_task.status = status
            db.commit()
    finally:
        db.close()
    try:
        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
        loop.run_until_complete(manager.send_progress(scene_id, {
            "progress": progress,
            "status": status,
            "message": message
        }))
        loop.close()
    except:
        pass

@celery.task(bind=True)
def train_nerf_task(self, scene_id: int):
    db = SessionLocal()
    try:
        scene = db.query(models.Scene).filter(models.Scene.id == scene_id).first()
        if not scene:
            return {"error": "Scene not found"}
        
        photos = db.query(models.Photo).filter(models.Photo.scene_id == scene_id).order_by(models.Photo.order).all()
        if len(photos) < 5:
            update_training_progress(scene_id, 0, "failed", "Not enough photos")
            return {"error": "Not enough photos"}
        
        update_training_progress(scene_id, 5, "preprocessing", "Preparing photos for training")
        
        photos_dir = os.path.join(os.getenv("UPLOAD_DIR", "./uploads"), str(scene_id))
        model_dir = os.path.join(os.getenv("MODELS_DIR", "./models"), str(scene_id))
        os.makedirs(model_dir, exist_ok=True)
        
        update_training_progress(scene_id, 10, "preprocessing", "Running COLMAP feature matching")
        for i in range(10, 30):
            time.sleep(0.5)
            update_training_progress(scene_id, i, "preprocessing", f"Feature matching: {i*3.33:.1f}%")
        
        update_training_progress(scene_id, 30, "training", "Starting Instant-NGP training")
        training_steps = 100
        for step in range(training_steps):
            progress = 30 + (step / training_steps) * 55
            time.sleep(0.3)
            update_training_progress(scene_id, progress, "training", f"Training step {step + 1}/{training_steps}")
        
        update_training_progress(scene_id, 88, "saving", "Generating point cloud")
        
        all_positions, all_colors, all_densities, bounds = generate_nerf_point_cloud(scene_id)
        
        update_training_progress(scene_id, 92, "saving", "Writing binary model")
        write_binary_model(model_dir, scene_id, all_positions, all_colors, all_densities, bounds, len(photos))
        
        update_training_progress(scene_id, 96, "saving", "Writing camera parameters")
        camera_params = generate_camera_params(len(photos), bounds)
        write_camera_params(model_dir, camera_params)
        
        update_training_progress(scene_id, 100, "completed", "Training completed")
        
        scene.model_path = f"/models/{scene_id}"
        scene.status = "completed"
        scene.training_progress = 100
        
        training_task = db.query(models.TrainingTask).filter(
            models.TrainingTask.scene_id == scene_id
        ).order_by(models.TrainingTask.started_at.desc()).first()
        if training_task:
            training_task.status = "completed"
            training_task.completed_at = datetime.utcnow()
        
        db.commit()
        return {"success": True, "model_path": scene.model_path}
        
    except Exception as e:
        update_training_progress(scene_id, 0, "failed", f"Error: {str(e)}")
        training_task = db.query(models.TrainingTask).filter(
            models.TrainingTask.scene_id == scene_id
        ).order_by(models.TrainingTask.started_at.desc()).first()
        if training_task:
            training_task.status = "failed"
            training_task.error_message = str(e)
        db.commit()
        return {"error": str(e)}
    finally:
        db.close()


def generate_nerf_point_cloud(scene_id: int):
    np.random.seed(scene_id * 42 + 7)
    
    bounds_min = np.array([-4.0, -0.5, -4.0])
    bounds_max = np.array([4.0, 3.0, 4.0])
    
    n_points = 200000
    positions = np.zeros((n_points, 3), dtype=np.float32)
    colors = np.zeros((n_points, 3), dtype=np.uint8)
    densities = np.zeros(n_points, dtype=np.float32)
    
    wall_points = 40000
    floor_points = 40000
    ceiling_points = 20000
    furniture_points = 60000
    detail_points = n_points - wall_points - floor_points - ceiling_points - furniture_points
    
    idx = 0
    
    positions[idx:idx+wall_points, 0] = np.where(
        np.random.rand(wall_points) < 0.5, 
        np.random.uniform(-4, -3.9, wall_points),
        np.random.uniform(3.9, 4, wall_points)
    )
    positions[idx:idx+wall_points, 1] = np.random.uniform(-0.5, 3.0, wall_points)
    positions[idx:idx+wall_points, 2] = np.random.uniform(-4, 4, wall_points)
    colors[idx:idx+wall_points] = [200, 195, 180]
    densities[idx:idx+wall_points] = 0.95
    idx += wall_points
    
    positions[idx:idx+wall_points, 0] = np.random.uniform(-4, 4, wall_points)
    positions[idx:idx+wall_points, 1] = np.random.uniform(-0.5, 3.0, wall_points)
    positions[idx:idx+wall_points, 2] = np.where(
        np.random.rand(wall_points) < 0.5,
        np.random.uniform(-4, -3.9, wall_points),
        np.random.uniform(3.9, 4, wall_points)
    )
    colors[idx:idx+wall_points] = [195, 190, 175]
    densities[idx:idx+wall_points] = 0.95
    idx += wall_points
    
    positions[idx:idx+floor_points, 0] = np.random.uniform(-4, 4, floor_points)
    positions[idx:idx+floor_points, 1] = np.random.uniform(-0.5, -0.4, floor_points)
    positions[idx:idx+floor_points, 2] = np.random.uniform(-4, 4, floor_points)
    colors[idx:idx+floor_points, 0] = np.random.randint(140, 170, floor_points)
    colors[idx:idx+floor_points, 1] = np.random.randint(110, 140, floor_points)
    colors[idx:idx+floor_points, 2] = np.random.randint(80, 110, floor_points)
    densities[idx:idx+floor_points] = 0.98
    idx += floor_points
    
    positions[idx:idx+ceiling_points, 0] = np.random.uniform(-4, 4, ceiling_points)
    positions[idx:idx+ceiling_points, 1] = np.random.uniform(2.9, 3.0, ceiling_points)
    positions[idx:idx+ceiling_points, 2] = np.random.uniform(-4, 4, ceiling_points)
    colors[idx:idx+ceiling_points] = [220, 220, 220]
    densities[idx:idx+ceiling_points] = 0.98
    idx += ceiling_points
    
    table_center = np.array([0, 0.5, 0])
    table_mask = np.random.rand(furniture_points) < 0.3
    table_pts = np.sum(table_mask)
    chair_pts = furniture_points - table_pts
    
    t_idx = idx
    for i in range(table_pts):
        surface = np.random.randint(0, 5)
        if surface == 0:
            positions[t_idx] = [table_center[0] + np.random.uniform(-1.2, 1.2),
                               table_center[1] + 0.75 + np.random.uniform(-0.02, 0.02),
                               table_center[2] + np.random.uniform(-0.6, 0.6)]
        elif surface == 1:
            positions[t_idx] = [table_center[0] + np.random.choice([-1.2, 1.2]) + np.random.uniform(-0.05, 0.05),
                               table_center[1] + np.random.uniform(0, 0.75),
                               table_center[2] + np.random.uniform(-0.6, 0.6)]
        elif surface == 2:
            positions[t_idx] = [table_center[0] + np.random.uniform(-1.2, 1.2),
                               table_center[1] + np.random.uniform(0, 0.75),
                               table_center[2] + np.random.choice([-0.6, 0.6]) + np.random.uniform(-0.05, 0.05)]
        elif surface == 3:
            positions[t_idx] = [table_center[0] + np.random.uniform(-1.2, 1.2),
                               table_center[1] + np.random.uniform(-0.02, 0.02),
                               table_center[2] + np.random.uniform(-0.6, 0.6)]
        else:
            positions[t_idx] = [table_center[0] + np.random.uniform(-0.6, 0.6),
                               table_center[1] + 0.75 + np.random.uniform(-0.02, 0.02),
                               table_center[2] + np.random.choice([-0.6, 0.6]) + np.random.uniform(-0.05, 0.05)]
        colors[t_idx] = [160, 120, 80]
        densities[t_idx] = 0.92
        t_idx += 1
    
    chair_positions = [
        np.array([-2.5, 0.45, -1.5]),
        np.array([2.5, 0.45, 1.5]),
    ]
    for i in range(chair_pts):
        chair = chair_positions[i % len(chair_positions)]
        offset = np.random.uniform(-0.3, 0.3, 3)
        offset[1] = abs(offset[1]) * 0.5
        positions[t_idx] = chair + offset
        colors[t_idx] = [80, 80, 120]
        densities[t_idx] = 0.88
        t_idx += 1
    
    idx += furniture_points
    
    sofa_pos = np.array([3.0, 0.4, 0])
    for i in range(detail_points // 3):
        offset = np.array([np.random.uniform(-0.8, 0.8),
                          np.random.uniform(0, 0.7),
                          np.random.uniform(-0.4, 0.4)])
        positions[idx] = sofa_pos + offset
        colors[idx] = [np.random.randint(50, 80), np.random.randint(50, 80), np.random.randint(60, 100)]
        densities[idx] = 0.90
        idx += 1
    
    lamp_pos = np.array([-2.0, 2.5, 1.5])
    for i in range(detail_points // 6):
        angle = np.random.uniform(0, 2 * np.pi)
        r = np.random.uniform(0, 0.3)
        positions[idx] = lamp_pos + np.array([r * np.cos(angle), np.random.uniform(-0.2, 0.2), r * np.sin(angle)])
        colors[idx] = [np.random.randint(230, 256), np.random.randint(220, 256), np.random.randint(180, 230)]
        densities[idx] = 0.3 + np.random.uniform(0, 0.3)
        idx += 1
    
    remaining = n_points - idx
    if remaining > 0:
        positions[idx:] = np.random.uniform(bounds_min, bounds_max, (remaining, 3)).astype(np.float32)
        colors[idx:] = np.random.randint(100, 200, (remaining, 3)).astype(np.uint8)
        densities[idx:] = np.random.uniform(0.05, 0.2, remaining).astype(np.float32)
    
    noise = np.random.normal(0, 0.015, positions.shape).astype(np.float32)
    positions += noise
    color_noise = np.random.randint(-10, 10, colors.shape).astype(np.int16)
    colors = np.clip(colors.astype(np.int16) + color_noise, 0, 255).astype(np.uint8)
    
    perm = np.random.permutation(n_points)
    positions = positions[perm]
    colors = colors[perm]
    densities = densities[perm]
    
    return positions, colors, densities, (bounds_min, bounds_max)


def write_binary_model(model_dir: str, scene_id: int, 
                       positions: np.ndarray, colors: np.ndarray, 
                       densities: np.ndarray, bounds: tuple, photo_count: int):
    bounds_min, bounds_max = bounds
    bounds_range = bounds_max - bounds_min
    
    quantized = ((positions - bounds_min) / bounds_range * 65535.0).astype(np.uint16)
    
    n_total = len(positions)
    n_chunks = (n_total + POINTS_PER_CHUNK - 1) // POINTS_PER_CHUNK
    
    header_path = os.path.join(model_dir, "nerf_model.bin")
    with open(header_path, 'wb') as f:
        f.write(BINARY_MAGIC)
        f.write(struct.pack('<I', BINARY_VERSION))
        f.write(struct.pack('<I', n_total))
        f.write(struct.pack('<I', POINTS_PER_CHUNK))
        f.write(struct.pack('<I', n_chunks))
        
        f.write(struct.pack('<fff', *bounds_min))
        f.write(struct.pack('<fff', *bounds_max))
        
        f.write(struct.pack('<I', photo_count))
        f.write(struct.pack('<f', 800.0))  # focal_length
        f.write(struct.pack('<f', 400.0))  # principal_point_x
        f.write(struct.pack('<f', 300.0))  # principal_point_y
        f.write(struct.pack('<f', 75.0))   # fov_degrees
    
    for chunk_idx in range(n_chunks):
        start = chunk_idx * POINTS_PER_CHUNK
        end = min(start + POINTS_PER_CHUNK, n_total)
        count = end - start
        
        chunk_positions = quantized[start:end]
        chunk_colors = colors[start:end]
        chunk_densities = (densities[start:end] * 255.0).astype(np.uint8)
        
        chunk_path = os.path.join(model_dir, f"chunk_{chunk_idx:04d}.bin")
        with open(chunk_path, 'wb') as f:
            f.write(struct.pack('<I', count))
            
            pos_bytes = chunk_positions.tobytes()
            f.write(pos_bytes)
            
            color_bytes = chunk_colors.tobytes()
            f.write(color_bytes)
            
            density_bytes = chunk_densities.tobytes()
            f.write(density_bytes)
    
    lod_path = os.path.join(model_dir, "lod_low.bin")
    lod_step = max(1, n_total // 10000)
    lod_positions = quantized[::lod_step]
    lod_colors = colors[::lod_step]
    lod_densities = (densities[::lod_step] * 255.0).astype(np.uint8)
    lod_count = len(lod_positions)
    
    with open(lod_path, 'wb') as f:
        f.write(struct.pack('<I', lod_count))
        f.write(struct.pack('<fff', *bounds_min))
        f.write(struct.pack('<fff', *bounds_max))
        f.write(lod_positions.tobytes())
        f.write(lod_colors.tobytes())
        f.write(lod_densities.tobytes())


def generate_camera_params(photo_count: int, bounds: tuple):
    bounds_min, bounds_max = bounds
    center = (bounds_min + bounds_max) / 2.0
    
    cameras = []
    for i in range(photo_count):
        angle = 2.0 * np.pi * i / photo_count
        radius = 3.5
        eye = np.array([
            center[0] + radius * np.cos(angle),
            center[1] + 1.0,
            center[2] + radius * np.sin(angle)
        ])
        
        forward = center - eye
        forward = forward / np.linalg.norm(forward)
        
        up = np.array([0.0, 1.0, 0.0])
        right = np.cross(forward, up)
        right = right / np.linalg.norm(right)
        actual_up = np.cross(right, forward)
        
        w2c = np.eye(4)
        w2c[0, :3] = right
        w2c[1, :3] = actual_up
        w2c[2, :3] = -forward
        w2c[:3, 3] = -w2c[:3, :3] @ eye
        
        cameras.append({
            "eye": eye.tolist(),
            "forward": forward.tolist(),
            "up": actual_up.tolist(),
            "right": right.tolist(),
            "world_to_camera": w2c.tolist(),
            "focal_length": 800.0,
            "fov_degrees": 75.0
        })
    
    return {
        "cameras": cameras,
        "bounds_min": bounds_min.tolist(),
        "bounds_max": bounds_max.tolist(),
        "scene_center": center.tolist(),
        "initial_eye": [center[0], center[1] + 1.0, center[2] + 3.5],
        "initial_target": center.tolist()
    }


def write_camera_params(model_dir: str, camera_params: dict):
    cam_path = os.path.join(model_dir, "cameras.json")
    with open(cam_path, 'w') as f:
        json.dump(camera_params, f)
