@echo off
chcp 65001 >nul
title KG Reader
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo 找不到 Node.js。請先安裝 Node.js 22.13 以上的版本，再重新執行。
  pause
  exit /b 1
)
if not exist "node_modules\pdfjs-dist\package.json" (
  echo 第一次使用，正在安裝需要的套件...
  call npm ci --omit=dev
  if errorlevel 1 (
    echo 套件安裝失敗，請確認網路後再試一次。
    pause
    exit /b 1
  )
)
node server\server.mjs
if errorlevel 1 pause
