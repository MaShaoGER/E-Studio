const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');

const script = fs.readFileSync(require.resolve('./audio.jsx'), 'utf8');
const target = '/tmp/工作区.wav';
const wav = 'RIFF' + '\0'.repeat(4) + 'WAVE' + '\0'.repeat(36);
const aiffTarget = target.replace(/\.wav$/, '.aif');
const aiff = 'FORM' + '\0'.repeat(4) + 'AIFF' + '\0'.repeat(42);
const aifc = 'FORM' + '\0'.repeat(4) + 'AIFC' + '\0'.repeat(42);
const RQItemStatus = Object.fromEntries([
    'QUEUED', 'UNQUEUED', 'DONE', 'RENDERING', 'WILL_CONTINUE', 'USER_STOPPED', 'ERR_STOPPED',
].map((status) => [status, status]));

function setup(options = {}) {
    const files = new Map(options.files);
    const directories = new Set(['/tmp']);
    const oldItems = [
        makeEntry(options.oldStatus || 'QUEUED'), makeEntry('UNQUEUED'), makeEntry('DONE'),
    ];
    oldItems[0].onStatusChanged = options.onStatusChanged;
    if (options.queuedFile) {
        oldItems[0].numOutputModules = 1;
        oldItems[0].outputModule = () => ({ file: new File(options.queuedFile) });
    }
    const entries = [...oldItems];
    let added = 0;
    let rendered = 0;

    function makeEntry(initialStatus) {
        return {
            status: initialStatus,
            get render() { return this.status === 'QUEUED'; },
            set render(value) {
                if (this.denyChanges) return;
                this.status = value ? 'QUEUED' : 'UNQUEUED';
            },
        };
    }

    class File {
        constructor(path) {
            this.absoluteURI = path;
            this.parent = new Folder(path.slice(0, path.lastIndexOf('/')));
            this.name = path.split('/').at(-1);
        }

        static decode = decodeURIComponent;
        get exists() { return files.has(this.absoluteURI); }
        get length() { return files.get(this.absoluteURI)?.length || 0; }
        open() { return this.exists; }
        read(length) { return files.get(this.absoluteURI).slice(0, length); }
        close() {}
        remove() { return files.delete(this.absoluteURI); }
    }

    class Folder {
        constructor(path) { this.path = path; }
        get exists() { return directories.has(this.path); }
    }

    class CompItem {
        workAreaStart = 2.5;
        workAreaDuration = 4;
        duration = 10;
        hasAudio = true;
    }

    const rq = {
        rendering: options.rendering || false,
        get numItems() { return entries.length; },
        item(index) { return entries[index - 1]; },
        items: {
            add() {
                added++;
                let settings = { Format: 'QuickTime' };
                let file = null;
                let action = 'SET_PROXY';
                let version = 0;
                let item = makeEntry('QUEUED');
                item.timeSpanStart = 0;
                item.timeSpanDuration = 10;
                if (options.preserveSpanEnd) {
                    let start = 0;
                    Object.defineProperty(item, 'timeSpanStart', {
                        get: () => start,
                        set(value) {
                            const end = start + item.timeSpanDuration;
                            if (value >= end) throw new Error('start beyond end');
                            item.timeSpanDuration = end - value;
                            start = value;
                        },
                    });
                }
                item.queueItemNotify = true;
                item.outputModule = () => {
                    const activeVersion = version;
                    return {
                        templates: Object.keys(options.templates || { 'Only sound': { Format: 'Waveform Audio' } }),
                        getSettings() {
                            assert.equal(activeVersion, version);
                            return settings;
                        },
                        applyTemplate(name) {
                            assert.equal(activeVersion, version);
                            settings = options.templates ? options.templates[name] : { Format: 'Waveform Audio' };
                            version++;
                        },
                        get file() { return file; },
                        set file(value) {
                            assert.equal(activeVersion, version);
                            file = options.assignedPath ? new File(options.assignedPath) : value;
                            version++;
                        },
                        get postRenderAction() { return action; },
                        set postRenderAction(value) { action = value; version++; },
                    };
                };
                item.remove = () => entries.splice(entries.indexOf(item), 1);
                entries.push(item);
                return item;
            },
        },
        render() {
            rendered++;
            assert.deepEqual(entries.filter((item) => item.render), [entries.at(-1)]);
            const item = entries.at(-1);
            const output = item.outputModule(1);
            assert.equal(item.timeSpanStart, comp.workAreaStart);
            assert.equal(item.timeSpanDuration, 4);
            assert.equal(item.queueItemNotify, false);
            assert.equal(output.file.absoluteURI, options.assignedPath || options.requestedPath || target);
            assert.equal(output.postRenderAction, 'NONE');
            files.set(options.outputPath || output.file.absoluteURI, options.outputData ?? wav);
            if (options.renderError) throw new Error(options.renderError);
            item.status = options.finalStatus || 'DONE';
        },
    };
    const context = vm.createContext({
        app: { project: { renderQueue: rq } }, File, Folder, CompItem, RQItemStatus,
        GetSettingsFormat: { STRING: 'string' }, PostRenderAction: { NONE: 'NONE' },
        LogType: { ERRORS_ONLY: 'ERRORS_ONLY' },
    });
    vm.runInContext(script, context);
    const comp = new CompItem();
    const file = new File(target);
    return {
        run: () => context.esRender(comp, file),
        assertQueue: () => {
            assert.deepEqual(entries, oldItems);
            assert.deepEqual(entries.map((item) => item.status), [options.oldStatus || 'QUEUED', 'UNQUEUED', 'DONE']);
        },
        files,
        comp,
        oldItems,
        get added() { return added; },
        get rendered() { return rendered; },
    };
}

