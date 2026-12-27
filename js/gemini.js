// ─────────────────────────────────────────────────────
// JS/GEMINI.JS  — PDF→questions conversion via GAS proxy
// Phase 1 (student-pdf-converter-plan): ไม่เรียก Gemini ตรงจาก browser แล้ว
// ส่ง action:'convertPdfBatch' ให้ backend ใช้ AI_Config Gemini pool แทน (ไม่ต้องกรอก key)
// ─────────────────────────────────────────────────────

// ยังใช้โดย categorizer.js (bulk re-categorization ยังเรียก Gemini ตรงด้วย key ของผู้ใช้)
const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';

// clientId ถาวรต่อเครื่อง — ใช้เป็น rate-limit key สำรองฝั่ง backend
function getConverterClientId() {
    let id = localStorage.getItem('mdkku_client_id');
    if (!id) {
        id = 'c_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
        localStorage.setItem('mdkku_client_id', id);
    }
    return id;
}

// Port of Python parse_filename_metadata()
function parseFilenameMetadata(filename) {
    let base = filename.replace(/\.pdf$/i, '').trim();
    // strip leading batch prefix: "(MD49) " or bare "MD52_" — both forms, batch captured separately
    let batch = '';
    const prefixMatch = base.match(/^(?:\(\s*MD\s*(\d+)\s*\)|MD\s*(\d+))[_\s]*/i);
    if (prefixMatch) {
        batch = prefixMatch[1] || prefixMatch[2] || '';
        base = base.slice(prefixMatch[0].length);
    }
    const parts = base.split(/[_\s]+/).filter(p => p.length > 0);
    const examGroup = parts[1] ? parts[1].toUpperCase() : 'EXAM';
    const roundMatch = examGroup.match(/(\d+)$/);
    return {
        batch,
        subjectCode: parts[0] ? parts[0].toUpperCase() : 'SUBJ',
        examGroup,
        round:       roundMatch ? roundMatch[1] : '',
        topicLabel:  parts.slice(2).join('_').toUpperCase()
    };
}

// Port of Python sanitize_category()
// Returns exactly 2-element array: [defaultCat, standardizedCat]
const _SUBGROUPS = ['ANA', 'BIOCHEM', 'PHYSIO', 'MICRO', 'PARASITO', 'PATHO', 'PHARM', 'RADIO', 'CLINICAL'];

// หัวข้อบรรยายที่มีอยู่จริงในชีตของวิชานั้น (จาก globalData.category กรองด้วย SubjectRef)
// ใช้บังคับให้ Gemini จัดหมวดหมู่ลงหัวข้อ e-learning จริง ไม่ใช่แต่งชื่อขึ้นมาเอง
// กรองออก: _Extracted, "by AI", กลุ่มคำย่อข้อสอบ (MCQ/FMT/LAB) — backend-generated ไม่ใช่หัวข้อบรรยายจริง
// รูปแบบหัวข้อบรรยายจริง: SUBJ_DISCIPLINE_TopicName (มี ≥3 ส่วน + มีกลุ่มวิชาย่อยตรงกลาง)
function getExistingCategoriesForSubject(subjId) {
    if (!subjId || typeof globalData !== 'object' || !Array.isArray(globalData.category)) return [];
    const target = String(subjId).trim().toUpperCase();
    return globalData.category.filter(c => {
        if (String(c.SubjectRef || '').trim().toUpperCase() !== target) return false;
        const id = String(c.CategoryID || '');
        if (id.endsWith('_Extracted') || id.toLowerCase().indexOf('by ai') !== -1) return false;
        // ต้องมีอย่างน้อย 3 ส่วน (_ คั่น) และมีกลุ่มวิชาย่อยที่รู้จัก — กันกลุ่มข้อสอบ (2-ส่วน เช่น CVS_51MCQ1)
        var parts = id.split('_');
        if (parts.length < 3) return false;
        var hasSubgroup = parts.some(function(p) {
            var u = p.toUpperCase();
            return _SUBGROUPS.indexOf(u) >= 0;
        });
        return hasSubgroup;
    });
}

// หากลุ่มวิชา (discipline header) จาก CategoryID — สแกนทุกส่วนหา token ที่เป็นกลุ่มวิชาย่อย
// รองรับทั้ง 2 รูปแบบ: RS_ANA_Topic และ RS_by AI_ANA_Topic (parts[1] ไม่ใช่กลุ่มวิชาเสมอไป)
// คืน header แบบเดียวกับ registerCategoryAndStructure (ANA→ANATOMY ฯลฯ) เพื่อจัดกลุ่มในหน้าทบทวน
function disciplineHeaderFromCategoryId(catId) {
    const parts = String(catId || '').split('_');
    let sg = '';
    for (let i = 1; i < parts.length; i++) {
        const up = parts[i].trim().toUpperCase();
        if (_SUBGROUPS.includes(up) || up === 'PHY' || up === 'PHARMACO' || up === 'IMAGE') { sg = up; break; }
    }
    if (sg === 'ANA') return 'ANATOMY';
    if (sg === 'PHYSIO' || sg === 'PHY' || sg === 'BIOCHEM') return 'PHYSIO and BIOCHEM';
    if (sg === 'PARASITO' || sg === 'MICRO') return 'PARASITO and MICRO';
    if (sg === 'PATHO') return 'PATHO';
    if (sg === 'PHARM' || sg === 'PHARMACO') return 'PHARM';
    if (sg === 'RADIO' || sg === 'IMAGE' || sg === 'CLINICAL') return 'RADIO and CLINICAL';
    return sg || 'อื่นๆ (ไม่ระบุกลุ่ม)';
}

// validIds: Set ของ CategoryID ที่มีอยู่จริง — ถ้า Gemini คืนค่าตรงเป๊ะ ให้ผ่านไม่แตะ (กัน sanitize ทำ ID พัง)
function sanitizeCategory(categoryData, stem, validIds) {
    let cats;
    if (Array.isArray(categoryData)) {
        cats = [...categoryData];
    } else if (typeof categoryData === 'string') {
        try { cats = parseCategoryJson(categoryData); }
        catch (e) { cats = [categoryData]; }
    } else {
        cats = [stem];
    }

    if (!cats || cats.length === 0) cats = [stem];
    while (cats.length < 2) cats.push(cats[0] || stem);

    const valid = (validIds && typeof validIds.has === 'function') ? validIds : new Set();

    // Validate category[0]: ผ่านถ้าตรงกับ ID จริง หรือเข้ารูปแบบ SUBJ_GROUP
    if (!valid.has(String(cats[0])) && !/^[A-Z0-9]+_[A-Z0-9]/i.test(String(cats[0]))) {
        cats[0] = stem;
    }

    // Validate/fix category[1]: ตรงกับหัวข้อจริง → คงไว้ทั้งดุ้น; ไม่งั้นค่อยซ่อมรูปแบบ SubCode_SubGroup_Topic
    if (!valid.has(String(cats[1]))) {
        const cat1Parts = String(cats[1]).split('_');
        if (cat1Parts.length >= 2) {
            const subgroup = cat1Parts[1].toUpperCase();
            if (!_SUBGROUPS.includes(subgroup)) {
                for (const sg of _SUBGROUPS) {
                    if (cats[1].toUpperCase().includes(sg)) {
                        const topic = cat1Parts.slice(2).join('_') || cat1Parts[cat1Parts.length - 1];
                        cats[1] = `${cat1Parts[0]}_${sg}_${topic}`;
                        break;
                    }
                }
            }
        }
    }

    return [cats[0], cats[1]];
}

