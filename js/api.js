// ─────────────────────────────────────────────────────
// JS/API.JS
// ─────────────────────────────────────────────────────

// ⚠️ RETRY AMPLIFICATION GUARD (2026-08-02) — ดู comment เต็มใน MDKKUQUIZREAL/js/api.js
//   getAllData = 26MB / 135s เมื่อ cache miss. retry 3 ครั้งด้วย URL ใหม่ = GAS สร้าง execution
//   ซ้อนกัน 3 ตัว ตัวเก่าไม่หยุด → คิว execution ของบัญชีเจ้าของเต็ม → ทุกตัวไปตายที่เพดาน 6 นาที
//   retry เฉพาะที่ล้มเร็ว (cold-start/echo key) เท่านั้น
const GAS_SLOW_FAIL_MS = 15000;
// เขียน (editQuestion ฯลฯ) ใช้เวลานาน 15-25s ปกติ (Sheet sort + lock) — timeout สั้นตัด save ที่สำเร็จอยู่แล้วออกก่อนเวลา
const POST_SLOW_FAIL_MS = 60000;

async function fetchGAS(buildUrl, retries = 3) {
    const BASE_MS = 1500;
    const CAP_MS = 12000;

    for (let i = 0; i < retries; i++) {
        const url = typeof buildUrl === 'function' ? buildUrl() : buildUrl;
        const attemptStart = Date.now();
        let response;
        try {
            response = await fetch(url, { redirect: 'follow' });
        } catch (netErr) {
            if (i === retries - 1) throw netErr;
            if (Date.now() - attemptStart > GAS_SLOW_FAIL_MS) throw netErr;
            const nd = Math.random() * Math.min(BASE_MS * Math.pow(2, i), CAP_MS);
            if (window.DEBUG) console.warn('[fetchGAS] Network error attempt ' + (i + 1) + '. Retry in ' + Math.round(nd) + 'ms');
            await new Promise(r => setTimeout(r, nd));
            continue;
        }

        if (!response.ok) {
            if (i === retries - 1) throw new Error('[fetchGAS] HTTP ' + response.status + ' after ' + retries + ' attempts');
            // ล้มช้า = เซิร์ฟเวอร์ยังประมวลผลคำขอเดิมอยู่ (เช่น getAllData 26MB) — ยิงซ้ำมีแต่ซ้อนงาน
            if (Date.now() - attemptStart > GAS_SLOW_FAIL_MS) {
                throw new Error('[fetchGAS] HTTP ' + response.status + ' after ' + Math.round((Date.now() - attemptStart) / 1000) + 's — ไม่ retry (เซิร์ฟเวอร์ยังประมวลผลคำขอเดิมอยู่)');
            }
            const hd = Math.random() * Math.min(BASE_MS * Math.pow(2, i), CAP_MS);
            if (window.DEBUG) console.warn('[fetchGAS] HTTP ' + response.status + ' attempt ' + (i + 1) + '. Retry in ' + Math.round(hd) + 'ms');
            await new Promise(r => setTimeout(r, hd));
            continue;
        }

        let text;
        try {
            text = await response.text();
        } catch (readErr) {
            if (i === retries - 1) throw readErr;
            continue;
        }

        if (!text || text.trimStart().startsWith('<')) {
            if (i === retries - 1) throw new SyntaxError('[fetchGAS] Got HTML instead of JSON after ' + retries + ' attempts');
            if (Date.now() - attemptStart > GAS_SLOW_FAIL_MS) throw new SyntaxError('[fetchGAS] Got HTML body หลังรอ ' + Math.round((Date.now() - attemptStart) / 1000) + 's — ไม่ retry');
            const pd = Math.random() * Math.min(BASE_MS * Math.pow(2, i), CAP_MS);
            if (window.DEBUG) console.warn('[fetchGAS] Got HTML body attempt ' + (i + 1) + '. Retry in ' + Math.round(pd) + 'ms');
            await new Promise(r => setTimeout(r, pd));
            continue;
        }

        return window.cleanDeep(JSON.parse(text)); // กรองโค้ดอันตรายที่ทางเข้า — ดู safe-html.js
    }
}

