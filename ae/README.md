# E Studio · AE 2026 面板 0.2.0

打开「窗口 → 扩展 → E Studio」。用 B / N 划定 0.2–180 秒工作区，点击「读取工作区」。无需选层。默认分析合成混音，单层取音请先独奏。

- **框选分析**　横拖 50–500 ms 取样，斜拖同时选择频段，拖动黄色手柄微调。Shift 点击设置锚点。拖动超过 500 ms 会保留黄框样本并限定搜索范围，短区间可先点「限定范围」。点「搜索片段」更新青色区间，点「恢复全片」后重新搜索可覆盖整个工作区。
- **编辑卡点**　单击选中，拖动改时，双击后可直接输入秒数，±1 帧按来源合成帧率微调。空白处横拖框选，Ctrl 点击加减选，Ctrl+A 全选，Delete 批删。按 M 在播放头补点。面板撤销用 Ctrl+Z，重做用 Ctrl+Y 或 Ctrl+Shift+Z。每次移动和每次批删各占一步。切轨保留手工编辑历史，搜索历史限当前轨。
- **写入图层**　导出时在目标合成选一个支持标记的未锁定图层，点「预检标记」，确认目标、时间和冲突后点「写入图层」。同一批可重复预检写到其他层或合成。按取音时的起点加卡点秒数，再按目标帧率取整。修改工作区不会挪动标记。越界、同帧重复和已有标记都会跳过。面板编辑只影响待写入结果，已写入的整批标记请在 AE 时间轴撤销。
- **混音留存**　已保存的工程读取成功后自动保存到项目的 `.cache/audio`。重开后从列表选择混音点「加载上次音频」或「加载音频」，无需重渲染。相同工程、合成和工作区重新导出会更新同一份缓存。未保存工程请先保存再重新导出。源素材、效果和嵌套合成变化无法全部检测，需更新声音时点「重新导出混音」。手工修正按音频版本保存在面板本地存储，自动搜索结果与分轨只在本次会话内保留。「删除缓存」只删除所选混音文件及元数据。
- 同步渲染期间 AE 可能暂时无法操作。使用临时渲染队列项，优先 WAV，兼容 PCM AIFF。取音会在 AE 撤消历史中留下渲染队列操作。当前没有滑块或独立控制层。

## AE 本地 AI 分轨

读取工作区后点「AI 分轨 (HTDemucs)」。首次建议使用 5–15 秒片段。面板通过 CEP Node 启动本地 Python 子进程，使用 CPU 推理，退出或取消后释放进程。音频通过管道传输，不上传或写入分轨缓存。默认分析纯鼓、试听混音，勾选「试听当前分轨」可听选中的轨道。同一片段各轨首次访问计算频谱，再切回时复用频谱，样本和参数一致时同时恢复匹配结果，保留手工修正，写入前请重新预检。分轨失败仍可使用混音。

Windows 在仓库根目录准备环境并构建。模型和环境保存在项目内，请保留 .cache/ai、.cache/models 和源码目录。若移动项目请重建并重新安装。

~~~powershell
uv venv .cache/ai --python 3.12
uv pip install --python .cache/ai/Scripts/python.exe soundfile scipy onnxruntime
New-Item -ItemType Directory -Force .cache/models
$model = '.cache/models/htdemucs_fp16weights.onnx'
Invoke-WebRequest https://huggingface.co/StemSplitio/htdemucs-onnx/resolve/main/htdemucs_fp16weights.onnx -OutFile "$model.part"
if ((Get-FileHash "$model.part").Hash -ne 'D05C269D0178D2A72AD484B10B11DD370193FC923201C3B27A99F848745DB70A') {throw '模型校验失败'}
Move-Item -LiteralPath "$model.part" -Destination $model -Force
.cache/ai/Scripts/python.exe -X utf8 ae/build.py
~~~

将 .cache/E-Studio-CEP 内的文件复制到 %APPDATA%\Adobe\CEP\extensions\estudio。首次启用 Node 需要重启 AE 2026。可用 node ae/smoke_stems.cjs <playwright-core目录> <浏览器路径> <8秒48kHz鼓点WAV> 联测，测试音频首个鼓点应位于 0.2 秒。

## 开发与验证

从仓库根目录运行 `python3 ae/build.py`（沿用独立版的 Python soundfile 依赖），生成 `.cache/E-Studio-CEP`。Windows 请将构建结果复制到上面的 CEP 目录。清空缓存后需重建。首次加载需要 AE 扫描扩展，修改面板后关闭重开。此构建未签名，未修改系统安全设置。

运行 `node --test ae/test_audio.cjs ae/test_input.cjs ae/test_bridge.cjs ae/test_markers.cjs ae/test_cache.cjs` 检查队列、输入、跨合成标记和缓存。使用 `node ae/test_panel.cjs <playwright-core目录> <浏览器路径> <8秒48kHz鼓点WAV>` 检查编辑、区间、切轨与重载，测试音频同分轨测试。浏览器集成测试需提供 Playwright、浏览器路径及 22 秒的 48 kHz AIFF（开头 2 秒静音，后接 Star Ride 样例）。

```sh
node ae/smoke_panel.cjs <playwright-core目录> <浏览器可执行文件> .cache/capture.aif
```

2026-12-17 在 macOS 中文 AE 2026 上实测 30 fps，工作区 2–22 秒，48 kHz AIFF。输入 0.145 / 0.170 / 0.275 秒，自动模式搜到 76 个候选，均与旧测试脚本标记同帧。补一个点后新增 1、冲突 76，再预检重复 1。AE 撤销后重新可新增 1。该样例验证时间映射和写入保护，未进行多曲人工真值评分。其他帧率、已有待渲染任务的保护与失败恢复目前为模拟测试。
