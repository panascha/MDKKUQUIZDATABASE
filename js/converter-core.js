// ─────────────────────────────────────────────────────
// JS/CONVERTER-CORE.JS  — pure converter helpers (no DOM, no globalData, no Swal)
// ย้ายมาจาก gemini.js แบบ behavior-preserving: prompt builder, response parser, field cleaners
// ชื่อ global เดิมทั้งหมด — โหลดก่อน gemini.js (ดู index.html)
// parseGeminiResponse / validateCategoryFormat รับ onWarn(w) แทนการเรียก Swal ตรง:
//   w = { type:'partial', recovered:N } | { type:'category_format', malformed:[...] }
// ไม่ส่ง onWarn = เงียบ
// ─────────────────────────────────────────────────────

// รายการหัวข้อบรรยายที่บังคับให้ Gemini เลือกลง category[1] — คัดลอก CategoryID มาเป๊ะ ห้ามแต่งเอง
// allowedCats: [{CategoryID, CategoryName}] จาก getExistingCategoriesForSubject
function buildAllowedTopicsBlock(allowedCats) {
    if (!allowedCats || allowedCats.length === 0) return '';
    const lines = allowedCats.map(c => `- ${c.CategoryID}`).join('\n');
    return `

**สำคัญที่สุด — บังคับใช้แทนกฎข้อ 6:** category[1] ต้องเป็นหนึ่งใน CategoryID หัวข้อบรรยายด้านล่างนี้เท่านั้น
คัดลอกข้อความ CategoryID มาทั้งดุ้นแบบเป๊ะ (ทุกช่องว่าง ทุกตัวอักษร ทั้งไทยและอังกฤษ) ห้ามแต่งใหม่ ห้ามย่อ ห้ามแก้ไข:
${lines}
ถ้าข้อไหนไม่เข้ากับหัวข้อใดเลย ให้เลือกหัวข้อที่ "ใกล้เคียงที่สุด" จากรายการนี้ — ห้ามสร้าง CategoryID ใหม่เด็ดขาด`;
}

// สร้าง converter prompt (ส่งไปกับ convertPdfBatch — backend forward ให้ Gemini ตรงๆ)
// pageNote: ใช้กับ batch แบบรูปหน้ากระดาษ เพื่อบอกเลขหน้าจริงให้ pageHint ถูกต้อง
// allowedCats: หัวข้อบรรยายจริงของวิชานี้ — ถ้ามี จะบังคับ category[1] ให้เลือกจากรายการ
// forcedCat0: examGroup ที่ผู้ใช้เลือกจากชิป (edit 3) — บังคับ category[0] ชนะการเดาจากชื่อไฟล์
// expectCount: จำนวนข้อที่นับได้จาก text layer ของชุดนี้ — บอกโมเดลตรง ๆ ว่าต้องได้กี่ข้อ
// qFrom: เลขข้อแรกของชุดนี้ (จาก detectQuestionCount) — ใส่ช่วง "ข้อ X ถึงอย่างน้อยข้อ Y" ให้โมเดลไล่ครบ
// ── T2.2: บล็อกกฎเสริมสำหรับข้อสอบ clinic rotation / NL2 / นโยบายเฉลย [KEY] (#11, #19) ──
// opts = { mode: 'clinic' | 'nl2' | '' (เดาจาก forcedCat0 ถ้าว่าง), keyTier: 'faculty' | 'recall' | '' }
//   keyTier 'faculty' = เฉลยอาจารย์/Formative (ล็อก), 'recall' = เฉลยรุ่นพี่ (baseline), '' = ไม่มีไฟล์เฉลย
// ไม่ส่ง opts และ forcedCat0 ไม่เข้ารูป clinic/NL2 → คืน '' (prompt เดิมไม่เปลี่ยน)
const NL2_SPECIALTIES = ['Internal Medicine', 'Pediatrics', 'Obstetrics and Gynecology', 'Surgery', 'Psychiatry', 'Emergency Medicine', 'Forensic Medicine', 'Orthopedics and Rehabilitation Medicine', 'Otolaryngology', 'Ophthalmology', 'Preventive Medicine and Family Medicine', 'Ethics'];
// T2.3: enum → suffix ของ CategoryID `<NL2>_SPEC_<suffix>` (กลุ่ม AccordionGroup "NL2 Specialty")
const NL2_SPEC_SUFFIX = {
    'Internal Medicine': 'IM', 'Pediatrics': 'PED', 'Obstetrics and Gynecology': 'OBGYN', 'Surgery': 'SURG',
    'Psychiatry': 'PSYCH', 'Emergency Medicine': 'ER', 'Forensic Medicine': 'FORENSIC',
    'Orthopedics and Rehabilitation Medicine': 'ORTHO', 'Otolaryngology': 'ENT', 'Ophthalmology': 'EYE',
    'Preventive Medicine and Family Medicine': 'PREVMED', 'Ethics': 'ETHICS'
};

