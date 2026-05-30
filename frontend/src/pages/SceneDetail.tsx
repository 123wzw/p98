import { useState, useEffect, useRef } from 'react'
import { useParams, Link, useNavigate } from 'react-router-dom'
import { sceneAPI, photoAPI } from '../services/api'
import type { Scene, Photo, TrainingProgress, PhotoQualityResult, PhotoQualityAnalysis } from '../types'

export default function SceneDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const [scene, setScene] = useState<Scene | null>(null)
  const [photos, setPhotos] = useState<Photo[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [isUploading, setIsUploading] = useState(false)
  const [isTraining, setIsTraining] = useState(false)
  const [trainingProgress, setTrainingProgress] = useState<TrainingProgress | null>(null)
  const wsRef = useRef<WebSocket | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const [qualityResult, setQualityResult] = useState<PhotoQualityResult | null>(null)
  const [isAnalyzing, setIsAnalyzing] = useState(false)
  const [selectedPhotos, setSelectedPhotos] = useState<Set<number>>(new Set())
  const [showQualityPanel, setShowQualityPanel] = useState(false)

  useEffect(() => {
    if (id) {
      loadScene()
      loadPhotos()
    }
    return () => {
      if (wsRef.current) {
        wsRef.current.close()
      }
    }
  }, [id])

  useEffect(() => {
    if (scene?.status === 'training' || scene?.status === 'preprocessing') {
      connectWebSocket()
    }
  }, [scene?.status])

  const connectWebSocket = () => {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    const wsUrl = `${protocol}//${window.location.host}/ws/training/${id}`
    wsRef.current = new WebSocket(wsUrl)
    
    wsRef.current.onmessage = (event) => {
      const data = JSON.parse(event.data)
      setTrainingProgress(data)
      
      if (data.status === 'completed') {
        loadScene()
      }
    }
  }

  const loadScene = async () => {
    try {
      const response = await sceneAPI.get(Number(id))
      setScene(response.data)
    } catch (error) {
      console.error('Failed to load scene:', error)
    } finally {
      setIsLoading(false)
    }
  }

  const loadPhotos = async () => {
    try {
      const response = await photoAPI.getByScene(Number(id))
      setPhotos(response.data)
    } catch (error) {
      console.error('Failed to load photos:', error)
    }
  }

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files
    if (!files || files.length === 0) return

    setIsUploading(true)
    try {
      await photoAPI.upload(Number(id), Array.from(files))
      await loadPhotos()
      await loadScene()
      setQualityResult(null)
      setSelectedPhotos(new Set())
    } catch (error) {
      console.error('Failed to upload photos:', error)
    } finally {
      setIsUploading(false)
      if (fileInputRef.current) {
        fileInputRef.current.value = ''
      }
    }
  }

  const deletePhoto = async (photoId: number) => {
    if (!confirm('确定要删除这张照片吗？')) return
    
    try {
      await photoAPI.delete(photoId)
      setPhotos(photos.filter(p => p.id !== photoId))
      setSelectedPhotos(prev => {
        const next = new Set(prev)
        next.delete(photoId)
        return next
      })
      if (qualityResult) {
        setQualityResult({
          ...qualityResult,
          photos: qualityResult.photos.filter(p => p.id !== photoId)
        })
      }
      await loadScene()
    } catch (error) {
      console.error('Failed to delete photo:', error)
    }
  }

  const movePhoto = async (photoId: number, direction: 'up' | 'down') => {
    const index = photos.findIndex(p => p.id === photoId)
    if (index === -1) return

    const newPhotos = [...photos]
    const targetIndex = direction === 'up' ? index - 1 : index + 1
    
    if (targetIndex < 0 || targetIndex >= photos.length) return

    ;[newPhotos[index], newPhotos[targetIndex]] = [newPhotos[targetIndex], newPhotos[index]]
    
    const reorderData: Record<number, number> = {}
    newPhotos.forEach((photo, idx) => {
      reorderData[photo.id] = idx
    })

    try {
      await photoAPI.reorder(reorderData)
      setPhotos(newPhotos)
    } catch (error) {
      console.error('Failed to reorder photos:', error)
    }
  }

  const startTraining = async () => {
    if (photos.length < 5) {
      alert('至少需要5张照片才能开始训练！')
      return
    }

    setIsTraining(true)
    try {
      await sceneAPI.startTraining(Number(id))
      await loadScene()
      connectWebSocket()
    } catch (error) {
      console.error('Failed to start training:', error)
      alert('启动训练失败，请重试')
    } finally {
      setIsTraining(false)
    }
  }

  const analyzePhotos = async () => {
    if (photos.length === 0) return
    
    setIsAnalyzing(true)
    setShowQualityPanel(true)
    try {
      const response = await photoAPI.analyzeQuality(Number(id))
      setQualityResult(response.data)
      
      const badPhotos = response.data.photos.filter(p => p.issues.length > 0).map(p => p.id)
      setSelectedPhotos(new Set(badPhotos))
    } catch (error) {
      console.error('Failed to analyze photos:', error)
    } finally {
      setIsAnalyzing(false)
    }
  }

  const cleanupSelectedPhotos = async () => {
    if (selectedPhotos.size === 0) return
    
    if (!confirm(`确定要删除选中的 ${selectedPhotos.size} 张照片吗？`)) return
    
    try {
      await photoAPI.cleanupBad(Number(id), Array.from(selectedPhotos))
      setPhotos(photos.filter(p => !selectedPhotos.has(p.id)))
      setSelectedPhotos(new Set())
      if (qualityResult) {
        setQualityResult({
          ...qualityResult,
          photos: qualityResult.photos.filter(p => !selectedPhotos.has(p.id))
        })
      }
      await loadScene()
    } catch (error) {
      console.error('Failed to cleanup photos:', error)
    }
  }

  const togglePhotoSelection = (photoId: number) => {
    setSelectedPhotos(prev => {
      const next = new Set(prev)
      if (next.has(photoId)) {
        next.delete(photoId)
      } else {
        next.add(photoId)
      }
      return next
    })
  }

  const getQualityColor = (score: number) => {
    if (score >= 80) return 'bg-green-500'
    if (score >= 60) return 'bg-yellow-500'
    if (score >= 40) return 'bg-orange-500'
    return 'bg-red-500'
  }

  const getIssueLabel = (issue: string) => {
    const labels: Record<string, string> = {
      blurry: '模糊',
      overexposed: '过曝',
      underexposed: '欠曝',
      duplicate: '重复'
    }
    return labels[issue] || issue
  }

  const getPhotoQuality = (photoId: number): PhotoQualityAnalysis | undefined => {
    return qualityResult?.photos.find(p => p.id === photoId)
  }

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-xl">加载中...</div>
      </div>
    )
  }

  if (!scene) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-xl">场景不存在</div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-900">
      <header className="bg-slate-800 border-b border-slate-700 px-8 py-6">
        <div className="flex items-center justify-between">
          <div>
            <Link to="/" className="text-nerf-500 hover:text-nerf-400 mb-2 inline-block">
              ← 返回列表
            </Link>
            <h1 className="text-2xl font-bold text-white">{scene.name}</h1>
            <p className="text-slate-400 mt-1">照片管理</p>
          </div>
          <div className="flex gap-4">
            {scene.status === 'completed' && (
              <Link
                to={`/scenes/${id}/viewer`}
                className="btn-primary"
              >
                进入漫游
              </Link>
            )}
            {(scene.status === 'pending' || scene.status === 'failed') && photos.length >= 5 && (
              <button
                onClick={startTraining}
                disabled={isTraining}
                className="btn-primary disabled:opacity-50"
              >
                {isTraining ? '启动中...' : '开始训练'}
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="p-8">
        {(scene.status === 'training' || scene.status === 'preprocessing') && (
          <div className="mb-8 bg-slate-800 rounded-xl p-6 border border-slate-700">
            <h3 className="text-lg font-semibold text-white mb-4">训练进度</h3>
            <div className="mb-4">
              <div className="flex justify-between text-sm text-slate-400 mb-2">
                <span>{trainingProgress?.message || '训练中...'}</span>
                <span>{(trainingProgress?.progress || scene.training_progress).toFixed(0)}%</span>
              </div>
              <div className="h-3 bg-slate-700 rounded-full overflow-hidden">
                <div 
                  className="progress-bar h-full transition-all duration-300"
                  style={{ width: `${trainingProgress?.progress || scene.training_progress}%` }}
                />
              </div>
            </div>
          </div>
        )}

        {showQualityPanel && qualityResult && (
          <div className="mb-8 bg-slate-800 rounded-xl p-6 border border-slate-700">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold text-white">AI 照片质量分析</h3>
              <div className="flex gap-3">
                {selectedPhotos.size > 0 && (
                  <button
                    onClick={cleanupSelectedPhotos}
                    className="btn-danger"
                  >
                    删除选中 ({selectedPhotos.size})
                  </button>
                )}
                <button
                  onClick={() => setShowQualityPanel(false)}
                  className="btn-secondary"
                >
                  收起
                </button>
              </div>
            </div>
            
            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-4 mb-6">
              <div className="bg-slate-700 rounded-lg p-3 text-center">
                <div className="text-2xl font-bold text-white">{qualityResult.total_photos}</div>
                <div className="text-sm text-slate-400">总数</div>
              </div>
              <div className="bg-slate-700 rounded-lg p-3 text-center">
                <div className="text-2xl font-bold text-green-400">{qualityResult.good_photos}</div>
                <div className="text-sm text-slate-400">合格</div>
              </div>
              <div className="bg-slate-700 rounded-lg p-3 text-center">
                <div className="text-2xl font-bold text-red-400">{qualityResult.problem_photos}</div>
                <div className="text-sm text-slate-400">有问题</div>
              </div>
              <div className="bg-slate-700 rounded-lg p-3 text-center">
                <div className="text-2xl font-bold text-yellow-400">{qualityResult.average_quality.toFixed(0)}</div>
                <div className="text-sm text-slate-400">平均分</div>
              </div>
              <div className="bg-slate-700 rounded-lg p-3 text-center">
                <div className="text-2xl font-bold text-orange-400">{qualityResult.blurry_count}</div>
                <div className="text-sm text-slate-400">模糊</div>
              </div>
              <div className="bg-slate-700 rounded-lg p-3 text-center">
                <div className="text-2xl font-bold text-purple-400">{qualityResult.overexposed_count}</div>
                <div className="text-sm text-slate-400">过曝</div>
              </div>
              <div className="bg-slate-700 rounded-lg p-3 text-center">
                <div className="text-2xl font-bold text-pink-400">{qualityResult.duplicate_count}</div>
                <div className="text-sm text-slate-400">重复</div>
              </div>
            </div>
          </div>
        )}

        <div className="mb-8">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-xl font-semibold text-white">照片列表 ({photos.length})</h2>
            <div className="flex gap-4">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/*"
                onChange={handleFileUpload}
                className="hidden"
              />
              {photos.length > 0 && (
                <button
                  onClick={analyzePhotos}
                  disabled={isAnalyzing || scene.status === 'training'}
                  className="btn-secondary disabled:opacity-50"
                >
                  {isAnalyzing ? '分析中...' : '🤖 AI 质量检测'}
                </button>
              )}
              <button
                onClick={() => fileInputRef.current?.click()}
                disabled={isUploading || scene.status === 'training'}
                className="btn-primary disabled:opacity-50"
              >
                {isUploading ? '上传中...' : '上传照片'}
              </button>
            </div>
          </div>

          {photos.length === 0 ? (
            <div className="text-center py-12 bg-slate-800 rounded-lg">
              <p className="text-slate-400 mb-4">还没有上传照片</p>
              <p className="text-slate-500 text-sm">至少上传5张不同角度的室内照片</p>
            </div>
          ) : (
            <div className="photo-grid">
              {photos.map((photo, index) => {
                const quality = getPhotoQuality(photo.id)
                const isSelected = selectedPhotos.has(photo.id)
                const hasIssues = quality && quality.issues.length > 0
                
                return (
                  <div 
                    key={photo.id} 
                    className={`photo-item bg-slate-800 border-2 relative ${
                      isSelected ? 'border-red-500' : hasIssues ? 'border-orange-500' : 'border-slate-700'
                    }`}
                  >
                    <img
                      src={`/${photo.file_path.replace(/\\/g, '/')}`}
                      alt={photo.filename}
                      className="w-full h-full object-cover"
                    />
                    
                    {quality && (
                      <div className={`absolute top-2 right-2 w-6 h-6 rounded-full ${getQualityColor(quality.quality_score)} flex items-center justify-center text-white text-xs font-bold`}>
                        {quality.quality_score.toFixed(0)}
                      </div>
                    )}
                    
                    {hasIssues && (
                      <div className="absolute top-2 left-10 flex gap-1">
                        {quality?.issues.map((issue, i) => (
                          <span key={i} className="bg-red-500 text-white text-xs px-1.5 py-0.5 rounded">
                            {getIssueLabel(issue)}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="absolute inset-0 bg-black/50 opacity-0 hover:opacity-100 transition-opacity flex flex-col items-center justify-center gap-2">
                      <div className="flex gap-2 mb-2">
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            togglePhotoSelection(photo.id)
                          }}
                          className={`px-3 py-1 rounded text-sm ${
                            isSelected 
                              ? 'bg-green-600 text-white' 
                              : 'bg-slate-600 hover:bg-slate-500 text-white'
                          }`}
                        >
                          {isSelected ? '已选中' : '选择'}
                        </button>
                      </div>
                      <span className="text-white text-sm mb-1">顺序: {index + 1}</span>
                      <div className="flex gap-2">
                        <button
                          onClick={() => movePhoto(photo.id, 'up')}
                          disabled={index === 0}
                          className="px-3 py-1 bg-slate-600 hover:bg-slate-500 text-white rounded text-sm disabled:opacity-30"
                        >
                          上移
                        </button>
                        <button
                          onClick={() => movePhoto(photo.id, 'down')}
                          disabled={index === photos.length - 1}
                          className="px-3 py-1 bg-slate-600 hover:bg-slate-500 text-white rounded text-sm disabled:opacity-30"
                        >
                          下移
                        </button>
                        <button
                          onClick={() => deletePhoto(photo.id)}
                          disabled={scene.status === 'training'}
                          className="px-3 py-1 bg-red-600 hover:bg-red-500 text-white rounded text-sm disabled:opacity-30"
                        >
                          删除
                        </button>
                      </div>
                    </div>
                    <div className="absolute bottom-2 left-2 bg-black/60 text-white text-xs px-2 py-1 rounded">
                      #{index + 1}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        <div className="bg-slate-800 rounded-xl p-6 border border-slate-700">
          <h3 className="text-lg font-semibold text-white mb-4">训练说明</h3>
          <ul className="text-slate-400 space-y-2 text-sm">
            <li>• 请上传至少5张不同角度拍摄的室内照片</li>
            <li>• 使用AI质量检测自动筛选模糊、过曝、重复照片</li>
            <li>• 照片之间需要有重叠区域，便于特征匹配</li>
            <li>• 建议从不同高度和角度拍摄</li>
            <li>• 训练时间取决于照片数量和硬件配置</li>
            <li>• 训练完成后即可进入3D漫游模式</li>
          </ul>
        </div>
      </main>
    </div>
  )
}
