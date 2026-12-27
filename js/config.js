// ─────────────────────────────────────────────────────
// JS/CONFIG.JS
// ─────────────────────────────────────────────────────

window.APPSCRIPT_URL = 'https://script.google.com/macros/s/AKfycbwqv5BXxGOvTKO1DJoahJSTgn74_lPnRq_opqrUndXhJC3TAt7PHv6B_PbMvxzrAAIl/exec';

// เปิดเพื่อดู log ที่ปกติเงียบในโปรดักชัน (retry warning ของ api.js, polling log ของ app.js)
// สลับด้วย console: window.DEBUG = true
window.DEBUG = false;

// ── Supabase (Phase 1: อ่าน slice `questions` เท่านั้น) ─────────────────────────
// anon key เป็น publishable key โดยเจตนา (D2) — RLS ปิดทางเขียนไว้แล้ว ตรวจแล้ว 198/198 ในฐานะ anon
// ห้ามใส่ sb_secret_… ที่นี่เด็ดขาด ไฟล์นี้ขึ้น GitHub Pages
window.SUPABASE_URL = 'https://nqczccbhjrzjlwirmjot.supabase.co';
window.SUPABASE_ANON_KEY = 'sb_publishable_lbCmPZ0_OfQ-DwBjgU4Fnw_wDN8Vsa6';

// Phase 1 go-live 2026-09-04: mirror ทำงานจริง (cursor advance + 23,400/23,399 ตรงกัน)
//    δ = 1 soft-deleted row (KUB_52FMT2_29) ที่ sweep ตามทัน — delta view = sheet count
window.USE_SUPABASE_QUESTIONS = true;

// PostgREST ตัดผลลัพธ์ที่ 1000 แถวเสมอ (§8.7 ข้อ 2) — ทั้ง view และ RPC
window.SUPABASE_PAGE_SIZE = 1000;

// กันเคส updated_at ไม่ monotone กับลำดับ commit (§9.12 ท้ายหัวข้อ): now() คือเวลา "เริ่ม" transaction
// batch ยาวที่เริ่ม T1 แล้ว commit ตอน T3 จะถูก delta ที่ `> T2` ข้ามไปตลอด — ถอยหลัง 60 วิ over-fetch ทางเดียว
// 60 วิ กว้างกว่ารอบ pagination เต็มก้อน (~5 วิ) มาก จึงคลุมช่องว่างระหว่างอ่านหลายหน้าด้วย
window.SUPABASE_CURSOR_SAFETY_MS = 60000;

window.globalData = {
        questions: [],
        structure: [],
        category: [],
        report: [],
        reportPending: true, // ยังไม่ได้รายงานจาก GAS — หายไปเมื่อ sync แรกแทน globalData ทั้งก้อน
        votes: [],
        logs: [],
        announcements: []
    };

window.currentUser = { displayName: 'Guest', avatar: '', username: '', role: '' };

window.isAdmin = false;

// Google SSO — session token ใช้ร่วมกับ MDKKUQUIZREAL (localStorage key เดียวกัน, origin เดียวกันบน GitHub Pages)
window.sessionToken = '';

window.GOOGLE_CLIENT_ID = "409421225331-envq9b2dg6d2tbq2681c097j4h1qinv4.apps.googleusercontent.com";

window.SHARED_TOKEN_KEY = 'mdkku_session_token';

window.current_question = {};

window.editImageArray = [];

window.editImageIndex = 0;

window.activeUploadsCount = 0;

window.existingMainImages = [];

window.pendingMainImages = [];

window.existingExplainMedia = [];

window.pendingExplainMedia = [];

window.explainImageIndex = 0;

window.explainImageArray = [];

window.choiceImagesData = {};

// รูปที่กดลบในหน้าต่างแก้ไข — ย้ายลงถังขยะจริงหลังบันทึกข้อสอบสำเร็จ (deleteRemovedImages)
window.removedImageUrls = [];

window.choiceRowCounter = 0;

window.currentLibraryTarget = { type: 'main', rowId: null };

window.isMouseDown = false;

window.startCell = null;

window.isLoggedIn = false;

window.sectionId = null;

window.sectionName = null;

window.isFetching = false;

// isFetching ค้าง true (request ตาย/404 timeout) ทำให้ openEditModal ล็อกแอดมินจนต้อง hard reload
// beginFetchLock() จดเวลาเริ่ม + ตั้ง watchdog ปล่อยล็อกเองหลัง FETCH_LOCK_TIMEOUT_MS
window.FETCH_LOCK_TIMEOUT_MS = 15000;
window._fetchStartedAt = 0;
window._fetchLockSeq = 0;
window.beginFetchLock = function () {
    const seq = ++window._fetchLockSeq; // token กัน watchdog เก่าปล่อยล็อกของ fetch ใหม่ (Date.now ซ้ำ ms ได้)
    window.isFetching = true;
    window._fetchStartedAt = Date.now();
    setTimeout(function () {
        if (window.isFetching && window._fetchLockSeq === seq) {
            console.warn('[Fetch] isFetching ค้างเกิน ' + window.FETCH_LOCK_TIMEOUT_MS + 'ms — ปล่อยล็อกอัตโนมัติ');
            window.isFetching = false;
        }
    }, window.FETCH_LOCK_TIMEOUT_MS);
};