function buildClinicalBlock(opts, forcedCat0) {
    opts = opts || {};
    let mode = opts.mode === 'none' ? '' : (opts.mode || '');
    if (!mode && opts.mode !== 'none' && forcedCat0) {
        if (/^NL2_/.test(forcedCat0)) mode = 'nl2';
        else if (/^[A-Z]+\d_\d{2}MCQ(MID|FIN)?_[A-Z0-9]+/.test(forcedCat0)) mode = 'clinic';
    }
    const keyTier = opts.keyTier;
    const hasKeyOpt = 'keyTier' in opts;
    if (!mode && !hasKeyOpt) return '';
    let out = '';
    if (mode === 'clinic') {
        out += `\n\n**ข้อสอบ Clinical Rotation (บังคับใช้แทนกฎข้อ 5-6):**
- มีเฉพาะข้อสอบ MCQ — ข้ามส่วน MEQ/CRQ/SAQ/Essay ทั้งหมด ไม่ต้องแปลง
- category[0] รูปแบบ <SUBJ>_<batch>MCQ[MID|FIN]_<ROT> เช่น "SX4_46MCQFIN_ROTCD", "MED4_49MCQ_ROTA" (MID = กลางภาค, FIN = ปลายภาค, ไม่มี = ไม่แยก)
  ห้ามเดาหรือสร้างรหัส rotation/ระดับ (MID/FIN) เอง — ใช้ค่าที่ระบบบังคับไว้เท่านั้น ถ้าไม่มีให้ใช้ตามชื่อไฟล์ที่เห็นตรงๆ
- category[1] รูปแบบ "<SUBJ>_CLINICAL_<หัวข้อ>" (กลุ่มวิชาย่อย = CLINICAL เสมอ)
- ข้อ Spot diagnosis / identification (ดูภาพหรือสิ่งตรวจพบแล้วตอบชื่อโรค/โครงสร้าง ไม่มีตัวเลือก A-E ในต้นฉบับ) ใช้กฎนี้แทนกฎข้อ 8 สำหรับข้อกลุ่มนี้ (ข้อ MCQ 5 ตัวเลือกปกติให้แปลงตามเดิมทุกข้อ):
  - เก็บข้อ Spot เฉพาะเมื่อ (ก) มีเฉลยชัดเจนในไฟล์ PDF หรือในไฟล์เฉลย [KEY] หรือ (ข) ภาพ/สิ่งตรวจพบเป็น pathognomonic และมั่นใจสูง (landmark หรือ textbook lesion ที่ชัดเจน)
  - ข้อ Spot ที่ภาพกำกวม ความละเอียดต่ำ หรือไม่มีเฉลยและไม่มั่นใจ ให้ข้ามทั้งข้อ ไม่ต้องคืนใน questions ห้ามเดา และไม่ต้องนับรวมใน meta.converted (ข้อ Spot ไม่อยู่ภายใต้กฎ "ข้อที่ไม่มีเฉลย (Recall)" ที่ให้วิเคราะห์หาคำตอบเอง ด้านล่าง — ใช้เกณฑ์เก็บ/ข้ามข้างต้นเท่านั้น)
  - ข้อ Spot ที่เก็บ: ตั้งคำตอบที่ตรวจสอบแล้วเป็น answer แล้วสร้างตัวลวง 4 ข้อ (differential diagnosis ที่สมเหตุสมผลทางคลินิก) ให้ choices ครบ 5 ตัวเลือก (A-E) — ห้ามระบุในตัวเลือกว่าข้อใดสร้างโดย AI
  - ข้อ Spot ที่เก็บ: ขึ้นต้น problem ด้วยแท็กนี้ตรงเป๊ะทุกตัวอักษร แล้วจึงตามด้วยโจทย์ ห้ามดัดแปลง ห้ามใส่ลงใน choices:
    "[⚠️ ข้อสอบ Spot Diagnosis: เสริมตัวลวงทางการแพทย์โดย AI จากภาพ/เฉลยจริง] "
    ใช้แทนแท็กเพิ่มตัวเลือกในกฎข้อ 9 และแท็ก Recall สำหรับข้อกลุ่มนี้ (ห้ามใส่หลายแท็กในข้อเดียวกัน)
  - ข้อ Spot ที่มีภาพ ให้ตั้ง img = "require_img" ตามกฎข้อ 4 และคงข้อความอ้างอิงรูปใน problem ตามกฎข้อ 1.3`;
    } else if (mode === 'nl2') {
        out += `\n\n**ข้อสอบ NL2 (บังคับใช้แทนกฎข้อ 6):** category[1] ต้องเลือกจาก 12 สาขาต่อไปนี้เท่านั้น — คัดลอกชื่อตรงเป๊ะ ห้ามสร้างชื่ออื่น ห้ามแปล ห้ามใช้ ANA/BIOCHEM/PHYSIO ฯลฯ:
${NL2_SPECIALTIES.map(s => `- ${s}`).join('\n')}
เลือกสาขาที่ตรงกับแก่นของโจทย์มากที่สุดเพียงหนึ่งสาขา`;
    }
    if (hasKeyOpt || mode) {
        if (keyTier === 'faculty') {
            out += `\n\n**นโยบายเฉลย (Tier 1 — เฉลยอาจารย์/Formative):** ไฟล์เฉลย [KEY] ที่แนบมาคือคำตอบที่ถูกต้อง — answer ต้องตรงตามเฉลยเท่านั้น ห้ามเปลี่ยนแม้คิดว่าผิด
ให้ explain อธิบายกลไก/พยาธิสภาพที่สนับสนุนคำตอบตามเฉลย`;
        } else if (keyTier === 'recall') {
            out += `\n\n**นโยบายเฉลย (Tier 2 — เฉลยรุ่นพี่/Recall):** ไฟล์เฉลย [KEY] ที่แนบมาจัดทำโดยรุ่นพี่ ถือเป็นคำตอบตั้งต้น ไม่ใช่คำตอบที่ล็อก
ให้ตรวจสอบกับ Guideline ปัจจุบัน (CPG, Harrison, Nelson, UpToDate ฯลฯ):
- ถ้าเฉลยสอดคล้อง → ใช้ตามเฉลย อธิบายตามปกติ
- ถ้าขัดกับ Guideline → คง answer เป็นคำตอบของรุ่นพี่ไว้เป็นค่าเริ่มต้น แต่ให้ explain ขึ้นต้นด้วยแท็ก
  "[⚠️ ข้อสังเกตเฉลยรุ่นพี่: เฉลยเดิมระบุข้อ X แต่ตาม Guideline ปัจจุบันของ <แหล่งอ้างอิง> คำตอบที่ถูกต้องควรเป็นข้อ Y เนื่องจาก <เหตุผล>]" แล้วจึงอธิบายต่อในย่อหน้าเดียวกัน`;
        }
        out += `\n\n**ข้อที่ไม่มีเฉลย หรือตัวเลือกเป็น "xx" (ข้อสอบ Recall):**
- ถ้าข้อใดไม่มีในไฟล์เฉลย หรือไม่มีเฉลยเลย หรือมีตัวเลือกเป็น "xx" ให้วิเคราะห์โจทย์ทางคลินิกเพื่อหาคำตอบเอง และสร้างตัวเลือกลวงที่สมเหตุสมผลแทนทุก "xx" ให้ครบ 5 ตัวเลือก (A-E)
- ห้ามระบุว่าตัวเลือกใดสร้างโดย AI — ให้ต่อท้าย problem ด้วยหมายเหตุรวมเพียงแท็กเดียวต่อข้อ ตรงเป๊ะ:
  " [⚠️ ข้อสอบ Recall: มีบางตัวเลือกและคำอธิบายที่เสริมความสมบูรณ์โดย AI]"
  ใช้แทนแท็กเพิ่มตัวเลือกในกฎข้อ 9 สำหรับข้อกลุ่มนี้ และห้ามใส่หมายเหตุรายตัวเลือกใน explain
- ประเด็นสุดท้ายของ explain (Clinical Pearl / Reference) ต้องอ้างอิงแหล่งที่เป็นทางการระบุชื่อชัดเจน เช่น Thai CPG, Nelson, Harrison's, Sabiston/Schwartz, Williams Obstetrics, UpToDate`;
    }
    return out;
}

