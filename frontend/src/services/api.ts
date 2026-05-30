import axios from 'axios'
import type { Scene, Photo, TrainingTask, NeRFModelHeader, CameraParams, PhotoQualityResult, DepthQueryResult, DistanceResult } from '../types'

const api = axios.create({
  baseURL: '/api',
  headers: {
    'Content-Type': 'application/json',
  },
})

export const sceneAPI = {
  getAll: () => api.get<Scene[]>('/scenes'),
  get: (id: number) => api.get<Scene>(`/scenes/${id}`),
  create: (name: string) => api.post<Scene>('/scenes', { name }),
  delete: (id: number) => api.delete(`/scenes/${id}`),
  startTraining: (id: number) => api.post<TrainingTask>(`/scenes/${id}/train`),
  getTrainingStatus: (id: number) => api.get<{ status: string; progress: number; model_path: string | null }>(`/scenes/${id}/training-status`),
}

export const modelAPI = {
  getHeader: (sceneId: number) =>
    fetch(`/api/models/${sceneId}/header`).then(r => r.arrayBuffer()).then(parseHeader),

  getChunk: (sceneId: number, chunkIdx: number, boundsMin?: [number, number, number], boundsMax?: [number, number, number]) =>
    fetch(`/api/models/${sceneId}/chunk/${chunkIdx}`)
      .then(r => r.arrayBuffer())
      .then(buf => parseChunk(buf, boundsMin, boundsMax)),

  getLodLow: (sceneId: number) =>
    fetch(`/api/models/${sceneId}/lod_low`).then(r => r.arrayBuffer()).then(parseLodLow),

  getCameras: (sceneId: number) =>
    fetch(`/api/models/${sceneId}/cameras`).then(r => r.json()) as Promise<CameraParams>,

  queryDepth: (sceneId: number, cameraPosition: number[], cameraDirection: number[]) =>
    api.post<DepthQueryResult>(`/models/${sceneId}/depth`, {
      camera_position: cameraPosition,
      camera_direction: cameraDirection
    }),

  computeDistance: (sceneId: number, point1: number[], point2: number[]) =>
    api.post<DistanceResult>(`/models/${sceneId}/distance`, {
      point1,
      point2
    }),
}

function parseHeader(buffer: ArrayBuffer): NeRFModelHeader {
  const view = new DataView(buffer)
  let offset = 0

  const magicBytes = new Uint8Array(buffer, offset, 4)
  const magic = String.fromCharCode(...magicBytes)
  offset += 4

  const version = view.getUint32(offset, true)
  offset += 4

  const totalPoints = view.getUint32(offset, true)
  offset += 4

  const pointsPerChunk = view.getUint32(offset, true)
  offset += 4

  const numChunks = view.getUint32(offset, true)
  offset += 4

  const boundsMin: [number, number, number] = [
    view.getFloat32(offset, true), view.getFloat32(offset + 4, true), view.getFloat32(offset + 8, true)
  ]
  offset += 12

  const boundsMax: [number, number, number] = [
    view.getFloat32(offset, true), view.getFloat32(offset + 4, true), view.getFloat32(offset + 8, true)
  ]
  offset += 12

  const photoCount = view.getUint32(offset, true)
  offset += 4

  const focalLength = view.getFloat32(offset, true)
  offset += 4

  const principalPointX = view.getFloat32(offset, true)
  offset += 4

  const principalPointY = view.getFloat32(offset, true)
  offset += 4

  const fovDegrees = view.getFloat32(offset, true)

  return {
    magic, version, totalPoints, pointsPerChunk, numChunks,
    boundsMin, boundsMax, photoCount, focalLength,
    principalPointX, principalPointY, fovDegrees
  }
}

interface ParsedChunk {
  count: number
  positions: Float32Array
  colors: Float32Array
  densities: Float32Array
}

