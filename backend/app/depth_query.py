import numpy as np
import struct
import os
from typing import Optional, Tuple

_model_cache: dict = {}

def _load_model_header(model_dir: str):
    header_path = os.path.join(model_dir, "nerf_model.bin")
    if not os.path.exists(header_path):
        return None
    
    with open(header_path, 'rb') as f:
        magic = f.read(4)
        if magic != b'NERF':
            return None
        
        version = struct.unpack('<I', f.read(4))[0]
        total_points = struct.unpack('<I', f.read(4))[0]
        points_per_chunk = struct.unpack('<I', f.read(4))[0]
        num_chunks = struct.unpack('<I', f.read(4))[0]
        
        bounds_min = struct.unpack('<fff', f.read(12))
        bounds_max = struct.unpack('<fff', f.read(12))
        
        photo_count = struct.unpack('<I', f.read(4))[0]
        focal_length = struct.unpack('<f', f.read(4))[0]
        pp_x = struct.unpack('<f', f.read(4))[0]
        pp_y = struct.unpack('<f', f.read(4))[0]
        fov = struct.unpack('<f', f.read(4))[0]
    
    return {
        'total_points': total_points,
        'points_per_chunk': points_per_chunk,
        'num_chunks': num_chunks,
        'bounds_min': np.array(bounds_min),
        'bounds_max': np.array(bounds_max),
        'focal_length': focal_length,
        'fov': fov
    }


def _get_cached_point_cloud(model_dir: str, header: dict) -> Optional[np.ndarray]:
    cache_key = model_dir
    if cache_key in _model_cache:
        return _model_cache[cache_key]
    
    lod_path = os.path.join(model_dir, "lod_low.bin")
    if not os.path.exists(lod_path):
        return None
    
    with open(lod_path, 'rb') as f:
        count = struct.unpack('<I', f.read(4))[0]
        bounds_min = np.array(struct.unpack('<fff', f.read(12)))
        bounds_max = np.array(struct.unpack('<fff', f.read(12)))
        
        quantized = np.frombuffer(f.read(count * 3 * 2), dtype=np.uint16).reshape(count, 3)
        colors = np.frombuffer(f.read(count * 3), dtype=np.uint8).reshape(count, 3)
        densities = np.frombuffer(f.read(count), dtype=np.uint8)
    
    bounds_range = bounds_max - bounds_min
    positions = (quantized.astype(np.float32) / 65535.0) * bounds_range + bounds_min
    
    point_cloud = positions.astype(np.float32)
    
    _model_cache[cache_key] = point_cloud
    
    if len(_model_cache) > 10:
        oldest_key = next(iter(_model_cache))
        del _model_cache[oldest_key]
    
    return point_cloud


def query_depth(
    scene_id: int,
    camera_position: Tuple[float, float, float],
    camera_direction: Tuple[float, float, float],
    model_dir: str
) -> Optional[dict]:
    header = _load_model_header(model_dir)
    if not header:
        return None
    
    point_cloud = _get_cached_point_cloud(model_dir, header)
    if point_cloud is None or len(point_cloud) == 0:
        return None
    
    ray_origin = np.array(camera_position, dtype=np.float32)
    ray_dir = np.array(camera_direction, dtype=np.float32)
    ray_dir = ray_dir / np.linalg.norm(ray_dir)
    
    to_points = point_cloud - ray_origin
    
    dot_products = to_points @ ray_dir
    
    positive_mask = dot_products > 0
    if not np.any(positive_mask):
        return None
    
    projection_lengths = dot_products[positive_mask]
    closest_points_along_ray = point_cloud[positive_mask]
    
    projection_vectors = np.outer(projection_lengths, ray_dir)
    perpendicular_vectors = closest_points_along_ray - ray_origin - projection_vectors
    perpendicular_distances = np.linalg.norm(perpendicular_vectors, axis=1)
    
    search_radius = 0.15
    near_ray_mask = perpendicular_distances < search_radius
    
    if not np.any(near_ray_mask):
        search_radius = 0.5
        near_ray_mask = perpendicular_distances < search_radius
        if not np.any(near_ray_mask):
            return None
    
    candidate_depths = projection_lengths[near_ray_mask]
    candidate_perp_dists = perpendicular_distances[near_ray_mask]
    candidate_positions = closest_points_along_ray[near_ray_mask]
    
    weights = 1.0 / (candidate_perp_dists + 0.01)
    weighted_depth = np.average(candidate_depths, weights=weights)
    
    closest_idx = np.argmin(candidate_perp_dists)
    world_position = candidate_positions[closest_idx]
    
    confidence = min(1.0, 1.0 / (candidate_perp_dists.min() * 10 + 0.1))
    
    return {
        'depth': float(weighted_depth),
        'world_position': world_position.tolist(),
        'confidence': float(confidence),
        'nearest_point_count': int(np.sum(near_ray_mask))
    }


def compute_distance(
    scene_id: int,
    point1: Tuple[float, float, float],
    point2: Tuple[float, float, float],
    model_dir: str
) -> dict:
    p1 = np.array(point1, dtype=np.float32)
    p2 = np.array(point2, dtype=np.float32)
    
    distance = float(np.linalg.norm(p2 - p1))
    
    dx = abs(p2[0] - p1[0])
    dy = abs(p2[1] - p1[1])
    dz = abs(p2[2] - p1[2])
    
    return {
        'distance': distance,
        'dx': float(dx),
        'dy': float(dy),
        'dz': float(dz),
        'point1': p1.tolist(),
        'point2': p2.tolist()
    }
