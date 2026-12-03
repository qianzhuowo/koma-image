@echo off
chcp 65001 >nul
title Koma Image 网页版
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

echo [信息] 正在构建网页...
call npm run build
if errorlevel 1 (
    echo [错误] 构建失败，请查看上面的输出。
    pause
    exit /b 1
)

if "%KOMA_PORT%"=="" set "KOMA_PORT=3218"
set "URL=http://127.0.0.1:%KOMA_PORT%"
echo [信息] 正在启动 Koma Image：%URL%
echo [信息] 关闭此窗口即可停止服务。
start "" powershell -NoProfile -WindowStyle Hidden -Command "for($i=0;$i -lt 60;$i++){try{Invoke-WebRequest -UseBasicParsing '%URL%' -TimeoutSec 1 | Out-Null; Start-Process '%URL%'; break}catch{Start-Sleep -Milliseconds 500}}"
call npm start
pause