function buildConverterPrompt(additionalPrompt, pageNote, allowedCats, forcedCat0, expectCount, qFrom, clinicalOpts) {
    const rangeNote = (expectCount > 0 && qFrom > 0)
        ? `\n   ชุดนี้เริ่มที่ข้อ ${qFrom} และไปถึงอย่างน้อยข้อ ${qFrom + expectCount - 1} — ต้องสกัดให้ครบทุกข้อตามลำดับ ห้ามข้ามข้อโดยเด็ดขาด`
        : '';
    const prompt = `คุณเป็น AI แปลงข้อสอบแพทย์จาก PDF เป็น JSON
ส่งกลับ JSON object นี้เท่านั้น — ไม่มี markdown, ไม่มีข้อความอื่น:
{
  "meta": {"source": "ชื่อไฟล์", "converted": <จำนวนข้อ>},
  "questions": [
    {
      "problem": "ข้อความโจทย์เต็ม คงเลขข้อเดิมจาก PDF ไว้ถ้ามี (ไม่มีรายการตัวเลือก)",
      "img": "" หรือ "require_img",
      "choices": "ตัวเลือก A///ตัวเลือก B///ตัวเลือก C///ตัวเลือก D///ตัวเลือก E",
      "answer": "ตัวเลือกที่ถูกต้อง",
      "explain": "คำอธิบายภาษาไทยผสมศัพท์การแพทย์ภาษาอังกฤษ",
      "category": ["ชื่อวิชา_กลุ่มข้อสอบ", "ชื่อวิชา_กลุ่มวิชาย่อย_หัวข้อ"],
      "pageHint": <หมายเลขหน้า PDF>,
      "select": "",
      "state": false,
      "aiFill": ""
    }
  ]
}

กฎที่ต้องทำตามอย่างเคร่งครัด:
1. choices ใช้ /// คั่นระหว่างตัวเลือก (5 ตัวเลือกถ้าเป็นไปได้) ห้ามใส่ "-" หรือเว้นว่างเป็นตัวเลือกเด็ดขาด —
   ถ้าต้นฉบับมีตัวเลือกไม่ครบ 5 ให้ใส่เท่าที่อ่านได้จริงเท่านั้น (choices สั้นกว่า 5 รายการได้ ห้ามเติม "-" ยัดให้ครบ)
1.1 problem ต้องมีเฉพาะข้อความโจทย์ ห้ามมีรายการตัวเลือก (A. B. C. …) ปนอยู่ — ตัวเลือกอยู่ใน choices เท่านั้น
1.2 problem ต้องคงเลขข้อเดิมจากต้นฉบับ PDF ไว้ตรงตามที่ปรากฏ (เช่น "1.", "2)", "ข้อ 3.") ห้ามตัดออกหรือแก้รูปแบบ
1.3 ถ้าโจทย์อ้างอิงรูปภาพด้วยเลข (เช่น "Figure 1", "รูปที่ 2", "ภาพที่ 3") ให้คงข้อความอ้างอิงนั้นไว้ใน problem
    ตรงตามที่ปรากฏ — ใช้จับคู่รูปภาพที่ถูกต้องกับข้อคำถามในขั้นตอนถัดไป ห้ามตัดทิ้งหรือสรุปใหม่
1.4 ข้อมูล lab / vital signs / ABG / CSF / electrolyte ที่เป็นคู่ "ชื่อ ค่า" ให้เขียนใน problem เป็นบรรทัดละ 1 รายการ รูปแบบ "ชื่อ: ค่า หน่วย"
    ห้ามใช้ | ห้ามจัดคอลัมน์ด้วยช่องว่างหรือ tab ห้ามเว้นบรรทัดว่าง คงชื่อ ค่า หน่วยตามต้นฉบับ — ถ้าต้นฉบับเขียนต่อกันในประโยคให้คงเป็นประโยคเดิม
1.5 ตารางตั้งแต่ 3 คอลัมน์ขึ้นไป (จับคู่ / matrix / staging) ให้เขียนเป็น markdown table มาตรฐาน: แถวหัว, แถวคั่น |---|---|---|, แถวข้อมูล
    แต่ละแถวอยู่บรรทัดของตัวเอง ขึ้นต้นและลงท้ายด้วย | จำนวนเซลล์เท่ากันทุกแถว ขึ้นบรรทัดใหม่ก่อนและหลังตาราง ห้ามใส่ | หรือ /// ในเซลล์ ห้ามใช้ HTML
    ตารางซับซ้อน (merge cell / หัวหลายชั้น) หรือเป็นรูป ให้ใช้ img = "require_img" ตามข้อ 4
2. answer ต้องตรงกับข้อความใน choices แบบตรงเป๊ะทุกตัวอักษร ห้ามมีตัวอักษรตัวเลือกนำหน้า (เช่น "A. ", "b) ")
   ปนอยู่ใน answer เด็ดขาด — คัดลอกเฉพาะเนื้อความของตัวเลือกที่ถูกต้องมาเท่านั้น
3. explain ต้องเขียนเป็น "ภาษาไทยผสมศัพท์ทางการแพทย์ภาษาอังกฤษ" — ห้ามใช้ภาษาอังกฤษอย่างเดียว
   โครงสร้าง explain ต้องเป็นย่อหน้าเดียวต่อเนื่อง (ไม่แบ่งบรรทัด) ครอบคลุม 4 ประเด็นต่อไปนี้ แต่ห้ามเขียนหัวข้อ
   หรือป้ายชื่อประเด็นลงในเนื้อหาจริง (เช่น ห้ามมีคำว่า "ส่วนที่ 1" ปรากฏในข้อความ):
   - กลไก/พยาธิสภาพ หรือประเด็นการวินิจฉัยที่เป็นแก่นของข้อนี้ — อธิบายเป็น causal chain แบบเหตุ-ผลต่อเนื่อง (A → B → C) ว่าทำไมแต่ละขั้นตอนจึงเกิดขึ้น
   - เหตุผลที่คำตอบถูก — ชี้ไปที่จุดสำคัญ/keyword ในโจทย์หรือรูปภาพที่บ่งบอกคำตอบ
   - อธิบายว่าทำไมตัวลวงอื่นถึงผิด (เช่น "ส่วนข้อ B ผิดเพราะ..." "ข้อ C ไม่ใช่เพราะ...")
   - Clinical Pearl, Guideline หรือ keyword สำคัญอื่นๆ ที่เกี่ยวข้องกับข้อนี้ ที่ต้องรู้
   **ห้ามขึ้นต้น explain ด้วยวลีซ้ำ ๆ เช่น "แนวคิดหลักคือ...", "แนวคิดหลักของ...คือ...",
   "เหตุผลที่คำตอบถูกเนื่องจาก..." — ให้เริ่มประโยคแรกด้วยเนื้อหาการวินิจฉัย/กลไกของโรคโดยตรงเป็นภาษาธรรมชาติ**
   3.1 **กรณีเฉลยถูกมากกว่า 1 ข้อ:** ถ้า answer key ในไฟล์ PDF ทำเครื่องหมายว่าถูกได้มากกว่า 1 ตัวเลือก หรือต้นฉบับระบุว่าเป็นข้อให้คะแนนฟรี/เฉลยถูกหลายข้อ
      ให้ขึ้นต้น explain ด้วยแท็ก **[⚠️ หมายเหตุข้อสอบจริง]:** ชี้แจงสั้นๆ ว่าทำไมตัวเลือกเหล่านั้นถึงถูกได้ทั้งคู่ และทำไมจึงตั้ง answer ที่เลือกเป็นเฉลยหลัก
      (เช่น เป็น First-line treatment / Gold standard ตาม Guideline ปัจจุบัน) แล้วจึงอธิบายกลไกต่อในย่อหน้าเดียวกัน — ต้องขึ้นต้นเป็นแท็กนี้เท่านั้น ไม่ขัดกับกฎห้ามวลีเปิดซ้ำข้างต้น
      ห้ามอนุมานเงื่อนไขนี้เองจากความรู้สึกว่าโจทย์กำกวมถ้า PDF ไม่ได้ระบุ และห้ามใส่ /// ในข้อความหมายเหตุ
4. img ใส่ "require_img" ถ้าโจทย์มีรูปภาพ/กราฟ/ตารางที่จำเป็นต้องดูเพื่อตอบ
5. category[0]: "ชื่อย่อวิชา_กลุ่มข้อสอบ" รูปแบบ SubjectCode_ExamGroup เช่น "GI_51MCQ1", "CVS_50FMT", "RESP_52QUIZ2", "NS_51LAB", "HEMATO_51MCQ1"
6. category[1]: "ชื่อย่อวิชา_กลุ่มวิชาย่อย_หัวข้อ" โดยกลุ่มวิชาย่อยต้องเป็นหนึ่งใน: ANA, BIOCHEM, PHYSIO, MICRO, PARASITO, PATHO, PHARM, RADIO, CLINICAL
7. ไม่แปลหรือเปลี่ยนภาษาของโจทย์ — ข้อความตรงตาม PDF
8. **ความครบถ้วนสำคัญที่สุด — ต้องแปลงให้ครบทุกข้อที่ปรากฏในไฟล์/รูปที่แนบมา**
   ห้ามข้ามข้อ ห้ามเลือกมาเฉพาะบางข้อ ห้ามสรุปย่อ และห้ามหยุดกลางคัน
   ถ้าเอกสารมี N ข้อ ต้องคืน questions ครบทั้ง N รายการ และ meta.converted ต้องเท่ากับ N
   ถ้าข้อไหนอ่านไม่ชัดหรือตัวเลือกไม่ครบ ให้ใส่เท่าที่อ่านได้ — ต้องมีรายการของข้อนั้นอยู่เสมอ ห้ามตัดทิ้ง
   เขียน explain ให้กระชับได้ แต่ต้องครบทุกข้อ — "ครบทุกข้อ" สำคัญกว่า "อธิบายยาว"
9. ถ้าโจทย์ต้นฉบับไม่สมบูรณ์ (ประโยคขาดหาย/พิมพ์ตกหล่น/อ่านไม่ครบ) และคุณต้องเติมข้อความให้สมบูรณ์เพื่อให้อ่านเข้าใจได้
   ให้ใส่สรุปสั้นๆ ว่าเติมอะไรไปในช่อง "aiFill" ของข้อนั้น (ข้อที่ไม่ได้เติมอะไร ให้ "aiFill": "")
   ห้ามเขียนแท็กหรือหมายเหตุแบบ [⚠️ ...] ลงใน problem, choices, answer หรือ explain เด็ดขาด — ช่องเหล่านี้นักศึกษาเห็นตรงๆ
   ถ้าสิ่งที่เติมคือ "ตัวเลือก" ให้ครบ 5 — ใส่ "aiFill": "เพิ่มตัวเลือกเพื่อให้ตัวเลือกครบ 5 ตัวเลือก"
   แล้วระบุตัวเลือกที่เติมไว้เป็นย่อหน้าสุดท้ายของ explain ในรูปแบบ "*(หมายเหตุ: ตัวเลือกที่สร้างเสริมคือ <ตัวเลือกที่เติม เช่น E. Tamsulosin>)*"
   ถ้าตัวเลือกขาดหายและไม่ได้เติม ให้เว้นไว้ตามกฎข้อ 1${expectCount > 0 ? `\n\n**จำนวนข้อขั้นต่ำ:** ชุดนี้นับได้ "อย่างน้อย" ${expectCount} ข้อ (อาจมีมากกว่านี้)
   ต้องคืน questions ไม่น้อยกว่า ${expectCount} รายการ และถ้าเห็นข้อมากกว่านั้น ให้คืนมาให้ครบทุกข้อที่เห็น — ห้ามหยุดที่ ${expectCount}${rangeNote}` : ''}${forcedCat0 ? `\n\n**บังคับใช้แทนกฎข้อ 5:** category[0] ของทุกข้อต้องเป็น "${forcedCat0}" เท่านั้น — คัดลอกตรงเป๊ะ ห้ามเปลี่ยน` : ''}${buildClinicalBlock(clinicalOpts, forcedCat0)}${buildAllowedTopicsBlock(allowedCats)}${pageNote ? '\n' + pageNote : ''}${additionalPrompt ? '\n' + additionalPrompt : ''}`;

    return prompt;
}

