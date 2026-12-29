// ห้ามโหลดข้อสอบทั้งฐานซ้ำเมื่อเครื่องมีข้อมูลอยู่แล้ว — รันโค้ด sync จริงกับ GAS/Supabase จำลอง
//   NODE_PATH=/tmp/t/node_modules node tools/egress-test.cjs
const { JSDOM } = require('jsdom'), fs = require('fs'), path = require('path'), assert = require('assert');
const js = f => fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8').replace(/\r\n/g, '\n');
const fn = (f, n) => { const s = js(f), m = new RegExp('^(?:async )?function ' + n + '\\(', 'm').exec(s); assert(m, f + ' ' + n); const t = s.slice(m.index), end = /\n {8}\S/.test(t.slice(0, t.indexOf('\n', t.indexOf('\n') + 1) + 1)) ? '\n    }\n' : '\n}\n'; return t.slice(0, t.indexOf(end) + end.length); };
const q = (id, more) => ({ questionId: id, problem: 'p', category: ['c1'], updatedAt: '2026-12-01T00:00:00Z', ...more });
const changed = (id, more) => q(id, { updatedAt: '2026-12-02T00:00:00Z', ...more });
const BASE = { global_admin_ver: 'v1', global_admin_sync_ts: 1, global_questions_ts: '2026-12-01T00:00:00Z' };

function open({ cache = BASE, questions = [q('q1'), q('q2')], auth = true } = {}) {
    const w = new JSDOM('<body><div id="report-card" style="display:none"></div><button id="b"></button><div id="log-load-more"></div></body>', { runScripts: 'outside-only', url: 'https://x.test/' }).window;
    w.eval(fs.readFileSync(require.resolve('jquery/dist/jquery.min.js'), 'utf8'));
    w.console.log = w.console.warn = w.console.error = () => {};
    w.store = new Map(Object.entries(cache)); w.full = 0; w.paints = 0; w.toasts = []; w.sent = [];
    w.getCacheDB = async k => w.store.get(k); w.setCacheDB = async (k, v) => { w.store.set(k, v); };
    w.Swal = { fire: async () => ({}) }; w.bgToast = { fire: t => w.toasts.push(t) };
    w.gas = { v: 'v1', report: [], structure: [{ SubjectID: 'S' }], category: [{ CategoryID: 'c1' }], votes: [], announcements: [] };
    w.rows = []; w.now = '2026-12-02T00:00:00Z'; w.write = async () => ({ result: 'success' });
    w.sendWithRetry = async p => {
        w.sent.push(p);
        if (p.action === 'getAdminSync') return p.clientVer === w.gas.v ? { status: 'NOT_MODIFIED', serverTime: 2 } : { result: 'success', serverTime: 2, ...structuredClone(w.gas) };
        if (p.action === 'getLogsPage') return w.logs;
        return w.write(p);
    };
    w.fetchSupabaseQuestionsDelta = async since => ({ rows: structuredClone(w.rows.filter(r => Date.parse(r.updatedAt) > Date.parse(since))), dataVersion: { questions: w.now } });
    w.eval('var USE_SUPABASE_QUESTIONS=true, SUPABASE_CURSOR_SAFETY_MS=60000, LOG_PAGE_SIZE=300, isFetching=false, isAdmin=' + auth + ', sessionToken="' + (auth ? 'T' : '') + '", currentUser={username:"n",role:"DEVELOPER"}, initialSyncReady=Promise.resolve(), globalData={questions:' + JSON.stringify(questions) + ',report:[],structure:[],category:[{CategoryID:"c1"}],votes:[],logs:[],admins:[],announcements:[]};'
        + 'function beginFetchLock(){isFetching=true} function fetchData(...a){full++;force=a[0];quiet=a[1]} function finalizeDataLoading(){paints++} function refreshTables(){} function updateDashboard(){} function initLogsTable(){paints++} function scheduleSync(){} async function setQuestionsStale(){} async function questionsLoaded(){} function isSessionExpired(r){return /expired/.test(r.message)}');
    w.eval('var deletedOnServer = new Set()');
    for (const n of ['hasAdminAuth', 'keepDevSlice', 'mergeQuestionDeltaFromSupabase', 'syncData', 'syncOrLoad', 'fetchDeveloperSlice']) w.eval(fn('app.js', n));
    const api = js('api.js'), at = api.indexOf('const LOCAL_CHANGES'); w.eval('var' + api.slice(at + 5, api.indexOf('\n};', at) + 3));
    w.eval(fn('api.js', 'sbCursorFrom') + fn('api.js', 'removeLocalRow') + fn('api.js', 'sendAdminAction') + fn('tables.js', 'refreshLogs'));
    w.ids = () => w.eval('globalData').questions.map(x => x.questionId).join();
    return w;
}
// IndexedDB จริงเขียนทีละรายการตามลำดับ และเขียนข้อสอบทั้งฐานใช้เวลาเป็นวินาที
const slowCache = w => { let queue = Promise.resolve(); const put = w.setCacheDB; w.setCacheDB = (k, v) => { const copy = structuredClone(v); return queue = queue.then(tick).then(() => put(k, copy)); }; };
const tick = () => new Promise(r => setTimeout(r, 20));

