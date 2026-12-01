@echo off
chcp 65001 >nul
title Koma Image
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
    echo [错误] 未检测到 Node.js，请先安装 Node.js 26：https://nodejs.org/
    pause
    exit /b 1
)

if not exist "node_modules\" (
    echo [信息] 首次运行，正在安装依赖...
    call npm ci
    if errorlevel 1 (
        echo [错误] 依赖安装失败。
        pause
        exit /b 1
    )
)

echo [信息] 正在启动 Koma Image：http://127.0.0.1:3216
echo [信息] 关闭此窗口即可停止服务。
start "" cmd /c "timeout /t 5 /nobreak >nul && start http://127.0.0.1:3216"
call npm run dev
pause
