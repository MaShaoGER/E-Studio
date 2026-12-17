// Keep the capture binding inside the host. The panel sends only a nonce and seconds.
(function () {
    // @AUDIO@
    // @MARKERS@
    var take = null;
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
        if (!(comp instanceof CompItem)) throw Error("请打开合成，选中一个音频层。");
        var selected = comp.selectedLayers;
        if (selected.length !== 1 || !selected[0].hasAudio) throw Error("请只选一个带音频的图层作为标记目标。");
        var layer = selected[0];
        if (layer.locked) throw Error("请先解锁目标图层。");
        if (comp.workAreaDuration < 0.2 || comp.workAreaDuration > 180.001)
            throw Error("请用 B / N 将工作区设在 0.2 到 180 秒之间。");
        var signature = [comp.id, layer.id, comp.workAreaStart, comp.workAreaDuration,
                         comp.frameDuration, comp.duration, comp.numLayers];
        for (var i=1; i<=comp.numLayers; i++) {
            var l = comp.layer(i);
            if (l.hasAudio) signature.push(l.id, l.source ? l.source.id : 0, l.startTime,
                l.inPoint, l.outPoint, l.stretch, l.solo, l.audioEnabled, l.timeRemapEnabled);
        }
        return {comp:comp, layer:layer, signature:signature.join(":")};
    }
    function check(token) {
        var ctx = context();
        if (!take || take.token !== token || take.comp !== ctx.comp || ctx.signature !== take.signature)
            throw Error("合成、工作区或目标层已变化，请重新读取。");
        return ctx;
    }
    function same(a,b) {
        return a.added===b.added && a.duplicate===b.duplicate && a.conflict===b.conflict && a.outside===b.outside;
    }
    $.global.eStudioAE = function (method, token, times) {
        try {
            var ctx, comp, layer, id, wav, stats;
            if (method === "capture") {
                ctx = context(); comp = ctx.comp; layer = ctx.layer;
                id = new Date().getTime() + "-" + Math.floor(Math.random()*1e9);
                wav = esRender(comp, new File(Folder.temp.fsName+"/EStudio-"+id+".wav"));
                // Rendering brings AE's queue to the front. Restore the composition timeline.
                comp.openInViewer();
                take = ctx; take.token = id;
                return pack(["ok",id,wav.fsName,comp.name,layer.name,comp.workAreaStart,
                             comp.workAreaDuration,comp.frameRate]);
            }
            ctx = check(token);
            if (method !== "preview" && method !== "write") throw Error("未知操作。");
            stats = esMarkers(ctx.comp,ctx.layer,times,false);
            if (method === "write") {
                if (!take.plan || take.plan.times !== times.join(",") || !same(stats,take.plan.stats))
                    throw Error("卡点或已有标记已变化，请重新预检。");
                take.plan = null;
                stats = esMarkers(ctx.comp,ctx.layer,times,true);
            } else {
                take.plan = {times:times.join(","),stats:stats};
            }
            return pack(["ok",stats.added,stats.duplicate,stats.conflict,stats.outside]);
        } catch (e) { return pack(["error",e.message || String(e)]); }
    };
}());