test('renders only the work area and restores the queue', () => {
    const env = setup();
    assert.equal(env.run().absoluteURI, target);
    assert.equal(env.rendered, 1);
    env.assertQueue();
});

test('uses the localized output format and returns the actual file after AE adds an extension', () => {
    const env = setup({
        templates: { '仅音频': { 格式: 'QuickTime' }, '波形音频': { 格式: '波形音频', 音频输出: '开启' } },
        outputPath: target + '.wav',
    });
    assert.equal(env.run().absoluteURI, target + '.wav');
    env.assertQueue();
});

test('uses an AIFF template as a fallback and returns recognized AIFF and AIFC files', () => {
    for (const [outputPath, outputData] of [
        [aiffTarget, aiff],
        [aiffTarget + 'f', aifc],
        [aiffTarget + '.aiff', aiff],
    ]) {
        const env = setup({
            templates: { 'AIFF 48kHz': { Format: 'AIFF' } },
            requestedPath: aiffTarget,
            outputPath,
            outputData,
        });
        assert.equal(env.run().absoluteURI, outputPath);
        env.assertQueue();
    }
});

test('prefers WAV even when the AIFF template occurs first', () => {
    const env = setup({ templates: { AIFF: { Format: 'AIFF' }, WAV: { Format: 'WAV' } } });
    assert.equal(env.run().absoluteURI, target);
    env.assertQueue();
});

test('sets a late work area even if a start edit preserves the previous end', () => {
    const env = setup({ preserveSpanEnd: true });
    env.comp.workAreaStart = 5;
    assert.equal(env.run().absoluteURI, target);
    env.assertQueue();
});

test('refuses to run if the candidate path already exists', () => {
    const path = target.replace(/\.wav$/, '.wave');
    const env = setup({ files: [[path, 'user file']] });
    assert.throws(env.run, /输出路径已被占用/);
    assert.equal(env.files.get(path), 'user file');
    assert.equal(env.added, 0);
    env.assertQueue();
});

test('refuses to use a path reserved by an existing render task', () => {
    const env = setup({ queuedFile: target });
    assert.throws(env.run, /已被现有渲染任务使用/);
    assert.equal(env.added, 0);
    env.assertQueue();
});

test('audio-only MOV and disabled WAV output are rejected', () => {
    const env = setup({
        templates: { 'Audio Only': { Format: 'QuickTime' }, WAV: { Format: 'WAV', 'Audio Output': 'Off' } },
    });
    assert.throws(env.run, /没有可用的 WAV 或 AIFF 输出模块模板/);
    assert.equal(env.rendered, 0);
    env.assertQueue();
});

test('does not modify a busy or paused queue or a queued item with a status callback', () => {
    for (const options of [{ rendering: true }, { oldStatus: 'WILL_CONTINUE' }, { onStatusChanged: 'callback' }]) {
        const env = setup(options);
        assert.throws(env.run, /渲染|状态回调/);
        assert.equal(env.added, 0);
        env.assertQueue();
    }
});

test('refuses to render if an existing task cannot be deselected', () => {
    const env = setup();
    env.oldItems[0].denyChanges = true;
    assert.throws(env.run, /无法临时暂停现有 AE 渲染任务/);
    assert.equal(env.rendered, 0);
    env.assertQueue();
});

test('restores the queue and deletes partial files after cancellation, exception, or invalid output', () => {
    for (const [options, expected] of [
        [{ finalStatus: 'USER_STOPPED' }, /音频渲染已取消/],
        [{ renderError: 'disk error' }, /disk error/],
        [{ outputData: 'not a WAV file'.repeat(4) }, /没有生成可读的 WAV 文件/],
    ]) {
        const env = setup(options);
        assert.throws(env.run, expected);
        assert.equal(env.files.size, 0);
        env.assertQueue();
    }
});

test('rejects an invalid work area and AE path redirection before rendering', () => {
    const invalidArea = setup();
    invalidArea.comp.workAreaDuration = 10;
    assert.throws(invalidArea.run, /工作区时间范围无效/);
    assert.equal(invalidArea.added, 0);
    const redirected = setup({ assignedPath: '/tmp/other.wav' });
    assert.throws(redirected.run, /意外的音频输出路径/);
    assert.equal(redirected.rendered, 0);
    redirected.assertQueue();
});