// Strict category validation (Task 1): sanitizeCategory() only reshapes category[1] into
// SubCode_SubGroup_Topic form — it does NOT check the topic itself is real. Gemini can still
// invent a plausible-looking but nonexistent CategoryID. This is the actual gate.
// ทำงานเฉพาะเมื่อวิชานี้มีหัวข้อที่รู้จักอยู่แล้ว (validIds.size > 0) — วิชาใหม่ที่ยังไม่มีหัวข้อในชีตเลย
// ต้องปล่อยผ่านหมด ไม่งั้นการ import ครั้งแรกของวิชาใหม่จะใช้งานไม่ได้
// รูปแบบ Fallback ต้อง "ไม่มีวันผ่าน" filter ของ getExistingCategoriesForSubject() เอง (2 ส่วน ไม่มี
// subgroup token) — ถ้าใช้รูปแบบ 3 ส่วนแบบ SUBJ_CLINICAL_Uncategorized (3 ส่วน + มี subgroup จริง
// คือ CLINICAL) มันจะผ่าน filter นั้นได้เอง แล้วโดนดูดเข้า allowedIds ในรอบถัดไป กลายเป็น "หัวข้อจริง"
// ที่ AI เลือกซ้ำได้ — คือช่องโหว่เดิมที่ Task 1 ตั้งใจปิดย้อนกลับมาเปิดเองแบบเงียบ ๆ
function enforceKnownTopic(cats, subjId, validIds) {
    const valid = (validIds && typeof validIds.has === 'function') ? validIds : new Set();
    if (valid.size === 0 || valid.has(String(cats[1]))) return cats;
    cats[1] = `${String(subjId).trim().toUpperCase()}_Uncategorized`;
    return cats;
}

// T2.3: NL2 — category[1] ต้องเป็นหนึ่งใน 12 สาขา (ชื่อ enum หรือ ID `<SUBJ>_SPEC_<suffix>` ที่ถูกต้อง) → แปลงเป็น CategoryID
// นอก enum → `<SUBJ>_Uncategorized` (ป้าย fallback เดียวกับ enforceKnownTopic)
function mapNl2Specialty(cats, subjId) {
    const subj = String(subjId).trim().toUpperCase();
    const raw = String(cats[1] == null ? '' : cats[1]).trim();
    const enumName = NL2_SPECIALTIES.find(s => s.toLowerCase() === raw.toLowerCase());
    if (enumName) { cats[1] = `${subj}_SPEC_${NL2_SPEC_SUFFIX[enumName]}`; return cats; }
    const isSpecId = Object.values(NL2_SPEC_SUFFIX).some(sfx => raw.toUpperCase() === `${subj}_SPEC_${sfx}`);
    cats[1] = isSpecId ? raw.toUpperCase() : `${subj}_Uncategorized`;
    return cats;
}

// T2.3: เลือก clinicalOpts จากผล parseExamFilename (effGroup.clinic) — ไม่ใช่ไฟล์ clinic/NL → undefined (prompt เดิมทุกตัวอักษร)
// Compre/NL1 ได้ mode 'none' กันการเดาจาก forcedCat0 (COMPRE1_49MCQ_SET1 เข้ารูป clinic regex)
function buildClinicalOpts(effGroup) {
    const c = effGroup && effGroup.clinic;
    if (!c) return undefined;
    if (c.kind === 'clinic') return { mode: 'clinic' };
    if (c.kind === 'nl' && c.subject === 'NL2') return { mode: 'nl2' };
    return { mode: 'none' };
}

// onWarn ของ parseGeminiResponse / validateCategoryFormat (js/converter-core.js) — แสดงผ่าน SweetAlert2 เหมือนเดิมทุกอย่าง
function dbConverterWarn(w) {
    if (w.type === 'partial') {
        Swal.fire({
            toast: true, icon: 'warning', position: 'top-end',
            title: `JSON ไม่สมบูรณ์ — กู้คืนได้ ${w.recovered} ข้อ`,
            timer: 4000, showConfirmButton: false
        });
    } else if (w.type === 'category_format') {
        const malformed = w.malformed;
        Swal.fire({
            icon: 'warning',
            title: 'รหัสหมวดหมู่ไม่ตรงรูปแบบ',
            html: `<div class="text-start"><b>${malformed.length} ข้อ</b> มีรูปแบบ category[0] ผิดปกติ:<br><small>${malformed.slice(0, 5).join('<br>')}</small>${malformed.length > 5 ? '<br>...' : ''}<br><br>รูปแบบที่ถูกต้อง: <b>SubjectCode_YearGroup</b><br>เช่น GI_51MCQ1, CVS_50FMT, RESP_52QUIZ2</div>`,
            confirmButtonText: 'เข้าใจแล้ว'
        });
    }
}

// บันทึกผลการยิงแต่ละ batch ไว้วินิจฉัย — เคลียร์ทุกครั้งที่เริ่มแปลงใหม่ใน runGeminiConversion
// เก็บ finishReason/servedModel/usage เพื่อแยกให้ออกว่า "ข้อหาย" เกิดจาก
//   (ก) โมเดลออกข้อไม่ครบเอง  finishReason STOP + candidatesTokenCount ต่ำ
//   (ข) คำตอบถูกตัด           finishReason MAX_TOKENS
//   (ค) thinking กินโควต้า output  thoughtsTokenCount สูงทั้งที่สั่ง thinkingBudget:0
// ดูได้จาก console: convDiagnostics
let convDiagnostics = [];

// กู้ผล batch ที่ response หาย: poll getConvertedResult (อ่าน cache อย่างเดียว — ไม่ส่ง batch ซ้ำเด็ดขาด)
// 404 อาจมาตอน doPost ยังไม่จบ (รันได้ ~6 นาที) → poll ต่อเนื่องจำกัดหน้าต่างเวลา แล้วคืน null = กู้ไม่ได้
// คืน json ของ backend เมื่อ success หรือ error จริง (เช่น session_expired) — ที่ไม่ใช่ not_found
// backend เก่า (ไม่มี action) ตอบ "Action not defined" → เลิก poll ทันที
const CONV_RECOVER_POLL_MS = 10000;
const CONV_RECOVER_MAX_POLLS = 36;
async function recoverConvertedResult(requestId, authFields) {
    const pollBody = JSON.stringify(Object.assign({ action: 'getConvertedResult', requestId: requestId }, authFields));
    for (let i = 0; i < CONV_RECOVER_MAX_POLLS; i++) {
        if (i > 0) await new Promise(r => setTimeout(r, CONV_RECOVER_POLL_MS));
        try {
            const res = await fetch(APPSCRIPT_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'text/plain;charset=utf-8' },
                body: pollBody,
                redirect: 'follow'
            });
            if (!res.ok) continue; // poll เองก็โดน response หายได้ (404 ฯลฯ) — ลองใหม่
            const text = await res.text();
            let j;
            try { j = JSON.parse(text); } catch (e) {
                if (text.trim() === 'Action not defined') return null; // backend เก่า — ไม่มี getConvertedResult
                continue;
            }
            if (j.result === 'not_found') continue;
            return j;
        } catch (e) { /* เน็ตสะดุด — poll ต่อ */ }
    }
    return null;
}