window.bgToast = Swal.mixin({
        toast: true,
        position: 'bottom-start',
        showConfirmButton: false,
        timer: 2000,
        timerProgressBar: true
    });

window.dbName = "MDKKU_Admin_DB";

window.storeName = "admin_cache";

window.versionCheckInterval = null;

window.converterStorage = {
        struct: [],
        category: [],
        ques: [],
        current: "struct"
    };

window.converterHeaders = {
        struct: ["#", "Year", "SubjectID", "SubjectName", "AccordionGroup"],
        category: ["#", "CategoryID", "SubjectRef", "AccordionGroup", "CategoryName"],
        ques: ["#", "QuestionID", "Problem", "Image", "Choices", "Answer", "Explanation", "Category"]
    };

// REPLACEMENT
window.transformUrl = (url) => {
    if (!url) return "";
    if (url.startsWith('blob:') || url.startsWith('data:')) return window.safeUrl(url);
    if (url.includes('/preview') || url.toLowerCase().includes('.pdf')) return window.safeUrl(url);
    const match = url.match(/\/d\/(.*?)\//) || url.match(/id=([^&]+)/);
    return (match && match[1]) ? `https://lh3.googleusercontent.com/d/${window.safeUrl(match[1])}=w1000-h1000` : window.safeUrl(url);
};


// ── Explanation rendering helpers (ยกมาจาก MDKKUQUIZREAL/js/quiz-render.js — ให้แสดงผลเหมือนฝั่งนักศึกษา) ──

// เรนเดอร์สูตรคณิตด้วย KaTeX เฉพาะใน element ที่ระบุ (ไม่เดินทั้ง document.body
// เพราะตาราง DataTables/ข้อมูลดิบฝั่ง admin ต้องเห็นค่าที่เก็บจริง ไม่ใช่สูตรที่ถูกแปลง)
window.renderAllMath = function (root) {
    if (typeof renderMathInElement !== 'function') return;
    const el = (root && root.jquery) ? root[0] : (root || document.body);
    if (!el) return;
    renderMathInElement(el, {
        delimiters: [
            { left: '$$', right: '$$', display: true },
            { left: '$', right: '$', display: false }
        ],
        throwOnError: false
    });
};

window.serializeExplain = function (text, mediaArray) {
    const cleanText = (text || "").trim();
    const cleanMedia = (mediaArray || []).filter(s => s && s.trim() !== "");
    if (cleanMedia.length === 0) return cleanText;
    return [cleanText, ...cleanMedia].join('///');
};

window.getMediaType = function (url) {
    if (!url) return 'unknown';
    if (url.includes('/preview') || url.toLowerCase().includes('.pdf')) return 'pdf';
    if (url.startsWith('<svg')) return 'svg';
    return 'image';
};

window.compressImage = async function (base64Str, maxWidth = 400, maxHeight = 400, quality = 0.7) {
        return new Promise((resolve) => {
            const img = new Image();
            img.src = base64Str;
            img.onerror = () => resolve(base64Str); // ไฟล์เสีย/ถอดรหัสไม่ได้ — ใช้ต้นฉบับแทนแทนที่จะค้าง
            img.onload = () => {
                const canvas = document.createElement('canvas');
                let width = img.width;
                let height = img.height;

                if (width > height) {
                    if (width > maxWidth) {
                        height *= maxWidth / width;
                        width = maxWidth;
                    }
                } else {
                    if (height > maxHeight) {
                        width *= maxHeight / height;
                        height = maxHeight;
                    }
                }
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, width, height);
                resolve(canvas.toDataURL('image/jpeg', quality));
            };
        });
    }

// รายงานที่ยัง "ค้าง" จริง ๆ — เช็คทั้ง Done และ Status
// (แถวเก่าที่ backend AutoResolved ไว้ก่อนแพตช์ Done=TRUE จะมี Done ว่าง จึงต้องกรอง Status ด้วย)
window.isPendingReport = function (r) {
        if (!r) return false;
        const done = r.Done && String(r.Done).toUpperCase() === 'TRUE';
        const status = String(r.Status || '').trim();
        return !done && status !== 'AutoResolved' && status !== 'Resolved' && status !== 'Rejected';
    }

window.formatDate = function (dateString) {
        // ... (โค้ด formatDate เดิม) ...
        if (!dateString) return '';
        const d = new Date(dateString);
        return d instanceof Date && !isNaN(d) ? d.toLocaleString('th-TH') : dateString;
        // ... (จบโค้ด formatDate เดิม) ...
    }

// JSON ก่อน แล้วค่อย fallback สลับ ' → " (ข้อมูลเก่าแบบ ['a','b']) — ห้ามสลับก่อน เพราะ "Alzheimer's" จะพัง
window.parseCategoryJson = function (raw) {
    const s = String(raw);
    try { return JSON.parse(s); }
    catch (e) { return JSON.parse(s.replace(/'/g, '"')); }
}
