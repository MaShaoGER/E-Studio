const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {test} = require("node:test");

const source = readFileSync(join(__dirname, "markers.jsx"), "utf8");

class MarkerValue {
    constructor(comment) {
        this.comment = comment;
        this.parameters = {};
    }
    getParameters() {
        return this.parameters;
    }
    setParameters(parameters) {
        this.parameters = {...parameters};
    }
}

function fixture(frameDuration = 1 / 25) {
    const comp = {
        id: 1, frameDuration, duration: 1000 * frameDuration,
        workAreaStart: 100 * frameDuration, workAreaDuration: 100 * frameDuration,
        displayStartTime: -30, displayStartFrame: -750
    };
    const undo = [];
    const app = {
        beginUndoGroup(label) {
            undo.push(label);
        },
        endUndoGroup() {
            undo.push("end");
        }
    };
    const markers = {
        keys: [],
        get numKeys() {
            return this.keys.length;
        },
        addKey(time) {
            const existing = this.keys.findIndex((key) => key.time === time);
            if (existing >= 0) return existing + 1;
            const key = {time, value: new MarkerValue("")};
            this.keys.push(key);
            this.keys.sort((a, b) => a.time - b.time);
            return this.keys.indexOf(key) + 1;
        },
        setValueAtKey(index, value) {
            this.keys[index - 1].value = value;
        },
        keyTime(index) {
            return this.keys[index - 1].time;
        },
        keyValue(index) {
            return this.keys[index - 1].value;
        },
        removeKey(index) {
            this.keys.splice(index - 1, 1);
        }
    };
    const layer = {
        containingComp: comp, marker: markers, hasAudio: true, startTime: 50 * frameDuration,
        inPoint: 90 * frameDuration, outPoint: 201 * frameDuration, locked: false
    };
    const esMarkers = new Function("app", "MarkerValue", source + "\nreturn esMarkers;")(app, MarkerValue);
    return {
        comp, layer, markers, undo,
        run: (times, write = false) => esMarkers(comp, layer, times, write)
    };
}

for (const [fps, frameDuration] of [
    ["23.976", 1001 / 24000], ["25", 1 / 25], ["29.97", 1001 / 30000], ["30", 1 / 30], ["60", 1 / 60]
]) {
    test(`composition frame mapping at ${fps} fps`, () => {
        const {comp, layer, markers, undo, run} = fixture(frameDuration);
        layer.startTime *= -1;
        comp.dropFrame = fps === "29.97";
        const candidates = [0, 0.49, 5.5, 99.49, 99.51, 100].map((frame) => frame * frameDuration);
        const expected = {added: 3, duplicate: 1, conflict: 0, outside: 2};

        assert.deepEqual(run(candidates), expected);
        assert.equal(markers.numKeys, 0);
        assert.deepEqual(undo, []);
        comp.displayStartFrame *= -1;
        comp.displayStartTime *= -1;
        assert.deepEqual(run(candidates, true), expected);
        assert.deepEqual(markers.keys.map((key) => key.time), [100, 106, 199].map((frame) => frame * frameDuration));
        assert.deepEqual(undo, ["写入音频节奏标记", "end"]);
        assert.deepEqual(markers.keyValue(2).getParameters(), {
            source: "audio-spectrum",
            eventId: "frame:106",
            workAreaSeconds: String(5.5 * frameDuration),
            compositionSeconds: String(comp.workAreaStart + 5.5 * frameDuration)
        });
        assert.deepEqual(run(candidates, true), {added: 0, duplicate: 4, conflict: 0, outside: 2});
        assert.equal(undo.length, 2);
    });
}

test("layer in/out points and composition bounds apply before and after snapping", () => {
    const {comp, layer, markers, run} = fixture();
    const frame = comp.frameDuration;
    layer.inPoint = 102.2 * frame;
    layer.outPoint = 107 * frame;
    comp.duration = 106.6 * frame;
    const candidates = [-0.1, 2.1, 2.3, 2.51, 6.49, 6.55, 6.7, 7].map((value) => value * frame);
    assert.deepEqual(run(candidates, true), {added: 2, duplicate: 0, conflict: 0, outside: 6});
    assert.deepEqual(markers.keys.map((key) => key.time), [103 * frame, 106 * frame]);

    layer.inPoint = 0;
    comp.duration = 200 * frame;
    assert.deepEqual(run([6.51 * frame, 7 * frame]), {added: 0, duplicate: 0, conflict: 0, outside: 2});
});

