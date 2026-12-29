// ทดสอบโค้ดหน้าเว็บจริงใน jsdom + jQuery (เครือข่าย/Swal จำลอง)
//   npm install --no-save --prefix /tmp/t jsdom@26.1.0 jquery@3.7.1 && NODE_PATH=/tmp/t/node_modules node tools/page-test.cjs
const { JSDOM } = require('jsdom'), fs = require('fs'), path = require('path'), assert = require('assert');
const js = f => fs.readFileSync(path.join(__dirname, '..', 'js', f), 'utf8').replace(/\r\n/g, '\n');
const w = new JSDOM('<body><div id="vote-rows-container"></div><div id="suggested-category-container"></div><div id="dynamic-choices-container"></div><div id="cardsBody"></div><div id="previewText"></div><div id="vote-category-modal" style="display:block"></div></body>', { runScripts: 'outside-only', url: 'https://x.test/' }).window;
w.eval(fs.readFileSync(require.resolve('jquery/dist/jquery.min.js'), 'utf8'));
w.eval(js('purify.min.js')); w.eval(js('safe-html.js'));
const swal = []; w.Swal = { fire: (...a) => { swal.push(a); return Promise.resolve({}); }, showLoading() {} };
const fn = (f, n) => { const s = js(f), m = new RegExp('^(?:async )?function ' + n + '\\(', 'm').exec(s); assert(m, f + ' ' + n); const e = /\n(?: {4})?}\n/.exec(s.slice(m.index)); return s.slice(m.index, m.index + e.index + e[0].length); };
const live = el => [...el.querySelectorAll('*')].some(x => [...x.attributes].some(a => /^on/i.test(a.name) && /alert\(1\)/.test(a.value)));
const evil = '<img src=x onerror=alert(1)>', $ = id => w.document.getElementById(id), tick = () => new Promise(r => setTimeout(r, 20));

