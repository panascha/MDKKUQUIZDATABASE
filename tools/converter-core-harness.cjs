// Offline harness for js/converter-core.js (extracted from js/gemini.js, task #199).
// Run from repo root: node tools/converter-core-harness.cjs
//   node tools/converter-core-harness.cjs --print   -> print golden hashes (use against a pre-extraction gemini.js)
// 1. Golden: sha256 of prompt / parse / cleaner outputs (+ recorded Swal calls) equals the pre-extraction values.
// 2. onWarn contract: core is silent without onWarn, reports partial / category_format with it.
// 3. Load order + no duplicate top-level names between converter-core.js and the other index.html scripts.
const fs = require('fs'), vm = require('vm'), path = require('path'), crypto = require('crypto');
const root = path.join(__dirname, '..');
const PRINT = process.argv.includes('--print');
const sha = (v) => crypto.createHash('sha256').update(typeof v === 'string' ? v : JSON.stringify(v)).digest('hex').slice(0, 16);

let pass = 0, fail = 0;
const check = (name, ok, extra) => { if (ok) pass++; else { fail++; console.log('FAIL', name, extra === undefined ? '' : extra); } };

// ── load scripts into one vm context (core first if present, as in index.html) ──
const swalCalls = [];
const ctx = { Swal: { fire: (o) => { swalCalls.push(o); return Promise.resolve({}); } }, console };
vm.createContext(ctx);
const coreFile = path.join(root, 'js/converter-core.js');
const hasCore = fs.existsSync(coreFile);
if (hasCore) vm.runInContext(fs.readFileSync(coreFile, 'utf8'), ctx, { filename: 'converter-core.js' });
vm.runInContext(fs.readFileSync(path.join(root, 'js/gemini.js'), 'utf8'), ctx, { filename: 'gemini.js' });

// DATABASE call path: new code passes dbConverterWarn, old code called parseGeminiResponse(raw)
const dbParse = (raw) => (typeof ctx.dbConverterWarn === 'function'
    ? ctx.parseGeminiResponse(raw, ctx.dbConverterWarn) : ctx.parseGeminiResponse(raw));

