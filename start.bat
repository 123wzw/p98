@echo off
echo ========================================
echo NeRF 室内场景重建系统 - 启动脚本
echo ========================================

echo.
echo [1/3] 启动后端服务...
start "FastAPI Backend" cmd /k "cd backend && uvicorn app.main:app --reload --host 0.0.0.0 --port 8000"

timeout /t 3 /nobreak >nul

echo.
echo [2/3] 启动Celery Worker...
start "Celery Worker" cmd /k "cd backend && celery -A app.celery_app worker --loglevel=info --pool=solo"

timeout /t 3 /nobreak >nul

echo.
echo [3/3] 启动前端服务...
start "Frontend" cmd /k "cd frontend && npm run dev"

echo.
echo ========================================
echo 服务启动中，请等待...
echo.
echo 前端地址: http://localhost:3000
echo API文档: http://localhost:8000/docs
echo ========================================
echo.
pause
