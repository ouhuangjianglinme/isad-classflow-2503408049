@echo off
cd /d "%~dp0"
if "%~1"=="python" python -m http.server 8021 --bind 127.0.0.1
if "%~1"=="py" py -3 -m http.server 8021 --bind 127.0.0.1
if "%~1"=="node" node serve.js
