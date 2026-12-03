@echo off
chcp 65001 >nul
title Koma Image 桌面版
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

where cargo >nul 2>nul
if errorlevel 1 (
    echo [错误] 未检测到 Rust（cargo），桌面版需要先安装 Rust：https://rustup.rs/
    pause
    exit /b 1
)

echo [信息] 正在构建桌面版（首次编译需要几分钟，之后只编译改动部分）...
call npm run desktop:build
if errorlevel 1 (
    echo [错误] 桌面版构建失败，请查看上面的输出。
    pause
    exit /b 1
)

set "EXE=src-tauri\target\debug\koma-image-desktop.exe"
if not exist "%EXE%" (
    echo [错误] 未找到 %EXE%。
    pause
    exit /b 1
)

echo [信息] 正在打开 Koma Image 桌面版。
start "" "%EXE%"
