function esMarkers(comp, layer, times, write, origin, length, plan, comment) {
    function isTime(value) {
        return typeof value === "number" && isFinite(value);
    }

    if (!comp || !layer || !layer.containingComp ||
        layer.containingComp.id !== comp.id) {
        throw new Error("请选择当前合成中的图层。");
    }
    if (layer.locked) {
        throw new Error("请先解锁图层。");
    }
    if (!(times instanceof Array) || typeof write !== "boolean") {
        throw new Error("标记请求无效。");
    }
    var markers = layer.marker;
    if (!markers) {
        throw new Error("无法访问图层的标记。");
    }

    var frameDuration = comp.frameDuration;
    var workStart = origin === undefined ? comp.workAreaStart : origin;
    var workDuration = length === undefined ? comp.workAreaDuration : length;
    if (!isTime(frameDuration) || frameDuration <= 0 ||
        !isTime(workStart) || !isTime(workDuration) || workDuration <= 0 ||
        !isTime(comp.duration) || comp.duration <= 0 ||
        !isTime(layer.inPoint) || !isTime(layer.outPoint) || layer.outPoint <= layer.inPoint) {
        throw new Error("合成或图层的时间范围无效。");
    }

    var markerSource = "audio-spectrum";
    var rangeStart = Math.max(0, layer.inPoint, origin === undefined ? workStart : 0);
    var rangeEnd = Math.min(comp.duration, layer.outPoint, length === undefined ? workStart + workDuration : comp.duration);
    var boundaryTolerance = 1e-9;
    var readbackTolerance = frameDuration * 0.0001;

    function withinRange(time) {
        return time >= rangeStart - boundaryTolerance && time < rangeEnd - boundaryTolerance;
    }

    function isPluginMarker(value, eventId) {
        var parameters = value.getParameters();
        return parameters && parameters.source === markerSource && parameters.eventId === eventId;
    }

    var result = {added: 0, duplicate: 0, conflict: 0, outside: 0};
    var occupied = {};
    var originalTimes = {};
    var pending = [];
    var i, frame, time, eventId, type;
    var initialCount = markers.numKeys;
    for (i = 1; i <= initialCount; i++) {
        time = markers.keyTime(i);
        originalTimes["t" + time] = true;
        frame = Math.round(time / frameDuration);
        eventId = "frame:" + frame;
        type = Math.abs(time - frame * frameDuration) <= readbackTolerance &&
            isPluginMarker(markers.keyValue(i), eventId) ? "duplicate" : "conflict";
        if (occupied[eventId] !== "conflict") {
            occupied[eventId] = type;
        }
    }

    // Marker APIs take composition seconds from zero. Display timecode and layer start do not offset them.
    for (i = 0; i < times.length; i++) {
        var localTime = times[i];
        if (!isTime(localTime)) {
            throw new Error("第 " + (i + 1) + " 个标记时间无效。");
        }
        var compositionTime = workStart + localTime;
        frame = Math.round(compositionTime / frameDuration + 1e-9);
        time = frame * frameDuration;
        if (localTime < 0 || localTime >= workDuration ||
            !withinRange(compositionTime) || !withinRange(time)) {
            result.outside++;
            continue;
        }
        eventId = "frame:" + frame;
        type = occupied[eventId];
        if (type) {
            result[type]++;
            continue;
        }
        occupied[eventId] = "duplicate";
        result.added++;
        pending.push({time: time, eventId: eventId, localTime: localTime, compositionTime: compositionTime});
    }

    if (plan) for (i = 0; i < pending.length; i++) plan.push(pending[i].eventId);
    if (!write || !pending.length) {
        return result;
    }

    var markerComment = typeof comment === "string" ? comment : "节奏命中";
    app.beginUndoGroup("写入音频节奏标记");
    try {
        for (i = 0; i < pending.length; i++) {
            var entry = pending[i];
            var value = new MarkerValue(markerComment);
            value.setParameters({
                source: markerSource,
                eventId: entry.eventId,
                workAreaSeconds: String(entry.localTime),
                compositionSeconds: String(entry.compositionTime)
            });
            // Check addKey created a new key before assigning a value so an existing marker cannot be replaced.
            var index = markers.addKey(entry.time);
            if (markers.numKeys !== initialCount + i + 1 ||
                Math.abs(markers.keyTime(index) - entry.time) > readbackTolerance) {
                throw new Error("AE 未在预期帧新增标记。");
            }
            markers.setValueAtKey(index, value);
            if (Math.abs(markers.keyTime(index) - entry.time) > readbackTolerance ||
                !isPluginMarker(markers.keyValue(index), entry.eventId)) {
                throw new Error("写入后的标记回读结果不一致。");
            }
        }
    } catch (error) {
        try {
            for (i = markers.numKeys; i >= 1; i--) {
                if (!originalTimes["t" + markers.keyTime(i)]) {
                    markers.removeKey(i);
                }
            }
        } catch (rollbackError) {
            throw new Error("写入失败，且无法移除本次新增标记。请在 AE 中撤销本次操作。");
        }
        throw new Error("写入失败，已撤回本次新增标记。" + String(error.message || error));
    } finally {
        app.endUndoGroup();
    }
    return result;
}