// ── 1. golden ──
const allowed = [{ CategoryID: 'CVS_ANA_Heart' }, { CategoryID: 'CVS_PHYSIO_Cardiac output' }];
const promptCases = {
    bare: () => ctx.buildConverterPrompt('', '', [], '', 0, 0),
    preclinic: () => ctx.buildConverterPrompt('extra note', 'หน้า 3-5', allowed, 'CVS_52MCQ1', 30, 1),
    preclinicRange: () => ctx.buildConverterPrompt('', '', allowed, '', 20, 31),
    clinicFaculty: () => ctx.buildConverterPrompt('', '', [], 'MED4_49MCQ_ROTA', 50, 1, { mode: 'clinic', keyTier: 'faculty' }),
    clinicInferred: () => ctx.buildConverterPrompt('', '', [], 'SX4_46MCQFIN_ROTCD', 0, 0),
    nl2Recall: () => ctx.buildConverterPrompt('', '', [], 'NL2_2024R1', 0, 0, { mode: 'nl2', keyTier: 'recall' }),
    modeNone: () => ctx.buildConverterPrompt('', '', [], 'COMPRE1_49MCQ_SET1', 0, 0, { mode: 'none' }),
    keyOnly: () => ctx.buildConverterPrompt('', '', [], '', 0, 0, { keyTier: '' })
};
const Q = (n) => ({ problem: n + '. โจทย์', choices: 'a///b///c///d///e', answer: 'a', explain: 'x', category: ['CVS_52MCQ1', 'CVS_ANA_Heart'] });
const goodJson = JSON.stringify({ meta: { source: 'f', converted: 2 }, questions: [Q(1), Q(2)] });
const parseCases = {
    tier1Obj: () => dbParse(goodJson),
    tier1Fenced: () => dbParse('```json\n' + goodJson + '\n```'),
    tier1Array: () => dbParse(JSON.stringify([Q(1)])),
    tier1Flat: () => dbParse(JSON.stringify({ CVS_52MCQ1: [{ problem: 'p', choices: 'a///b' }] })),
    tier2: () => dbParse('here you go: ' + goodJson + ' thanks'),
    tier3: () => dbParse('result: ' + JSON.stringify([Q(1), Q(2)]) + ' end'),
    tier4: () => dbParse('{"meta":{},"questions":[' + JSON.stringify(Q(1)) + ',' + JSON.stringify(Q(2)).slice(0, 40)),
    objectInput: () => dbParse({ questions: [Q(1)] }),
    badCategory: () => dbParse(JSON.stringify({ questions: [Object.assign(Q(1), { category: ['bad cat', 'x'] })] })),
    garbage: () => { try { dbParse('no json at all'); return 'no-throw'; } catch (e) { return String(e.message); } }
};
const cleanCases = {
    choiceTail: () => ctx.stripChoiceTail('ข้อ 1 โจทย์ A. Dengue B. Malaria', 'Dengue///Malaria'),
    imgPlaceholder: () => ctx.stripImagePlaceholder('โจทย์  (image required)\n\n\nต่อ'),
    choiceLettersEnum: () => ctx.stripChoiceLetters('A. one///B. two///C. three'),
    choiceLettersMicrobe: () => ctx.stripChoiceLetters('E. coli///C. albicans'),
    answerStrip: () => ctx.sanitizeAnswer('B. two', 'one///two///three'),
    explainIntro: () => ctx.stripExplainIntro('แนวคิดหลักของ X คือ Y'),
    delimiter: () => ctx.stripDelimiter('a///b////c'),
    gaps: () => ctx.findQuestionNumberGaps([{ problem: '1. a' }, { problem: '3. b' }, { problem: '4. c' }], 4),
    recover: () => ctx.recoverQuestionsFromJSON('{"questions":[{"problem":"p","choices":"a///b"},{"problem":"q'),
    allowedBlockEmpty: () => ctx.buildAllowedTopicsBlock([]),
    clinicBlockEmpty: () => ctx.buildClinicalBlock(undefined, ''),
    mapNl2: () => ctx.mapNl2Specialty(['NL2_2024R1', 'Surgery'], 'NL2'),
    clinicOpts: () => [ctx.buildClinicalOpts({ clinic: { kind: 'clinic' } }), ctx.buildClinicalOpts({ clinic: { kind: 'nl', subject: 'NL2' } }), ctx.buildClinicalOpts({ clinic: { kind: 'nl', subject: 'NL1' } }), ctx.buildClinicalOpts(null)]
};
// hashes captured from the pre-extraction js/gemini.js (git HEAD of task #199 worktree)
const got = {};
for (const [group, cases] of [['prompt', promptCases], ['parse', parseCases], ['clean', cleanCases]]) {
    for (const [name, fn] of Object.entries(cases)) {
        swalCalls.length = 0;
        let val; try { val = fn(); } catch (e) { val = 'THROW:' + e.message; }
        got[group + '.' + name] = sha({ val, swal: swalCalls.slice() });
    }
}
if (PRINT) { console.log(JSON.stringify(got, null, 2)); process.exit(0); }
const GOLDEN = JSON.parse(fs.readFileSync(path.join(__dirname, 'converter-core-golden.json'), 'utf8'));
for (const k of Object.keys(got)) check('golden ' + k, got[k] === GOLDEN[k], got[k] + ' vs ' + GOLDEN[k]);
for (const k of Object.keys(GOLDEN)) check('golden has case ' + k, k in got);