// ยิง 1 batch ไปที่ GAS convertPdfBatch — ไม่ auto-retry (กันเผา quota pool ซ้ำถ้า Gemini สำเร็จแต่ response หาย)
// payloadExtra: { pdfB64 } หรือ { images: [dataURL,…] }
// label: ติด tag ใน convDiagnostics เฉย ๆ (optional) — เผื่อแยกให้ออกว่าแถวไหนเป็นรอบแปลงจริง
// กับรอบ refine ทีหลัง ไม่งั้นดูใน console แล้วสับสนว่าทำไม batch เดียวยิงหลายครั้ง
// คืนค่า rawText (string) หรือ recovered object {questions:[…]} กรณี MAX_TOKENS
async function convertBatchViaGAS(prompt, payloadExtra, label) {
    // requestId: ให้ backend เก็บผลไว้ 10 นาที — ถ้า Google ทำ response หายหลัง execution จบ (404/non-JSON/"Action not defined")
    // client ดึงผลคืนด้วย getConvertedResult แทนที่จะส่ง batch ซ้ำ
    const requestId = (typeof crypto !== 'undefined' && crypto.randomUUID)
        ? crypto.randomUUID()
        : 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
    const authFields = {
        clientId: getConverterClientId(),
        username: (typeof currentUser === 'object' && currentUser.username) || '',
        sessionToken: (typeof sessionToken === 'string' && sessionToken) || ''
    };
    const body = Object.assign({
        action: 'convertPdfBatch',
        prompt: prompt,
        requestId: requestId
    }, authFields, payloadExtra);

    let json = null;
    let lostMsg = null; // ไม่ null = response ของ batch หาย → ลองกู้จาก cache ก่อน
    const res = await fetch(APPSCRIPT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(body),
        redirect: 'follow'
    });
    if (res.status === 404) {
        lostMsg = 'GAS ตอบ HTTP 404 และกู้ผลชุดนี้จากเซิร์ฟเวอร์ไม่ได้ (response หาย หรือ execution หมดเวลา/ถูกยกเลิก) — รอ 30 วินาทีแล้วลองใหม่';
    } else if (!res.ok) {
        throw new Error(`เซิร์ฟเวอร์ตอบ HTTP ${res.status} — ลองใหม่อีกครั้ง`);
    } else {
        // ไฟล์ใหญ่/หลายข้อ → GAS อาจชน 6 นาที แล้วตอบหน้า error เป็น HTML (ไม่ใช่ JSON)
        // res.json() จะโยน SyntaxError ที่อ่านไม่รู้เรื่อง — แปลงเป็นข้อความที่บอกทางแก้แทน
        const bodyText = await res.text();
        try {
            json = JSON.parse(bodyText);
        } catch (e) {
            lostMsg = bodyText.trim() === 'Action not defined'
                ? 'GAS ตอบ "Action not defined" และกู้ผลชุดนี้จากเซิร์ฟเวอร์ไม่ได้ (response หาย/redirect ผิดปกติ) — ลองใหม่อีกครั้งหลังรอ 30 วินาที'
                : 'เซิร์ฟเวอร์ไม่ได้ตอบเป็น JSON และกู้ผลชุดนี้ไม่ได้ (ไฟล์อาจใหญ่เกินจนแปลงไม่ทันใน 6 นาที) — ลองแบ่ง PDF ให้เล็กลงแล้วแปลงใหม่';
        }
    }
    if (lostMsg !== null) {
        json = await recoverConvertedResult(requestId, authFields);
        if (!json) throw new Error(lostMsg);
    }
    if (json.result !== 'success') throw new Error(json.message || 'แปลงไม่สำเร็จ (backend error)');

    const rawText = json.raw || '';
    // breadcrumb: เก็บทุกครั้งก่อน parse — ถ้าข้อหาย จะย้อนดูได้ว่าโมเดลหยุดเองหรือถูกตัด
    convDiagnostics.push({
        label: label || null,
        finishReason: json.finishReason || null,
        servedModel: json.servedModel || null,
        usage: json.usage || null,
        rawChars: rawText.length,
        rawTail: rawText.slice(-120) // ปิด JSON ครบ (…}]}) = โมเดลจบเอง / ขาดกลาง = ถูกตัด
    });
    if (json.finishReason === 'MAX_TOKENS') {
        const recovered = recoverQuestionsFromJSON(rawText);
        if (recovered.length > 0) {
            Swal.fire({
                toast: true, icon: 'warning', position: 'top-end',
                title: `JSON ถูกตัด (MAX_TOKENS) — กู้คืนได้ ${recovered.length} ข้อ`,
                timer: 4000, showConfirmButton: false
            });
            return { meta: { source: 'partial', converted: recovered.length }, questions: recovered };
        }
        throw new Error('JSON ถูกตัดกลางคัน (MAX_TOKENS) — ลอง PDF ที่มีข้อน้อยกว่า หรือแบ่งชุดเล็กลง');
    }
    if (json.finishReason && json.finishReason !== 'STOP') {
        throw new Error(`Gemini หยุดด้วยเหตุผล: ${json.finishReason}`);
    }
    return rawText;
}

// ─── เติมตัวเลือกที่ว่างด้วย AI (medical-quiz-converter rules 3&4) ──────────
// targets: [{id, problem, answer, existingChoices}] — id = rowIndex ใน converterStorage.ques
// สร้าง prompt ให้ Gemini เติมตัวเลือกให้ครบ 5 ข้อ โดยอ้างอิงเนื้อหาจาก PDF ต้นฉบับ
function buildFillChoicesPrompt(targets) {
    const items = targets.map(t => {
        const cur = (t.existingChoices && t.existingChoices.length)
            ? `\n  ตัวเลือกที่มีอยู่: ${t.existingChoices.join(' / ')}` : '';
        const ans = t.answer ? `\n  คำตอบที่ถูก (ต้องคงไว้ตรงเป๊ะ): ${t.answer}` : '';
        return `[id=${t.id}] ${t.problem}${cur}${ans}`;
    }).join('\n\n');

    return `คุณเป็น AI ผู้ช่วยเติมตัวเลือกข้อสอบแพทย์ โดยอ้างอิงเนื้อหาจากไฟล์ PDF ต้นฉบับที่แนบมา
ข้อสอบต่อไปนี้มีตัวเลือกว่างหรือไม่ครบ ให้เติมให้ครบ "5 ตัวเลือก" ต่อข้อ

ส่งกลับ JSON object นี้เท่านั้น — ไม่มี markdown ไม่มีข้อความอื่น:
{"questions":[{"id":<เลข id เดิม>,"choices":"A///B///C///D///E","answer":"ตัวเลือกที่ถูก"}]}

กฎที่ต้องทำตามอย่างเคร่งครัด:
1. choices ต้องมี 5 ตัวเลือกพอดี คั่นด้วย /// (ไม่มีเว้นวรรคก่อน/หลัง ///)
2. ถ้าโจทย์มี "คำตอบที่ถูก" อยู่แล้ว ต้องใส่คำตอบนั้นเป็นหนึ่งใน choices แบบตรงเป๊ะ ตัวอักษรต่อตัวอักษร
3. answer ต้องตรงกับข้อความหนึ่งใน choices แบบตรงเป๊ะ
4. ตัวลวง (distractor) ต้องเป็นตัวเลือกทางการแพทย์ที่สมเหตุสมผล ไม่ซ้ำกับคำตอบที่ถูก ไม่ซ้ำกันเอง
5. ห้ามใส่เครื่องหมาย /// ภายในตัวเลือกเดียว
6. คืน id เดิมของทุกข้อให้ครบ ห้ามสลับหรือข้าม

ข้อสอบที่ต้องเติม:
${items}`;
}