// Port of Python extract_valid_questions_from_broken_json
// ผล AI อ่านมาจาก PDF ของคนอื่น และ response นี้ไม่ผ่าน cleanDeep ใน api.js — กรองตรงทางออกเดียวของทุกเส้นทางแปลง (REAL โหลดไฟล์นี้ด้วย)
function cleanConverterQuestions(questions) {
    return typeof window !== 'undefined' && window.cleanDeep ? window.cleanDeep(questions) : questions;
}

// Brace-depth scanner — extracts valid {problem/choices} objects from truncated JSON
// ต้องเริ่มสแกน "ข้างใน" array questions: รูปแบบที่ prompt บังคับคือ {"meta":…,"questions":[…]}
// ถ้าเริ่มที่ index 0 depth จะไม่มีวันกลับมา 0 (object นอกสุดถูกตัดหาย) → กู้ได้ 0 ข้อเสมอ
// ข้าม { } ที่อยู่ในสตริง (เช่น สูตร/วงเล็บปีกกาใน explain) ไม่งั้นนับ depth เพี้ยน
function recoverQuestionsFromJSON(raw) {
    const text = String(raw || '');
    const questions = [];

    const qKey = text.search(/"questions"\s*:\s*\[/);
    const bracket = qKey === -1 ? -1 : text.indexOf('[', qKey);
    let i = bracket === -1 ? 0 : bracket + 1;

    let depth = 0;
    let start = null;
    let inStr = false;
    let esc = false;

    for (; i < text.length; i++) {
        const ch = text[i];
        if (inStr) {
            if (esc) esc = false;
            else if (ch === '\\') esc = true;
            else if (ch === '"') inStr = false;
            continue;
        }
        if (ch === '"') { inStr = true; continue; }
        if (ch === '{') {
            if (depth === 0) start = i;
            depth++;
        } else if (ch === '}') {
            depth--;
            if (depth === 0 && start !== null) {
                const objStr = text.substring(start, i + 1);
                try {
                    const obj = JSON.parse(objStr);
                    if (obj.problem || obj.choices) questions.push(obj);
                } catch (e) {}
                start = null;
            } else if (depth < 0) {
                depth = 0; start = null; // } ปิด array/object ที่ครอบอยู่ — เริ่มนับใหม่
            }
        }
    }
    return cleanConverterQuestions(questions);
}

// Parse Gemini response with 4-tier fallback
// Returns {meta?, questions: [...]}
function parseGeminiResponse(rawText, onWarn) {
    let result = null;

    // Already parsed (recovery path from MAX_TOKENS handling)
    if (typeof rawText === 'object' && rawText.questions) {
        result = rawText;
    } else {
        // Tier 1: direct JSON.parse
        try {
            const cleaned = rawText.replace(/^```json\s*/i, '').replace(/\s*```$/, '').trim();
            const obj = JSON.parse(cleaned);
            if (obj.questions) {
                result = obj;
            } else if (Array.isArray(obj)) {
                result = { questions: obj };
            } else {
                // Handle old {CategoryID: [...]} flat format
                const keys = Object.keys(obj);
                if (keys.length > 0 && Array.isArray(obj[keys[0]])) {
                    const questions = [];
                    for (const [catId, qs] of Object.entries(obj)) {
                        if (Array.isArray(qs)) qs.forEach(q => {
                            if (!q.category) q.category = [catId];
                            questions.push(q);
                        });
                    }
                    result = { questions };
                }
            }
        } catch (e) {}

        // Tier 2: find outer {}
        if (!result) {
            const firstBrace = rawText.indexOf('{');
            const lastBrace = rawText.lastIndexOf('}');
            if (firstBrace !== -1 && lastBrace > firstBrace) {
                try {
                    const obj = JSON.parse(rawText.substring(firstBrace, lastBrace + 1));
                    if (obj.questions) {
                        result = obj;
                    } else if (Array.isArray(obj)) {
                        result = { questions: obj };
                    }
                } catch (e) {}
            }
        }

        // Tier 3: find outer []
        if (!result) {
            const firstBracket = rawText.indexOf('[');
            const lastBracket = rawText.lastIndexOf(']');
            if (firstBracket !== -1 && lastBracket > firstBracket) {
                try {
                    const arr = JSON.parse(rawText.substring(firstBracket, lastBracket + 1));
                    if (Array.isArray(arr)) result = { questions: arr };
                } catch (e) {}
            }
        }

        // Tier 4: brace-depth recovery
        if (!result) {
            const recovered = recoverQuestionsFromJSON(rawText);
            if (recovered.length > 0) {
                if (onWarn) onWarn({ type: 'partial', recovered: recovered.length });
                // source:'partial' = ข้อมูลไม่ครบ — ต้องส่งต่อถึงหน้าสรุป ห้ามรายงานว่า "ครบถ้วน"
                result = { meta: { source: 'partial', converted: recovered.length }, questions: recovered };
            }
        }
    }

    if (!result) {
        throw new Error('Gemini ส่ง JSON ไม่ถูกต้อง: ' + rawText.substring(0, 300));
    }

    cleanConverterQuestions(result.questions);

    // Validate category[0] format (non-blocking warning)
    validateCategoryFormat(result.questions, onWarn);

    return result;
}

// ตัดรายการตัวเลือกที่ Gemini แถมมาท้ายโจทย์ — ตัดเฉพาะจุดที่ตามด้วย choices[0] จริงเท่านั้น
// ตรวจแบบ startsWith กับตัวเลือกแรก → ไม่ตัดโจทย์ที่มีรายการ A. B. ของตัวเอง (เช่น ค่า lab)
function stripChoiceTail(problem, choicesRaw) {
    const text = String(problem || '').trim();
    const norm = s => String(s).replace(/\s+/g, ' ').trim().toLowerCase();
    // ตัดหัวตัวอักษรออกจากตัวเลือกแรกด้วย (บางครั้ง Gemini เขียน "A. Dengue" ลง choices ทั้งดุ้น)
    const first = norm(String(choicesRaw || '').split('///')[0]).replace(/^[a-eก-ฅ]\s*[.)]\s*/, '');
    if (!first || !text) return text;

    const marker = /(?:^|\n|\s)\s*(?:[A-Ea-eก-ฅ]|\d{1,2})\s*[.)]\s*/g;
    let m;
    while ((m = marker.exec(text)) !== null) {
        if (norm(text.slice(m.index + m[0].length)).indexOf(first) === 0) {
            const head = text.slice(0, m.index).trim();
            return head || text; // ตัดแล้วเหลือว่าง = โจทย์เป็นตัวเลือกล้วน คืนของเดิม
        }
    }
    return text;
}

