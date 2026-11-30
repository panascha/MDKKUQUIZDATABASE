// ─────────────────────────────────────────────────────
// JS/PENDING-EXAMS.JS — คิวข้อสอบที่นักศึกษาส่งมา (missing-exam tracker T10)
// BACKEND exam-pending.gs: listPendingExams / approvePendingExam / rejectPendingExam
// สิทธิ์: Admin + DEVELOPER (Student → 'forbidden'); ทั้ง 3 action ต้องใช้ sessionToken (Google SSO) — login ด้วยรหัสผ่านใช้ไม่ได้
// อนุมัติ = publish เข้า Questions จริง (รูปที่ require_img แนบทีหลังผ่านหน้า จัดการ Database)
// ฟังก์ชันไม่อยู่บน window.* (สไตล์ DATABASE); ข้อมูลจากนักศึกษาเป็น untrusted → escape ทุกค่า
// ─────────────────────────────────────────────────────

let pePending = { items: [], status: 'PENDING' };

const PE_STATUS_BADGE = { PENDING: 'bg-warning text-dark', APPROVED: 'bg-success', REJECTED: 'bg-secondary' };
const PE_ERRORS = {
    forbidden: 'สิทธิ์ไม่พอ (ต้องเป็น Admin หรือ DEVELOPER)',
    session_expired: 'เซสชันหมดอายุ กรุณาล็อกอินด้วย Google ใหม่',
    token_expired: 'เซสชันหมดอายุ กรุณาล็อกอินด้วย Google ใหม่',
    not_found: 'ไม่พบรายการนี้ (อาจถูกลบแล้ว)',
    not_pending: 'รายการนี้ถูกอนุมัติ/ปฏิเสธไปแล้ว — รีเฟรชรายการ',
    payload_missing: 'ไฟล์ข้อสอบใน Drive หาย ไม่สามารถตรวจ/อนุมัติได้ (ปฏิเสธรายการได้)',
    already_has_questions: 'หมวดนี้มีข้อสอบอยู่แล้ว (มีคนเพิ่มระหว่างรอ) — อนุมัติไม่ได้ ให้ปฏิเสธรายการแทน',
    unknown_category: 'หมวดนี้ไม่อยู่ในรายการข้อสอบที่ขาดแล้ว — อนุมัติไม่ได้ ให้ปฏิเสธรายการแทน',
    bad_request: 'คำขอไม่ถูกต้อง'
};

function peMsg(code) { return PE_ERRORS[code] || String(code || 'unknown'); }
function peEsc(s) { return escapeHtml(String(s == null ? '' : s)); }

// ส่งคำขอ + โยน Error(ข้อความไทย) เมื่อ result !== 'success'
async function peCall(action, extra) {
    if (!window.sessionToken) throw new Error('ต้องล็อกอินด้วย Google (SSO) ก่อน — การล็อกอินด้วยรหัสผ่านใช้หน้านี้ไม่ได้');
    const res = await sendWithRetry(Object.assign({ action: action }, extra));
    if (!res || res.result !== 'success') throw new Error(peMsg(res && res.message));
    return res;
}

async function loadPendingExams() {
    const body = document.getElementById('pending-exams-body');
    if (!body) return;
    const sel = document.getElementById('pending-exams-status');
    pePending.status = sel ? sel.value : 'PENDING';
    body.innerHTML = '<tr><td colspan="8" class="text-center py-4"><div class="spinner-border spinner-border-sm me-2"></div> กำลังโหลด...</td></tr>';
    try {
        const res = await peCall('listPendingExams', { status: pePending.status });
        pePending.items = res.items || [];
        renderPendingExams();
    } catch (err) {
        body.innerHTML = `<tr><td colspan="8" class="text-center text-danger py-4">โหลดไม่สำเร็จ: ${peEsc(err.message)}</td></tr>`;
    }
}

function renderPendingExams() {
    const body = document.getElementById('pending-exams-body');
    if (!pePending.items.length) {
        body.innerHTML = '<tr><td colspan="8" class="text-center text-muted py-4">ไม่มีรายการ</td></tr>';
        return;
    }
    body.innerHTML = pePending.items.map(it => {
        const open = it.status === 'PENDING';
        const img = it.requireImgCount > 0 ? `<span class="badge bg-warning text-dark">${peEsc(it.requireImgCount)} ข้อ</span>` : '<span class="text-muted">-</span>';
        // payload ใน Drive ถูกลบทิ้งหลังอนุมัติ/ปฏิเสธ (backend examTrashPayload_) → ดูข้อสอบได้เฉพาะ PENDING
        const btns = (open
            ? `<button class="btn btn-sm btn-outline-primary pe-view me-1" title="ดูข้อสอบ"><i class="fas fa-eye"></i></button>
               <button class="btn btn-sm btn-success pe-approve me-1" title="อนุมัติ"><i class="fas fa-check"></i></button>
               <button class="btn btn-sm btn-outline-danger pe-reject" title="ปฏิเสธ"><i class="fas fa-times"></i></button>`
            : `<span class="small text-muted">${peEsc(it.reviewedBy)}</span>`);
        return `<tr data-pid="${peEsc(it.pendingId)}">
            <td class="small text-nowrap" data-label="ส่งเมื่อ">${peEsc(formatDate(it.submittedAt))}</td>
            <td data-label="หมวด"><code>${peEsc(it.categoryId)}</code><div class="small text-muted">${peEsc(it.subjectId)}</div></td>
            <td class="small" data-label="ผู้ส่ง">${peEsc(it.submittedBy)}</td>
            <td data-label="จำนวนข้อ">${peEsc(it.questionCount)}</td>
            <td data-label="รอรูป">${img}</td>
            <td data-label="สถานะ"><span class="badge ${PE_STATUS_BADGE[it.status] || 'bg-secondary'}">${peEsc(it.status)}</span>${it.note ? `<div class="small text-muted">${peEsc(it.note)}</div>` : ''}</td>
            <td data-label="PDF ต้นฉบับ">${it.driveFileId ? `<a href="https://drive.google.com/file/d/${encodeURIComponent(it.driveFileId)}/view" target="_blank" rel="noopener noreferrer">เปิด</a>` : '<span class="text-muted">-</span>'}</td>
            <td class="text-nowrap" data-label="จัดการ">${btns}</td>
        </tr>`;
    }).join('');
}