function parseChunk(buffer: ArrayBuffer, boundsMin?: [number, number, number], boundsMax?: [number, number, number]): ParsedChunk {
  const view = new DataView(buffer)
  let offset = 0

  const count = view.getUint32(offset, true)
  offset += 4

  const quantizedPositions = new Uint16Array(buffer, offset, count * 3)
  offset += count * 3 * 2

  const rawColors = new Uint8Array(buffer, offset, count * 3)
  offset += count * 3

  const rawDensities = new Uint8Array(buffer, offset, count)

  const positions = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const densities = new Float32Array(count)

  const rangeX = boundsMax ? boundsMax[0] - (boundsMin?.[0] ?? 0) : 8
  const rangeY = boundsMax ? boundsMax[1] - (boundsMin?.[1] ?? 0) : 3.5
  const rangeZ = boundsMax ? boundsMax[2] - (boundsMin?.[2] ?? 0) : 8
  const minX = boundsMin?.[0] ?? -4
  const minY = boundsMin?.[1] ?? -0.5
  const minZ = boundsMin?.[2] ?? -4

  for (let i = 0; i < count; i++) {
    positions[i * 3]     = (quantizedPositions[i * 3]     / 65535) * rangeX + minX
    positions[i * 3 + 1] = (quantizedPositions[i * 3 + 1] / 65535) * rangeY + minY
    positions[i * 3 + 2] = (quantizedPositions[i * 3 + 2] / 65535) * rangeZ + minZ

    colors[i * 3]     = rawColors[i * 3]     / 255
    colors[i * 3 + 1] = rawColors[i * 3 + 1] / 255
    colors[i * 3 + 2] = rawColors[i * 3 + 2] / 255

    densities[i] = rawDensities[i] / 255
  }

  return { count, positions, colors, densities }
}

function parseLodLow(buffer: ArrayBuffer): ParsedChunk & { boundsMin: [number, number, number]; boundsMax: [number, number, number] } {
  const view = new DataView(buffer)
  let offset = 0

  const count = view.getUint32(offset, true)
  offset += 4

  const boundsMin: [number, number, number] = [
    view.getFloat32(offset, true), view.getFloat32(offset + 4, true), view.getFloat32(offset + 8, true)
  ]
  offset += 12

  const boundsMax: [number, number, number] = [
    view.getFloat32(offset, true), view.getFloat32(offset + 4, true), view.getFloat32(offset + 8, true)
  ]
  offset += 12

  const quantizedPositions = new Uint16Array(buffer, offset, count * 3)
  offset += count * 3 * 2

  const rawColors = new Uint8Array(buffer, offset, count * 3)
  offset += count * 3

  const rawDensities = new Uint8Array(buffer, offset, count)

  const parsed = parseChunkFromQuantized(
    count, quantizedPositions, rawColors, rawDensities, boundsMin, boundsMax
  )

  return { ...parsed, boundsMin, boundsMax }
}

function parseChunkFromQuantized(
  count: number,
  quantizedPositions: Uint16Array,
  rawColors: Uint8Array,
  rawDensities: Uint8Array,
  boundsMin: [number, number, number],
  boundsMax: [number, number, number]
): ParsedChunk {
  const positions = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const densities = new Float32Array(count)

  const rangeX = boundsMax[0] - boundsMin[0]
  const rangeY = boundsMax[1] - boundsMin[1]
  const rangeZ = boundsMax[2] - boundsMin[2]

  for (let i = 0; i < count; i++) {
    positions[i * 3]     = (quantizedPositions[i * 3]     / 65535) * rangeX + boundsMin[0]
    positions[i * 3 + 1] = (quantizedPositions[i * 3 + 1] / 65535) * rangeY + boundsMin[1]
    positions[i * 3 + 2] = (quantizedPositions[i * 3 + 2] / 65535) * rangeZ + boundsMin[2]

    colors[i * 3]     = rawColors[i * 3]     / 255
    colors[i * 3 + 1] = rawColors[i * 3 + 1] / 255
    colors[i * 3 + 2] = rawColors[i * 3 + 2] / 255

    densities[i] = rawDensities[i] / 255
  }

  return { count, positions, colors, densities }
}

export const photoAPI = {
  getByScene: (sceneId: number) => api.get<Photo[]>(`/scenes/${sceneId}/photos`),
  upload: (sceneId: number, files: File[]) => {
    const formData = new FormData()
    files.forEach(file => formData.append('files', file))
    return api.post<Photo[]>(`/scenes/${sceneId}/photos`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
  },
  delete: (id: number) => api.delete(`/photos/${id}`),
  reorder: (reorderData: Record<number, number>) => api.post('/photos/reorder', reorderData),
  analyzeQuality: (sceneId: number) => api.post<PhotoQualityResult>(`/scenes/${sceneId}/analyze-photos`),
  cleanupBad: (sceneId: number, photoIds: number[]) => api.post(`/scenes/${sceneId}/cleanup-bad-photos`, photoIds),
}
