# NeRF 室内场景重建系统

基于神经辐射场（NeRF）的室内场景3D重建系统，支持照片上传、模型训练、实时3D漫游。

## 功能特性

- 📸 **照片管理**：上传、排序、删除室内照片
- 🧠 **NeRF训练**：使用Instant-NGP异步训练神经辐射场模型
- 🎮 **3D漫游**：Three.js实时渲染，WASD自由行走
- ⚡ **实时进度**：WebSocket推送训练进度
- 📊 **任务队列**：Celery + Redis异步任务管理

## 技术栈

### 后端
- **FastAPI**: Web API框架
- **Celery**: 异步任务队列
- **Redis**: 消息代理和缓存
- **SQLAlchemy**: ORM数据库
- **Instant-NGP**: NeRF快速训练框架

### 前端
- **React 18**: UI框架
- **TypeScript**: 类型安全
- **Three.js**: 3D渲染引擎
- **Tailwind CSS**: 样式框架
- **Vite**: 构建工具

## 快速开始

### 环境要求

- Python 3.8+
- Node.js 18+
- Redis 6+
- CUDA 11.2+ (可选，用于GPU加速训练)

### 安装步骤

#### 1. 启动Redis

Windows:
```bash
# 使用WSL或Docker
docker run -d -p 6379:6379 redis
```

#### 2. 后端设置

```bash
cd backend

# 安装依赖
pip install -r requirements.txt

# 复制环境变量配置
cp env .env

# 启动FastAPI服务
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000

# 新开终端，启动Celery Worker
celery -A app.celery_app worker --loglevel=info --pool=solo
```

#### 3. 前端设置

```bash
cd frontend

# 安装依赖
npm install

# 启动开发服务器
npm run dev
```

### 访问应用

- 前端界面: http://localhost:3000
- API文档: http://localhost:8000/docs

## 使用说明

### 1. 创建场景
1. 在首页输入场景名称，点击"创建场景"

### 2. 上传照片
1. 进入场景管理页面
2. 点击"上传照片"，选择至少5张不同角度的室内照片
3. 可调整照片顺序或删除质量差的照片

### 3. 训练模型
1. 点击"开始训练"按钮
2. 实时查看训练进度
3. 等待训练完成

### 4. 3D漫游
1. 训练完成后点击"进入漫游"
2. 点击画面锁定鼠标
3. **操作方式**:
   - `WASD`: 前后左右移动
   - `鼠标`: 控制视角
   - `空格`: 上升
   - `Shift`: 下降
   - `ESC`: 解锁鼠标

## 项目结构

```
p98/
├── backend/
│   ├── app/
│   │   ├── __init__.py
│   │   ├── main.py          # FastAPI主应用
│   │   ├── models.py        # 数据模型
│   │   ├── schemas.py       # Pydantic模式
│   │   ├── database.py      # 数据库配置
│   │   ├── tasks.py         # Celery任务
│   │   ├── celery_app.py    # Celery配置
│   │   └── websocket_manager.py  # WebSocket管理
│   ├── uploads/             # 照片上传目录
│   ├── models/              # NeRF模型保存目录
│   ├── requirements.txt
│   └── env
├── frontend/
│   ├── src/
│   │   ├── pages/           # 页面组件
│   │   ├── services/        # API服务
│   │   ├── types/           # TypeScript类型
│   │   ├── App.tsx
│   │   ├── main.tsx
│   │   └── index.css
│   ├── package.json
│   └── vite.config.ts
└── README.md
```

## API接口

### 场景管理
- `POST /api/scenes` - 创建场景
- `GET /api/scenes` - 获取场景列表
- `GET /api/scenes/{id}` - 获取场景详情
- `DELETE /api/scenes/{id}` - 删除场景

### 照片管理
- `POST /api/scenes/{id}/photos` - 上传照片
- `GET /api/scenes/{id}/photos` - 获取照片列表
- `DELETE /api/photos/{id}` - 删除照片
- `POST /api/photos/reorder` - 重排照片

### 训练管理
- `POST /api/scenes/{id}/train` - 开始训练
- `GET /api/scenes/{id}/training-status` - 获取训练状态
- `WebSocket /ws/training/{id}` - 实时训练进度

## 注意事项

1. **照片质量**: 建议使用高分辨率照片，确保场景有重叠区域
2. **照片数量**: 至少需要5张照片，推荐10-20张
3. **训练时间**: 取决于照片数量和硬件配置
4. **GPU加速**: 建议使用CUDA加速训练过程

## 许可证

MIT License
