// Renders the composition mix in its current work area. Returns the written File.
function esRender(comp, file) {
    function wavFormat(value) {
        return /^\s*(?:wav(?:e)?(?:\s*\(\.?wav\))?|waveform audio(?:\s*\(\.?wav\))?|波形音[频頻](?:\s*\([Ww][Aa][Vv]\))?)\s*$/i.test(String(value));
    }

    function audioFormat(output) {
        var settings = output.getSettings(GetSettingsFormat.STRING);
        var format = settings.Format || settings["格式"];
        var audio = settings["Audio Output"];
        if (typeof audio === "undefined") audio = settings["输出音频"];
        if (typeof audio === "undefined") audio = settings["音频输出"];
        if (/^\s*(?:off|false|关|关闭|禁用)\s*$/i.test(String(audio))) return "";
        if (wavFormat(format)) return "WAV";
        if (/^\s*(?:aiff(?:-c)?|audio interchange file format|音频交换文件格式)\s*$/i.test(String(format))) {
            return "AIFF";
        }
        return "";
    }

    function useAudioTemplate(item) {
        var output = item.outputModule(1);
        var currentFormat = audioFormat(output);
        if (currentFormat === "WAV") return currentFormat;

        var names = output.templates;
        var preferred = [];
        var other = [];
        var index;
        for (index = 0; index < names.length; index++) {
            // AE includes internal defaults prefixed with an underscore.
            if (names[index].charAt(0) === "_") continue;
            if (/wav|aiff|audio only|波形音[频頻]|仅音频|只含音频/i.test(names[index])) {
                preferred.push(names[index]);
            } else {
                other.push(names[index]);
            }
        }

        names = preferred.concat(other);
        var aiff = null;
        for (index = 0; index < names.length; index++) {
            try {
                item.outputModule(1).applyTemplate(names[index]);
                var format = audioFormat(item.outputModule(1));
                if (format === "WAV") return format;
                if (format === "AIFF" && !aiff) aiff = names[index];
            } catch (templateError) {
                // A preset can be present but unavailable on this installation.
            }
        }
        if (aiff) {
            item.outputModule(1).applyTemplate(aiff);
            return "AIFF";
        }
        if (audioFormat(item.outputModule(1)) === "AIFF") return "AIFF";
        throw new Error("没有可用的 WAV 或 AIFF 输出模块模板。请在 AE 的输出模块设置里选用其中一种格式，打开音频输出并保存为模板。");
    }

    function checkPaths(paths) {
        for (var index = 0; index < paths.length; index++) {
            var candidate = paths[index];
            if (candidate.exists || candidate.alias || new Folder(candidate.absoluteURI).exists) {
                throw new Error("音频输出路径已被占用，请换用新的文件名。");
            }
        }
    }

    function hasAudioHeader(candidate, format) {
        if (!candidate.exists || candidate.length < 44) return false;
        candidate.encoding = "BINARY";
        if (!candidate.open("r")) return false;
        try {
            var header = candidate.read(12);
            if (format === "AIFF") return /^FORM[\s\S]{4}AIF[FC]$/.test(header);
            return /^(RIFF|RF64|BW64)/.test(header) && header.substr(8, 4) === "WAVE";
        } finally {
            candidate.close();
        }
    }

    function setWorkArea(item, start, duration, compDuration, tolerance) {
        if (Math.abs(item.timeSpanStart - start) <= tolerance &&
                Math.abs(item.timeSpanDuration - duration) <= tolerance) return;
        item.timeSpanStart = 0;
        try {
            item.timeSpanDuration = duration;
            item.timeSpanStart = start;
        } catch (rangeError) {
            // A start edit can be constrained by the current end time.
            item.timeSpanDuration = compDuration;
            item.timeSpanStart = start;
        }
        item.timeSpanDuration = duration;
        if (Math.abs(item.timeSpanStart - start) > tolerance ||
                Math.abs(item.timeSpanDuration - duration) > tolerance) {
            throw new Error("AE 无法按当前工作区的时间范围渲染。");
        }
    }

    var rq = app.project && app.project.renderQueue;
    if (!rq || !(comp instanceof CompItem)) throw new Error("请先打开要分析的 AE 合成。");
    if (!(file instanceof File) || !/\.wav$/i.test(file.name) || /[\[\]]/.test(File.decode(file.name))) {
        throw new Error("请指定有效的 .wav 输出文件名。");
    }
    if (!file.parent.exists) throw new Error("WAV 输出文件夹不存在。");

    var start = comp.workAreaStart;
    var duration = comp.workAreaDuration;
    var tolerance = 0.00001;
    if (!isFinite(start) || !isFinite(duration) || start < 0 ||
            duration <= 0 || start + duration > comp.duration + tolerance) {
        throw new Error("合成的工作区时间范围无效。");
    }
    if (comp.hasAudio === false) throw new Error("这个合成没有音频。");
    if (rq.rendering || app.isWatchFolder) throw new Error("请先结束正在进行的 AE 渲染。");

    var target = file.absoluteURI;
    var stem = target.replace(/\.wav$/i, "");
    function outputPaths(primary, extensions) {
        var files = [new File(primary)];
        var known = {};
        known[primary] = true;
        for (var index = 0; index < extensions.length; index++) {
            var replaced = stem + extensions[index];
            var appended = primary + extensions[index];
            if (!known[replaced]) {
                files.push(new File(replaced));
                known[replaced] = true;
            }
            files.push(new File(appended));
            known[appended] = true;
        }
        return { files: files, known: known };
    }
    var wavPaths = outputPaths(target, [".wav", ".WAV", ".wave", ".WAVE"]);
    var aiffPaths = outputPaths(stem + ".aif", [".aif", ".aiff", ".AIF", ".AIFF"]);
    checkPaths(wavPaths.files);
    checkPaths(aiffPaths.files);

    var queued = [];
    for (var i = 1; i <= rq.numItems; i++) {
        var existing = rq.item(i);
        if (existing.status === RQItemStatus.RENDERING || existing.status === RQItemStatus.WILL_CONTINUE) {
            throw new Error("请先结束正在进行或暂停的 AE 渲染。");
        }
        if (existing.status === RQItemStatus.QUEUED) {
            if (existing.onStatusChanged) {
                throw new Error("现有渲染任务带有状态回调。请先完成该任务或取消它的渲染勾选。");
            }
            for (var moduleIndex = 1; moduleIndex <= existing.numOutputModules; moduleIndex++) {
                var existingFile = existing.outputModule(moduleIndex).file;
                if (existingFile && (wavPaths.known[existingFile.absoluteURI] ||
                        aiffPaths.known[existingFile.absoluteURI])) {
                    throw new Error("音频输出路径已被现有渲染任务使用，请换用新的文件名。");
                }
            }
            queued.push(existing);
        }
    }

    var item = null;
    var suspended = [];
    var renderStarted = false;
    var written = null;
    var paths = [];
    var failure = "";
    var cleanup = [];
    try {
        item = rq.items.add(comp);
        var format = useAudioTemplate(item);
        var selectedPaths = format === "AIFF" ? aiffPaths : wavPaths;
        paths = selectedPaths.files;
        item.skipFrames = 0;
        item.logType = LogType.ERRORS_ONLY;
        if (typeof item.queueItemNotify === "boolean") item.queueItemNotify = false;
        setWorkArea(item, start, duration, comp.duration, tolerance);
        var output = item.outputModule(1);
        output.postRenderAction = PostRenderAction.NONE;
        item.outputModule(1).file = paths[0];
        var assigned = item.outputModule(1).file;
        if (!assigned || !selectedPaths.known[assigned.absoluteURI]) {
            throw new Error("AE 返回了意外的音频输出路径。");
        }
        item.render = true;
        if (item.status !== RQItemStatus.QUEUED) throw new Error("AE 无法将工作区加入渲染队列。");

        for (i = 0; i < queued.length; i++) {
            suspended.push(queued[i]);
            queued[i].render = false;
            if (queued[i].render || queued[i].status !== RQItemStatus.UNQUEUED) {
                throw new Error("无法临时暂停现有 AE 渲染任务。");
            }
        }
        checkPaths(paths);
        renderStarted = true;
        rq.render();
        if (item.status === RQItemStatus.USER_STOPPED) throw new Error("音频渲染已取消。");
        if (item.status !== RQItemStatus.DONE) throw new Error("AE 未能完成音频渲染。");

        for (i = 0; i < paths.length; i++) {
            if (hasAudioHeader(paths[i], format)) {
                written = paths[i];
                break;
            }
        }
        if (!written) throw new Error("AE 没有生成可读的 " + format + " 文件。");
    } catch (renderError) {
        failure = "工作区取音失败。 " + (renderError.message || String(renderError));
    } finally {
        if (item) {
            try {
                item.remove();
            } catch (removeError) {
                cleanup.push("临时渲染任务仍在队列中");
            }
        }
        for (i = suspended.length - 1; i >= 0; i--) {
            try {
                suspended[i].render = true;
                if (suspended[i].status !== RQItemStatus.QUEUED) {
                    cleanup.push("未恢复一项原有渲染任务");
                }
            } catch (restoreError) {
                cleanup.push("未恢复一项原有渲染任务");
            }
        }
        if (renderStarted && (failure || cleanup.length)) {
            for (i = 0; i < paths.length; i++) {
                try {
                    if (paths[i].exists && !paths[i].remove()) cleanup.push("未能删除临时音频文件");
                } catch (fileError) {
                    cleanup.push("未能删除临时音频文件");
                }
            }
        }
    }
    if (cleanup.length) {
        throw new Error((failure || "工作区取音结束。") + " 请检查：" + cleanup.join("、") + "。");
    }
    if (failure) throw new Error(failure);
    return written;
}
