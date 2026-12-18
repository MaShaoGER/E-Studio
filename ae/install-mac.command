#!/bin/bash
set -e

HERE="$(cd "$(dirname "$0")" && pwd)"
if [ -d "$HERE/com.legendaryshao.estudio" ]; then
  SRC="$HERE/com.legendaryshao.estudio"
elif [ -d "$HERE/../.cache/E-Studio-CEP" ]; then
  SRC="$HERE/../.cache/E-Studio-CEP"
else
  echo "未找到 E Studio 扩展目录，请先运行 python3 ae/build.py 构建。"
  exit 1
fi

EXT_ROOT="$HOME/Library/Application Support/Adobe/CEP/extensions"
LEGACY="$EXT_ROOT/estudio"
DEST="$EXT_ROOT/com.legendaryshao.estudio"
mkdir -p "$EXT_ROOT"

if [ -e "$LEGACY" ] || [ -L "$LEGACY" ]; then
  rm -rf "$LEGACY"
  echo "已清理旧版 E Studio 目录: $LEGACY"
fi

rm -rf "$DEST"
cp -R "$SRC" "$DEST"

defaults write com.adobe.CSXS.11 PlayerDebugMode 1
defaults write com.adobe.CSXS.12 PlayerDebugMode 1
defaults write com.adobe.CSXS.13 PlayerDebugMode 1

echo "已安装 E Studio 到: $DEST"
echo "已为 CEP 11 / 12 / 13 开启 PlayerDebugMode=1。"
echo "请重启 After Effects，然后在「窗口 -> 扩展 -> E Studio」打开面板。"