// action อ่าน/AI ที่ยิงซ้ำได้ปลอดภัย — เท่านั้นที่ได้ retry หลัง 404 ช้าครั้งแรก (default-deny: ห้ามเพิ่ม action เขียนที่นี่)
const SAFE_SLOW404_RETRY_ACTIONS = new Set([
    'askAIExpert', 'verifyQuestionBatch',
    'getAdminSync', 'getAllData', 'getKBPages', 'getKBPageNotes', 'getFeedback',
    'getReviewsAdmin', 'getDonations', 'getDiscussionAdmin', 'getLogsPage'
]);

function isSessionExpired(res) {
    const msg = String((res && res.result === 'error' && res.message) || '');
    return msg === 'session_expired' || msg === 'token_expired' || msg.startsWith('Session หมดอายุ');
}

// เรียกกับคำตอบของทุก request ที่แนบ sessionToken (sendWithRetry และจุดที่ fetch เอง) แล้วคืนคำตอบเดิม
// ทิ้งเฉพาะ token ที่ตายแล้ว — ไม่ปิดหน้าต่าง ไม่ออกจากระบบ งานที่พิมพ์ค้างจึงยังอยู่; แถบหายเมื่อ applyGoogleSessionDb
// usedToken ไม่ตรงกับตัวปัจจุบัน = คำตอบเก่าที่มาช้า (ล็อกอินใหม่หรือออกจากระบบไปแล้ว)
function noteSessionExpired(res, usedToken) {
    if (!isSessionExpired(res) || !usedToken || usedToken !== sessionToken) return res;
    sessionToken = '';
    if (localStorage.getItem(SHARED_TOKEN_KEY) === usedToken) localStorage.removeItem(SHARED_TOKEN_KEY);
    document.getElementById('session-expired-bar').hidden = false;
    return res;
}

