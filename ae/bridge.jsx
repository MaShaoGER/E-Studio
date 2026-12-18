(function () {
    // @AUDIO@
    // @MARKERS@
    var preview = null;
    function pack(fields) {
        var parts = [];
        for (var i=0; i<fields.length; i++) parts.push(encodeURIComponent(String(fields[i])));
        return parts.join("|");
    }
    function context() {
        var comp = app.project.activeItem;
        // A floating CEP panel can leave the Project panel active, with no active item.
        if (!(comp instanceof CompItem) && app.activeViewer && app.activeViewer.type === ViewerType.VIEWER_COMPOSITION) {
            app.activeViewer.setActive();
            comp = app.project.activeItem;
        }
        if (!(comp instanceof CompItem)) throw Error("请打开合成。");
        return comp;
    }
    function sourceInfo(comp) {
        var file = app.project.file;
        var signature = [comp.id, comp.workAreaStart, comp.workAreaDuration,
                         comp.frameDuration, comp.duration, comp.numLayers];
        for (var i=1; i<=comp.numLayers; i++) {
            var l = comp.layer(i);
            if (l.hasAudio) signature.push(l.id, l.source ? l.source.id : 0, l.startTime,
                l.inPoint, l.outPoint, l.stretch, l.solo, l.audioEnabled, l.timeRemapEnabled);
        }
        return [comp.name, "", comp.workAreaStart, comp.workAreaDuration, comp.frameRate,
                file ? file.fsName : "", comp.id, signature.join(":")];
    }
    function same(a,b) {
        return a.added===b.added && a.duplicate===b.duplicate && a.conflict===b.conflict && a.outside===b.outside;
    }
    $.global.eStudioAE = function (method, token, times, origin, length, comment) {
        try {
            var ctx, comp, layer, id, wav, stats;
            comp = context();
            if (method === "info") return pack(["ok"].concat(sourceInfo(comp)));
            if (method === "capture") {
                if (comp.workAreaDuration < 0.2 || comp.workAreaDuration > 180.001)
                    throw Error("请用 B / N 将工作区设在 0.2 到 180 秒之间。");
                preview = null;
                id = new Date().getTime() + "-" + Math.floor(Math.random()*1e9);
                wav = esRender(comp, new File(Folder.temp.fsName+"/EStudio-"+id+".wav"));
                // Rendering brings AE's queue to the front. Restore the composition timeline.
                comp.openInViewer();
                return pack(["ok", id, wav.fsName].concat(sourceInfo(comp)));
            }
            if (method !== "preview" && method !== "write") throw Error("未知操作。");
            if (comp.selectedLayers.length !== 1) throw Error("请只选一个要写入标记的图层。");
            layer = comp.selectedLayers[0];
            var frames = [];
            var label = typeof comment === "string" ? comment : "节奏命中";
            stats = esMarkers(comp, layer, times, false, origin, length, frames, label);
            var key = [token, comp.id, layer.id, comp.frameDuration, origin, length, label, times.join(","), frames.join(",")].join("|");
            if (method === "write") {
                if (!preview || preview.comp !== comp || preview.key !== key || !same(stats, preview.stats))
                    throw Error("目标层或待写帧已变化，请重新预检。");
                preview = null;
                stats = esMarkers(comp, layer, times, true, origin, length, null, label);
            } else {
                preview = {comp:comp, key:key, stats:stats};
            }
            return pack(["ok",stats.added,stats.duplicate,stats.conflict,stats.outside,
                         comp.name,layer.name,layer.index,comp.frameRate]);
        } catch (e) { return pack(["error",e.message || String(e)]); }
    };
}());