// ยิง 1 POST เติมตัวเลือกทุกข้อพร้อมกัน (ประหยัดโควต้า) — คืน [{id, choices, answer}]
// payloadExtra: { pdfB64 } (ไฟล์ ≤14MB) หรือ { images } (ไฟล์ใหญ่ → ภาพเฉพาะหน้าที่เกี่ยวข้อง)
// backend บังคับต้องมี pdf/รูป (ห้าม prompt ล้วน)
async function fillEmptyChoicesViaGAS(targets, payloadExtra) {
    const prompt = buildFillChoicesPrompt(targets);
    const raw = await convertBatchViaGAS(prompt, payloadExtra);
    const parsed = parseGeminiResponse(raw, dbConverterWarn);
    return Array.isArray(parsed.questions) ? parsed.questions : [];
}

// ตรวจความต่อเนื่องของเลขข้อ (กฎข้อ 1.2 ของ prompt สั่งให้คงเลขข้อเดิมไว้ใน problem)
// คืน array เลขข้อที่หายไป — [] ถ้าไม่พบช่องโหว่ หรือมีเลขข้ออ่านได้ไม่ถึง 80% (ไม่พอจะตัดสิน กันเตือนผิด)
// expected: ค่าขั้นต่ำจาก detectQuestionCount — ใช้ขยายขอบบนเฉพาะเมื่อเลขเริ่มที่ 1 (ไฟล์ส่วนที่ 2 เริ่มข้อ 51 ได้)
function findQuestionNumberGaps(questions, expected) {
    if (!Array.isArray(questions) || questions.length === 0) return [];
    const nums = [];
    questions.forEach(q => {
        const m = String(q.problem || '').match(/^\s*(?:ข้อ(?:ที่)?\s*)?(\d{1,3})\s*[.)]/);
        if (m) nums.push(parseInt(m[1], 10));
    });
    if (nums.length < questions.length * 0.8) return [];
    const seen = new Set(nums);
    // เลขซ้ำเกิน 10% = โมเดลเริ่มนับ 1 ใหม่ทุกชุด (ไม่คงเลขเดิม) — เลขใช้ตัดสินไม่ได้ ข้ามดีกว่าเตือนผิดยกไฟล์
    if (nums.length - seen.size > nums.length * 0.1) return [];
    const min = Math.min(...nums);
    const max = Math.max(...nums);
    const upper = min === 1 ? Math.max(max, expected || 0) : max;
    if (upper - min > 500) return []; // เลขเพี้ยน (ค่า lab/ปี พ.ศ.) — ไม่ใช่เลขข้อจริง
    const gaps = [];
    for (let n = min; n <= upper; n++) if (!seen.has(n)) gaps.push(n);
    return gaps;
}

// Group questions by category[0], fill #jsonInput, call processAll(), then populate pageHintMap
async function groupAndFeedToProcessAll(questions, fileStem) {
    const grouped = {};

    questions.forEach(q => {
        const key = (Array.isArray(q.category) && q.category[0]) ? q.category[0] : fileStem;
        if (!grouped[key]) grouped[key] = [];
        grouped[key].push(q);
    });

    document.getElementById('jsonInput').value = JSON.stringify(grouped, null, 2);
    // หัวข้อปลายทางมีข้ออยู่แล้ว → ถามต่อท้าย/เขียนทับ "ก่อน" เรียก processAll (แปลง PDF เดิมซ้ำเพื่อแก้ไข = เขียนทับ)
    // ส่งโหมดเข้าไปตรง ๆ ให้ processAll รันจบแบบ synchronous — pageHintMap ด้านล่างต้องเติมหลังมันเสมอ
    // ไม่มีปุ่มยกเลิก: ผลแปลงทั้งชุดจะหายถ้าไม่ได้คำตอบ
    const existing = existingQuestionCategories(Object.keys(grouped));
    const idMode = existing.length > 0 ? await askImportIdMode(existing, false) : 'append';
    processAll(idMode); // clears pageHintMap inside its reset block — populate AFTER

    // Align pageHint to converterStorage.ques rows in the same Object.values order
    // processAll CASE 2 pushes rows in Object.entries(quizObj) → questions forEach order
    let rowIdx = 0;
    for (const qs of Object.values(grouped)) {
        qs.forEach(q => {
            if (q.pageHint != null) pageHintMap.set(rowIdx, q.pageHint);
            rowIdx++;
        });
    }
}

// จำนวนข้อที่นับได้จาก text layer ในช่วงหน้าของชุดนี้ — 0 = นับไม่ได้
function expectedForBatch(detected, batch) {
    if (!detected || !detected.perPage || detected.expected <= 0) return 0;
    let n = 0;
    for (let p = batch.start; p <= batch.end; p++) n += (detected.perPage.get(p) || 0);
    return n;
}

// เลขข้อแรก (ตามที่พิมพ์ใน PDF) ของชุดนี้ — ใช้ใน prompt "ชุดนี้เริ่มที่ข้อ X ไปถึงอย่างน้อย X+N-1"
// 0 = นับไม่ได้ หรือชุดคร่อมหลายตอน (เลขเริ่ม 1 ใหม่กลางชุด) — ช่วงเลขต่อเนื่องใช้ไม่ได้ ไม่ใส่ช่วงเลขข้อใน prompt
function firstQuestionForBatch(detected, batch) {
    if (!detected || !detected.items || detected.expected <= 0) return 0;
    const inBatch = detected.items.filter(it => it.page >= batch.start && it.page <= batch.end);
    if (inBatch.length === 0) return 0;
    if (inBatch.some(it => it.section !== inBatch[0].section)) return 0;
    return inBatch[0].n;
}

// error ที่ทำชุดถัดไปต่อไม่มีประโยชน์ — ข้อความจาก router-doPost.gs convertPdfBatch (session / rate limit / ไม่มี key)
const CONV_FATAL_BATCH_ERROR = /session_expired|token_expired|แปลง PDF บ่อยเกินไป|ไม่มี Gemini API Key|โควต้าโมเดล flash เต็ม/;