// Google SSO: แนบ sessionToken อัตโนมัติทุก request — backend ยืนยันตัวตนจาก sessionToken เท่านั้น
async function sendWithRetry(payload, retries = 3, signal = null) {
    if (typeof sessionToken === 'string' && sessionToken && payload && !payload.sessionToken) {
        payload.sessionToken = sessionToken;
    }

    const BASE_MS = 1000;
    const CAP_MS = 10000;

    for (let i = 0; i < retries; i++) {
        if (signal && signal.aborted) throw new DOMException('Aborted', 'AbortError');
        const attemptStart = Date.now();
        let response;
        try {
            response = await fetch(APPSCRIPT_URL, {
                method: 'POST',
                redirect: 'follow',
                headers: { "Content-Type": "text/plain;charset=utf-8" },
                body: JSON.stringify(payload),
                signal: signal || undefined
            });
        } catch (networkErr) {
            if (networkErr && networkErr.name === 'AbortError') throw networkErr;
            if (i === retries - 1) throw networkErr;
            if (Date.now() - attemptStart > POST_SLOW_FAIL_MS) throw networkErr;
            const netDelay = Math.random() * Math.min(BASE_MS * Math.pow(2, i), CAP_MS);
            if (window.DEBUG) console.warn(`Attempt ${i + 1} failed (network). Retrying in ${Math.round(netDelay)}ms...`);
            await new Promise(res => setTimeout(res, netDelay));
            continue;
        }

        if (!response.ok) {
            const status = response.status;
            if (status >= 400 && status < 500 && status !== 429 && status !== 404) {
                throw new Error('Client error ' + status);
            }
            if (i === retries - 1) throw new Error('Server error ' + status + ' after ' + retries + ' attempts');
            // ยอม retry 404 ช้าทุกครั้งที่ไม่ใช่ครั้งสุดท้าย (Google echo ทิ้ง response ที่ Completed แล้วที่ 25-45s; cold start อาจ 404 ช้าซ้ำสองรอบ) เฉพาะ action อ่าน/AI ใน allowlist — action เขียน/ไม่รู้จัก bail เหมือนเดิม
            const slow404RetryOk = status === 404 && SAFE_SLOW404_RETRY_ACTIONS.has(payload && payload.action);
            if (status === 404 && !slow404RetryOk && Date.now() - attemptStart > GAS_SLOW_FAIL_MS) {
                throw new Error('Server error 404 after ' + Math.round((Date.now() - attemptStart) / 1000) + 's — GAS execution likely timed out/died (ไม่ retry)');
            }
            if (status !== 429 && !slow404RetryOk && Date.now() - attemptStart > POST_SLOW_FAIL_MS) {
                throw new Error('Server error ' + status + ' after ' + Math.round((Date.now() - attemptStart) / 1000) + 's — ไม่ retry (คำขอเดิมอาจยังทำงานอยู่)');
            }
            let retryDelay;
            if (status === 404) {
                // 404 = GAS container ตาย/echo URL หมดอายุ — ยิงซ้ำเร็วไม่ช่วย ต้องพัก ≥3s
                retryDelay = 3000 + Math.random() * Math.min(BASE_MS * Math.pow(2, i), CAP_MS);
            } else if (status === 429) {
                const retryAfterHdr = response.headers.get('Retry-After');
                const retryAfterSec = retryAfterHdr ? parseFloat(retryAfterHdr) : NaN;
                retryDelay = !isNaN(retryAfterSec) && retryAfterSec > 0
                    ? retryAfterSec * 1000
                    : Math.random() * Math.min(BASE_MS * Math.pow(2, i), CAP_MS);
            } else {
                retryDelay = Math.random() * Math.min(BASE_MS * Math.pow(2, i), CAP_MS);
            }
            if (window.DEBUG) console.warn(`Attempt ${i + 1} failed (${status}). Retrying in ${Math.round(retryDelay)}ms...`);
            await new Promise(res => setTimeout(res, retryDelay));
            continue;
        }

        let resJson;
        const rawText = await response.text();
        try {
            resJson = window.cleanDeep(JSON.parse(rawText));
        } catch (parseErr) {
            const trimmed = rawText.trim();
            const actionUndefined = trimmed === 'Action not defined';
            const nonJsonMsg = '[sendWithRetry] non-JSON response ("' + rawText.slice(0, 60) + '")';
            if (i === retries - 1) throw new Error(nonJsonMsg + ' after ' + retries + ' attempts — GAS redirect/echo failure');
            if (Date.now() - attemptStart > POST_SLOW_FAIL_MS) {
                throw new Error(nonJsonMsg + ' after ' + Math.round((Date.now() - attemptStart) / 1000) + 's — ไม่ retry (คำขอเดิมอาจยังทำงานอยู่)');
            }
            let parseDelay = Math.random() * Math.min(BASE_MS * Math.pow(2, i), CAP_MS);
            if (actionUndefined) parseDelay = Math.max(parseDelay, 2000);
            if (window.DEBUG) console.warn(`Attempt ${i + 1} failed (bad JSON). Retrying in ${Math.round(parseDelay)}ms...`);
            await new Promise(res => setTimeout(res, parseDelay));
            continue;
        }

        return noteSessionExpired(resJson, payload && payload.sessionToken);
    }
}

function removeLocalRow(field, isTarget) {
    const at = globalData[field].findIndex(isTarget), row = globalData[field][at];
    globalData[field] = globalData[field].filter(x => !isTarget(x));
    return () => { if (row && !globalData[field].some(isTarget)) globalData[field].splice(at, 0, row); };
}

