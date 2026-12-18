# E Studio · AE 面板技术与开发说明 (0.3.1)

面向最终用户的安装与快速上手请看仓库根目录 [README.md](../README.md)。本文档记录面板架构、兼容性设计、存储路径与自动化测试方式。

> **免责声明**：本扩展由 AI 辅助生成，读取混音与写入标记前请保存 AE 工程，作者不对宿主崩溃或数据丢失承担责任。

---

## 交互与架构概要

- **宿主兼容范围**：`manifest.xml` 设为 `AEFT [22.0,99.9]`、`CSXS 11.0`，开启 `--enable-nodejs`，覆盖 **AE 2022–2026**（CEP 11 Chromium 88 / CEP 12 Chromium 99+）。
- **低版本 Chromium 垫片**：`studio/app.js` 顶部为无原生 `.inert` 属性的 Chromium 88–101 补充了属性反射垫片以保障 `MutationObserver` 联动，并将 `jump()` 中的 `findLast` 替换为兼容倒序查找。
- **纯前端 / WASM AI 分轨（零 Python 依赖）**：
  - `ae/build.py` 仅使用 Python 标准库，首次构建自动下载缓存 `onnxruntime-web@1.18.0`（`ort.wasm.min.js`、`ort-wasm-simd.wasm`、`ort-wasm.wasm`）至 `.cache/vendor/ort-1.18.0/` 并打入扩展 `vendor/` 目录。
  - `ae/stems.js` 在运行时检测 WASM SIMD 支持情况，通过 `OfflineAudioContext` 在主线程完成原生采样率 ↔ 44.1 kHz 重采样，并在独立 `Blob:` Web Worker 内以 `wasm` 后端执行 `htdemucs_fp16weights.onnx` 四轨分块推理（7.8s 窗、25% 重叠线性交叉淡入淡出）。
  - 面板内通过 CEP Node `http`/`https` 流式下载模型（支持重定向、`Range` 断点续传、SHA-256 校验 `d05c269d0178d2a72ad484b10b11dd370193fc923201c3b27a99f848745db70a`）或导入本地 `.onnx` 文件。
- **用户目录配置与更新检查（无构建路径硬编码）**：
  - `ae/settings.js` 将配置、模型目录与混音缓存默认存入用户目录（Windows `%APPDATA%\E-Studio` / `%LOCALAPPDATA%\E-Studio`，macOS `~/Library/Application Support/E-Studio` 与 `~/Library/Caches/E-Studio/audio`，若检测到旧路径 `~/.cache/e-studio/models/htdemucs_fp16weights.onnx` 会自动沿用），并提供 `compareSemver` 与 `checkLatestRelease` 对接 GitHub Releases 手动检查更新。
  - `ae/install-mac.command` / `ae/install-win.bat` 安装时会自动清理旧版 `estudio` 目录防止同 ID 冲突，并为 `CSXS.11–13` 开启 `PlayerDebugMode=1`。
- **框选、编辑与标记写回**：
  - `studio/nav.js` / `editor.js` / `render.js` 提供频谱框选、限定范围搜索、点位拖拽/多选/批删/`±1 帧`微调与撤销重做。
  - `ae/bridge.jsx` / `audio.jsx` / `markers.jsx` 支持无选层读取工作区（0.2–180 秒）、跨合成/跨帧率预检与写入自定义标记文本，整批写入包在单个 AE `UndoGroup` 内并具备写入回滚校验。

---

## 开发构建与测试

```sh
# 1. 构建本地 CEP 目录 (.cache/E-Studio-CEP) 与发行包目录 (dist/E-Studio)
python3 ae/build.py --dist

# 2. 单元测试（ExtendScript 逻辑、缓存、设置/模型下载器、纯 JS 检测内核）
node --test ae/test_audio.cjs ae/test_input.cjs ae/test_bridge.cjs ae/test_markers.cjs ae/test_settings.cjs
node ae/test_cache.cjs
node studio/test_band.cjs
node studio/test_engine.cjs

# 3. 浏览器端到端测试（Playwright + Chromium/Edge）
node ae/test_panel.cjs <playwright-core目录> <浏览器路径> <8秒48kHz鼓点WAV>
node ae/smoke_panel.cjs <playwright-core目录> <浏览器路径> .cache/capture.aif
node ae/smoke_stems.cjs <playwright-core目录> <浏览器路径> <8秒48kHz鼓点WAV>
```