// แปลงแบบชุดรูปหน้ากระดาษหลายชุด — ทน RECITATION และ error รายชุด (503/timeout): ชุดที่พังตายชุดเดียว ชุดอื่นรอด
// error ที่ชุดถัดไปพังเหมือนกันแน่ (CONV_FATAL_BATCH_ERROR) หยุดทันที — ไม่เผา quota กับชุดที่เหลือ
// detected: ผลจาก detectQuestionCount — ใช้บอกโมเดลว่าชุดนี้ควรได้กี่ข้อ + ตรวจชุดที่ได้ไม่ครบ
async function convertImageBatches(batches, additionalPrompt, statusEl, allowedCats, forcedCat0, detected, clinicalOpts) {
    const questions = [];
    const failed = [];
    const errored = []; // ชุดที่พังด้วย error เฉพาะชุด (503/timeout) — ข้ามแล้วทำต่อ ผู้ใช้แปลงซ้ำเฉพาะช่วงนี้ได้
    const shortBatches = []; // ชุดที่ได้ข้อน้อยกว่าที่นับได้จาก PDF
    const truncatedBatches = []; // ชุดที่ JSON ถูกตัด (MAX_TOKENS) — ข้อท้ายที่ปิดไม่ครบถูกทิ้งแล้ว ต้องแปลงช่วงนี้ซ้ำ
    let truncated = false;
    let aborted = null; // error กลางทางที่ไม่ใช่ recitation — หยุดแต่เก็บของที่แปลงได้แล้ว
    for (let b = 0; b < batches.length; b++) {
        const batch = batches[b];
        const expect = expectedForBatch(detected, batch);
        statusEl.textContent = `ชุดที่ ${b + 1}/${batches.length} (หน้า ${batch.start}-${batch.end}) — กำลังเตรียมภาพ…`;
        const pages = await renderPagesAsBase64(currentPdfDoc, batch);
        const pageNote = `หมายเหตุ: รูปที่แนบมาคือหน้า ${batch.start} ถึง ${batch.end} ของ PDF (เรียงตามลำดับ) — pageHint ต้องใช้เลขหน้าจริงเหล่านี้`;
        statusEl.textContent = `ชุดที่ ${b + 1}/${batches.length} — กำลังส่งให้ระบบแปลง…`;
        try {
            const raw = await convertBatchViaGAS(buildConverterPrompt(additionalPrompt, pageNote, allowedCats, forcedCat0, expect, firstQuestionForBatch(detected, batch), clinicalOpts), {
                images: pages.map(p => p.dataUrl)
            });
            const parsed = parseGeminiResponse(raw, dbConverterWarn);
            if (parsed.meta && parsed.meta.source === 'partial') { truncated = true; truncatedBatches.push(batch); }
            const qs = window.cleanDeep ? window.cleanDeep(parsed.questions) : parsed.questions; // ผล AI มาจาก PDF ของคนอื่น; REAL โหลดไฟล์นี้ด้วยจึงเช็กก่อน
            questions.push(...qs);
            if (expect > 0 && qs.length < expect) shortBatches.push({ start: batch.start, end: batch.end, got: qs.length, expect });
            statusEl.textContent = `ชุดที่ ${b + 1}/${batches.length} เสร็จ — ได้ ${qs.length} ข้อ (รวม ${questions.length})`;
        } catch (err) {
            if (!String(err.message).includes('RECITATION')) {
                // error ที่ชุดถัดไปก็พังเหมือนกันแน่นอน (session หมด / ชน rate limit รายชั่วโมง / โควต้า key เต็มทุกตัว)
                // → หยุดทั้งไฟล์ เก็บของที่ได้ แล้วรายงานว่าไม่ครบ
                if (CONV_FATAL_BATCH_ERROR.test(String(err.message))) {
                    if (questions.length === 0) throw err; // ยังไม่ได้อะไรเลย — โยนต่อให้ผู้ใช้เห็น error จริง
                    aborted = { atBatch: b + 1, totalBatches: batches.length, message: err.message };
                    for (let r = b; r < batches.length; r++) failed.push(batches[r]);
                    Swal.fire({
                        toast: true, icon: 'error', position: 'top-end',
                        title: `หยุดที่ชุด ${b + 1}/${batches.length} — เก็บ ${questions.length} ข้อที่แปลงได้ไว้แล้ว`,
                        timer: 6000, showConfirmButton: false
                    });
                    break;
                }
                // error เฉพาะชุด (Gemini 503/GAS timeout/เน็ตสะดุด) — ข้ามชุดนี้แล้วทำชุดถัดไปต่อ
                // เคสจริง 2026-10-06: ชุด 2/5 เจอ 503 แล้วเดิมหยุดทั้งไฟล์ ข้อ 11-45 หายทั้งที่ชุดอื่นอาจแปลงได้
                const qFrom = firstQuestionForBatch(detected, batch);
                errored.push({
                    start: batch.start, end: batch.end, message: err.message,
                    qFrom: expect > 0 ? qFrom : 0, qTo: expect > 0 ? qFrom + expect - 1 : 0
                });
                Swal.fire({
                    toast: true, icon: 'warning', position: 'top-end',
                    title: `ชุด ${b + 1}/${batches.length} (หน้า ${batch.start}-${batch.end}) แปลงไม่สำเร็จ — ข้ามไปทำชุดถัดไป`,
                    timer: 5000, showConfirmButton: false
                });
                continue;
            }
            failed.push(batch);
            Swal.fire({
                toast: true, icon: 'warning', position: 'top-end',
                title: `หน้า ${batch.start}-${batch.end} โดนตัวกรอง recitation — ข้ามชุดนี้`,
                timer: 4000, showConfirmButton: false
            });
        }
    }
    // ทุกชุดพังด้วย error (ไม่ใช่ recitation) และไม่ได้ข้อเลย — โยน error แรกให้ผู้ใช้เห็นสาเหตุจริง
    if (questions.length === 0 && errored.length > 0 && failed.length === 0) throw new Error(errored[0].message);
    return { questions, failed, errored, truncated, truncatedBatches, shortBatches, aborted };
}

// ─── Autonomous AI Self-Correction Loop (Uncategorized questions) ──────────
// enforceKnownTopic() (gemini.js, ด้านบน) ทิ้งข้อไว้เป็น Uncategorized เมื่อ Gemini รอบแรกเลือกหัวข้อ
// ที่ไม่มีอยู่จริง — แทนที่จะปล่อยให้ตกไปที่ dropdown ทบทวนมือ (Smart Uncategorized Suggestions,
// converter.js) ทันที ลองส่งเฉพาะข้อที่ยัง Uncategorized กลับไปให้ Gemini แก้เองก่อน จำกัด
// MAX_UNCATEGORIZED_REFINE_ATTEMPTS รอบ กันเผาโควต้าถ้า Gemini แก้ไม่ได้จริง ๆ (เช่น วิชานั้นไม่มี
// หัวข้อบรรยายในชีตเลย) — เหลือเท่าไรหลังจากนี้ยังมี dropdown เป็น fallback ให้แอดมินแก้เอง
const MAX_UNCATEGORIZED_REFINE_ATTEMPTS = 2;

// items: [{id, problem, choices}] — id คือ index ใน allQuestions ให้ map คำตอบกลับถูกข้อ
// isRetry: รอบที่ 2 เป็นต้นไปต้องเตือนว่า "เคยเลือกไม่ได้มาแล้ว" ไม่งั้นพรอมต์เหมือนรอบแรกทุกตัวอักษร
// ยิงซ้ำแล้วได้คำตอบเดิม — เผาโควต้าฟรี ไม่ได้อะไรเพิ่ม
function buildRefinementPrompt(items, allowedCats, isRetry) {
    const lines = allowedCats.map(c => `- ${c.CategoryID}`).join('\n');
    const itemsText = items.map(it => `[id=${it.id}] ${it.problem}\nตัวเลือก: ${it.choices}`).join('\n\n');
    const retryNote = isRetry
        ? '\n\n**หมายเหตุ:** รอบที่แล้วคุณเลือกหัวข้อที่ไม่มีอยู่จริงสำหรับข้อเหล่านี้มาแล้ว — ตรวจสอบรายการหัวข้อด้านล่างอีกครั้งให้ละเอียด แล้วเลือกใหม่จากรายการเท่านั้น'
        : '';
    return `ข้อสอบต่อไปนี้ถูกจัดเป็น "Uncategorized" เพราะรอบแรก AI เลือกหัวข้อที่ไม่มีอยู่จริงในวิชานี้
วิเคราะห์โจทย์และตัวเลือกของแต่ละข้อ แล้วเลือก CategoryID ที่ตรงที่สุดจากรายการหัวข้อบรรยายจริงด้านล่างนี้
ห้ามคืนค่า Uncategorized หรือสร้าง CategoryID ใหม่ — ต้องเลือกหัวข้อที่ "ใกล้เคียงที่สุด" จากรายการเสมอ${retryNote}

รายการหัวข้อที่เลือกได้ (คัดลอก CategoryID มาทั้งดุ้นแบบเป๊ะ ห้ามแต่งใหม่ ห้ามย่อ):
${lines}

ส่งกลับ JSON object นี้เท่านั้น — ไม่มี markdown ไม่มีข้อความอื่น:
{"corrections":[{"id":<เลข id เดิม>,"categoryId":"<CategoryID ที่เลือก>"}]}
คืนทุก id ที่ได้รับให้ครบ ห้ามข้าม

ข้อสอบที่ต้องแก้ไข:
${itemsText}`;
}

