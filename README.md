# E Studio · After Effects 音频卡点与 AI 分轨扩展

> **免责声明（必读）**
> 本插件代码与界面由 **AI 辅助生成**。读取工作区会临时调用 AE 渲染队列，写入标记会修改图层关键帧；**操作前请务必保存 AE 工程**。作者与维护者不对 After Effects 崩溃、卡死或工程数据丢失承担任何责任。

E Studio 是一款面向 **Adobe After Effects 2022–2026**（Windows / macOS，含 Apple Silicon）的 CEP 音频卡点扩展面板，**开箱即用、零 Python 依赖**。它可以直接读取当前合成工作区混音，利用双向时频图精确框选目标音色（底鼓、军鼓、踩镲或任意瞬态），并内置纯本地 WebAssembly **HTDemucs 四轨 AI 分离**，让你在复杂混音中也能干净提取鼓点或人声卡点并批量写回任意图层标记。

---

## 核心特性

- **零依赖开箱即用**：无需安装 Python、`uv` 或 PyTorch。AI 分轨基于浏览器内置 WebAssembly（`onnxruntime-web`）在独立后台线程运行，支持自动识别 WASM SIMD 加速。
- **AE 2022–2026 全兼容**：支持 macOS（Intel / Apple Silicon）与 Windows 的 CEP 11 / CEP 12 环境。
- **面板内一键下载/导入模型**：内置「⚙ 设置」面板，支持通过 `hf-mirror.com` 国内镜像或 HuggingFace 官方源断点续传下载 158 MB 模型，自动 SHA-256 校验，也支持直接导入本地 `.onnx` 模型文件。
- **灵活的选频与编辑体验**：
  - 支持 **30–300 Hz 线性低频** 与 **30–12,000 Hz 对数全频** 切换；横拖取样、斜拖限频、反例排除同类误报。
  - 支持单点拖拽、框选多选、`±1 帧` 微调、多步撤销/重做（`Ctrl/Cmd+Z`）。
- **跨重启混音缓存 & 非破坏性写入**：已保存工程的工作区混音自动缓存至本地用户目录；写入标记前先预检新增/冲突/越界数，可自定义标记文字，整批写入支持在 AE 时间轴一键撤销。

---

## 安装指南

### 方式一：一键脚本安装（推荐）

从 [Releases](https://github.com/MaShaoGER/E-Studio/releases) 下载发行压缩包（或从源码执行 `python3 ae/build.py --dist` 生成 `dist/E-Studio/`），解压后：

- **Windows**：双击运行 `install-win.bat`（自动复制扩展至 `%APPDATA%\Adobe\CEP\extensions\com.legendaryshao.estudio`，清理旧版 `estudio` 目录防止冲突，并为 `CSXS.11` / `12` / `13` 开启 `PlayerDebugMode=1`）。
- **macOS**：双击运行 `install-mac.command`（如提示未知开发者，请在访达右键 → 打开；脚本会清理旧版 `estudio` 目录、复制到 `~/Library/Application Support/Adobe/CEP/extensions/com.legendaryshao.estudio` 并开启 `CSXS.11` / `12` / `13` 的 `PlayerDebugMode=1`）。

安装完成后**重启 After Effects**，在顶部菜单打开 **「窗口 → 扩展 → E Studio」**。

### 方式二：手动安装

1. 将构建好的扩展文件夹（`com.legendaryshao.estudio`）复制到对应 CEP 目录：
   - **Windows**：`%APPDATA%\Adobe\CEP\extensions\com.legendaryshao.estudio`
   - **macOS**：`~/Library/Application Support/Adobe/CEP/extensions/com.legendaryshao.estudio`
2. 因为扩展未购买商业签名，需为对应 CEP 开启调试模式（11 对应 AE 2022–2024，12 对应 AE 2025–2026）：
   - **Windows（CMD / PowerShell）**：
     ```bat
     reg add "HKCU\Software\Adobe\CSXS.11" /v PlayerDebugMode /t REG_SZ /d 1 /f
     reg add "HKCU\Software\Adobe\CSXS.12" /v PlayerDebugMode /t REG_SZ /d 1 /f
     ```
   - **macOS（终端）**：
     ```bash
     defaults write com.adobe.CSXS.11 PlayerDebugMode 1
     defaults write com.adobe.CSXS.12 PlayerDebugMode 1
     ```

---

## 快速上手

1. **读取工作区**：打开合成，用快捷键 `B` / `N` 划定 `0.2–180` 秒工作区（只分析单个图层时先在 AE 中独奏该层），点击面板「**读取工作区**」。
2. **（可选）本地 AI 分轨**：在右上角「**⚙ 设置**」下载（或导入）HTDemucs 模型后，点击「**AI 分轨 (HTDemucs)**」即可拆出纯鼓 / 纯贝斯 / 纯人声 / 其他四轨。默认**人耳听原曲、算法看分轨**，也可勾选「试听当前分轨」。
3. **框选搜索卡点**：在时频图横拖 `50–500 ms` 框住一声目标声音（斜拖可限制匹配频段），拖动黄框边缘或 `Shift+点击` 对准起音，点击「**搜索片段**」。
4. **微调并写入图层**：播放监听提示音，使用「**编辑卡点**」增删或 `±1 帧` 调整；在 AE 目标合成中选中任意未锁定的可写标记图层（空对象、文字层、形状层、视频层均可），点击「**预检标记**」确认无误后点击「**写入图层**」。

---

## 设置项说明

点击面板右上角「**⚙ 设置**」可随时修改以下配置（实时持久化到系统用户目录，重装扩展不丢失）：

- **AI 模型存储目录 & 下载源**：支持切换 `hf-mirror.com`（国内推荐）、`HuggingFace 官方源` 或自定义直链；支持断点续传、取消下载与导入本地已有的 `htdemucs_fp16weights.onnx`（158 MB）。
- **工作区混音缓存**：可开关自动缓存、更换缓存目录、查看占用空间并一键清空全部缓存。
- **图层标记文字**：默认写入 `"节奏命中"`，可改为任意自定义文字或留空（写入无文字纯标记）。
- **版本更新**：设置底部显示当前版本号，点击「检查更新」可对比 GitHub Releases 最新版本；升级时直接覆盖安装新版即可，用户配置、混音缓存与已下载模型均自动保留。

---

## 从源码构建与验证（开发者）

构建脚本仅依赖 **Python 3 标准库**（首次构建会自动拉取并缓存 `onnxruntime-web@1.18.0` 的 WASM 运行时）：

```sh
# 构建到 .cache/E-Studio-CEP，并生成可发布压缩包的目录 dist/E-Studio/
python3 ae/build.py --dist

# 运行 Node 单元测试（无需 Python 第三方包、无需真实 AE）
node --test ae/test_audio.cjs ae/test_input.cjs ae/test_bridge.cjs ae/test_markers.cjs ae/test_settings.cjs
node ae/test_cache.cjs
node studio/test_band.cjs
node studio/test_engine.cjs
```

更多技术细节、端到端浏览器自动化测试命令及历史设计记录，请见 [ae/README.md](ae/README.md) 与 [docs/当前进度.md](docs/当前进度.md)。

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