// ตัด placeholder "(image required)" ที่ Gemini แถมมาในเนื้อโจทย์ — ต้องใส่ "require_img" ใน q.img แทน ไม่ใช่ปนในข้อความ
function stripImagePlaceholder(text) {
    const raw = String(text || '').trim();
    const out = raw.replace(/\(\s*image\s+required\s*\)/gi, '').replace(/\r\n?/g, '\n').replace(/[^\S\r\n]{2,}/g, ' ').replace(/[^\S\r\n]*\n[^\S\r\n]*/g, '\n').replace(/\n{2,}/g, '\n').trim();
    return out || raw; // ตัดแล้วว่าง = ตัดผิด คืนของเดิม
}

// ตัดตัวอักษรตัวเลือกนำหน้า (A. / B) / …) ออกจากแต่ละ choice — เนื้อหาซ้ำกับตำแหน่งในลิสต์อยู่แล้ว
// ตัดเฉพาะเมื่อทุกตัวเลือกขึ้นต้นด้วย A, B, C, … เรียงตามลำดับจริงเท่านั้น
// ไม่งั้นชื่อจุลชีพย่อ ("E. coli", "C. albicans", "B. cereus") จะถูกตัดหัวเหลือ "coli"/"albicans"
function stripChoiceLetters(choicesRaw) {
    const raw = String(choicesRaw || '');
    if (!raw) return raw;
    const parts = raw.split('///');
    const marker = /^\s*([A-Ea-e])\s*[.)]\s*/;
    const isEnumerated = parts.every((c, i) => {
        const m = c.match(marker);
        return m && m[1].toUpperCase() === String.fromCharCode(65 + i);
    });
    if (!isEnumerated) return raw;
    return parts.map(c => c.replace(marker, '').trim()).join('///');
}