// แก้ category[1] ของ allQuestions ที่ยัง Uncategorized ในที่เดิม (mutate in place) — คืนจำนวนข้อที่แก้ได้
// attempt: 0-based รอบที่กำลังยิง (มาจาก loop เรียกใน runGeminiConversion) — ใช้เลือกพรอมต์ retry
// ต้องแนบ pdf/รูปเพราะ backend (convertPdfBatch) บังคับ ("ต้องมี prompt และ PDF หรือรูปหน้ากระดาษ")
// แต่เนื้อหาที่ใช้จัดหมวดจริงอยู่ในพรอมต์ (problem/choices) ที่ส่งไปแล้วทั้งหมด — รูปหน้าแรกที่แนบไม่ได้
// ถูกใช้จัดหมวดจริง แค่ satisfy gate ฝั่ง backend เท่านั้น อย่าลบออกเด็ดขาด ไม่งั้นโดน "ข้อมูลไม่ครบ" ทันที
async function refineUncategorizedCategories(allQuestions, allowedCats, attempt) {
    if (!allowedCats || allowedCats.length === 0) return 0;
    const items = [];
    allQuestions.forEach((q, i) => {
        if (Array.isArray(q.category) && /_Uncategorized$/.test(String(q.category[1] || ''))) {
            items.push({ id: i, problem: q.problem || '', choices: q.choices || '' });
        }
    });
    if (items.length === 0) return 0;

    let raw;
    try {
        const pages = await renderPagesAsBase64(currentPdfDoc, { start: 1, end: 1 });
        const prompt = buildRefinementPrompt(items, allowedCats, attempt > 0);
        raw = await convertBatchViaGAS(prompt, { images: pages.map(p => p.dataUrl) }, 'uncategorized-refine');
    } catch (e) {
        console.warn('Uncategorized refinement pass failed:', e.message);
        return 0;
    }
    if (typeof raw !== 'string') return 0; // unexpected MAX_TOKENS-recovery shape (built for {questions:[]}, not {corrections:[]}) — skip, dropdown fallback still applies

    let parsed;
    try {
        const cleaned = raw.replace(/^```json\s*/i, '').replace(/\s*```$/, '').trim();
        const firstBrace = cleaned.indexOf('{');
        const lastBrace = cleaned.lastIndexOf('}');
        parsed = JSON.parse(firstBrace !== -1 && lastBrace > firstBrace ? cleaned.substring(firstBrace, lastBrace + 1) : cleaned);
    } catch (e) {
        return 0;
    }

    const corrections = Array.isArray(parsed.corrections) ? parsed.corrections : [];
    const allowedIds = new Set(allowedCats.map(c => String(c.CategoryID)));
    let fixed = 0;
    corrections.forEach(c => {
        const q = allQuestions[c.id];
        const newId = String((c && c.categoryId) || '').trim();
        // นอกจาก id/categoryId ต้องถูกต้องแล้ว แถวนั้นต้องยัง Uncategorized จริง ณ ตอน apply —
        // กัน id หลอน/id ผิดที่ Gemini คืนมาไปทับ category ที่ถูกต้องอยู่แล้วของแถวอื่น
        if (!q || !Array.isArray(q.category) || !allowedIds.has(newId)) return;
        if (!/_Uncategorized$/.test(String(q.category[1] || ''))) return;
        q.category[1] = newId;
        fixed++;
    });
    return fixed;
}

// Main entry point: takes raw File object (batching ใช้ currentPdfDoc จาก converter.js)
// batch เดียว → ส่ง PDF ทั้งไฟล์แบบ native (คุณภาพ OCR ดีสุด); หลาย batch → render หน้าเป็น JPEG ส่งทีละชุด
// (1 POST ต่อ batch — อยู่ใต้ GAS 6-min limit เสมอ)
// wrapper: ตั้ง window._convBusy ตลอดการแปลง (syncData/fetchData auto-poll ข้ามรอบ) + เตือนเมื่อสลับแท็บ
async function runGeminiConversion(file, filename) {
    const onVis = () => {
        if (document.hidden && window._convBusy) {
            Swal.fire({ toast: true, icon: 'warning', position: 'top-end', title: 'อย่าสลับแท็บระหว่างแปลง — เบราว์เซอร์อาจชะลองาน', timer: 5000, showConfirmButton: false });
        }
    };
    window._convBusy = true;
    document.addEventListener('visibilitychange', onVis);
    try {
        return await runGeminiConversionInner(file, filename);
    } finally {
        window._convBusy = false;
        document.removeEventListener('visibilitychange', onVis);
    }
}

// T2.6: อ่านไฟล์เฉลย [KEY].pdf (ถ้ามี) → ข้อความ + keyTier. ไม่มีไฟล์ → null (prompt เดิม). มีไฟล์แต่ไม่เลือก Tier / ไม่มี text layer → throw
const KEY_TEXT_MAX_CHARS = 40000;
async function readKeyPdfInput() {
    const f = (document.getElementById('key-pdf-input') || {}).files;
    const keyFile = f && f[0];
    if (!keyFile) return null;
    const keyTier = (document.getElementById('key-tier-select') || {}).value || '';
    if (keyTier !== 'faculty' && keyTier !== 'recall') {
        throw new Error('แนบไฟล์เฉลย [KEY] แล้ว — กรุณาเลือกระดับเฉลย (Tier 1 / Tier 2) ก่อนแปลง');
    }
    const doc = await pdfjsLib.getDocument({ data: await keyFile.arrayBuffer() }).promise;
    let text = '';
    for (let p = 1; p <= doc.numPages; p++) {
        const tc = await (await doc.getPage(p)).getTextContent();
        text += tc.items.map(it => it.str).join(' ') + '\n';
    }
    text = text.trim();
    if (!text) throw new Error('ไฟล์เฉลย [KEY] ไม่มี text layer (อาจเป็นไฟล์สแกน) — อ่านเฉลยไม่ได้');
    return { keyTier, text: text.slice(0, KEY_TEXT_MAX_CHARS) };
}