// แก้ข้อมูลในเครื่องก่อนเซิร์ฟเวอร์ตอบ แล้วคืนฟังก์ชันย้อนกลับ (sendAdminAction เรียกเมื่อเซิร์ฟเวอร์ปฏิเสธ)
// ย้อนเฉพาะแถวของตัวเอง: ระหว่างรอคำตอบ sync หรือรายการอื่นอาจเปลี่ยน globalData ไปแล้ว
const LOCAL_CHANGES = {
    deleteQuestion: d => {
        const putBack = removeLocalRow('questions', q => q.questionId === d.id);
        return () => { if (!deletedOnServer.has(String(d.id).trim())) putBack(); };
    },
    deleteCategory: d => removeLocalRow('category', c => c.CategoryID === d.CategoryID),
    updateReportStatus: d => {
        const qid = String(d.questionId || '').trim();
        // ทั้งข้อ: เฉพาะแถวที่ยังรอตรวจ — backend ก็ข้ามแถวที่ปิดไปแล้วเหมือนกัน (ไม่เขียนทับประวัติ)
        const rows = qid
            ? globalData.report.filter(r => String(r['QuestionID'] || '').trim() === qid && window.isPendingReport(r))
            : globalData.report.filter(r => String(r.Time) === String(d.timestamp)).slice(0, 1);
        const old = rows.map(r => ({ Status: r.Status, AdminNote: r.AdminNote, Done: r.Done }));
        rows.forEach(r => Object.assign(r, { Status: d.status, AdminNote: d.adminNote, Done: d.done }));
        return () => rows.forEach((r, i) => Object.assign(r, old[i]));
    },
    addAnnouncement: d => {
        globalData.announcements = [...(globalData.announcements || []), d];
        window.renderAnnouncementsList();
        return () => { globalData.announcements = globalData.announcements.filter(a => a !== d); window.renderAnnouncementsList(); };
    },
    editAnnouncement: d => {
        const old = globalData.announcements.find(a => a.Id === d.Id);
        globalData.announcements = globalData.announcements.map(a => a === old ? d : a);
        window.renderAnnouncementsList();
        return () => { globalData.announcements = globalData.announcements.map(a => a === d ? old : a); window.renderAnnouncementsList(); };
    },
    deleteAnnouncement: d => {
        const putBack = removeLocalRow('announcements', a => a.Id === d.Id);
        window.renderAnnouncementsList();
        return () => { putBack(); window.renderAnnouncementsList(); };
    }
};

async function sendAdminAction(actionName, dataObj, skipReload = false, skipTableRefresh = false) {
        // 1. OPTIMISTIC UPDATE: แก้ไขข้อมูลในเครื่องทันทีตามประเภท Action
        const undo = LOCAL_CHANGES[actionName] && LOCAL_CHANGES[actionName](dataObj);

        // 2. บันทึกผลลง Cache และวาดตารางใหม่ทันที (User จะเห็นความเปลี่ยนแปลงทันที)
        // skipTableRefresh: ผู้เรียก (เช่น saveQuestionChanges) จัดการ cache/table ของตัวเองอยู่แล้ว ไม่ต้องทำซ้ำ
        if (!skipTableRefresh) {
            await setCacheDB('global_admin_data', globalData);
            refreshTables();
            updateDashboard();
        }

        // 3. เตรียมส่งข้อมูลไปที่ Server (Background Process)
        let refused = false;
        try {
            const payload = {
                action: actionName,
                username: currentUser.username,
                user: currentUser.displayName,
                data: dataObj,
                metadata: navigator.userAgent
            };

            // ถ้าไม่ใช่การลบ (ซึ่งทำไปแล้ว) อาจจะโชว์ Loading เล็กน้อย หรือถ้าอยากให้เงียบไปเลยก็ได้
            // ในที่นี้เลือกที่จะส่งไปเลยเงียบๆ (Background)
            const resJson = await sendWithRetry(payload);

            if (resJson.result === 'success') {
                // ไม่ล้าง IndexedDB อีกต่อไป — delta sync เขียนทับข้อมูลถูกต้องเองอยู่แล้ว (การ wipe ทำให้ต้องโหลด 24MB ใหม่ทุกครั้ง)
                // ถ้า skipReload เป็น false (ค่าเริ่มต้น) นัด delta sync แบบ debounce — action ติดกันหลายครั้ง ⇒ sync เดียว
                if (!skipReload) {
                    scheduleSync();
                }

                // แจ้งเตือนความสำเร็จแบบ Toast มุมจอ
                Swal.fire({
                    icon: 'success',
                    title: 'ซิงค์ข้อมูลสำเร็จ',
                    toast: true,
                    position: 'top-end',
                    showConfirmButton: false,
                    timer: 2000
                });

                return resJson;
            } else {
                refused = true;
                throw new Error(resJson.message || 'Server error');
            }
        } catch (e) {
            console.error("Admin Action Sync Error:", e);
            const expired = isSessionExpired({ result: 'error', message: e.message });
            if (undo) {
                // คืนค่าเอง ไม่รอ sync ข้างล่าง: login หมดอายุหรือ Supabase ล่มแล้วโหลดของจริงมาทับไม่ได้
                // เน็ตหลุดก็คืน: ถ้าเซิร์ฟเวอร์รับไปแล้วจริง sync จะเอาผลนั้นกลับมาให้
                undo();
                await setCacheDB('global_admin_data', globalData);
                refreshTables(true);
                updateDashboard();
            }
            // หาก Server พัง ให้แจ้งเตือนและบังคับโหลดข้อมูลใหม่เพื่อคืนค่าเดิมที่ถูกต้องจาก Server
            Swal.fire({
                title: 'การซิงค์ข้อมูลล้มเหลว',
                text: expired
                    ? 'เข้าสู่ระบบหมดอายุ รายการนี้ยังไม่ถูกบันทึก กรุณาล็อกอินใหม่แล้วทำอีกครั้ง'
                    : (refused ? 'เซิร์ฟเวอร์ไม่รับรายการนี้ จึงยังไม่ถูกบันทึก: '
                        : 'ข้อมูลในเครื่องอาจไม่ตรงกับเซิร์ฟเวอร์ ระบบจะทำการรีโหลดข้อมูลใหม่: ') + e.message,
                icon: 'error'
            }).then(() => {
                syncOrLoad(true);
            });
            throw e;
        }
    }

