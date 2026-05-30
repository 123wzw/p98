import { useEffect, useRef, useState, useCallback } from 'react'
import { useParams, Link } from 'react-router-dom'
import * as THREE from 'three'
import { sceneAPI, modelAPI } from '../services/api'
import type { NeRFModelHeader, CameraParams, DepthQueryResult, DistanceResult } from '../types'

const NEAR_PLANE = 0.3
const FAR_PLANE = 50
const MOVE_SPEED = 0.06
const FRICTION = 0.85
const MOUSE_SENSITIVITY = 0.0015
const MOUSE_SMOOTH_FACTOR = 0.6
const MAX_CONCURRENT_CHUNKS = 3
const POINT_SIZE_LOD_FAR = 0.08
const POINT_SIZE_LOD_NEAR = 0.03

interface PointCloudLayer {
  points: THREE.Points
  geometry: THREE.BufferGeometry
  loadedCount: number
  totalCapacity: number
  isLod: boolean
}

interface MeasurementPoint {
  position: THREE.Vector3
  marker: THREE.Mesh
  label: THREE.Sprite
  calibrated: boolean
}

export default function SceneViewer() {
  const { id } = useParams<{ id: string }>()
  const containerRef = useRef<HTMLDivElement>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [fps, setFps] = useState(0)
  const [loadProgress, setLoadProgress] = useState(0)
  const [totalPoints, setTotalPoints] = useState(0)
  const [loadedPoints, setLoadedPoints] = useState(0)

  const [isMeasuring, setIsMeasuring] = useState(false)
  const [measurementPoints, setMeasurementPoints] = useState<MeasurementPoint[]>([])
  const [currentDistance, setCurrentDistance] = useState<number | null>(null)
  const [distanceDetail, setDistanceDetail] = useState<DistanceResult | null>(null)
  const [isCalibrating, setIsCalibrating] = useState(false)
  const [isVRMode, setIsVRMode] = useState(false)
  const [isXRSupported, setIsXRSupported] = useState(false)

  const sceneRef = useRef<THREE.Scene | null>(null)
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null)
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null)
  const animationIdRef = useRef<number>(0)
  const keysRef = useRef<Set<string>>(new Set())
  const isLockedRef = useRef(false)
  const velocityRef = useRef(new THREE.Vector3())
  const fpsCounterRef = useRef({ frames: 0, lastTime: performance.now() })

  const quaternionRef = useRef(new THREE.Quaternion())
  const yawPitchRef = useRef({ yaw: 0, pitch: 0 })
  const smoothMouseRef = useRef({ x: 0, y: 0 })
  const rawMouseRef = useRef({ x: 0, y: 0 })

  const layersRef = useRef<PointCloudLayer[]>([])
  const headerRef = useRef<NeRFModelHeader | null>(null)
  const chunksLoadedRef = useRef(0)
  const lodLayerRef = useRef<PointCloudLayer | null>(null)
  const hdLayerRef = useRef<PointCloudLayer | null>(null)

  const raycasterRef = useRef(new THREE.Raycaster())
  const mouseRef = useRef(new THREE.Vector2())
  const measurementLineRef = useRef<THREE.Line | null>(null)
  const measurementGroupRef = useRef<THREE.Group | null>(null)

  const xrSessionRef = useRef<XRSession | null>(null)
  const vrDollyRef = useRef(new THREE.Object3D())
  const prevVRPositionRef = useRef(new THREE.Vector3())

  const initThreeJS = useCallback(() => {
    const container = containerRef.current!
    const width = container.clientWidth
    const height = container.clientHeight

    const scene = new THREE.Scene()
    scene.background = new THREE.Color(0x0a0a1a)
    scene.fog = new THREE.FogExp2(0x0a0a1a, 0.04)
    sceneRef.current = scene

    const camera = new THREE.PerspectiveCamera(75, width / height, NEAR_PLANE, FAR_PLANE)
    camera.position.set(0, 1.0, 3.5)
    cameraRef.current = camera

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      logarithmicDepthBuffer: true,
      powerPreference: 'high-performance',
    })
    renderer.setSize(width, height)
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    renderer.sortObjects = false
    renderer.xr.enabled = true
    container.appendChild(renderer.domElement)
    rendererRef.current = renderer

    if (navigator.xr) {
      navigator.xr.isSessionSupported('immersive-vr').then(supported => {
        setIsXRSupported(supported)
      }).catch(() => {})
    }

    const gridHelper = new THREE.GridHelper(20, 20, 0x333333, 0x222222)
    gridHelper.position.y = -0.5
    scene.add(gridHelper)

    const mGroup = new THREE.Group()
    scene.add(mGroup)
    measurementGroupRef.current = mGroup

    const lineMaterial = new THREE.LineBasicMaterial({ color: 0x00ff88, linewidth: 2 })
    const lineGeometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()])
    const line = new THREE.Line(lineGeometry, lineMaterial)
    line.visible = false
    mGroup.add(line)
    measurementLineRef.current = line

    const dolly = vrDollyRef.current
    dolly.position.set(0, 0, 0)
    scene.add(dolly)
    dolly.add(camera)

    renderer.setAnimationLoop(animate)
    renderer.xr.setReferenceSpaceType('local-floor')

    const handleResize = () => {
      if (renderer.xr.isPresenting) return
      const newWidth = container.clientWidth
      const newHeight = container.clientHeight
      camera.aspect = newWidth / newHeight
      camera.updateProjectionMatrix()
      renderer.setSize(newWidth, newHeight)
    }
    window.addEventListener('resize', handleResize)
  }, [])

  const animate = () => {
    if (rendererRef.current?.xr.isPresenting) {
      updateVRMovement()
    } else {
      updateCamera()
    }
    updateLOD()
    fpsCounterRef.current.frames++
    const now = performance.now()
    if (now - fpsCounterRef.current.lastTime >= 1000) {
      setFps(fpsCounterRef.current.frames)
      fpsCounterRef.current.frames = 0
      fpsCounterRef.current.lastTime = now
    }
  }

  const updateCamera = () => {
    const camera = cameraRef.current
    if (!camera) return

    smoothMouseRef.current.x += (rawMouseRef.current.x - smoothMouseRef.current.x) * MOUSE_SMOOTH_FACTOR
    smoothMouseRef.current.y += (rawMouseRef.current.y - smoothMouseRef.current.y) * MOUSE_SMOOTH_FACTOR

    yawPitchRef.current.yaw -= smoothMouseRef.current.x * MOUSE_SENSITIVITY
    yawPitchRef.current.pitch -= smoothMouseRef.current.y * MOUSE_SENSITIVITY
    yawPitchRef.current.pitch = Math.max(-Math.PI / 2 + 0.05, Math.min(Math.PI / 2 - 0.05, yawPitchRef.current.pitch))

    rawMouseRef.current.x *= (1 - MOUSE_SMOOTH_FACTOR)
    rawMouseRef.current.y *= (1 - MOUSE_SMOOTH_FACTOR)

    const yawQuat = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0), yawPitchRef.current.yaw
    )
    const pitchQuat = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(1, 0, 0), yawPitchRef.current.pitch
    )
    quaternionRef.current.copy(yawQuat).multiply(pitchQuat)
    quaternionRef.current.normalize()

    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(quaternionRef.current)
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(quaternionRef.current)

    const accel = new THREE.Vector3()
    if (keysRef.current.has('w')) accel.add(forward)
    if (keysRef.current.has('s')) accel.sub(forward)
    if (keysRef.current.has('a')) accel.sub(right)
    if (keysRef.current.has('d')) accel.add(right)
    if (keysRef.current.has(' ')) accel.y += 1
    if (keysRef.current.has('shift')) accel.y -= 1

    if (accel.lengthSq() > 0) {
      accel.normalize().multiplyScalar(MOVE_SPEED)
    }

    velocityRef.current.add(accel)
    velocityRef.current.multiplyScalar(FRICTION)
    camera.position.add(velocityRef.current)

    camera.quaternion.copy(quaternionRef.current)
  }

  const updateVRMovement = () => {
    const dolly = vrDollyRef.current
    const session = rendererRef.current?.xr.getSession()
    if (!session) return

    for (const source of session.inputSources) {
      if (source.handedness === 'right' && source.gamepad) {
        const axes = source.gamepad.axes
        const thumbstickX = axes[2] || 0
        const thumbstickY = axes[3] || 0

        if (Math.abs(thumbstickY) > 0.15 || Math.abs(thumbstickX) > 0.15) {
          const camera = cameraRef.current!
          const forward = new THREE.Vector3(0, 0, -1)
          forward.applyQuaternion(camera.quaternion)
          forward.y = 0
          forward.normalize()

          const right = new THREE.Vector3(1, 0, 0)
          right.applyQuaternion(camera.quaternion)
          right.y = 0
          right.normalize()

          const moveVec = new THREE.Vector3()
            .addScaledVector(forward, -thumbstickY * MOVE_SPEED * 2.0)
            .addScaledVector(right, thumbstickX * MOVE_SPEED * 2.0)

          dolly.position.add(moveVec)
        }

        if (source.gamepad.buttons[3]?.pressed) {
          dolly.position.y += MOVE_SPEED
        }
        if (source.gamepad.buttons[1]?.pressed) {
          dolly.position.y = Math.max(0, dolly.position.y - MOVE_SPEED)
        }
      }

      if (source.handedness === 'left' && source.gamepad) {
        const axes = source.gamepad.axes
        const thumbstickX = axes[2] || 0
        if (Math.abs(thumbstickX) > 0.15) {
          const dollyQuat = new THREE.Quaternion().setFromAxisAngle(
            new THREE.Vector3(0, 1, 0),
            -thumbstickX * 0.03
          )
          dolly.quaternion.premultiply(dollyQuat)
        }
      }
    }
  }

  const updateLOD = () => {
    const camera = cameraRef.current
    const lodLayer = lodLayerRef.current
    const hdLayer = hdLayerRef.current
    if (!camera || !lodLayer || !hdLayer) return

    const camPos = camera.position
    const boundsMax = headerRef.current?.boundsMax
    const boundsMin = headerRef.current?.boundsMin
    if (!boundsMax || !boundsMin) return

    const sceneSize = Math.max(
      boundsMax[0] - boundsMin[0],
      boundsMax[1] - boundsMin[1],
      boundsMax[2] - boundsMin[2]
    )
    const sceneCenter = new THREE.Vector3(
      (boundsMax[0] + boundsMin[0]) / 2,
      (boundsMax[1] + boundsMin[1]) / 2,
      (boundsMax[2] + boundsMin[2]) / 2
    )
    const distToCenter = camPos.distanceTo(sceneCenter)

    const lodVisible = distToCenter > sceneSize * 0.6 || chunksLoadedRef.current === 0
    lodLayer.points.visible = lodVisible
    hdLayer.points.visible = !lodVisible

    if (lodLayer.points.visible) {
      const lodMat = lodLayer.points.material as THREE.ShaderMaterial
      lodMat.uniforms.fogDensity.value = 0.04
    }
    if (hdLayer.points.visible) {
      const hdMat = hdLayer.points.material as THREE.ShaderMaterial
      hdMat.uniforms.fogDensity.value = 0.04
    }
  }

  const createPointCloudLayer = (capacity: number, isLod: boolean): PointCloudLayer => {
    const geometry = new THREE.BufferGeometry()
    const positions = new Float32Array(capacity * 3)
    const colors = new Float32Array(capacity * 3)
    const sizes = new Float32Array(capacity)

    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
    geometry.setAttribute('size', new THREE.BufferAttribute(sizes, 1))

    geometry.setDrawRange(0, 0)

    const vertexShader = `
      attribute float size;
      varying vec3 vColor;
      varying float vFogDepth;
      void main() {
        vColor = color;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        vFogDepth = -mvPosition.z;
        gl_PointSize = size * (300.0 / -mvPosition.z);
        gl_PointSize = clamp(gl_PointSize, 1.0, 32.0);
        gl_Position = projectionMatrix * mvPosition;
      }
    `

    const fragmentShader = `
      varying vec3 vColor;
      varying float vFogDepth;
      uniform vec3 fogColor;
      uniform float fogDensity;
      void main() {
        vec2 center = gl_PointCoord - vec2(0.5);
        float dist = length(center);
        if (dist > 0.5) discard;
        float alpha = 1.0 - smoothstep(0.3, 0.5, dist);
        float fogFactor = 1.0 - exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
        fogFactor = clamp(fogFactor, 0.0, 1.0);
        vec3 finalColor = mix(vColor, fogColor, fogFactor);
        gl_FragColor = vec4(finalColor, alpha);
      }
    `

    const material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: {
        fogColor: { value: new THREE.Color(0x0a0a1a) },
        fogDensity: { value: 0.04 },
      },
      vertexColors: true,
      transparent: true,
      depthWrite: true,
      depthTest: true,
      blending: THREE.NormalBlending,
    })

    const points = new THREE.Points(geometry, material)
    points.frustumCulled = false
    sceneRef.current!.add(points)

    return {
      points,
      geometry,
      loadedCount: 0,
      totalCapacity: capacity,
      isLod
    }
  }

  const appendToLayer = (layer: PointCloudLayer, chunkPositions: Float32Array, chunkColors: Float32Array, chunkSizes: Float32Array) => {
    const posAttr = layer.geometry.getAttribute('position') as THREE.BufferAttribute
    const colAttr = layer.geometry.getAttribute('color') as THREE.BufferAttribute
    const sizeAttr = layer.geometry.getAttribute('size') as THREE.BufferAttribute

    const count = chunkPositions.length / 3
    const offset = layer.loadedCount

    for (let i = 0; i < count; i++) {
      if (offset + i >= layer.totalCapacity) break
      posAttr.setXYZ(offset + i, chunkPositions[i * 3], chunkPositions[i * 3 + 1], chunkPositions[i * 3 + 2])
      colAttr.setXYZ(offset + i, chunkColors[i * 3], chunkColors[i * 3 + 1], chunkColors[i * 3 + 2])
      sizeAttr.setX(offset + i, chunkSizes[i])
    }

    layer.loadedCount += count
    layer.geometry.setDrawRange(0, layer.loadedCount)
    posAttr.needsUpdate = true
    colAttr.needsUpdate = true
    sizeAttr.needsUpdate = true
  }

  const loadNeRFModel = async () => {
    try {
      const sceneData = await sceneAPI.get(Number(id))
      if (!sceneData.data.model_path) {
        throw new Error('模型文件不存在')
      }

      const [header, cameras] = await Promise.all([
        modelAPI.getHeader(Number(id)),
        modelAPI.getCameras(Number(id)).catch(() => null)
      ])
      headerRef.current = header
      setTotalPoints(header.totalPoints)

      if (cameras) {
        applyCameraParams(cameras, header)
      } else {
        const camera = cameraRef.current!
        camera.fov = header.fovDegrees
        camera.updateProjectionMatrix()
      }

      addBoundsBox(header)

      const lodLayer = createPointCloudLayer(header.totalPoints, true)
      lodLayerRef.current = lodLayer
      layersRef.current.push(lodLayer)

      const lodData = await modelAPI.getLodLow(Number(id))
      const lodSizes = new Float32Array(lodData.count)
      for (let i = 0; i < lodData.count; i++) {
        lodSizes[i] = POINT_SIZE_LOD_FAR * (0.5 + lodData.densities[i] * 0.5)
      }
      appendToLayer(lodLayer, lodData.positions, lodData.colors, lodSizes)

      setLoadProgress(10)
      setIsLoading(false)

      const hdLayer = createPointCloudLayer(header.totalPoints, false)
      hdLayer.points.visible = false
      hdLayerRef.current = hdLayer
      layersRef.current.push(hdLayer)

      await streamChunks(header, hdLayer)

    } catch (err) {
      console.error('Failed to load NeRF model:', err)
      setError('加载模型失败，请确保训练已完成')
      setIsLoading(false)
    }
  }

  const applyCameraParams = (cameras: CameraParams, header: NeRFModelHeader) => {
    const camera = cameraRef.current!
    camera.fov = header.fovDegrees
    camera.updateProjectionMatrix()

    if (cameras.initial_eye) {
      camera.position.set(cameras.initial_eye[0], cameras.initial_eye[1], cameras.initial_eye[2])
    }
    if (cameras.initial_target) {
      const eye = camera.position
      const target = new THREE.Vector3(cameras.initial_target[0], cameras.initial_target[1], cameras.initial_target[2])
      const direction = target.clone().sub(eye).normalize()

      const yaw = Math.atan2(-direction.x, -direction.z)
      const pitch = Math.asin(direction.y)

      yawPitchRef.current.yaw = yaw
      yawPitchRef.current.pitch = pitch
    }
  }

  const addBoundsBox = (header: NeRFModelHeader) => {
    const scene = sceneRef.current!
    const bounds = header.boundsMax
    const boundsMin = header.boundsMin
    const boxGeometry = new THREE.BoxGeometry(
      bounds[0] - boundsMin[0],
      bounds[1] - boundsMin[1],
      bounds[2] - boundsMin[2]
    )
    const boxEdges = new THREE.EdgesGeometry(boxGeometry)
    const boxLine = new THREE.LineSegments(
      boxEdges,
      new THREE.LineBasicMaterial({ color: 0x00ffff, opacity: 0.2, transparent: true })
    )
    boxLine.position.set(
      (bounds[0] + boundsMin[0]) / 2,
      (bounds[1] + boundsMin[1]) / 2,
      (bounds[2] + boundsMin[2]) / 2
    )
    scene.add(boxLine)
  }

  const streamChunks = async (header: NeRFModelHeader, hdLayer: PointCloudLayer) => {
    const { numChunks, boundsMin, boundsMax } = header

    let queue: number[] = []
    for (let i = 0; i < numChunks; i++) {
      queue.push(i)
    }

    const loadNextBatch = async (): Promise<void> => {
      if (queue.length === 0) return

      const batch = queue.splice(0, MAX_CONCURRENT_CHUNKS)
      const promises = batch.map(async (chunkIdx) => {
        try {
          const chunkData = await modelAPI.getChunk(
            Number(id), chunkIdx, boundsMin, boundsMax
          )

          const sizes = new Float32Array(chunkData.count)
          for (let i = 0; i < chunkData.count; i++) {
            sizes[i] = POINT_SIZE_LOD_NEAR * (0.4 + chunkData.densities[i] * 0.6)
          }

          appendToLayer(hdLayer, chunkData.positions, chunkData.colors, sizes)

          chunksLoadedRef.current++
          const progress = 10 + (chunksLoadedRef.current / numChunks) * 90
          setLoadProgress(progress)
          setLoadedPoints(hdLayer.loadedCount)
        } catch (err) {
          console.error(`Failed to load chunk ${chunkIdx}:`, err)
        }
      })

      await Promise.all(promises)
      return loadNextBatch()
    }

    await loadNextBatch()
    setLoadProgress(100)
  }

  const createTextSprite = (text: string, color: number): THREE.Sprite => {
    const canvas = document.createElement('canvas')
    canvas.width = 256
    canvas.height = 64
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = 'rgba(0,0,0,0.7)'
    ctx.fillRect(0, 0, 256, 64)
    ctx.font = 'bold 28px monospace'
    ctx.fillStyle = `#${color.toString(16).padStart(6, '0')}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(text, 128, 32)

    const texture = new THREE.CanvasTexture(canvas)
    const material = new THREE.SpriteMaterial({ map: texture, transparent: true })
    const sprite = new THREE.Sprite(material)
    sprite.scale.set(0.5, 0.125, 1)
    return sprite
  }

  const handleCanvasClick = async (event: React.MouseEvent) => {
    if (!isMeasuring || isLockedRef.current) return

    const rect = containerRef.current?.getBoundingClientRect()
    if (!rect || !cameraRef.current || !hdLayerRef.current) return

    mouseRef.current.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
    mouseRef.current.y = -((event.clientY - rect.top) / rect.height) * 2 + 1

    raycasterRef.current.setFromCamera(mouseRef.current, cameraRef.current)
    const intersects = raycasterRef.current.intersectObject(hdLayerRef.current.points)

    if (intersects.length > 0) {
      const roughPoint = intersects[0].point.clone()
      addMeasurementPoint(roughPoint, false)

      try {
        setIsCalibrating(true)
        const camera = cameraRef.current!
        const direction = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion)
        const camPos = camera.position

        const depthResult = await modelAPI.queryDepth(
          Number(id),
          [camPos.x, camPos.y, camPos.z],
          [direction.x, direction.y, direction.z]
        )

        if (depthResult.data && depthResult.data.confidence > 0.3) {
          const calibratedPos = new THREE.Vector3(...depthResult.data.world_position)
          const lastPoint = measurementPoints[measurementPoints.length - 1]
          if (lastPoint) {
            lastPoint.position.copy(calibratedPos)
            lastPoint.marker.position.copy(calibratedPos)
            lastPoint.label.position.copy(calibratedPos.clone().add(new THREE.Vector3(0, 0.12, 0)))
            lastPoint.calibrated = true
            lastPoint.label = createTextSprite('✓', 0x00ff88)
            measurementGroupRef.current?.add(lastPoint.label)
            lastPoint.label.position.copy(calibratedPos.clone().add(new THREE.Vector3(0, 0.12, 0)))

            if (measurementPoints.length === 2) {
              recalculateDistance()
            }
          }
        }
      } catch (err) {
        console.error('Depth calibration failed:', err)
      } finally {
        setIsCalibrating(false)
      }
    }
  }

  const addMeasurementPoint = (position: THREE.Vector3, calibrated: boolean) => {
    const mGroup = measurementGroupRef.current
    if (!mGroup) return

    const geometry = new THREE.SphereGeometry(0.04, 16, 16)
    const material = new THREE.MeshBasicMaterial({
      color: calibrated ? 0x00ff88 : 0x88ff00,
      transparent: true,
      opacity: 0.9
    })
    const marker = new THREE.Mesh(geometry, material)
    marker.position.copy(position)
    mGroup.add(marker)

    const label = createTextSprite(calibrated ? '✓' : '~', calibrated ? 0x00ff88 : 0x88ff00)
    label.position.copy(position.clone().add(new THREE.Vector3(0, 0.12, 0)))
    mGroup.add(label)

    const newPoints = [...measurementPoints, { position: position.clone(), marker, label, calibrated }]
    setMeasurementPoints(newPoints)

    if (newPoints.length === 2) {
      updateMeasurementLine(newPoints[0].position, newPoints[1].position)
      recalculateDistance()
    } else if (newPoints.length > 2) {
      clearMeasurements()
      addMeasurementPoint(position, calibrated)
    }
  }

  const recalculateDistance = async () => {
    if (measurementPoints.length < 2) return
    const p1 = measurementPoints[0].position
    const p2 = measurementPoints[1].position

    const localDist = p1.distanceTo(p2)
    setCurrentDistance(localDist)

    try {
      const result = await modelAPI.computeDistance(
        Number(id),
        [p1.x, p1.y, p1.z],
        [p2.x, p2.y, p2.z]
      )
      if (result.data) {
        setDistanceDetail(result.data)
        setCurrentDistance(result.data.distance)
      }
    } catch (err) {
      console.error('Backend distance calculation failed, using local:', err)
    }
  }

  const updateMeasurementLine = (p1: THREE.Vector3, p2: THREE.Vector3) => {
    if (measurementLineRef.current) {
      measurementLineRef.current.geometry.setFromPoints([p1, p2])
      measurementLineRef.current.visible = true
    }
  }

  const clearMeasurements = () => {
    const mGroup = measurementGroupRef.current
    if (!mGroup) return

    measurementPoints.forEach(mp => {
      mGroup.remove(mp.marker)
      mGroup.remove(mp.label)
      mp.marker.geometry.dispose()
      ;(mp.marker.material as THREE.Material).dispose()
      ;(mp.label.material as THREE.SpriteMaterial).map?.dispose()
      ;(mp.label.material as THREE.Material).dispose()
    })

    if (measurementLineRef.current) {
      measurementLineRef.current.visible = false
    }

    setMeasurementPoints([])
    setCurrentDistance(null)
    setDistanceDetail(null)
  }

  const toggleMeasuring = () => {
    if (isMeasuring) {
      clearMeasurements()
    }
    setIsMeasuring(!isMeasuring)
  }

  const toggleVRMode = async () => {
    const renderer = rendererRef.current
    if (!renderer || !navigator.xr) return

    try {
      if (!isVRMode) {
        const session = await navigator.xr.requestSession('immersive-vr', {
          optionalFeatures: ['local-floor', 'bounded-floor', 'hand-tracking']
        })
        xrSessionRef.current = session

        session.addEventListener('end', () => {
          setIsVRMode(false)
          xrSessionRef.current = null
          const camera = cameraRef.current
          if (camera) {
            vrDollyRef.current.position.set(0, 0, 0)
            vrDollyRef.current.quaternion.identity()
          }
        })

        await renderer.xr.setSession(session)
        setIsVRMode(true)
      } else {
        await xrSessionRef.current?.end()
      }
    } catch (err) {
      console.error('Failed to start VR session:', err)
      alert('无法启动VR模式，请确保VR设备已连接')
    }
  }

  useEffect(() => {
    if (containerRef.current) {
      initThreeJS()
      loadNeRFModel()
    }
    return () => {
      cleanup()
    }
  }, [])

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      keysRef.current.add(e.key.toLowerCase())
      if (e.key === 'Escape') {
        document.exitPointerLock()
      }
      if (e.key === 'm' || e.key === 'M') {
        toggleMeasuring()
      }
    }
    const handleKeyUp = (e: KeyboardEvent) => {
      keysRef.current.delete(e.key.toLowerCase())
    }
    const handleMouseMove = (e: MouseEvent) => {
      if (isLockedRef.current) {
        rawMouseRef.current.x += e.movementX
        rawMouseRef.current.y += e.movementY
      }
    }
    const handlePointerLockChange = () => {
      isLockedRef.current = document.pointerLockElement === containerRef.current
    }
    const handleClick = () => {
      if (!isMeasuring && !isLockedRef.current && containerRef.current) {
        containerRef.current.requestPointerLock()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    document.addEventListener('keyup', handleKeyUp)
    document.addEventListener('mousemove', handleMouseMove)
    document.addEventListener('pointerlockchange', handlePointerLockChange)
    containerRef.current?.addEventListener('click', handleClick)

    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.removeEventListener('keyup', handleKeyUp)
      document.removeEventListener('mousemove', handleMouseMove)
      document.removeEventListener('pointerlockchange', handlePointerLockChange)
    }
  }, [isMeasuring])

  const cleanup = () => {
    const renderer = rendererRef.current
    if (renderer) {
      renderer.setAnimationLoop(null)
    }
    layersRef.current.forEach(layer => {
      layer.geometry.dispose()
      ;(layer.points.material as THREE.Material).dispose()
    })
    measurementPoints.forEach(mp => {
      mp.marker.geometry.dispose()
      ;(mp.marker.material as THREE.Material).dispose()
    })
    if (renderer && containerRef.current && containerRef.current.contains(renderer.domElement)) {
      containerRef.current.removeChild(renderer.domElement)
      renderer.dispose()
    }
  }

  const formatPoints = (n: number) => {
    if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`
    if (n >= 1000) return `${(n / 1000).toFixed(0)}K`
    return `${n}`
  }

  return (
    <div className="h-screen w-screen bg-slate-900 relative">
      <div className="absolute top-4 left-4 z-10 bg-black/70 text-white px-4 py-2 rounded-lg">
        <Link to={`/scenes/${id}`} className="text-nerf-400 hover:text-nerf-300 block mb-2">
          ← 返回管理
        </Link>
        <h2 className="font-bold">NeRF 场景漫游</h2>
        <p className="text-sm text-slate-400">FPS: {fps}</p>
        {loadedPoints > 0 && (
          <p className="text-sm text-slate-400">
            点云: {formatPoints(loadedPoints)}/{formatPoints(totalPoints)}
          </p>
        )}
      </div>

      <div className="absolute top-4 right-4 z-10 flex flex-col gap-2">
        <button
          onClick={toggleMeasuring}
          className={`px-4 py-2 rounded-lg font-medium transition-colors ${
            isMeasuring
              ? 'bg-green-600 text-white'
              : 'bg-slate-700 hover:bg-slate-600 text-white'
          }`}
        >
          📏 {isMeasuring ? '退出测量 (M)' : '距离测量 (M)'}
        </button>

        {isMeasuring && measurementPoints.length < 2 && (
          <div className="bg-black/70 text-white px-4 py-2 rounded-lg text-sm max-w-48">
            点击场景中的点进行测量
            {measurementPoints.length === 1 && ' (再点击一个点)'}
            {isCalibrating && (
              <span className="block text-yellow-400 mt-1">⏳ 后端深度校准中...</span>
            )}
          </div>
        )}

        {isXRSupported && (
          <button
            onClick={toggleVRMode}
            className={`px-4 py-2 rounded-lg font-medium transition-colors ${
              isVRMode
                ? 'bg-purple-600 hover:bg-purple-700 text-white'
                : 'bg-purple-700 hover:bg-purple-600 text-white'
            }`}
          >
            🥽 {isVRMode ? '退出VR' : 'VR模式'}
          </button>
        )}
      </div>

      {isMeasuring && currentDistance !== null && (
        <div className="absolute top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 z-10 bg-black/85 text-white px-6 py-5 rounded-xl border border-green-500/30">
          <p className="text-sm text-slate-400 mb-1">📏 测量距离</p>
          <p className="text-3xl font-bold text-green-400">
            {currentDistance.toFixed(3)} 米
          </p>
          {distanceDetail && (
            <div className="mt-2 text-xs text-slate-400 grid grid-cols-3 gap-2">
              <span>X: {distanceDetail.dx.toFixed(3)}m</span>
              <span>Y: {distanceDetail.dy.toFixed(3)}m</span>
              <span>Z: {distanceDetail.dz.toFixed(3)}m</span>
            </div>
          )}
          <div className="mt-3 flex gap-2">
            <button
              onClick={clearMeasurements}
              className="px-4 py-1 bg-slate-700 hover:bg-slate-600 rounded text-sm"
            >
              清除
            </button>
            <button
              onClick={() => recalculateDistance()}
              className="px-4 py-1 bg-green-700 hover:bg-green-600 rounded text-sm"
              disabled={isCalibrating}
            >
              {isCalibrating ? '校准中...' : '重新校准'}
            </button>
          </div>
        </div>
      )}

      {loadProgress > 0 && loadProgress < 100 && (
        <div className="absolute top-4 right-40 z-10 bg-black/70 text-white px-4 py-2 rounded-lg">
          <p className="text-sm text-slate-400 mb-1">加载进度</p>
          <div className="w-40 h-2 bg-slate-700 rounded-full overflow-hidden">
            <div
              className="progress-bar h-full"
              style={{ width: `${loadProgress}%` }}
            />
          </div>
          <p className="text-xs text-slate-500 mt-1">{loadProgress.toFixed(0)}%</p>
        </div>
      )}

      <div className="absolute bottom-4 left-4 z-10 bg-black/70 text-white px-4 py-3 rounded-lg text-sm">
        <p className="font-semibold mb-2">操作说明</p>
        <ul className="text-slate-400 space-y-1">
          <li>• 点击画面锁定鼠标</li>
          <li>• WASD - 移动</li>
          <li>• 鼠标 - 视角</li>
          <li>• 空格 - 上升</li>
          <li>• Shift - 下降</li>
          <li>• M键 - 切换测量</li>
          <li>• ESC - 解锁鼠标</li>
        </ul>
      </div>

      {isVRMode && (
        <div className="absolute bottom-4 right-4 z-10 bg-purple-900/80 text-white px-4 py-3 rounded-lg text-sm">
          <p className="font-semibold mb-2">VR 操作</p>
          <ul className="text-slate-300 space-y-1">
            <li>• 右摇杆 - 前后左右移动</li>
            <li>• 左摇杆 - 转向</li>
            <li>• Y/B - 上升/下降</li>
          </ul>
        </div>
      )}

      {isLoading && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-900 z-20">
          <div className="text-center">
            <div className="text-2xl text-white mb-4">加载 NeRF 模型中...</div>
            <div className="w-64 h-2 bg-slate-700 rounded-full overflow-hidden">
              <div className="progress-bar h-full animate-pulse" style={{ width: '100%' }} />
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="absolute inset-0 flex items-center justify-center bg-slate-900 z-20">
          <div className="text-center">
            <div className="text-xl text-red-400 mb-4">{error}</div>
            <Link to={`/scenes/${id}`} className="btn-primary">
              返回场景管理
            </Link>
          </div>
        </div>
      )}

      <div
        ref={containerRef}
        className={`w-full h-full nerf-canvas ${isLockedRef.current ? 'pointer-locked' : ''}`}
        onClick={handleCanvasClick}
        style={{ cursor: isMeasuring ? 'crosshair' : undefined }}
      />
    </div>
  )
}
