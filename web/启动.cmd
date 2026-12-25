@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo 未找到 Node.js，请先安装 Node.js 长期支持版，再双击启动。
  pause
  exit /b 1
)
if not defined BP_LIVE_PORT set "BP_LIVE_PORT=8917"
echo 蓝图 Live 正在启动，请保留此窗口。
node serve.mjs --open
if errorlevel 1 pause