// ─────────────────────────────────────────────────────
// SUPABASE READ LAYER — Phase 1, slice `questions` เท่านั้น
//
// slice เล็ก structure/category/votes/announcements อ่านจาก Supabase ในโหลดแรกด้วย (fetchSupabaseAdminSlices)
// แต่ Postgres ตามหลังชีท ⇒ GAS getAdminSync ยัง reconcile เบื้องหลัง (syncData) เป็นตัวจริง
// logs/admins ยังอยู่บน GAS — และ `admins` ต้องอยู่บน GAS ตลอดไป (§2 ชั้น "never")
//
// ทุกฟังก์ชันในบล็อกนี้เป็น no-op ถ้า window.USE_SUPABASE_QUESTIONS = false
// ─────────────────────────────────────────────────────

// §8.7(5): PostgREST บังคับ header `apikey` — Authorization: Bearer เปล่าๆ ถูกปฏิเสธ 401
function sbHeaders() {
    return {
        apikey: SUPABASE_ANON_KEY,
        Authorization: 'Bearer ' + SUPABASE_ANON_KEY,
        Accept: 'application/json'
    };
}

async function sbFetch(path, init, retries = 3) {
    const BASE_MS = 500;
    const CAP_MS = 8000;

    for (let i = 0; i < retries; i++) {
        let response;
        try {
            response = await fetch(SUPABASE_URL + '/rest/v1/' + path, init);
        } catch (netErr) {
            if (i === retries - 1) throw netErr;
            const nd = Math.random() * Math.min(BASE_MS * Math.pow(2, i), CAP_MS);
            console.warn('[sbFetch] Network error attempt ' + (i + 1) + '. Retry in ' + Math.round(nd) + 'ms');
            await new Promise(r => setTimeout(r, nd));
            continue;
        }

        // 4xx = คำขอผิดเอง (คีย์ผิด/คอลัมน์ผิด/RLS) — ยิงซ้ำได้ผลเดิม
        if (response.status >= 400 && response.status < 500) {
            throw new Error('[sbFetch] HTTP ' + response.status + ' ' + path + ' — ' + (await response.text()).slice(0, 200));
        }
        if (!response.ok) {
            if (i === retries - 1) throw new Error('[sbFetch] HTTP ' + response.status + ' after ' + retries + ' attempts');
            const hd = Math.random() * Math.min(BASE_MS * Math.pow(2, i), CAP_MS);
            console.warn('[sbFetch] HTTP ' + response.status + ' attempt ' + (i + 1) + '. Retry in ' + Math.round(hd) + 'ms');
            await new Promise(r => setTimeout(r, hd));
            continue;
        }

        return window.cleanDeep(await response.json());
    }
}