(async () => {
    // เครื่องมีข้อมูลครบ: ไม่โหลดเต็ม แต่ได้ข้อที่แก้/เพิ่ม/ลบ
    let w = open(); w.gas.v = 'v2'; w.rows = [changed('q1', { problem: 'new' }), changed('q2', { deletedAt: 'x' }), changed('q3')];
    await w.syncOrLoad();
    assert.strictEqual(w.full, 0); assert.strictEqual(w.ids(), 'q1,q3'); assert.strictEqual(w.eval('globalData').questions[0].problem, 'new');
    assert.strictEqual(w.store.get('global_admin_ver'), 'v2');

    // ขาดอย่างใดอย่างหนึ่ง หรือยังไม่ล็อกอิน: ต้องโหลดเต็ม (fetchData เปิดกล่องล็อกอินให้เอง)
    for (const k of Object.keys(BASE)) { const c = { ...BASE }; delete c[k]; w = open({ cache: c }); await w.syncOrLoad(); assert.strictEqual(w.full, 1, k); assert(!w.quiet, 'ต้องไม่ใช่โหมด auto-poll ' + k); }
    w = open({ questions: [] }); await w.syncOrLoad(true); assert.strictEqual(w.full, 1); assert.strictEqual(w.force, true);
    w = open({ auth: false }); await w.syncOrLoad(); assert.strictEqual(w.full, 1); assert.strictEqual(w.sent.length, 0);

    // บันทึกไม่สำเร็จ (ปฏิเสธ / เน็ตหลุด): แถวที่หายไปกลับมา หมวดได้ชุดจริงจาก GAS ไม่โหลดเต็ม
    for (const write of [async () => ({ result: 'error', message: 'no' }), async () => { throw new Error('network'); }]) {
        w = open(); w.write = write; w.eval('globalData').category = [{ CategoryID: 'เพี้ยน' }];
        await assert.rejects(w.sendAdminAction('deleteQuestion', { id: 'q1' })); await tick();
        assert.strictEqual(w.full, 0); assert.strictEqual(w.ids(), 'q1,q2'); assert.strictEqual(w.eval('globalData').category[0].CategoryID, 'c1');
        assert.strictEqual(w.store.get('global_admin_ver'), 'v1');
    }
    // เน็ตหลุดแต่เซิร์ฟเวอร์ลบไปแล้วจริง: ต้องจบที่ข้อนั้นหายไป
    w = open(); w.gas.v = 'v2'; w.rows = [changed('q1', { deletedAt: 'x' })]; w.write = async () => { throw new Error('network'); };
    await assert.rejects(w.sendAdminAction('deleteQuestion', { id: 'q1' })); await tick(); assert.strictEqual(w.ids(), 'q2');

    // เซิร์ฟเวอร์ลบแล้ว poll รับผลลบไปก่อนและ cursor เลยไปแล้ว จากนั้นคำตอบค่อยหาย: ข้อนั้นต้องไม่กลับมา
    w = open(); w.write = async () => {
        w.gas.v = 'v2'; w.now = '2026-12-02T00:05:00Z';
        w.rows = [changed('q1', { deletedAt: 'x' }), changed('q3', { updatedAt: w.now })];
        await w.syncData(false); throw new Error('network');
    };
    await assert.rejects(w.sendAdminAction('deleteQuestion', { id: 'q1' })); await tick(); assert.strictEqual(w.ids(), 'q2,q3');

    // คำตอบหายระหว่างที่ sync ซึ่งเห็นผลลบแล้วยังเขียน cache ไม่เสร็จ และกล่องแจ้งเตือนไม่ถูกปิด
    w = open(); slowCache(w); w.Swal.fire = () => new Promise(() => {});
    w.write = async () => {
        w.gas.v = 'v2'; w.now = '2026-12-02T00:05:00Z';
        w.rows = [changed('q1', { deletedAt: 'x' }), changed('q3', { updatedAt: w.now })];
        w.syncData(false); await new Promise(r => setTimeout(r, 5)); throw new Error('network');
    };
    await assert.rejects(w.sendAdminAction('deleteQuestion', { id: 'q1' }, true, true)); await new Promise(r => setTimeout(r, 300));
    assert.strictEqual(w.ids(), 'q2,q3'); assert.strictEqual(w.store.get('global_admin_data').questions.length, 2);

    // ลบแล้วกู้คืนบนเซิร์ฟเวอร์ จากนั้นลบอีกแต่ถูกปฏิเสธ: ข้อนั้นต้องยังอยู่
    w = open(); w.gas.v = 'v2'; w.rows = [changed('q1', { deletedAt: 'x' })]; await w.syncData(false); assert.strictEqual(w.ids(), 'q2');
    w.gas.v = 'v3'; w.rows = [changed('q1')]; await w.syncData(false); assert.strictEqual(w.ids(), 'q2,q1');
    w.rows = []; w.write = async () => ({ result: 'error', message: 'no' });
    await assert.rejects(w.sendAdminAction('deleteQuestion', { id: 'q1' })); await tick(); assert.strictEqual(w.ids(), 'q2,q1');

    // เซิร์ฟเวอร์ปฏิเสธการลบระหว่างที่ sync กำลังเขียน cache: ข้อนั้นต้องกลับมา ทั้งบนจอและใน cache
    w = open(); w.gas.v = 'v2'; w.rows = [changed('q3')];
    slowCache(w); w.Swal.fire = () => new Promise(r => setTimeout(r, 200));
    w.write = async () => { w.syncData(false); await new Promise(r => setTimeout(r, 5)); return { result: 'error', message: 'no' }; };
    await assert.rejects(w.sendAdminAction('deleteQuestion', { id: 'q1' }, true, true)); await new Promise(r => setTimeout(r, 500));
    assert.strictEqual(w.ids(), 'q1,q2,q3'); assert.strictEqual(w.store.get('global_admin_data').questions.length, 3);

    // ปุ่ม Refresh หน้า Logs: ขอแค่ log
    w = open(); const b = w.document.getElementById('b'); w.logs = { result: 'success', logs: [{ User: 'a' }] };
    await w.refreshLogs(b); assert.deepStrictEqual(w.sent.map(p => p.action), ['getLogsPage']); assert.strictEqual(w.full, 0); assert.strictEqual(w.eval('globalData').logs.length, 1);
    w.logs = { result: 'error' }; await w.refreshLogs(b); assert.strictEqual(w.toasts.length, 1); assert.strictEqual(b.disabled, false); assert.strictEqual(w.eval('globalData').logs.length, 1);

    // ห้ามมีใครเรียก fetchData ตรงๆ นอก app.js
    for (const f of fs.readdirSync(path.join(__dirname, '..', 'js'))) if (f !== 'app.js') assert(!/^(?!\s*\/\/).*\bfetchData\(/m.test(js(f)), f);
    assert(!/\bfetchData\(/.test(fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8')));
    console.log('egress-test: ok');
})().catch(e => { console.error(e); process.exit(1); });
