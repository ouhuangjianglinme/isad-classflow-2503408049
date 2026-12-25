@echo off
chcp 65001 >nul
cd /d "%~dp0"

rem WorkBuddy 云端只允许 localhost 来源，因此本机必须用 http://localhost:8021 打开。
where py >nul 2>nul
if %errorlevel%==0 goto pylauncher
where python >nul 2>nul
if %errorlevel%==0 goto python
where node >nul 2>nul
if %errorlevel%==0 goto node

echo 未找到 Python 3 或 Node.js。
echo 请先安装 Python 3（https://www.python.org/downloads/），再双击本文件。
pause
exit /b 1

:pylauncher
start "ClassFlow 本地服务" "%~dp0serve.cmd" py
goto open

:python
start "ClassFlow 本地服务" "%~dp0serve.cmd" python
goto open

:node
start "ClassFlow 本地服务" "%~dp0serve.cmd" node
goto open

:open
timeout /t 2 /nobreak >nul
start "" "http://localhost:8021/textbook-cf/index.html"
exit /b 0