// §8.7(2): ผลลัพธ์ถูกตัดที่ 1000 แถวเสมอ และ "ต้อง" ใช้ ?limit=&offset= — header Range ถูกเมิน
// pathWithQuery ต้องมี order= ที่ unique อยู่แล้ว ไม่งั้น offset ข้ามแถว/ซ้ำแถวเงียบๆ
async function sbFetchPaged(pathWithQuery) {
    const pageSize = SUPABASE_PAGE_SIZE;
    const init = { headers: sbHeaders() };
    const out = [];

    for (let offset = 0; ; offset += pageSize) {
        const page = await sbFetch(pathWithQuery + '&limit=' + pageSize + '&offset=' + offset, init);
        if (!Array.isArray(page)) throw new Error('[sbFetchPaged] ไม่ได้ array จาก ' + pathWithQuery);
        out.push(...page);
        if (page.length < pageSize) return out;
    }
}

// cursor ของ delta — อ่านจาก DB เสมอ ห้ามใช้ Date.now() ของเครื่อง client
// คืน { questions: <ISO|null>, serverTime: <ISO>, questionCount: <int> }
async function fetchSupabaseDataVersion() {
    return sbFetch('rpc/data_version', {
        method: 'POST',
        headers: { ...sbHeaders(), 'Content-Type': 'application/json' },
        body: '{}'
    });
}

// watermark → cursor ที่จะเก็บ: ถอยหลัง SAFETY_MS กัน updated_at ไม่ monotone (§9.12 ท้ายหัวข้อ)
function sbCursorFrom(dataVersion) {
    const raw = (dataVersion && (dataVersion.questions || dataVersion.serverTime)) || null;
    const ms = raw ? Date.parse(raw) : NaN;
    if (isNaN(ms)) return null;
    return new Date(ms - SUPABASE_CURSOR_SAFETY_MS).toISOString();
}

// โหลด questions เต็มก้อน — order=questionId (PRIMARY KEY, unique) ให้ offset เดินหน้าได้จริง
// คืน { rows, dataVersion } โดย dataVersion ถูกอ่าน "ก่อน" เดินหน้า pagination:
// แถวที่ commit ระหว่างเดินหน้าจะมี updatedAt > cursor ที่เก็บ ⇒ รอบ delta ถัดไปเก็บตกเอง
async function fetchSupabaseQuestionsFull() {
    const dataVersion = await fetchSupabaseDataVersion();
    const rows = await sbFetchPaged('v_questions?select=*&order=questionId');
    return { rows, dataVersion };
}

// slice เล็กของแดชบอร์ด: ชื่อคอลัมน์ = header ชีท (PascalCase) — consumer อ่านดิบ ห้าม remap
// ไม่มี reports: anon key อ่านได้ทุกคน ⇒ รายงาน + โน้ตแอดมินมาทาง getAdminSync (ต้องมี session) เท่านั้น
// Status=eq.live ตัดหมวด auto_created (ไม่มีแถวในชีท Category); order ต้อง unique ให้ offset เดินได้
async function fetchSupabaseAdminSlices() {
    const r = await Promise.all([
        sbFetchPaged('v_structure?select=*&order=SheetOrder,SubjectID,AccordionGroup'),
        sbFetchPaged('v_categories?select=*&Status=eq.live&order=SheetOrder,CategoryID'),
        sbFetchPaged('v_announcements?select=*&order=Id'),
        sbFetchPaged('v_votes?select=*&order=id')
    ]);
    return { structure: r[0], category: r[1], announcements: r[2], votes: r[3] };
}

// delta ตั้งแต่ cursor — ใช้ v_questions_delta เพราะ view นี้ "ไม่กรอง" แถวที่ถูกลบอ่อน (D16)
// แถวที่ deletedAt ไม่ null คือ tombstone: client ต้องถอดออกจาก cache
// order=updatedAt,questionId — updatedAt ตัวเดียวไม่ unique, offset จะข้ามแถว
async function fetchSupabaseQuestionsDelta(sinceIso) {
    const dataVersion = await fetchSupabaseDataVersion();
    const rows = await sbFetchPaged(
        'v_questions_delta?select=*&updatedAt=gt.' + encodeURIComponent(sinceIso) + '&order=updatedAt,questionId'
    );
    return { rows, dataVersion };
}