async function runGeminiConversionInner(file, filename) {
    const statusEl = document.getElementById('pdf-status');

    // Edit 4: 50MB hard cap (กันหลุดมาจาก path อื่น) — >14MB ไม่ reject แล้ว แต่บังคับส่งแบบภาพแทน
    if (file.size > 50 * 1024 * 1024) {
        throw new Error(`PDF มีขนาด ${(file.size / 1024 / 1024).toFixed(1)}MB — เกินขีดจำกัด 50MB กรุณาแบ่งไฟล์ก่อน`);
    }
    // >14MB: base64 ×1.37 เกิน inline limit ของ Gemini → ห้าม native PDF, บังคับ image-render path
    // (renderPagesAsBase64 cap 900px/JPEG0.65 — ขนาดไฟล์ต้นทางไม่มีผล)
    const forceImagePath = file.size > 14 * 1024 * 1024;

    const { subjectCode, examGroup } = parseFilenameMetadata(filename);

    if (!document.getElementById('subjID').value.trim()) {
        document.getElementById('subjID').value = subjectCode;
    }

    // หัวข้อบรรยายจริงของวิชานี้ (จากชีต) → บังคับ Gemini จัดหมวดลงหัวข้อ e-learning จริง
    const subjId = (document.getElementById('subjID').value || subjectCode).trim();

    // Edit 3: กลุ่มข้อสอบที่จะบันทึก — ชิปที่เลือก หรือชื่อไฟล์ที่เติมเลขรุ่นให้แล้ว → บังคับ category[0]
    const effGroup = (typeof getEffectiveExamGroup === 'function')
        ? getEffectiveExamGroup(filename) : { group: '', forced: false };
    const forcedCat0 = effGroup.forced ? `${subjId.toUpperCase()}_${effGroup.group}` : '';
    let clinicalOpts = buildClinicalOpts(effGroup);
    const keyInfo = await readKeyPdfInput();
    if (keyInfo) clinicalOpts = Object.assign({}, clinicalOpts, { keyTier: keyInfo.keyTier });
    const fileStem = forcedCat0 || `${subjectCode}_${examGroup}`;
    // หัวข้อที่ผู้ใช้ทบทวน/ยืนยันแล้วในหน้าทบทวน (reviewCategoriesBeforeConvert) — ไม่ต้อง toast ซ้ำ
    const allowedCats = getExistingCategoriesForSubject(subjId);
    const allowedIds = new Set(allowedCats.map(c => String(c.CategoryID)));

    const additionalPrompt = ((document.getElementById('extra-prompt') || {}).value || '')
        + (keyInfo ? `\n\n[KEY] เนื้อหาไฟล์เฉลย (ข้อความที่อ่านได้จาก [KEY].pdf):\n${keyInfo.text}` : '');

    convDiagnostics = []; // เริ่มรอบใหม่ — ทิ้ง breadcrumb ของรอบก่อน

    // นับจำนวนข้อจริงจาก text layer ก่อน แล้วค่อยตัดสินใจว่าจะซอยกี่ชุด
    statusEl.textContent = 'กำลังนับจำนวนข้อในไฟล์…';
    const detected = await detectQuestionCount(currentPdfDoc);
    const batches = await checkAndSplitPDF(currentPdfDoc, detected);

    const progressEl = document.getElementById('pdf-progress');
    if (progressEl) { progressEl.classList.remove('d-none'); progressEl.removeAttribute('value'); }

    const allQuestions = [];
    let failedBatches = [];
    let erroredBatches = []; // ชุดที่พังด้วย error เฉพาะชุด (503/timeout) แล้วถูกข้าม — แปลงซ้ำเฉพาะช่วงนี้ได้
    let shortBatches = [];
    let aborted = null;
    let truncated = false; // JSON ถูกตัดกลางคัน (MAX_TOKENS) แล้วกู้มาได้บางส่วน = ข้อมูลไม่ครบ
    let truncatedBatches = []; // ช่วงหน้าที่ถูกตัด — บอกผู้ใช้ให้แปลงซ้ำเฉพาะช่วงนี้
    try {
        if (batches.length === 1 && !forceImagePath) {
            // ── ทั้งไฟล์ในครั้งเดียว: native PDF ผ่าน proxy ──
            statusEl.textContent = 'กำลังอ่านไฟล์ PDF…';
            const pdfB64 = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result.split(',')[1]);
                reader.onerror = reject;
                reader.readAsDataURL(file);
            });
            statusEl.textContent = 'กำลังส่ง PDF ให้ระบบแปลง (key กลาง)…';
            try {
                const raw = await convertBatchViaGAS(buildConverterPrompt(additionalPrompt, '', allowedCats, forcedCat0, detected.expected, 1, clinicalOpts), { pdfB64 });
                const parsed = parseGeminiResponse(raw, dbConverterWarn);
                if (parsed.meta && parsed.meta.source === 'partial') {
                    truncated = true;
                    truncatedBatches = [{ start: 1, end: currentPdfDoc.numPages }];
                }
                allQuestions.push(...parsed.questions);
            } catch (err) {
                if (!String(err.message).includes('RECITATION')) throw err;
                // ทั้งไฟล์โดนตัวกรอง recitation → auto-fallback: แบ่งเป็นชุดรูปหน้าละ 4 ให้รอดเป็นรายชุด
                statusEl.textContent = 'โดนตัวกรอง recitation — ลองใหม่แบบแบ่งชุดเล็ก (4 หน้า/ชุด)…';
                const total = currentPdfDoc.numPages;
                const small = [];
                for (let s = 1; s <= total; s += 4) small.push({ start: s, end: Math.min(s + 3, total) });
                const res = await convertImageBatches(small, additionalPrompt, statusEl, allowedCats, forcedCat0, detected, clinicalOpts);
                allQuestions.push(...res.questions);
                failedBatches = res.failed;
                erroredBatches = res.errored;
                shortBatches = res.shortBatches;
                aborted = res.aborted || null;
                if (res.truncated) truncated = true;
                truncatedBatches = res.truncatedBatches;
                if (allQuestions.length === 0) throw err; // โดนทุกชุด — โยน error เดิมพร้อมคำแนะนำ
            }
        } else {
            // ── หลายชุด: ข้อเยอะเกิน 1 คำขอ หรือไฟล์ >14MB (ส่ง PDF ดิบไม่ได้) ──
            // render หน้าเป็นภาพ ส่ง 1 POST ต่อชุด — โมเดล "เห็นเฉพาะหน้าของชุดนั้น" จึงข้ามข้อไม่ได้เชิงโครงสร้าง
            // (ถ้าแนบ PDF ทั้งไฟล์แล้วสั่งเป็นข้อความว่า "เอาเฉพาะหน้า X-Y" โมเดลไม่ทำตามได้ — ซึ่งคือบั๊กที่กำลังแก้อยู่)
            // backend (convertPdfBatch) ปฏิเสธถ้า images.length > 20 → ต้องไม่ให้ชุดไหนยาวเกิน 15 หน้า
            const MAX_PAGES_PER_POST = 15;
            const imgBatches = [];
            batches.forEach(b => {
                for (let s = b.start; s <= b.end; s += MAX_PAGES_PER_POST) {
                    imgBatches.push({ start: s, end: Math.min(s + MAX_PAGES_PER_POST - 1, b.end) });
                }
            });
            const res = await convertImageBatches(imgBatches, additionalPrompt, statusEl, allowedCats, forcedCat0, detected, clinicalOpts);
            allQuestions.push(...res.questions);
            failedBatches = res.failed;
            erroredBatches = res.errored;
            shortBatches = res.shortBatches;
            aborted = res.aborted || null;
            if (res.truncated) truncated = true;
            truncatedBatches = res.truncatedBatches;
            if (allQuestions.length === 0 && failedBatches.length > 0) {
                throw new Error('ทุกชุดโดนตัวกรอง recitation ของ Gemini — ลองกดแปลงซ้ำอีกครั้ง');
            }
        }
    } finally {
        if (progressEl) progressEl.classList.add('d-none');
    }

    // Sanitize every question's category — คง CategoryID ที่ตรงกับหัวข้อจริงไว้ทั้งดุ้น
    // จุดรวมทุกเส้นทาง (native PDF / image batches / กู้คืน MAX_TOKENS) — ล้างโจทย์ที่นี่ที่เดียว
    allQuestions.forEach(q => {
        // ตัวคั่น /// — choices แบบ array (บางรุ่นคืนมาแบบนี้) ล้างทีละตัวก่อน join; แบบ string แยกไม่ได้ว่า /// ตัวไหนเป็นตัวคั่น จึงปล่อยไว้
        if (Array.isArray(q.choices)) q.choices = q.choices.map(stripDelimiter).join('///');
        q.answer = stripDelimiter(q.answer);
        q.problem = stripDelimiter(q.problem);
        q.explain = stripDelimiter(q.explain);
        extractFillTags(q);
        q.problem = stripImagePlaceholder(stripChoiceTail(q.problem, q.choices));
        q.choices = stripChoiceLetters(q.choices);
        q.answer = sanitizeAnswer(q.answer, q.choices);
        q.explain = stripExplainIntro(q.explain);
        q.category = sanitizeCategory(q.category, fileStem, allowedIds);
        if (clinicalOpts && clinicalOpts.mode === 'nl2') q.category = mapNl2Specialty(q.category, subjId); // T2.3: นอก 12 สาขา → Uncategorized
        q.category = enforceKnownTopic(q.category, subjId, allowedIds); // Task 1: block invented topic IDs
        if (forcedCat0) q.category[0] = forcedCat0; // ชิปผู้ใช้ = เด็ดขาด แม้ Gemini เขียนมาอย่างอื่น
        // ข้อสอบ clinic/Compre (Y4–Y6) = category[0] อย่างเดียว — ไม่มีหัวข้อบรรยาย ห้ามให้ AI ตั้งหัวข้อเอง (กลุ่มผี "RADIO and CLINICAL")
        const ck = effGroup.clinic && effGroup.clinic.kind;
        if (forcedCat0 && (ck === 'clinic' || ck === 'compre')) q.category = [forcedCat0];
    });

    // Autonomous AI Self-Correction Loop — ลองให้ Gemini แก้ข้อที่ยัง Uncategorized เองก่อน
    // แสดงผลให้แอดมินเห็น (Smart Uncategorized Suggestions dropdown, converter.js)
    for (let attempt = 0; attempt < MAX_UNCATEGORIZED_REFINE_ATTEMPTS; attempt++) {
        const stillUncategorized = allQuestions.some(q =>
            Array.isArray(q.category) && /_Uncategorized$/.test(String(q.category[1] || '')));
        if (!stillUncategorized) break;
        statusEl.textContent = `กำลังให้ AI ทบทวนหัวข้อที่ยังไม่ชัดเจนอีกครั้ง (รอบ ${attempt + 1}/${MAX_UNCATEGORIZED_REFINE_ATTEMPTS})…`;
        const fixedCount = await refineUncategorizedCategories(allQuestions, allowedCats, attempt);
        if (fixedCount === 0) break; // ไม่คืบหน้า — เหลือให้แอดมินเลือกเองจาก dropdown
    }

    statusEl.textContent = `กำลังโหลดข้อมูล ${allQuestions.length} ข้อ…`;
    await groupAndFeedToProcessAll(allQuestions, fileStem);

    // เทียบจำนวนที่นับได้จาก PDF กับที่แปลงได้จริง — detected.expected เป็นค่าขั้นต่ำ
    // ถ้ายังขาด แปลว่าโมเดลออกข้อไม่ครบ (ไม่ใช่แค่ถูกตัด) — ต้องบอกผู้ใช้ ห้ามรายงานว่าสำเร็จเฉย ๆ
    const missing = detected.expected > 0 ? Math.max(0, detected.expected - allQuestions.length) : 0;
    // เลขข้อขาดช่วง — จับเคสที่ "จำนวนรวมถึงเกณฑ์" แต่ข้อตรงกลางหาย (โมเดลข้ามข้อ/ออกซ้ำ)
    // หลายตอน: expected เป็นผลรวมทุกตอน ไม่ใช่เลขข้อสูงสุด — ห้ามใช้ขยายขอบบน (จะได้ช่องโหว่ปลอมท้ายไฟล์)
    const numberGaps = findQuestionNumberGaps(allQuestions, detected.sections > 1 ? 0 : detected.expected);
    if (numberGaps.length > 0) {
        convDiagnostics.push({ label: 'number-gaps', missingNumbers: numberGaps });
        console.warn(`⚠️ ตรวจพบข้อสอบตกหล่น: ข้อ ${numberGaps.join(', ')} หายไป`);
    }

    statusEl.textContent = aborted
        ? `⚠️ หยุดกลางคันที่ชุด ${aborted.atBatch}/${aborted.totalBatches} — เก็บได้ ${allQuestions.length} ข้อ (${aborted.message})`
        : erroredBatches.length > 0
        ? `⚠️ แปลงได้ ${allQuestions.length} ข้อ — ${erroredBatches.length} ชุดแปลงไม่สำเร็จ: หน้า ${erroredBatches.map(b => `${b.start}-${b.end}`).join(', ')} (แปลงซ้ำเฉพาะช่วงนี้ได้)`
        : failedBatches.length > 0
        ? `⚠️ แปลงได้ ${allQuestions.length} ข้อ (ข้าม ${failedBatches.length} ชุดที่โดน recitation: หน้า ${failedBatches.map(b => `${b.start}-${b.end}`).join(', ')})`
        : truncated
            ? `⚠️ แปลงได้ ${allQuestions.length} ข้อ — คำตอบถูกตัดกลางคัน ข้อมูลอาจไม่ครบ`
            : missing > 0
                ? `⚠️ แปลงได้ ${allQuestions.length} ข้อ จากที่นับได้ ${detected.expected} ข้อ — ขาดไป ${missing} ข้อ`
                : numberGaps.length > 0
                    ? `⚠️ แปลงได้ ${allQuestions.length} ข้อ — ตรวจพบข้อสอบตกหล่น: ข้อ ${numberGaps.slice(0, 10).join(', ')} หายไป`
                    : `✅ แปลงสำเร็จ ${allQuestions.length} ข้อ`;

    // กฎข้อ 9: หมายเหตุ "AI เติมเอง" ไม่ลงชีต — โชว์ที่นี่ก่อนกดบันทึกเท่านั้น
    const aiFilled = allQuestions.filter(q => q.aiFill)
        .map(q => ({ problem: String(q.problem || '').slice(0, 60), aiFill: q.aiFill }));
    if (aiFilled.length) {
        convDiagnostics.push({ label: 'ai-fill', questions: aiFilled });
        console.table(aiFilled);
        statusEl.textContent += ` · ⚠️ AI เติมข้อความเอง ${aiFilled.length} ข้อ (ตรวจก่อนบันทึก — รายการใน console: convDiagnostics)`;
    }

    return {
        total: allQuestions.length,
        failedBatches: failedBatches,
        erroredBatches: erroredBatches,
        truncated: truncated,
        truncatedBatches: truncatedBatches,
        numberGaps: numberGaps,
        expected: detected.expected,
        missing: missing,
        shortBatches: shortBatches,
        aborted: aborted,
        batchCount: batches.length,
        diagnostics: convDiagnostics
    };
}
