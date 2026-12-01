#!/bin/bash
# Builds the macOS installers (Apple Silicon and Intel .dmg) into dist/. Run on a Mac with Node.js 18 or newer.
set -e
cd "$(dirname "$0")/.."

if ! command -v npm >/dev/null 2>&1; then
  echo "没有找到 Node.js，请先从 https://nodejs.org 安装 LTS 版本后再运行本脚本。"
  exit 1
fi

# Mirrors for faster downloads from mainland China.
export ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
export ELECTRON_BUILDER_BINARIES_MIRROR="https://npmmirror.com/mirrors/electron-builder-binaries/"

npm install --registry=https://registry.npmmirror.com
npm run dist:mac
echo "打包完成，安装包在 dist 文件夹里："
ls -1 dist/*.dmg
open dist