// ตัดตัวอักษรตัวเลือกนำหน้าออกจาก answer (Gemini บางครั้งคัดลอกทั้ง "B. Acantholytic cells" มาทั้งดุ้น
// ทั้งที่ choices เก็บแค่ "Acantholytic cells" เฉยๆ) — บังคับให้ answer ตรงกับ choices แบบตรงเป๊ะ (กฎข้อ 2)
// ตัดแล้วยังไม่ตรงกับ choices เลย = ปล่อยของเดิมไว้ กันพังยิ่งกว่าเดิม
function sanitizeAnswer(answer, choicesRaw) {
    const raw = String(answer || '').trim();
    if (!raw) return raw;
    const choices = String(choicesRaw || '').split('///').map(c => c.trim());
    if (choices.includes(raw)) return raw;
    const stripped = raw.replace(/^\s*[A-Ea-eก-ฅ]\s*[.)]\s*/, '').trim();
    return choices.includes(stripped) ? stripped : raw;
}

// เน็ตกันหลุด — ตัดวลีเปิดซ้ำๆ ที่ prompt (กฎข้อ 3) สั่งห้ามแล้ว เผื่อ Gemini ยังหลุดมา
// ตัดเฉพาะแบบ "แนวคิดหลักของ X คือ ..." ที่ตัดแล้วอ่านลื่นแน่นอน (เหลือ "X คือ ...")
// แบบ "แนวคิดหลักคือ ..." ตัดแล้วเหลือวลีนามห้อยลอยไม่มีประธาน+กริยา จึงปล่อยของเดิมไว้ ดีกว่าทำให้อ่านแย่ลง
function stripExplainIntro(explain) {
    const raw = String(explain || '').trim();
    const m = raw.match(/^แนวคิดหลักของ\s*(.+)/s);
    return m ? m[1].trim() : raw;
}

