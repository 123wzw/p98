#!/bin/bash

echo "========================================"
echo "NeRF 室内场景重建系统 - 启动脚本"
echo "========================================"

echo ""
echo "[1/3] 启动后端服务..."
cd backend && uvicorn app.main:app --reload --host 0.0.0.0 --port 8000 &
BACKEND_PID=$!

sleep 3

echo ""
echo "[2/3] 启动Celery Worker..."
cd backend && celery -A app.celery_app worker --loglevel=info &
CELERY_PID=$!

sleep 3

echo ""
echo "[3/3] 启动前端服务..."
cd frontend && npm run dev &
FRONTEND_PID=$!

echo ""
echo "========================================"
echo "服务已启动!"
echo ""
echo "前端地址: http://localhost:3000"
echo "API文档: http://localhost:8000/docs"
echo ""
echo "按 Ctrl+C 停止所有服务"
echo "========================================"

trap "kill $BACKEND_PID $CELERY_PID $FRONTEND_PID; exit" INT

wait
