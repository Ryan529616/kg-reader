@echo off
chcp 65001 >nul
title KG Reader
cd /d "%~dp0"
set "KGR_ZH="
"%SystemRoot%\System32\reg.exe" query "HKCU\Control Panel\International" /v LocaleName 2>nul | "%SystemRoot%\System32\find.exe" /i "zh-" >nul && set "KGR_ZH=1"
if /i "%KGR_LANGUAGE:~0,2%"=="zh" set "KGR_ZH=1"
if /i "%KGR_LANGUAGE:~0,2%"=="en" set "KGR_ZH="
"%SystemRoot%\System32\where.exe" node >nul 2>nul
if errorlevel 1 (
  if defined KGR_ZH (echo 找不到 Node.js。請先安裝 Node.js 22.13 以上的版本，再重新執行。) else (echo Node.js was not found. Install Node.js 22.13 or later, then run this again.)
  pause
  exit /b 1
)
if not exist "node_modules\pdfjs-dist\package.json" (
  if defined KGR_ZH (echo 第一次使用，正在安裝需要的套件...) else (echo First use. Installing the packages it needs...)
  call npm ci --omit=dev
  if errorlevel 1 (
    if defined KGR_ZH (echo 套件安裝失敗，請確認網路後再試一次。) else (echo The packages could not be installed. Check your internet connection and try again.)
    pause
    exit /b 1
  )
)
node server\server.mjs
if errorlevel 1 pause