// Validate category[0] format post-parse — warn if malformed (non-blocking)
// Expected: SubjectCode_YearPrefix+Group (e.g. GI_51MCQ1, CVS_50FMT, RESP_52QUIZ2)
// "xx" แทนปีที่ไม่ทราบ (เช่น COMMED2_xxMCQ1) — ถือว่าถูกรูปแบบ ไม่ต้องเตือน
function validateCategoryFormat(questions, onWarn) {
    if (!Array.isArray(questions) || questions.length === 0) return;
    // + clinic MED4_49MCQ_ROTE / compre COMPRE1_49MCQ_SET1 / NL NL2_2009R1
    const pattern = /^(?:\w+_(?:\d{2}|xx)[A-Z]+\d*(?:_(?:ROT[A-Z]+|SET\d+))?|NL\d_\d{4}R\d)$/;
    const malformed = [];
    questions.forEach((q, i) => {
        if (Array.isArray(q.category) && q.category[0] && !pattern.test(q.category[0])) {
            malformed.push(`ข้อ ${i + 1}: "${q.category[0]}"`);
        }
    });
    if (malformed.length > 0 && onWarn) onWarn({ type: 'category_format', malformed });
}

// เน็ตกันหลุดกฎข้อ 9: โมเดลเก่า/ดื้ออาจยังเขียนแท็ก [⚠️ เพิ่มเติมเพื่อความสมบูรณ์: …] ลงช่องที่นักศึกษาเห็น
// ย้าย inner ไป q.aiFill แล้วตัดออกจาก problem / choices (ทีละช่อง) / answer พร้อมกัน — answer ต้องยังตรงกับ choices แบบตรงเป๊ะ
const FILL_TAG_RE = /\s*(?:\*\*)?\[⚠️?\s*เพิ่มเติมเพื่อความสมบูรณ์:?\s*([^\]]*)\](?:\*\*)?:?/g;
function extractFillTags(q) {
    const notes = [];
    const strip = s => String(s == null ? '' : s).replace(FILL_TAG_RE, (m, inner) => {
        if (inner.trim()) notes.push(inner.trim());
        return '';
    }).trim();
    q.problem = strip(q.problem);
    if (typeof q.choices === 'string') q.choices = q.choices.split('///').map(strip).join('///');
    q.answer = strip(q.answer);
    q.explain = strip(q.explain);
    const own = String(q.aiFill || '').trim();
    q.aiFill = [own].concat(notes.filter(n => n !== own)).filter(Boolean).join(' · ');
    return q;
}

// ตัด /// ที่หลุดมาในเนื้อความ — /// คือตัวคั่นของชีต (choices/img) ถ้าอยู่ในโจทย์/ตัวเลือกจะแตกเป็นหลายช่อง
function stripDelimiter(text) {
    return String(text == null ? '' : text).replace(/\/{3,}/g, '/');
}
