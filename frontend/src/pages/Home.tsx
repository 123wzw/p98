import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { sceneAPI } from '../services/api'
import type { Scene } from '../types'

export default function Home() {
  const [scenes, setScenes] = useState<Scene[]>([])
  const [newSceneName, setNewSceneName] = useState('')
  const [isCreating, setIsCreating] = useState(false)
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    loadScenes()
  }, [])

  const loadScenes = async () => {
    try {
      const response = await sceneAPI.getAll()
      setScenes(response.data)
    } catch (error) {
      console.error('Failed to load scenes:', error)
    } finally {
      setIsLoading(false)
    }
  }

  const createScene = async () => {
    if (!newSceneName.trim()) return
    
    setIsCreating(true)
    try {
      const response = await sceneAPI.create(newSceneName.trim())
      setScenes([response.data, ...scenes])
      setNewSceneName('')
    } catch (error) {
      console.error('Failed to create scene:', error)
    } finally {
      setIsCreating(false)
    }
  }

  const deleteScene = async (id: number) => {
    if (!confirm('确定要删除这个场景吗？')) return
    
    try {
      await sceneAPI.delete(id)
      setScenes(scenes.filter(s => s.id !== id))
    } catch (error) {
      console.error('Failed to delete scene:', error)
    }
  }

  const getStatusColor = (status: Scene['status']) => {
    const colors: Record<string, string> = {
      pending: 'bg-gray-500',
      preprocessing: 'bg-yellow-500',
      training: 'bg-blue-500',
      saving: 'bg-purple-500',
      completed: 'bg-green-500',
      failed: 'bg-red-500',
    }
    return colors[status] || 'bg-gray-500'
  }

  const getStatusText = (status: Scene['status']) => {
    const texts: Record<string, string> = {
      pending: '待处理',
      preprocessing: '预处理中',
      training: '训练中',
      saving: '保存中',
      completed: '已完成',
      failed: '失败',
    }
    return texts[status] || status
  }

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-xl">加载中...</div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-slate-900">
      <header className="bg-slate-800 border-b border-slate-700 px-8 py-6">
        <h1 className="text-3xl font-bold text-white">NeRF 室内场景重建系统</h1>
        <p className="text-slate-400 mt-1">上传照片，训练神经辐射场，沉浸式漫游体验</p>
      </header>

      <main className="p-8">
        <div className="mb-8">
          <h2 className="text-xl font-semibold text-white mb-4">创建新场景</h2>
          <div className="flex gap-4">
            <input
              type="text"
              value={newSceneName}
              onChange={(e) => setNewSceneName(e.target.value)}
              onKeyPress={(e) => e.key === 'Enter' && createScene()}
              placeholder="输入场景名称..."
              className="flex-1 bg-slate-800 border border-slate-600 rounded-lg px-4 py-2 text-white focus:outline-none focus:border-nerf-500"
            />
            <button
              onClick={createScene}
              disabled={isCreating || !newSceneName.trim()}
              className="btn-primary disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isCreating ? '创建中...' : '创建场景'}
            </button>
          </div>
        </div>

        <div>
          <h2 className="text-xl font-semibold text-white mb-4">我的场景</h2>
          {scenes.length === 0 ? (
            <div className="text-center py-12 bg-slate-800 rounded-lg">
              <p className="text-slate-400">还没有场景，创建一个开始吧！</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {scenes.map((scene) => (
                <div key={scene.id} className="bg-slate-800 rounded-xl overflow-hidden border border-slate-700 hover:border-slate-600 transition-colors">
                  <div className="p-6">
                    <div className="flex items-start justify-between mb-4">
                      <h3 className="text-lg font-semibold text-white">{scene.name}</h3>
                      <span className={`px-3 py-1 rounded-full text-xs font-medium text-white ${getStatusColor(scene.status)}`}>
                        {getStatusText(scene.status)}
                      </span>
                    </div>
                    
                    {scene.status === 'training' && (
                      <div className="mb-4">
                        <div className="flex justify-between text-sm text-slate-400 mb-1">
                          <span>训练进度</span>
                          <span>{scene.training_progress.toFixed(0)}%</span>
                        </div>
                        <div className="h-2 bg-slate-700 rounded-full overflow-hidden">
                          <div 
                            className="progress-bar h-full"
                            style={{ width: `${scene.training_progress}%` }}
                          />
                        </div>
                      </div>
                    )}

                    <div className="text-sm text-slate-400 mb-4">
                      <p>照片数量: {scene.photos?.length || 0}</p>
                      <p>创建时间: {new Date(scene.created_at).toLocaleString()}</p>
                    </div>

                    <div className="flex gap-3">
                      <Link
                        to={`/scenes/${scene.id}`}
                        className="flex-1 text-center btn-secondary"
                      >
                        管理照片
                      </Link>
                      {scene.status === 'completed' && (
                        <Link
                          to={`/scenes/${scene.id}/viewer`}
                          className="flex-1 text-center btn-primary"
                        >
                          进入漫游
                        </Link>
                      )}
                      <button
                        onClick={() => deleteScene(scene.id)}
                        className="px-3 py-2 bg-red-600 hover:bg-red-700 text-white rounded-lg transition-colors"
                      >
                        删除
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  )
}
