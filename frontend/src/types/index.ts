export interface Scene {
  id: number
  name: string
  created_at: string
  status: 'pending' | 'preprocessing' | 'training' | 'saving' | 'completed' | 'failed'
  training_progress: number
  model_path: string | null
  photos: Photo[]
}

export interface Photo {
  id: number
  scene_id: number
  filename: string
  file_path: string
  order: number
  uploaded_at: string
}

export interface TrainingTask {
  id: number
  scene_id: number
  task_id: string
  status: string
  started_at: string | null
  completed_at: string | null
  error_message: string | null
}

export interface TrainingProgress {
  progress: number
  status: string
  message: string
}

export interface PhotoQualityAnalysis {
  id: number
  filename: string
  blur_score: number
  is_blurry: boolean
  overexposure_ratio: number
  underexposure_ratio: number
  is_overexposed: boolean
  is_underexposed: boolean
  quality_score: number
  is_duplicate: boolean
  duplicate_of: number[]
  issues: string[]
}

export interface PhotoQualityResult {
  total_photos: number
  good_photos: number
  problem_photos: number
  average_quality: number
  blurry_count: number
  overexposed_count: number
  underexposed_count: number
  duplicate_count: number
  photos: PhotoQualityAnalysis[]
}

export interface NeRFModelHeader {
  magic: string
  version: number
  totalPoints: number
  pointsPerChunk: number
  numChunks: number
  boundsMin: [number, number, number]
  boundsMax: [number, number, number]
  photoCount: number
  focalLength: number
  principalPointX: number
  principalPointY: number
  fovDegrees: number
}

export interface CameraParams {
  cameras: Array<{
    eye: [number, number, number]
    forward: [number, number, number]
    up: [number, number, number]
    right: [number, number, number]
    world_to_camera: number[][]
    focal_length: number
    fov_degrees: number
  }>
  bounds_min: [number, number, number]
  bounds_max: [number, number, number]
  scene_center: [number, number, number]
  initial_eye: [number, number, number]
  initial_target: [number, number, number]
}

export interface DepthQueryResult {
  depth: number
  world_position: [number, number, number]
  confidence: number
  nearest_point_count: number
}

export interface DistanceResult {
  distance: number
  dx: number
  dy: number
  dz: number
  point1: [number, number, number]
  point2: [number, number, number]
}