(async () => {
    w.eval('var APPSCRIPT_URL="https://gas.test", globalData={category:[{SubjectRef:"S",AccordionGroup:' + JSON.stringify(evil) + ',CategoryID:"c1",CategoryName:' + JSON.stringify(evil) + '}],structure:[{SubjectID:"S",SubjectName:' + JSON.stringify(evil) + '}],questions:[]}, current_question={questionId:"q1",problem:"p",category:[]};');
    w.eval(js('vote.js'));

    // โหวตที่เซิร์ฟเวอร์ปฏิเสธ / ตอบไม่ใช่ JSON ต้องขึ้น error และไม่ปิดกล่อง
    w.fetchGAS = async () => ({ votes: [{ categoryId: 'c1', count: evil }] });
    for (const [body, ok] of [['{"result":"error","message":"' + 'ไม่พบหัวข้อ' + '"}', false], ['<html>', false], ['{"result":"success"}', true]]) {
        swal.length = 0; $('vote-category-modal').style.display = 'block';
        w.fetch = async () => ({ ok: true, json: async () => JSON.parse(body), text: async () => body });
        await w.eval('submitVoteData(["c1"])'); await tick();
        assert.strictEqual(swal.length, 1); assert.strictEqual(swal[0][0] === 'Success', ok, body);
        assert.strictEqual($('vote-category-modal').style.display, ok ? 'none' : 'block');
    }
    // จำนวนโหวตและชื่อหมวดเป็นข้อความ
    assert($('suggested-category-container').querySelector('.vote-count-badge')); assert(!live($('suggested-category-container')));
    w.eval('addVoteRow()'); const row = w.$('#vote-rows-container');
    row.find('.subject-select').val('S').trigger('change'); row.find('.group-select').val(evil).trigger('change');
    assert.strictEqual(row.find('.category-select option').last().text(), evil); assert(!live(row[0]));

    // คำตอบที่คนรายงานเสนอมา
    w.eval('var choiceImagesData={}; function isMediaMatch(){return false} function addChoiceRow(){}\n' + fn('question.js', 'renderChoicesUI'));
    w.renderChoicesUI('a///b', 'a', evil); assert($('dynamic-choices-container').querySelector('.alert')); assert(!live($('dynamic-choices-container')));

    // ผล AI ทุกเส้นทางถูกกรอง (JSON ครบ, JSON ถูกตัด)
    w.eval(js('converter-core.js'));
    const q = { problem: evil, choices: evil + '///b', answer: evil, category: ['S_51MCQ1'] };
    for (const raw of [JSON.stringify({ questions: [q] }), JSON.stringify([q]), '{"questions":[' + JSON.stringify(q) + ',{"pro']) {
        assert(!/onerror/.test(JSON.stringify(w.parseGeminiResponse(raw).questions)), raw);
        assert.strictEqual(w.parseGeminiResponse(raw).questions[0].choices, w.parseGeminiResponse(raw).questions[0].answer + '///b');
    }
    // การ์ดพรีวิวกรองเองด้วย (แถวจาก checkpoint / แก้ช่องด้วยมือ)
    w.renderAllMath = () => {};
    w.eval('var converterStorage={current:"ques",struct:[],category:[],ques:[]},_filterRequireImg=false,_convCardSearch=[],convDuplicateFlags=new Map(),imgAssignments=new Map(),convCatSuggestions=new Map(),convSkippedRows=new Set(); function evaluateRowStatusInBatch(){return "NEW"} function applyConverterFilters(){}\n' + fn('converter-edit.js', '_convEsc') + fn('converter.js', 'renderPreview'));
    for (const [sheet, r] of [['ques', ['id', evil, '', evil + '///b', evil, evil, JSON.stringify([evil])]], ['struct', [evil, evil, evil, evil]], ['category', [evil, evil, evil, evil]]]) {
        w.eval('converterStorage').current = sheet; w.eval('converterStorage')[sheet] = [r];
        w.renderPreview(); assert.strictEqual(w.document.querySelectorAll('.conv-card').length, 1, sheet); assert(!live($('cardsBody')), sheet);
    }
    // รายงาน + โน้ตแอดมินต้องไม่ถูกขอด้วย anon key (มาทาง getAdminSync ที่ต้องมี session เท่านั้น)
    const asked = []; w.sbFetchPaged = async p => { asked.push(p.split('?')[0]); return [p.split('?')[0]]; };
    w.eval(fn('api.js', 'fetchSupabaseAdminSlices')); const slices = await w.fetchSupabaseAdminSlices();
    assert(!asked.includes('v_reports')); assert(!('report' in slices)); assert.strictEqual(slices.votes[0], 'v_votes');

    // login หมดอายุ: ทิ้งเฉพาะ token ที่ตาย, แถบขึ้น, forbidden และคำตอบเก่าไม่นับ
    w.document.body.insertAdjacentHTML('beforeend', '<div id="session-expired-bar" hidden></div>');
    const bar = $('session-expired-bar'), KEY = 'mdkku_session_token';
    w.eval('var sessionToken="", SHARED_TOKEN_KEY="' + KEY + '", isAdmin=true, currentUser={username:"n",role:"Admin"};' + fn('api.js', 'isSessionExpired') + fn('api.js', 'noteSessionExpired') + fn('ui.js', 'confirmAdmin'));
    const note = (message, used, result = 'error') => { w.sessionToken = 'T1'; w.localStorage.setItem(KEY, 'T1'); bar.hidden = true; const r = { result, message }; assert.strictEqual(w.noteSessionExpired(r, used), r); return !bar.hidden; };
    for (const m of ['session_expired', 'token_expired', 'Session หมดอายุ กรุณาล็อกอินใหม่', 'Session หมดอายุ หรือไม่ได้รับอนุญาตให้เข้าถึง']) {
        assert(note(m, 'T1'), m); assert.strictEqual(w.sessionToken, ''); assert.strictEqual(w.localStorage.getItem(KEY), null);
        swal.length = 0; assert.strictEqual(w.confirmAdmin(), false); assert.strictEqual(swal.length, 1);
    }
    for (const [m, used, res] of [['forbidden', 'T1'], ['session_expired', 'OLD'], ['session_expired', undefined], ['session_expired', 'T1', 'success']]) {
        assert(!note(m, used, res), m + used); assert.strictEqual(w.sessionToken, 'T1'); assert.strictEqual(w.localStorage.getItem(KEY), 'T1'); assert.strictEqual(w.confirmAdmin(), true);
    }
    // ทุก fetch ที่แนบ sessionToken เองต้องผ่าน noteSessionExpired
    for (const f of fs.readdirSync(path.join(__dirname, '..', 'js'))) {
        const s = js(f); if (/fetch\(APPSCRIPT_URL/.test(s) && /sessionToken:/.test(s)) assert(/noteSessionExpired\(/.test(s), f);
    }
    // วิชาของหมวด: ตัวพิมพ์/ช่องว่างไม่มีผล, id ซ้ำใช้ตัวแรก, เห็นการแทนที่ / เพิ่ม / แก้ในที่เดิม
    const app = js('app.js'); w.eval(app.slice(app.indexOf('let _categoryById'), app.indexOf('function getSubjectFromCategory(')).replace(/^let /, 'var ') + fn('app.js', 'getSubjectFromCategory'));
    const subj = w.getSubjectFromCategory, cats = (...c) => c.map(([CategoryID, SubjectRef]) => ({ CategoryID, SubjectRef }));
    w.globalData.category = cats(['A_1', 'A'], ['a_1 ', 'X'], ['B_1', 'B']);
    assert.deepStrictEqual([subj(' a_1'), subj(['B_1', 'A_1']), subj('none'), subj([]), subj('')], ['A', 'B', '-', '-', '-']);
    w.globalData.category[2].SubjectRef = 'B2'; assert.strictEqual(subj('B_1'), 'B2');
    w.globalData.category.push(...cats(['C_1', 'C'])); assert.strictEqual(subj('C_1'), 'C');
    w.globalData.category = cats(['A_1', 'NEW'], ['Q', 'Q'], ['R', 'R'], ['S', 'S']); assert.strictEqual(subj('A_1'), 'NEW'); assert.strictEqual(subj('C_1'), '-');
    w.globalData.category = []; assert.strictEqual(subj('A_1'), '-');

    // เปิดเว็บที่หน้าแอดมิน: รอผล login เดิมก่อน ไม่เด้งกล่องล็อกอินใส่คนที่ล็อกอินอยู่
    w.document.body.insertAdjacentHTML('beforeend', '<div id="sec-dashboard" class="content-section"></div><div id="sec-structure" class="content-section hidden"></div><div id="sec-public-search" class="content-section hidden"></div>');
    w.eval('function updateAuthUI(){} function promptStudentIdDb(){} function refreshTables(){} function renderAiGeneratePanel(){} function loadPriorYearAudit(){} function applyMobileTableViews(){}\n' + fn('auth-google.js', 'applyGoogleSessionDb') + fn('auth-google.js', 'resumeSharedGoogleSession') + fn('ui.js', 'checkAuthBeforeAction') + 'var _navSeq = 0;' + fn('ui.js', 'showSection'));
    const user = { username: 'n', displayName: 'n', role: 'Admin' }, LAST = 'mdkku_manager_last_section';
    const start = async (token, reply, during) => {
        w.eval('isAdmin=false; currentUser={}; sessionToken=""; window._isResumingSession=null'); swal.length = 0;
        w.document.querySelectorAll('.content-section').forEach(e => e.classList.toggle('hidden', e.id !== 'sec-dashboard'));
        if (token) w.localStorage.setItem(KEY, token); else w.localStorage.removeItem(KEY);
        w.localStorage.setItem(LAST, 'structure');
        let answer; w.sendWithRetry = () => new Promise((ok, no) => { answer = () => reply instanceof Error ? no(reply) : ok(reply); });
        w.showSection('structure'); await tick(); if (token) assert.strictEqual(swal.length, 0, 'popup before the answer');
        if (during) during(); if (token) answer(); await tick();
        return [swal.length, w.document.querySelector('.content-section:not(.hidden)').id, w.localStorage.getItem(LAST)];
    };
    const good = { result: 'success', user };
    assert.deepStrictEqual(await start('T', good), [0, 'sec-structure', 'structure']);
    assert.deepStrictEqual(await start('T', good, () => w.showSection('public-search')), [0, 'sec-public-search', 'public-search']);
    assert.deepStrictEqual(await start('T', { result: 'error', message: 'session_expired' }), [1, 'sec-dashboard', 'structure']);
    assert.deepStrictEqual(await start('T', new Error('offline')), [1, 'sec-dashboard', 'structure']);
    assert.deepStrictEqual(await start('', null), [1, 'sec-dashboard', 'structure']);

    console.log('page-test: ok');
})().catch(e => { console.error(e); process.exit(1); });