// ── 2. onWarn contract (new core only) ──
if (hasCore) {
    swalCalls.length = 0;
    const warns = [];
    const trunc = '{"questions":[' + JSON.stringify(Q(1)) + ',{"problem":"cut';
    const r = ctx.parseGeminiResponse(trunc, (w) => warns.push(w));
    check('partial: 1 recovered', r.questions.length === 1 && r.meta.source === 'partial');
    check('partial: onWarn type/count', warns.length === 1 && warns[0].type === 'partial' && warns[0].recovered === 1, JSON.stringify(warns));
    check('core never calls Swal', swalCalls.length === 0);
    const w2 = [];
    ctx.validateCategoryFormat([{ category: ['bad cat'] }, { category: ['CVS_52MCQ1'] }], (w) => w2.push(w));
    check('category_format: onWarn', w2.length === 1 && w2[0].type === 'category_format' && w2[0].malformed.length === 1, JSON.stringify(w2));
    ctx.parseGeminiResponse(trunc);
    ctx.validateCategoryFormat([{ category: ['bad cat'] }]);
    check('no onWarn = silent, no throw', swalCalls.length === 0);
    check('dbConverterWarn defined in gemini.js', typeof ctx.dbConverterWarn === 'function');

    const TAG = ' [⚠️ เพิ่มเติมเพื่อความสมบูรณ์: เพิ่มตัวเลือกเพื่อให้ตัวเลือกครบ 5 ตัวเลือก]';
    const f1 = ctx.extractFillTags({ problem: 'โจทย์' + TAG, choices: 'a///b///c///d///e', answer: 'a', explain: 'x' });
    check('fill tag: stripped from problem', f1.problem === 'โจทย์', f1.problem);
    check('fill tag: moved to aiFill', f1.aiFill === 'เพิ่มตัวเลือกเพื่อให้ตัวเลือกครบ 5 ตัวเลือก', f1.aiFill);
    const f2 = ctx.extractFillTags({ problem: 'p', choices: 'a///Pseudomonas **[⚠️ เพิ่มเติมเพื่อความสมบูรณ์: เติม E]**', answer: 'Pseudomonas **[⚠️ เพิ่มเติมเพื่อความสมบูรณ์: เติม E]**', explain: '', aiFill: 'เติม E' });
    check('fill tag: choice + answer stay exact-match', f2.choices === 'a///Pseudomonas' && f2.answer === 'Pseudomonas', f2.choices + ' | ' + f2.answer);
    check('fill tag: aiFill not duplicated', f2.aiFill === 'เติม E', f2.aiFill);
    const f3 = ctx.extractFillTags({ problem: 'p', choices: 'a', answer: 'a', explain: '**[⚠️ หมายเหตุข้อสอบจริง]:** ถูกสองข้อ' });
    check('fill tag: other ⚠️ tags untouched, aiFill empty', f3.explain === '**[⚠️ หมายเหตุข้อสอบจริง]:** ถูกสองข้อ' && f3.aiFill === '', f3.explain + ' | ' + f3.aiFill);
    const p = ctx.buildConverterPrompt('', '', [], '', 0, 0);
    check('prompt: no tag instruction left, aiFill field present', !/ต่อท้าย problem ด้วย/.test(p) && /"aiFill"/.test(p));
}

// ── 3. load order + duplicate top-level names ──
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script[^>]+src="(js\/[^"]+)"/g)].map(m => m[1]);
if (hasCore) {
    const iCore = scripts.indexOf('js/converter-core.js'), iGem = scripts.indexOf('js/gemini.js');
    check('index.html has converter-core.js', iCore >= 0);
    check('converter-core.js loads before gemini.js', iCore >= 0 && iCore < iGem, iCore + ' / ' + iGem);
    const names = (src) => {
        const s = new Set();
        for (const m of src.matchAll(/^(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/gm)) s.add(m[1]);
        for (const m of src.matchAll(/^(?:const|let|var)\s+([A-Za-z_$][\w$]*)/gm)) s.add(m[1]);
        return s;
    };
    const coreNames = names(fs.readFileSync(coreFile, 'utf8'));
    for (const n of ['buildConverterPrompt', 'buildClinicalBlock', 'buildAllowedTopicsBlock', 'parseGeminiResponse', 'recoverQuestionsFromJSON', 'validateCategoryFormat', 'stripChoiceTail', 'stripImagePlaceholder', 'stripChoiceLetters', 'sanitizeAnswer', 'stripExplainIntro', 'stripDelimiter', 'NL2_SPECIALTIES', 'NL2_SPEC_SUFFIX']) check('core defines ' + n, coreNames.has(n));
    for (const f of scripts) {
        if (f === 'js/converter-core.js') continue;
        const fp = path.join(root, f);
        if (!fs.existsSync(fp)) continue;
        const dup = [...names(fs.readFileSync(fp, 'utf8'))].filter(n => coreNames.has(n));
        check('no duplicate top-level name in ' + f, dup.length === 0, dup.join(','));
    }
    // every name core exports must still resolve as a global after loading core + gemini.js
    for (const n of coreNames) {
        const ok = vm.runInContext(`typeof ${n} !== 'undefined'`, ctx);
        check('global resolves: ' + n, ok);
    }
}

console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