test("hand-authored and subframe markers are preserved as conflicts", () => {
    const {comp, markers, run, undo} = fixture();
    const frame = comp.frameDuration;
    const manual = new MarkerValue("节奏命中");
    manual.setParameters({source: "another-script", eventId: "frame:101"});
    const subframe = new MarkerValue("字幕起点");
    markers.setValueAtKey(markers.addKey(101 * frame), manual);
    markers.setValueAtKey(markers.addKey(102.3 * frame), subframe);
    const candidates = [1, 2, 2.1, 3, 3.1].map((value) => value * frame);
    const expected = {added: 1, duplicate: 1, conflict: 3, outside: 0};
    assert.deepEqual(run(candidates), expected);
    assert.deepEqual(run(candidates, true), expected);
    assert.equal(undo.length, 2);
    assert.equal(markers.keyValue(1), manual);
    assert.equal(markers.keyValue(2), subframe);
    assert.equal(markers.keyTime(2), 102.3 * frame);
});

test("invalid input does not open an undo group or write a partial batch", () => {
    const {layer, markers, undo, run} = fixture();
    for (const invalid of [NaN, Infinity, "0.2", null, undefined]) {
        assert.throws(() => run([0, invalid], true), /第 2 个标记时间无效/);
    }
    layer.locked = true;
    assert.throws(() => run([0]), /解锁/);
    layer.locked = false;
    layer.hasAudio = false;
    assert.equal(run([0]).added, 1);
    assert.equal(markers.numKeys, 0);
    assert.deepEqual(undo, []);
});

for (const failure of ["offset", "collision", "lost-value", "exception"]) {
    test(`rolls back the batch when the host reports ${failure}`, () => {
        const {comp, markers, undo, run} = fixture();
        const frame = comp.frameDuration;
        const manual = new MarkerValue("保留");
        const manualTime = 103 * frame;
        markers.setValueAtKey(markers.addKey(manualTime), manual);
        const addKey = markers.addKey.bind(markers);
        const setValueAtKey = markers.setValueAtKey.bind(markers);
        const lastTime = 104 * frame;
        markers.addKey = (time) => {
            if (time !== lastTime) return addKey(time);
            if (failure === "offset") return addKey(time + frame / 4);
            if (failure === "collision") return addKey(manualTime);
            return addKey(time);
        };
        markers.setValueAtKey = (index, value) => {
            if (markers.keyTime(index) === lastTime) {
                if (failure === "lost-value") return;
                if (failure === "exception") throw new Error("test failure");
            }
            setValueAtKey(index, value);
        };
        assert.throws(() => run([0, 4 * frame], true), /已撤回本次新增标记/);
        assert.deepEqual(markers.keys, [{time: manualTime, value: manual}]);
        assert.deepEqual(undo, ["写入音频节奏标记", "end"]);
    });
}

test("capture origin survives work area changes and re-targeting", () => {
    const {comp,layer,markers}=fixture();
    comp.workAreaStart=13;
    layer.hasAudio=false;
    const apply=new Function("app","MarkerValue",source+"\nreturn esMarkers;")({beginUndoGroup(){},endUndoGroup(){}},MarkerValue);
    apply(comp,layer,[1],true,4,20);
    assert.equal(markers.keyTime(1),5);
});

test("supports custom marker comment including empty string", () => {
    const {comp,layer,markers}=fixture();
    const apply=new Function("app","MarkerValue",source+"\nreturn esMarkers;")({beginUndoGroup(){},endUndoGroup(){}},MarkerValue);
    apply(comp,layer,[4],true,0,10,null,"鼓点");
    assert.equal(markers.keyValue(1).comment,"鼓点");
    apply(comp,layer,[5],true,0,10,null,"");
    assert.equal(markers.keyValue(2).comment,"");
});
