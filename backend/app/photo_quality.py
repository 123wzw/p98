import cv2
import numpy as np
from typing import List, Dict
import hashlib
import os

BLUR_THRESHOLD = 100.0
OVEREXPOSURE_THRESHOLD = 0.05
UNDEREXPOSURE_THRESHOLD = 0.05
DUPLICATE_HASH_THRESHOLD = 10
PHASH_SIZE = 16

def analyze_scene_photos(photo_data: List[Dict]) -> Dict:
    results = []
    hashes = []
    
    for pd in photo_data:
        file_path = pd["file_path"]
        if not os.path.exists(file_path):
            continue
        
        img = cv2.imread(file_path)
        if img is None:
            continue
        
        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        h, w = gray.shape
        
        blur_score = compute_blur_score(gray)
        is_blurry = blur_score < BLUR_THRESHOLD
        
        overexposure_ratio, underexposure_ratio = compute_exposure_ratios(gray)
        is_overexposed = overexposure_ratio > OVEREXPOSURE_THRESHOLD
        is_underexposed = underexposure_ratio > UNDEREXPOSURE_THRESHOLD
        
        phash = compute_phash(img)
        
        duplicate_of = []
        is_duplicate = False
        for prev_idx, prev_hash in enumerate(hashes):
            hamming_dist = compute_hamming_distance(phash, prev_hash)
            if hamming_dist < DUPLICATE_HASH_THRESHOLD:
                is_duplicate = True
                duplicate_of.append(results[prev_idx]["id"])
        
        hashes.append(phash)
        
        quality_score = compute_quality_score(
            blur_score, is_blurry,
            overexposure_ratio, is_overexposed,
            underexposure_ratio, is_underexposed,
            is_duplicate
        )
        
        issues = []
        if is_blurry:
            issues.append("blurry")
        if is_overexposed:
            issues.append("overexposed")
        if is_underexposed:
            issues.append("underexposed")
        if is_duplicate:
            issues.append("duplicate")
        
        results.append({
            "id": pd["id"],
            "filename": pd["filename"],
            "blur_score": round(blur_score, 2),
            "is_blurry": is_blurry,
            "overexposure_ratio": round(overexposure_ratio, 4),
            "underexposure_ratio": round(underexposure_ratio, 4),
            "is_overexposed": is_overexposed,
            "is_underexposed": is_underexposed,
            "quality_score": round(quality_score, 1),
            "is_duplicate": is_duplicate,
            "duplicate_of": duplicate_of,
            "issues": issues
        })
    
    total = len(results)
    good = sum(1 for r in results if len(r["issues"]) == 0)
    problem = total - good
    
    blurry_count = sum(1 for r in results if r["is_blurry"])
    overexposed_count = sum(1 for r in results if r["is_overexposed"])
    underexposed_count = sum(1 for r in results if r["is_underexposed"])
    duplicate_count = sum(1 for r in results if r["is_duplicate"])
    
    avg_quality = np.mean([r["quality_score"] for r in results]) if results else 0
    
    return {
        "total_photos": total,
        "good_photos": good,
        "problem_photos": problem,
        "average_quality": round(avg_quality, 1),
        "blurry_count": blurry_count,
        "overexposed_count": overexposed_count,
        "underexposed_count": underexposed_count,
        "duplicate_count": duplicate_count,
        "photos": results
    }


def compute_blur_score(gray: np.ndarray) -> float:
    laplacian = cv2.Laplacian(gray, cv2.CV_64F)
    variance = laplacian.var()
    return float(variance)


def compute_exposure_ratios(gray: np.ndarray) -> tuple:
    total_pixels = gray.size
    
    overexposed = np.sum(gray > 250) / total_pixels
    underexposed = np.sum(gray < 5) / total_pixels
    
    return float(overexposed), float(underexposed)


def compute_phash(img: np.ndarray) -> str:
    resized = cv2.resize(img, (PHASH_SIZE * 4, PHASH_SIZE * 4))
    gray = cv2.cvtColor(resized, cv2.COLOR_BGR2GRAY)
    
    dct = cv2.dct(np.float32(gray))
    
    dct_low = dct[:PHASH_SIZE, :PHASH_SIZE]
    
    mean_val = np.mean(dct_low)
    
    binary = (dct_low > mean_val).flatten()
    
    hash_str = ""
    for i in range(0, len(binary), 4):
        nibble = 0
        for j in range(4):
            if i + j < len(binary) and binary[i + j]:
                nibble |= (1 << j)
        hash_str += format(nibble, 'x')
    
    return hash_str


def compute_hamming_distance(hash1: str, hash2: str) -> int:
    if len(hash1) != len(hash2):
        return 999
    
    distance = 0
    for c1, c2 in zip(hash1, hash2):
        xor = int(c1, 16) ^ int(c2, 16)
        distance += bin(xor).count('1')
    
    return distance


def compute_quality_score(
    blur_score: float, is_blurry: bool,
    overexposure_ratio: float, is_overexposed: bool,
    underexposure_ratio: float, is_underexposed: bool,
    is_duplicate: bool
) -> float:
    score = 100.0
    
    if is_blurry:
        blur_penalty = min(40, (BLUR_THRESHOLD - blur_score) / BLUR_THRESHOLD * 40)
        score -= blur_penalty
    else:
        blur_bonus = min(10, (blur_score - BLUR_THRESHOLD) / BLUR_THRESHOLD * 5)
        score += blur_bonus
    
    if is_overexposed:
        score -= min(25, overexposure_ratio * 500)
    
    if is_underexposed:
        score -= min(25, underexposure_ratio * 500)
    
    if is_duplicate:
        score -= 30
    
    return max(0, min(100, score))