function peFind(pid) { return pePending.items.find(i => i.pendingId === pid); }

function peQuestionsHtml(qs) {
    return qs.map((q, i) => {
        const choices = String(q.choices || '').split('///').map(c => `<li>${peEsc(c)}</li>`).join('');
        const img = q.img === 'require_img' ? ' <span class="badge bg-warning text-dark">ต้องแนบรูป</span>' : '';
        return `<div class="border rounded p-2 mb-2 text-start small">
            <div class="fw-bold">${i + 1}.${img}</div>
            <div style="white-space:pre-wrap">${peEsc(q.problem)}</div>
            <ol type="A" class="mb-1 mt-1">${choices}</ol>
            <div><b>เฉลย:</b> ${peEsc(q.answer)}</div>
            ${q.explain ? `<div class="text-muted" style="white-space:pre-wrap"><b>อธิบาย:</b> ${peEsc(q.explain)}</div>` : ''}
        </div>`;
    }).join('');
}

async function pePreview(pid) {
    const it = peFind(pid);
    if (!it || it.status !== 'PENDING') return;
    Swal.fire({ title: 'กำลังโหลดข้อสอบ...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
    let qs;
    try {
        const res = await peCall('listPendingExams', { status: 'all', pendingId: pid, includeQuestions: true });
        qs = (res.items && res.items[0] && res.items[0].questions) || [];
    } catch (err) {
        Swal.fire('โหลดไม่สำเร็จ', peEsc(err.message), 'error');
        return;
    }
    const open = it.status === 'PENDING';
    const r = await Swal.fire({
        title: peEsc(it.categoryId) + ' (' + qs.length + ' ข้อ)',
        html: `<div style="max-height:60vh;overflow:auto">${peQuestionsHtml(qs)}</div>`,
        width: 800,
        showConfirmButton: open, confirmButtonText: 'อนุมัติ', confirmButtonColor: '#1cc88a',
        showDenyButton: open, denyButtonText: 'ปฏิเสธ',
        showCancelButton: true, cancelButtonText: 'ปิด'
    });
    if (r.isConfirmed) peApprove(pid, true);
    else if (r.isDenied) peReject(pid);
}

async function peApprove(pid, skipConfirm) {
    const it = peFind(pid);
    if (!it) return;
    if (!skipConfirm) {
        const c = await Swal.fire({
            title: 'อนุมัติข้อสอบ?',
            html: `เผยแพร่ <b>${peEsc(it.questionCount)}</b> ข้อ เข้าหมวด <code>${peEsc(it.categoryId)}</code> ทันที`,
            icon: 'question', showCancelButton: true, confirmButtonText: 'อนุมัติ', cancelButtonText: 'ยกเลิก', confirmButtonColor: '#1cc88a'
        });
        if (!c.isConfirmed) return;
    }
    Swal.fire({ title: 'กำลังเผยแพร่...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
    try {
        const res = await peCall('approvePendingExam', { pendingId: pid });
        const imgNote = it.requireImgCount > 0 ? `<br>มี ${peEsc(it.requireImgCount)} ข้อที่ต้องแนบรูป — ไปที่ จัดการ Database แล้วกรองสถานะรอรูปภาพ` : '';
        await Swal.fire({ icon: 'success', title: 'อนุมัติแล้ว', html: `เพิ่ม ${peEsc(res.added)} ข้อ${res.categoryCreated ? ' (สร้างหมวดใหม่)' : ''}${imgNote}<br><small class="text-muted">รีเฟรชหน้าเพื่อให้ตาราง Database แสดงข้อใหม่</small>` });
    } catch (err) {
        await Swal.fire('อนุมัติไม่สำเร็จ', peEsc(err.message), 'error');
    }
    loadPendingExams();
}

async function peReject(pid) {
    const it = peFind(pid);
    if (!it) return;
    const r = await Swal.fire({
        title: 'ปฏิเสธข้อสอบ?', text: it.categoryId, input: 'textarea', inputLabel: 'เหตุผล (ไม่บังคับ, สูงสุด 500 ตัวอักษร)',
        inputAttributes: { maxlength: 500 }, showCancelButton: true, confirmButtonText: 'ปฏิเสธ', cancelButtonText: 'ยกเลิก', confirmButtonColor: '#e74a3b'
    });
    if (!r.isConfirmed) return;
    try {
        await peCall('rejectPendingExam', { pendingId: pid, note: r.value || '' });
        await Swal.fire({ icon: 'success', title: 'ปฏิเสธแล้ว', text: 'หมวดนี้กลับไปให้นักศึกษาคนอื่นรับงานได้', timer: 1800, showConfirmButton: false });
    } catch (err) {
        await Swal.fire('ปฏิเสธไม่สำเร็จ', peEsc(err.message), 'error');
    }
    loadPendingExams();
}

document.addEventListener('click', e => {
    const tr = e.target.closest('#pending-exams-body tr[data-pid]');
    if (!tr) return;
    const pid = tr.getAttribute('data-pid');
    if (e.target.closest('.pe-view')) pePreview(pid);
    else if (e.target.closest('.pe-approve')) peApprove(pid, false);
    else if (e.target.closest('.pe-reject')) peReject(pid);
});
