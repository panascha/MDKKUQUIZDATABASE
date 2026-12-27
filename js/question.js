// ─────────────────────────────────────────────────────
// JS/QUESTION.JS
// ─────────────────────────────────────────────────────

// ปลายทางโฟลเดอร์ของรูป (MD > Y[ปี] > [วิชา]) — ส่งไปกับ uploadImage เสมอ
// ถ้าไม่ส่ง backend จะรัน getQuestionRoutingInfo ซึ่งอ่านชีต Questions/Category/Structure ทั้งใบ "ต่อรูป" ใต้ admin lock
function getUploadRouteHints(categories) {
    const subject = getSubjectFromCategory(categories);
    if (!subject || subject === '-') return { subject: '', year: '' };
    const row = (globalData.structure || []).find(s => String(s.SubjectID).trim() === String(subject).trim());
    return { subject: String(subject).trim(), year: String((row && row.Year) || '').trim() };
}

// ย่อรูปก่อนส่ง — ภาพจากสแกนเนอร์/มือถือมักกว้าง 3000-4000px ทำให้ base64 ใหญ่หลาย MB
// ต้นทางของทั้งอาการ UI ค้าง และ payload ของ uploadImagesBatch บวมจนเกินขนาดที่ GAS รับไหว
// PDF/SVG ย่อไม่ได้ → คืนของเดิม; ถ้าย่อแล้วไม่เล็กลงก็คืนของเดิมเช่นกัน
// 1800/0.85 ไม่ใช่ค่ามาตรฐานทั่วไป — ตั้งสูงกว่าปกติเพราะภาพเป็น histopath/imaging ที่รายละเอียดคือตัววินิจฉัย
// เป้าหมายคือตัด payload หลาย MB ทิ้ง ไม่ใช่บีบให้เล็กที่สุด (ภาพสแกน 4000px → ~500KB ก็พอแล้ว)
const IMG_MAX_WIDTH = 1800;
const IMG_JPEG_QUALITY = 0.85;
const IMG_BATCH_SIZE = 5;

function compressImageBase64(base64) {
    return new Promise(resolve => {
        if (typeof base64 !== 'string' || !base64.startsWith('data:image/') || base64.startsWith('data:image/svg')) {
            resolve(base64);
            return;
        }
        const img = new Image();
        img.onload = () => {
            try {
                const scale = Math.min(1, IMG_MAX_WIDTH / img.naturalWidth);
                if (scale === 1 && base64.length < 600000) { resolve(base64); return; }
                const canvas = document.createElement('canvas');
                canvas.width = Math.round(img.naturalWidth * scale);
                canvas.height = Math.round(img.naturalHeight * scale);
                const ctx = canvas.getContext('2d');
                // JPEG ไม่มี alpha — ถมขาวก่อน ไม่งั้นพื้นโปร่งของ PNG จะกลายเป็นดำ
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(0, 0, canvas.width, canvas.height);
                ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                const out = canvas.toDataURL('image/jpeg', IMG_JPEG_QUALITY);
                resolve(out.length < base64.length ? out : base64);
            } catch (e) {
                resolve(base64);
            }
        };
        img.onerror = () => resolve(base64);
        img.src = base64;
    });
}

// ส่งรูปเป็นชุด (ชุดละ IMG_BATCH_SIZE) แทนการยิงทีละรูปเรียงแถว
// นโยบายความล้มเหลวคงเดิม: รูปใดรูปหนึ่งพังถือว่าทั้งการบันทึกล้มเหลว แล้วให้ตัวเรียก rollback
// (uploadImagesBatch ฝั่ง backend คืน { error } รายรายการโดยไม่ทำให้ทั้ง batch ล้ม จึงต้องเช็คเอง)
async function uploadImagesInBatches(items, qId, routeHints, onProgress) {
    const urls = [];
    for (let i = 0; i < items.length; i += IMG_BATCH_SIZE) {
        const chunk = items.slice(i, i + IMG_BATCH_SIZE);
        if (onProgress) onProgress(Math.min(i + chunk.length, items.length), items.length);

        const res = await sendWithRetry({
            action: 'uploadImagesBatch',
            username: currentUser.username,
            images: chunk.map(it => ({
                base64: it.base64,
                questionId: qId,
                type: it.type,
                subject: routeHints.subject,
                year: routeHints.year
            }))
        });

        if (res.result !== 'success' || !Array.isArray(res.urls)) {
            throw new Error(res.message || 'อัปโหลดรูปภาพล้มเหลว');
        }
        res.urls.forEach((u, k) => {
            if (typeof u !== 'string' || !u) {
                throw new Error(`อัปโหลดรูปที่ ${i + k + 1} ล้มเหลว: ${(u && u.error) || 'ไม่ทราบสาเหตุ'}`);
            }
            urls.push(u);
        });
    }
    return urls;
}

function showQuestionDetail(id) {
        // ... (โค้ด showQuestionDetail เดิม) ...
        const q = globalData.questions.find(x => x.questionId == id);
        if (!q) return;

        current_question = q;

        let cat = Array.isArray(q.category) ? q.category.join(', ') : q.category;
        let subj = getSubjectFromCategory(q.category);
        $('#modal-q-subject').text(subj);
        $('#modal-q-category').text(cat);

        $('#modal-q-text').text(q.problem);

        let imgHtml = '';
        if (q.img) {
            q.img.split('///').forEach(url => {
                imgHtml += `<img src="${transformUrl(url)}" class="img-fluid mb-2" style="max-height:300px;">`;
            });
        }
        $('#modal-q-img-container').html(imgHtml);

        let choiceHtml = '';
        if (q.choices) {
            q.choices.split('///').forEach(c => {
                let isCorrect = (c.trim().replace(/^[A-Z]\./, '').trim() === q.answer.trim().replace(/^[A-Z]\./, '').trim()) ? 'list-group-item-success' : '';
                choiceHtml += `<div class="list-group-item ${isCorrect}">${c}</div>`;
            });
        }
        $('#modal-q-choices').html(choiceHtml);
        $('#modal-q-explain').html(q.explain ? window.renderMarkdownSafe(q.explain) : '-');

        $('#btn-modal-report').off('click').on('click', function () {
            $('#questionDetailModal').modal('hide');
            openReportModal(q);
        });

        $('#questionDetailModal').modal('show');
        window.renderAllMath($('#modal-q-explain'));
        // ... (จบโค้ด showQuestionDetail เดิม) ...
    }

function openEditModal(id, suggestedAnswer = null) {
    const q = globalData.questions.find(x => x.questionId == id);
    if (!q) return;

    // ระหว่างรีเฟรชข้อมูลเบื้องหลัง globalData.category อาจว่าง → dropdown หมวดจะว่าง แล้ว Save จะล้างหมวดทิ้ง
    // isFetching ค้างเกิน timeout = ล็อกตาย → ปล่อย (ด่านหมวดว่างด้านล่างยังคุมอยู่)
    if (isFetching && Date.now() - window._fetchStartedAt > window.FETCH_LOCK_TIMEOUT_MS) isFetching = false;
    if (isFetching || !(globalData.category || []).length) {
        // report.js ตั้ง reportData ไว้ก่อนเรียกเรา — modal ไม่ได้เปิดจึงไม่มี hidden.bs.modal มาล้าง ต้องล้างเอง
        $('#editQuestionModal').removeData('reportData');
        Swal.fire({
            icon: 'info', title: 'กำลังซิงค์ข้อมูล', text: 'รอสักครู่แล้วเปิดใหม่อีกครั้ง',
            toast: true, position: 'top-end', showConfirmButton: false, timer: 3000
        });
        return;
    }

    $('#edit-q-id').val(q.questionId);

    let currentCategories = Array.isArray(q.category) ? q.category : [q.category];
    renderCategoriesUI(currentCategories);

    $('#edit-problem').val(q.problem);

    const parsedExp = parseExplain(q.explain);
    $('#edit-explanation').val(parsedExp.text);
    renderExplainMediaUI(parsedExp.media);

    renderImagesUI(q.img);
    renderChoicesUI(q.choices, q.answer, suggestedAnswer);
    resetMultiAIPanel();

    $('#editQuestionModal').modal('show');
}

function driveFileId(url) {
    const m = /[?&]id=([^&]+)/.exec(url) || /\/d\/([^\/?]+)/.exec(url);
    return m ? m[1] : '';
}

// ลบก่อนบันทึก = ปิดหน้าต่างทิ้งแล้วข้อสอบยังชี้ไปไฟล์ในถังขยะ จึงเรียกหลัง editQuestion สำเร็จเท่านั้น
// backend เช็กการใช้ซ้ำแค่ img/choices ของข้ออื่น — คำอธิบายของข้ออื่นและทุกช่องของข้อนี้ต้องเช็กที่นี่
async function deleteRemovedImages(urls, saved) {
    const kept = [saved.img, saved.choices, saved.explain].join(' ');
    for (const url of new Set(urls)) {
        const fileId = driveFileId(url);
        if (!fileId || kept.includes(fileId)) continue;
        if (globalData.questions.some(q => q.questionId !== saved.id && String(q.explain || '').includes(fileId))) continue;
        try {
            const res = await sendWithRetry({
                action: 'deleteImage',
                username: currentUser.username,
                data: { url: url, currentQid: saved.id }
            });
            if (!res || res.result !== 'success') console.warn('[deleteImage] ไฟล์ยังอยู่ใน Drive:', res && res.message);
        } catch (e) { console.warn('[deleteImage] ไฟล์ยังอยู่ใน Drive:', e); }
    }
}

// อัปเดตแถวเดียวใน DataTable แบบ in-place แทนการ clear+rows.add ทั้ง 24k แถว (ต้นเหตุ UI ค้าง)
function updateQuestionRowInTables(qId) {
    const q = globalData.questions.find(x => x.questionId === qId);
    if (!q) return;

    ['#adminTable', '#publicTable'].forEach(sel => {
        if (!$.fn.DataTable.isDataTable(sel)) return;
        const table = $(sel).DataTable();
        const row = table.row((idx, d) => d && d.questionId === qId);
        if (row.length) {
            row.data(q).draw(false);
        }
    });
}

async function saveQuestionChanges() {
    if (!confirmAdmin()) return;

    // --- STEP 1: ดึงข้อมูลและสร้าง Snapshot (Capture ทุกอย่างก่อนปิด Modal) ---
    const qId = $('#edit-q-id').val();
    const problemText = $('#edit-problem').val().trim();
    const explainText = $('#edit-explanation').val().trim();
    const categories = JSON.parse($('#edit-category-hidden').val() || "[]");
    // กันหมวดหายจาก modal ที่เปิดตอน globalData.category ยังว่าง (ข้อเดิมมีหมวด แต่ส่งมาเป็น [])
    const origQ = globalData.questions.find(x => x.questionId == qId);
    const origCats = origQ ? (Array.isArray(origQ.category) ? origQ.category : [origQ.category]).filter(c => c) : [];
    if (categories.length === 0 && origCats.length > 0) {
        Swal.fire({
            icon: 'warning', title: 'ยกเลิกการบันทึก',
            text: 'หมวดหมู่ว่างเปล่า แต่ข้อนี้เดิมมี ' + origCats.length + ' หมวด — อาจเปิดหน้าต่างตอนระบบกำลังซิงค์ ปิดแล้วเปิดใหม่อีกครั้ง'
        });
        return;
    }
    const routeHints = getUploadRouteHints(categories);
    // modal ถูกปิดกลางฟังก์ชัน (บรรทัด ~152) และ hidden.bs.modal จะล้าง data ทิ้ง
    // ต้อง snapshot ตรงนี้ ไม่งั้นตอนอ่านใน STEP 3.4 จะได้ undefined แล้ว report ค้างไม่ถูก resolve
    const reportData = $('#editQuestionModal').data('reportData');

    // Snapshot ข้อมูลภาพโจทย์ (Main)
    const snapshotPendingMain = [...pendingMainImages];
    const snapshotExistingMain = [...existingMainImages];

    const uniqueMainImages = Array.from(new Set([...snapshotExistingMain, ...snapshotPendingMain]))
        .filter(url => url.trim() !== "");

    // Snapshot ข้อมูลสื่อประกอบคำอธิบาย (Explain Media)
    const snapshotPendingExplain = [...pendingExplainMedia];
    const snapshotExistingExplain = [...existingExplainMedia];
    const snapshotChoiceImages = { ...choiceImagesData };
    const snapshotRemoved = [...removedImageUrls];

    // Snapshot ข้อมูลตัวเลือก (Choices) พร้อม ImageData ป้องกัน Error
    const rowsSnapshot = [];
    let pendingChoiceImagesCount = 0;

    $('#dynamic-choices-container .choice-item').each(function () {
        const rowId = $(this).attr('id');
        const imgEntry = choiceImagesData[rowId];
        const textValInInput = $(this).find('.choice-text-input').val().trim();
        const isCorrect = $(this).find('.choice-radio').is(':checked');

        const isPending = !!(imgEntry && imgEntry.type === 'pending');
        if (isPending) pendingChoiceImagesCount++;

        rowsSnapshot.push({
            id: rowId,
            isPending: isPending,
            imageData: imgEntry ? imgEntry.data : null, // เก็บ Base64 ไว้ที่นี่เลย
            isExisting: !!(imgEntry && imgEntry.type === 'existing'),
            text: textValInInput,
            isCorrect: isCorrect,
            wasRequireImg: $(this).hasClass('border-warning') // ตรวจสอบสถานะเดิม
        });
    });

    const totalImagesToUpload = snapshotPendingMain.length + pendingChoiceImagesCount + snapshotPendingExplain.length;

    // --- STEP 2: Optimistic UI Update (แก้หน้าจอทันที) ---
    const qIndex = globalData.questions.findIndex(q => q.questionId === qId);
    let originalQuestionBackup = null;

    if (qIndex !== -1) {
        // ทำสำรองข้อมูลดั้งเดิมก่อนเขียนทับเพื่อทำกระบวนการย้อนกลับเมื่อทำงานล้มเหลว
        originalQuestionBackup = JSON.parse(JSON.stringify(globalData.questions[qIndex]));

        // บังคับแปลงตัวเลือก (Choices) และ เฉลย (Answer) ท้องถิ่นชั่วคราวเพื่อทำ Optimistic Update ทันที
        const tempChoicesList = rowsSnapshot.map(row => {
            if (row.isPending) return "[IMAGE_PENDING]";
            if (row.isExisting) return row.imageData;
            return row.text;
        }).filter(Boolean);

        const tempCorrectAnswer = rowsSnapshot.find(row => row.isCorrect)
            ? (rowsSnapshot.find(row => row.isCorrect).isExisting
                ? rowsSnapshot.find(row => row.isCorrect).imageData
                : rowsSnapshot.find(row => row.isCorrect).text)
            : "";

        globalData.questions[qIndex].problem = problemText;
        const tempExplainUrls = Array.from(new Set([...snapshotExistingExplain, ...snapshotPendingExplain]))
            .filter(url => url.trim() !== "");
        globalData.questions[qIndex].explain = serializeExplain(explainText, tempExplainUrls);
        globalData.questions[qIndex].category = categories;
        globalData.questions[qIndex].img = uniqueMainImages.join('///');
        globalData.questions[qIndex].choices = tempChoicesList.join('///');
        globalData.questions[qIndex].answer = tempCorrectAnswer;

        // บันทึกลง IndexedDB เบื้องต้น (ปล่อยให้เขียนลงไฟล์ในเบื้องหลัง เพื่อไม่ให้บล็อก UI การทำงาน)
        setCacheDB('global_admin_data', globalData).catch(e => console.warn("Cache write failed:", e));
        updateQuestionRowInTables(qId); // อัปเดตแถวเดียว แทนการ redraw ตารางทั้งหมด 24k แถว
        updateDashboard();
    }

    // ปิดหน้าต่างแก้ไขทันที เพื่อให้แอดมินทำงานข้ออื่นต่อได้
    $('#editQuestionModal').modal('hide');

    // สร้าง Toast แจ้งเตือนสถานะเบื้องหลัง
    const bgToast = Swal.mixin({
        toast: true,
        position: 'bottom-start',
        showConfirmButton: false,
        timerProgressBar: true
    });

    bgToast.fire({
        icon: 'info',
        title: totalImagesToUpload > 0 ? `เริ่มซิงค์ข้อมูล (${totalImagesToUpload} ภาพ)...` : 'กำลังบันทึกข้อมูล...',
    });

    // --- STEP 3: ทำงานเบื้องหลัง (Background Processing) ---
    (async () => {
        let asked = false, finalRes = null, saved = false;
        try {
            activeUploadsCount++;

            // 3.1 รวมรูปที่รออัปโหลดทั้งหมด (โจทย์ + คำอธิบาย + ตัวเลือก) แล้วส่งเป็นชุดครั้งเดียว
            // เดิมยิงทีละรูปพร้อมหน่วง 400ms ต่อรูป — 6 รูปกินเวลา 18 วิ และพังกลางคันได้ง่าย
            const pendingUploads = [];
            snapshotPendingMain.forEach(b => pendingUploads.push({ base64: b, type: 'Main' }));
            snapshotPendingExplain.forEach(b => pendingUploads.push({ base64: b, type: 'Explain' }));
            rowsSnapshot.forEach(row => {
                if (row.isPending) pendingUploads.push({ base64: row.imageData, type: 'Choice' });
            });

            let uploadedUrls = [];
            if (pendingUploads.length > 0) {
                bgToast.fire({ icon: 'info', title: `กำลังย่อรูป ${pendingUploads.length} ภาพ...`, timer: 60000 });
                for (const item of pendingUploads) {
                    item.base64 = await compressImageBase64(item.base64);
                }

                uploadedUrls = await uploadImagesInBatches(pendingUploads, qId, routeHints, (done, total) => {
                    bgToast.fire({
                        icon: 'info',
                        title: `กำลังอัปโหลดรูป ${done}/${total}`,
                        timer: 60000
                    });
                });
            }

            let urlCursor = 0;

            let serverMainUrls = [...snapshotExistingMain];
            if (snapshotPendingMain.length > 0) {
                // กรองคำว่า require_img ออกถ้ากำลังจะมีรูปจริงมาแทน
                serverMainUrls = serverMainUrls.filter(u => !u.toLowerCase().includes('require_img'));
                serverMainUrls = serverMainUrls.concat(uploadedUrls.slice(urlCursor, urlCursor + snapshotPendingMain.length));
                urlCursor += snapshotPendingMain.length;
            }

            const serverExplainUrls = [...snapshotExistingExplain]
                .concat(uploadedUrls.slice(urlCursor, urlCursor + snapshotPendingExplain.length));
            urlCursor += snapshotPendingExplain.length;

            // 3.2 ประกอบตัวเลือก (รูปที่เพิ่งอัปโหลดเรียงตามลำดับแถวเดิม)
            const serverChoicesArray = [];
            let finalAnswerServer = "";

            for (const row of rowsSnapshot) {
                let finalVal = "";

                if (row.isPending) {
                    finalVal = uploadedUrls[urlCursor++];
                } else if (row.isExisting) {
                    finalVal = row.imageData; // URL เดิม
                } else {
                    finalVal = row.text; // ข้อความปกติ
                }

                // จัดการกรณี require_img (ถ้าช่องว่างแต่เดิมระบุว่าต้องมีรูป ให้คงไว้)
                if (finalVal === "" && row.text === "" && row.isPending === false && row.wasRequireImg) {
                    finalVal = "require_img";
                }

                if (finalVal !== "") {
                    serverChoicesArray.push(finalVal);
                    if (row.isCorrect) finalAnswerServer = finalVal;
                }
            }

            // 3.3 ส่งข้อมูลสรุปเข้า Google Sheets
            bgToast.fire({ icon: 'info', title: 'กำลังบันทึกลงฐานข้อมูล...', timer: 30000 });

            const savePayload = {
                id: qId,
                problem: problemText,
                explain: serializeExplain(explainText, serverExplainUrls),
                category: categories,
                img: serverMainUrls.join('///'),
                choices: serverChoicesArray.join('///'),
                answer: finalAnswerServer
            };

            asked = true;
            finalRes = await sendWithRetry({
                action: 'editQuestion',
                username: currentUser.username,
                data: savePayload
            });
            if (!finalRes || finalRes.result !== 'success') throw new Error((finalRes && finalRes.message) || 'บันทึกไม่สำเร็จ');
            saved = true;
            deleteRemovedImages(snapshotRemoved, savePayload);
            // แทนตัวแทนรูป ([IMAGE_PENDING], base64) ด้วย URL จริงก่อนขั้นปิดรายงาน ซึ่งพังได้
            if (qIndex !== -1) {
                globalData.questions[qIndex].img = serverMainUrls.join('///');
                globalData.questions[qIndex].explain = serializeExplain(explainText, serverExplainUrls);
                globalData.questions[qIndex].choices = serverChoicesArray.join('///');
                globalData.questions[qIndex].answer = finalAnswerServer;

                setCacheDB('global_admin_data', globalData).catch(e => console.warn("Cache write failed:", e));
                updateQuestionRowInTables(qId);
            }

            // 3.4 จัดการ Report (ถ้ามี) — อัปเดตทุก report ของ questionId นี้
            // ใช้ค่าที่ snapshot ไว้ตอนต้นฟังก์ชัน — ตอนนี้ modal ปิดและ data ถูกล้างไปแล้ว
            if (reportData) {
                const targetQid = reportData.questionId || qId;
                const adminNote = reportData.adminNote || 'แก้ไขเรียบร้อยแล้ว';

                // ใช้ sendAdminAction เพื่อให้ optimistic update ของ report ทำงาน
                // skipTableRefresh=true: saveQuestionChanges อัปเดตแถวคำถาม + cache เองอยู่แล้ว ไม่ต้อง redraw 24k แถวซ้ำ
                await sendAdminAction('updateReportStatus', {
                    questionId: targetQid,
                    adminNote: adminNote,
                    status: 'Resolved',
                    done: 'TRUE'
                }, true, true);

                // ลบ Report Cards ทั้งหมดของ questionId นี้ออกจากหน้าจอ (Optimistic UI)
                removeReportCardByQid(targetQid);

                updateDashboard();
                $('#editQuestionModal').removeData('reportData');
            }

            if (finalRes && finalRes.result === 'success') {

                bgToast.fire({
                    icon: 'success',
                    title: 'บันทึกสำเร็จ!',
                    text: `ข้อมูลข้อสอบ ${qId} ถูกเขียนลงฐานข้อมูลแล้ว`,
                    timer: 2000
                });
            }

            // ✅ นัด delta sync เบื้องหลัง (แทนการ wipe cache + โหลดเต็ม 24MB แบบเดิม)
            scheduleSync();

        } catch (error) {
            console.error("Sync Error:", error);
            if (saved) return; // ข้อสอบบันทึกแล้ว พังที่การปิดรายงาน — sendAdminAction แจ้งและโหลดข้อมูลใหม่เอง

            // กระบวนการย้อนกลับ (Rollback) ข้อมูลทันทีเมื่อการส่งข้อมูลหลังบ้านล้มเหลว
            if (qIndex !== -1 && originalQuestionBackup) {
                globalData.questions[qIndex] = originalQuestionBackup;
                setCacheDB('global_admin_data', globalData).catch(e => console.warn("Cache rollback failed:", e));
                updateQuestionRowInTables(qId);
                updateDashboard();
            }

            // ส่งไปแล้วแต่ไม่ได้คำตอบ: GAS อาจเขียนเสร็จแล้ว response หาย
            const unsure = asked && !finalRes;
            Swal.fire({
                icon: 'error',
                title: (unsure ? 'ไม่แน่ใจว่าบันทึกแล้วหรือยัง: ข้อ ' : 'ยังไม่ได้บันทึกข้อ ') + qId,
                text: isSessionExpired({ result: 'error', message: error.message })
                    ? 'เข้าสู่ระบบหมดอายุ กรุณาล็อกอินใหม่แล้วกดบันทึกอีกครั้ง'
                    : (unsure ? 'เซิร์ฟเวอร์ไม่ตอบกลับ กดบันทึกซ้ำได้: ' : '') + error.message,
            }).then(() => {
                // เปิดหน้าต่างเดิมพร้อมสิ่งที่แก้ไว้ — ช่องข้อความยังอยู่ใน DOM ส่วนรูปถูกล้างตอน hidden.bs.modal
                // ข้ามถ้าเปิดหน้าต่างอื่นอยู่ หรือฟอร์มถูกวาดใหม่ไปแล้ว (id แถวตัวเลือกไม่ใช่ชุดเดิม)
                const sameForm = $('#edit-q-id').val() === qId && rowsSnapshot.every(r => document.getElementById(r.id));
                if (!sameForm || $('.modal.show').length) return;
                existingMainImages = snapshotExistingMain;
                pendingMainImages = snapshotPendingMain;
                existingExplainMedia = snapshotExistingExplain;
                pendingExplainMedia = snapshotPendingExplain;
                choiceImagesData = snapshotChoiceImages;
                removedImageUrls = snapshotRemoved;
                syncMainImageGallery();
                syncExplainMediaGallery();
                if (reportData) $('#editQuestionModal').data('reportData', reportData);
                $('#editQuestionModal').modal('show');
            });
        } finally {
            activeUploadsCount--;
        }
    })();
}

async function deleteQuestion() {
        // ... (โค้ด deleteQuestion เดิม) ...
        if (!confirmAdmin()) return;
        if (!confirm('Are you sure you want to DELETE this question?')) return;

        const qId = $('#edit-q-id').val();
        const payload = { id: qId };
        if ($.fn.DataTable.isDataTable('#adminTable')) {
            const table = $('#adminTable').DataTable();
            table.row((idx, d) => d && (d.questionId === qId || d[0] === qId)).remove().draw(false);
        }
        if ($.fn.DataTable.isDataTable('#publicTable')) {
            const table = $('#publicTable').DataTable();
            table.row((idx, d) => d && (d.questionId === qId || d[0] === qId)).remove().draw(false);
        }
        await sendAdminAction('deleteQuestion', payload, false, true);
        $('#editQuestionModal').modal('hide');
        // ... (จบโค้ด deleteQuestion เดิม) ...
    }

function renderCategoriesUI(categoryArray) {
        const $container = $('#dynamic-categories-container');
        $container.empty();

        const categories = Array.isArray(categoryArray) ? categoryArray : [categoryArray];

        if (categories.length === 0 || categories[0] === '-' || categories[0] === '') {
            _renderNewCategoryRow(); // <--- เรียกฟังก์ชัน Internal
        } else {
            categories.forEach(categoryId => {
                if (categoryId && categoryId !== '-') {
                    _renderNewCategoryRow(categoryId); // <--- เรียกฟังก์ชัน Internal
                }
            });
        }
        syncCategoriesToHiddenInput();
    }

function _renderNewCategoryRow(selectedCategoryID = null) {
        const $container = $('#dynamic-categories-container');
        const subjects = [...new Set(globalData.category.map(c => c.SubjectRef))].filter(s => s);

        let subjectOptions = `<option value="">-- เลือกวิชา --</option>`;
        subjects.sort().forEach(s => {
            subjectOptions += `<option value="${window.escHtml(s)}">${s}</option>`;
        });

        let selectedSubject = '';
        let selectedGroup = '';

        // ค้นหาข้อมูล Category จาก Master List
        if (selectedCategoryID) {
            // ล้างช่องว่างหัวท้ายเพื่อป้องกัน Error
            const cleanID = String(selectedCategoryID).trim();
            const cat = globalData.category.find(c => String(c.CategoryID).trim() === cleanID);

            if (cat) {
                selectedSubject = cat.SubjectRef;
                selectedGroup = cat.AccordionGroup;
            }
        }

        const rowHtml = `
        <div class="category-row d-flex gap-2 align-items-center bg-light p-2 rounded">
            <select class="form-select form-select-sm category-subject-select" onchange="updateGroupSelect(this)" style="flex: 1;">
                ${subjectOptions}
            </select>
            <select class="form-select form-select-sm category-group-select" onchange="updateCategorySelect(this)" style="flex: 1;">
                <option value="">-- กลุ่ม --</option>
            </select>
            <select class="form-select form-select-sm category-id-select" onchange="syncCategoriesToHiddenInput()" style="flex: 2;">
                <option value="">-- หัวข้อ/Category --</option>
                ${(selectedCategoryID && !selectedSubject) ? `<option value="${window.escHtml(selectedCategoryID)}" selected>${selectedCategoryID} (ไม่พบในฐานข้อมูล)</option>` : ''}
            </select>
            <button class="btn btn-sm btn-outline-danger" type="button" onclick="removeCategoryRow(this)">
                <i class="fas fa-times"></i>
            </button>
        </div>
    `;
        const $row = $(rowHtml);

        if (selectedSubject) {
            $row.find('.category-subject-select').val(selectedSubject).trigger('change');

            // ใช้ฟังก์ชัน Callback แทนการใช้ setTimeout แบบสุ่มเสี่ยง
            setTimeout(() => {
                $row.find('.category-group-select').val(selectedGroup).trigger('change');
                setTimeout(() => {
                    $row.find('.category-id-select').val(selectedCategoryID);
                    syncCategoriesToHiddenInput();
                }, 100);
            }, 100);
        }

        $container.append($row);
    }

function removeCategoryRow(btn) {
        $(btn).closest('.category-row').remove();
        syncCategoriesToHiddenInput();
    }

function updateGroupSelect(selectElement) {
        const $subjectSelect = $(selectElement);
        const subjId = $subjectSelect.val();
        const $groupSelect = $subjectSelect.closest('.category-row').find('.category-group-select');
        const $catSelect = $subjectSelect.closest('.category-row').find('.category-id-select');

        $groupSelect.empty().append('<option value="">-- กลุ่ม --</option>');
        $catSelect.empty().append('<option value="">-- หัวข้อ/Category --</option>');

        if (subjId) {
            const relatedCategory = globalData.category.filter(t => t.SubjectRef === subjId);
            const groups = [...new Set(relatedCategory.map(t => t.AccordionGroup))].filter(g => g);

            groups.sort().forEach(g => {
                $groupSelect.append(`<option value="${window.escHtml(g)}">${g}</option>`);
            });
        }
        syncCategoriesToHiddenInput();
    }

function updateCategorySelect(selectElement) {
        const $groupSelect = $(selectElement);
        const groupName = $groupSelect.val();
        const $row = $groupSelect.closest('.category-row');
        const subjId = $row.find('.category-subject-select').val();
        const $categorySelect = $row.find('.category-id-select');

        $categorySelect.empty().append('<option value="">-- หัวข้อ/Category --</option>');

        if (groupName && subjId) {
            const categories = globalData.category.filter(t => t.SubjectRef === subjId && t.AccordionGroup === groupName);
            categories.sort((a, b) => a.CategoryName.localeCompare(b.CategoryName));
            categories.forEach(t => {
                $categorySelect.append(`<option value="${window.escHtml(t.CategoryID)}">${t.CategoryName} (${t.CategoryID})</option>`);
            });
        }
        syncCategoriesToHiddenInput();
    }

function addNewCategoryRow() {
        _renderNewCategoryRow(null);
    }

function syncCategoriesToHiddenInput() {
        const categories = [];
        $('#dynamic-categories-container .category-id-select').each(function () {
            const val = $(this).val();
            if (val && val !== "") {
                categories.push(val);
            }
        });
        // เก็บเป็น Stringified Array เพื่อส่งไป Backend
        $('#edit-category-hidden').val(JSON.stringify(categories));
    }

function renderChoicesUI(choicesStr, correctAnsStr, suggestedAnsStr = null) {
        const $container = $('#dynamic-choices-container');
        $container.empty();
        choiceImagesData = {};

        let choices = (choicesStr || "").split('///').map(c => c.trim()).filter(c => c !== "");
        if (choices.length === 0) choices = ["", "", "", ""];

        choices.forEach((choiceText) => {

            // 1. เช็คว่าเป็นเฉลยเดิมหรือไม่
            const isOriginalCorrect = isMediaMatch(choiceText, correctAnsStr);

            // 2. เช็คว่าเป็นคำตอบที่นิสิตเสนอมาหรือไม่ (ฉลาดขึ้น)
            let isSuggested = false;
            if (suggestedAnsStr && suggestedAnsStr.trim() !== "") {
                isSuggested = isMediaMatch(choiceText, suggestedAnsStr);
            }

            addChoiceRow(choiceText, isOriginalCorrect, isSuggested);
        });

        // ถ้ามี Suggested Answer แต่หาใน Choice ไม่เจอเลย ให้แจ้งเตือนแอดมินหน่อย
        if (suggestedAnsStr && suggestedAnsStr.trim() !== "" && !$container.find('.suggested-choice').length) {
            $container.prepend(`
            <div class="alert alert-success small py-2 mb-2" style="border: 2px dashed #1cc88a; background-color: #eafff5;">
                <i class="fas fa-info-circle"></i> <b>คำตอบที่เสนอมาใหม่:</b><br>
                <div style="padding: 5px; background: white; margin-top: 5px; border-radius: 4px;">
                    ${window.cleanHtml(suggestedAnsStr)}
                </div>
                <small class="text-muted">(ไม่พบตัวเลือกที่ตรงกันเป๊ะในรายการด้านล่าง แอดมินอาจต้องกดเพิ่ม Choice ใหม่เอง)</small>
            </div>
        `);
        }
    }

function addChoiceRow(value = "", isOriginalCorrect = false, isSuggested = false) {
        choiceRowCounter++;
        const rowId = 'choice-row-' + choiceRowCounter;
        const $container = $('#dynamic-choices-container');

        const isImageNeeded = value.toLowerCase().includes("require_img");
        const isSvg = value.trim().startsWith('<svg');

        // สร้าง HTML แบบว่างๆ ในส่วนของ value ไว้ก่อน
        const rowHtml = `
    <div class="choice-item ${isSuggested ? 'suggested-choice' : ''} ${(isImageNeeded && !isSvg) ? 'border-warning bg-warning-subtle' : 'bg-white'} mb-3 p-2 border rounded" id="${rowId}">
        <div class="choice-input-group d-flex align-items-center">
            <input class="form-check-input choice-radio me-2" type="radio" name="correct_answer_group" ${isOriginalCorrect ? 'checked' : ''}>
            
            <input type="text" class="form-control choice-text-input ${(isImageNeeded && !isSvg) ? 'd-none' : ''}" 
                placeholder="พิมพ์ข้อความ หรือกด Ctrl+V เพื่อวางรูป">
            
            ${(isImageNeeded && !isSvg) ? `
                <div class="flex-grow-1 text-warning-emphasis fw-bold small py-1 prompt-text">
                    <i class="fas fa-image me-1"></i> คลิกเลือกช่องนี้แล้วกด Ctrl+V เพื่อวางรูป ${value}
                </div>` : ''}

            <div class="d-flex">
                <button type="button" class="btn btn-sm btn-outline-info ms-2" onclick="openImageLibraryForChoice('${rowId}')"><i class="fas fa-images"></i></button>
                <label class="btn btn-sm btn-outline-primary ms-1 mb-0"><i class="fas fa-upload"></i><input type="file" class="d-none" accept="image/*" onchange="handleChoiceImageSelect(this, '${rowId}')"></label>
                <i class="fas fa-trash-alt btn-remove-choice ms-2 text-danger" onclick="removeChoiceRow('${rowId}')"></i>
            </div>
        </div>
        
        <div class="choice-preview-container mt-2 flex-column align-items-center bg-light p-2 border rounded" style="display:none;">
            <div class="svg-choice-preview-area w-100 d-flex justify-content-center mb-2"></div>
            <img src="" class="img-thumbnail mb-2" style="max-height: 120px; object-fit: contain; display:none;">
            <button type="button" class="btn btn-sm btn-danger w-100" onclick="removeChoiceMedia('${rowId}')">ล้างสื่อ</button>
        </div>
    </div>`;

        const $row = $(rowHtml);

        // --- จุดที่แก้ไข: ใช้ .val() เพื่อใส่ค่า SVG ที่มีเครื่องหมาย " ได้อย่างปลอดภัย ---
        $row.find('.choice-text-input').val(isImageNeeded ? '' : value);

        $container.append($row);

        // สั่ง Render พรีวิว
        renderChoicePreview($row.find('.choice-text-input'));
    }

function openImageLibraryForChoice(rowId) {
        currentLibraryTarget = { type: 'choice', rowId: rowId };
        openImageLibrary(); // เรียกฟังก์ชันเปิดคลังเดิม
    }

function handleChoiceImageSelect(input, rowId) {
        if (!input.files || input.files.length === 0) return;
        const file = input.files[0];
        const localBlobUrl = URL.createObjectURL(file);

        getBase64(file).then(async base64 => {

            const compressedBase64 = await compressImage(base64, 800, 800);

            // เก็บข้อมูลไว้ในตัวแปร รออัปโหลดตอน Save ครั้งเดียว
            choiceImagesData[rowId] = {
                type: 'pending',
                data: compressedBase64, // ข้อมูล Base64 สำหรับอัปโหลด
                blob: localBlobUrl
            };
            const $input = $('#' + rowId).find('.choice-text-input');
            $input.val('[IMAGE_PENDING]');
            renderChoicePreview($input);
        });
    }

function removeChoiceImage(rowId) {
        const $row = $('#' + rowId);
        const $input = $row.find('.choice-text-input');
        const imgData = choiceImagesData[rowId];

        // 1. ถ้าเป็นรูปใน Google Drive จดไว้ลบหลังบันทึก
        if (imgData && imgData.type === 'existing' && imgData.data.includes('drive.google.com')) {
            removedImageUrls.push(imgData.data);
        }

        // 2. ล้างข้อมูลใน Memory
        delete choiceImagesData[rowId];

        // 3. ล้างค่าในช่อง Input และสั่งรีเฟรช Preview
        $input.val('');
        renderChoicePreview($input);
    }

function removeChoiceRow(rowId) {
        removeChoiceImage(rowId); // ลบรูปใน Drive ก่อนถ้ามี
        $('#' + rowId).remove();
    }

function removeChoiceMedia(rowId) {
        const $row = $('#' + rowId);
        const $input = $row.find('.choice-text-input');
        const urlToRemove = $input.val().trim();

        // 1. ถ้าเป็นลิงก์ Google Drive จดไว้ลบหลังบันทึก
        if (urlToRemove.includes('drive.google.com')) removedImageUrls.push(urlToRemove);

        // 2. 🔥 ล้างข้อมูลใน Memory และช่อง Input ทันทีในคลิกเดียว
        if (choiceImagesData[rowId] && choiceImagesData[rowId].blob) {
            URL.revokeObjectURL(choiceImagesData[rowId].blob);
        }
        delete choiceImagesData[rowId];

        // 3. 🔥 เคลียร์ค่าในช่อง Input ให้ว่างเปล่า (เพื่อให้ตอน Save ลิงก์หายไปจาก Sheet)
        $input.val('').show();

        // 4. อัปเดต UI พรีวิว
        renderChoicePreview($input);
        syncChoicesToHiddenInput();

        bgToast.fire({ icon: 'success', title: 'นำสื่อและลิงก์ออกแล้ว (อย่าลืมกด Save Changes)', timer: 2000 });
    }

function addNewChoiceRow() {
        addChoiceRow("");
    }

function syncChoicesToHiddenInput() {
        const choices = [];
        let correctAnswer = "";

        $('#dynamic-choices-container .choice-item').each(function () {
            const $input = $(this).find('.choice-text-input');
            const textVal = $input.val().trim();
            const isChecked = $(this).find('.choice-radio').is(':checked');

            if (textVal !== "") {
                choices.push(textVal); // เก็บค่าเข้า Array
                if (isChecked) {
                    correctAnswer = textVal;
                }
            }
            renderChoicePreview($input);
        });

        // ก่อนบันทึกเข้า hidden input ให้กรองช่องว่าง (ถ้ามีคนเผลอใส่ /// ไว้ใน text)
        $('#edit-choices').val(choices.join('///'));
        $('#edit-answer').val(correctAnswer);
    }

function renderChoicePreview($inputEl) {
        const text = $inputEl.val().trim();
        const $item = $inputEl.closest('.choice-item');
        const rowId = $item.attr('id');
        const $previewContainer = $item.find('.choice-preview-container');
        const $previewImg = $previewContainer.find('img');
        const $svgArea = $previewContainer.find('.svg-choice-preview-area');
        const $promptText = $item.find('.prompt-text');

        // รีเซ็ตสถานะเริ่มต้น (ซ่อนพรีวิวทั้งหมดก่อนตรวจสอบใหม่)
        $previewImg.hide();
        $svgArea.hide().empty();
        $previewContainer.hide();

        // 1. ตรวจสอบสถานะ "รอการอัปโหลด" (Pending Image)
        // สำหรับรูปที่เพิ่ง Paste หรือเลือกไฟล์เข้ามาใหม่ และยังไม่ได้บันทึกลง Server
        const isPending = choiceImagesData[rowId] && choiceImagesData[rowId].type === 'pending';

        if (isPending) {
            $inputEl.hide(); // ซ่อนช่องกรอก text
            if ($promptText) $promptText.hide();

            // แสดงรูปภาพโดยใช้ blob URL (local URL ในเครื่อง) เพื่อให้เห็นภาพทันที
            $previewImg.attr('src', choiceImagesData[rowId].blob).show();
            $previewContainer.show().css('display', 'flex');

            // ล้างสีแจ้งเตือน "รอรูปภาพ"
            $item.removeClass('border-warning bg-warning-subtle');
            return; // จบการทำงานสำหรับเคส pending
        }

        // กรณีไม่มีข้อความในช่อง input และไม่มีรูป pending ให้หยุดทำงาน
        if (text === "") return;

        // 2. ตรวจสอบว่าเป็น SVG หรือไม่
        if (text.toLowerCase().startsWith('<svg')) {
            $inputEl.show(); // แสดงช่องโค้ดไว้เผื่อแก้ไข
            if ($promptText) $promptText.hide();

            // ฉีดโค้ด SVG ลงไปเพื่อให้ Browser วาดภาพ
            $svgArea.html(window.cleanHtml(text)).show();
            $previewContainer.show().css('display', 'flex');
            $item.removeClass('border-warning bg-warning-subtle');
        }
        // 3. ตรวจสอบว่าเป็น URL รูปภาพ (Google Drive หรือ Link เว็บทั่วไป)
        else if (text.includes('drive.google.com')) {
            $inputEl.hide(); // ซ่อน URL ยาวๆ ไว้
            if ($promptText) $promptText.hide();

            // แสดงรูปผ่าน URL
            $previewImg.attr('src', transformUrl(text)).show();
            $previewContainer.show().css('display', 'flex');
            $item.removeClass('border-warning bg-warning-subtle');
        }
    }

function renderImagesUI(imgStr) {
        existingMainImages = (imgStr || "").split('///')
            .map(u => u.trim())
            .filter(u => u !== "");

        pendingMainImages = [];
        syncMainImageGallery();
    }

function handleMainImagesSelection(input) {
        if (!input.files || input.files.length === 0) return;
        let promises = [];
        for (let i = 0; i < input.files.length; i++) {
            promises.push(getBase64(input.files[i]));
        }
        Promise.all(promises).then(base64Array => {
            // เพิ่มเข้าคิวรออัปโหลด
            pendingMainImages = pendingMainImages.concat(base64Array);
            syncMainImageGallery();
            input.value = '';
        });
    }

function syncMainImageGallery() {
        // รวม Array รูปรอแสดงผล
        const hasRealImage = pendingMainImages.length > 0 || existingMainImages.some(u => u.includes('http'));

        if (hasRealImage) {
            existingMainImages = existingMainImages.filter(u => !u.toLowerCase().includes('require_img'));
        }

        editImageArray = [...existingMainImages, ...pendingMainImages];

        if (editImageIndex >= editImageArray.length) {
            editImageIndex = Math.max(0, editImageArray.length - 1);
        }
        updateEditImageGallery();
    }

function updateEditImageGallery() {
        const $container = $('#edit-image-gallery-container');
        const $img = $('#edit-gallery-img');
        const $svgRender = $('#edit-gallery-svg-render');
        const $prevBtn = $('#prev-img-btn');
        const $nextBtn = $('#next-img-btn');
        const $counter = $('#image-counter');

        if (editImageArray.length === 0) {
            $container.hide();
            return;
        }

        $container.show();

        // เช็คว่าเป็น URL เดิม (http) หรือ Base64 ใหม่
        let currentSrc = editImageArray[editImageIndex];
        if (currentSrc.startsWith('<svg')) {
            $img.hide();
            $svgRender.html(window.cleanHtml(currentSrc)).show(); // ใส่ Code SVG เข้าไปตรงๆ
        } else {
            $svgRender.hide().empty();
            if (currentSrc.startsWith('http')) {
                $img.attr('src', transformUrl(currentSrc)).show();
            } else {
                $img.attr('src', currentSrc).show(); // สำหรับ Base64
            }
        }

        if (editImageArray.length > 1) {
            $prevBtn.show(); $nextBtn.show();
            $counter.show().text(`${editImageIndex + 1} / ${editImageArray.length}`);
        } else {
            $prevBtn.hide(); $nextBtn.hide(); $counter.hide();
        }
    }

function removeCurrentImageFromGallery() {
        let isExisting = editImageIndex < existingMainImages.length;

        if (isExisting) {
            let urlToRemove = existingMainImages[editImageIndex];
            Swal.fire({
                title: 'ลบรูปภาพโจทย์?',
                text: "รูปจะถูกนำออกจากข้อสอบ และไฟล์จะย้ายลงถังขยะเมื่อกด Save Changes",
                icon: 'warning',
                showCancelButton: true,
                confirmButtonText: 'ลบภาพและลิงก์'
            }).then(async (result) => {
                if (result.isConfirmed) {
                    // 1. จดไว้ลบไฟล์ใน Drive หลังบันทึก
                    removedImageUrls.push(urlToRemove);

                    // 2. 🔥 ลบลิงก์ออกจากรายการในหน้าจอทันที (สำคัญ!)
                    existingMainImages.splice(editImageIndex, 1);

                    // 3. อัปเดตการแสดงผลหน้าจอ
                    syncMainImageGallery();

                    bgToast.fire({ icon: 'success', title: 'นำรูปภาพและลิงก์ออกแล้ว (อย่าลืมกด Save Changes)', timer: 2000 });
                }
            });
        } else {
            // รูปใหม่ที่ยังไม่ได้ขึ้น Drive แค่ลบจาก Array
            let pendingIndex = editImageIndex - existingMainImages.length;
            pendingMainImages.splice(pendingIndex, 1);
            syncMainImageGallery();
        }
    }

function addImageRow(value = "") {
        const $container = $('#dynamic-images-container');
        const rowHtml = `
        <div class="image-input-item mb-2">
            <div class="input-group">
                <label class="input-group-text bg-primary text-white" style="cursor:pointer">
                    <i class="fas fa-upload"></i>
                    <input type="file" class="d-none" accept="image/*" onchange="handleFileUpload(this, 'Main')">
                </label>
                <input type="text" class="form-control image-url-input" value="${window.escHtml(value)}" placeholder="Link รูปภาพ...">
                <button class="btn btn-outline-danger" type="button" onclick="removeImageRowWithTrash(this)">
                    <i class="fas fa-trash-alt"></i>
                </button>
            </div>
        </div>`;
        $container.append(rowHtml);
    }

function syncImagesToHiddenInput() {
        const imgSet = new Set(); // ใช้ Set เพื่อป้องกันค่าซ้ำ

        // เก็บจากลิสต์ที่แสดงผลบนหน้าจอ
        editImageArray.forEach(val => {
            const cleanVal = val.trim();
            if (cleanVal !== "") imgSet.add(cleanVal);
        });

        const finalResult = Array.from(imgSet).join('///');
        $('#edit-img').val(finalResult);
    }

function selectImageFromLibraryEncoded(encodedContent) {
        // ถอดรหัสกลับเป็น Code SVG ปกติ
        const decodedContent = decodeURIComponent(encodedContent);
        // ส่งไปทำงานต่อที่ฟังก์ชันเดิม
        selectImageFromLibrary(decodedContent);
    }

function openImageLibrary() {
        const categoryString = $('#edit-category-hidden').val();
        let currentCategories = [];
        try { currentCategories = JSON.parse(categoryString); } catch (e) { }

        if (currentCategories.length === 0) {
            Swal.fire('แจ้งเตือน', 'กรุณาเลือกวิชาและหัวข้อก่อนเปิดคลังสื่อ', 'warning');
            return;
        }

        const currentSubject = getSubjectFromCategory(currentCategories[0]);
        $('#library-subject-name').text(currentSubject);

        const libraryMap = {};
        let totalItems = 0;

        // กรองคำถามเฉพาะวิชาเดียวกัน
        globalData.questions.forEach(q => {
            const qSubject = getSubjectFromCategory(q.category);
            if (qSubject !== currentSubject) return;

            const qCategoryName = Array.isArray(q.category) ? q.category[0] : q.category;

            // ฟังก์ชันช่วยสกัดทั้ง URL รูปภาพ และ SVG Code
            const extractMedia = (str) => {
                if (!str) return;
                const parts = str.split('///').map(u => u.trim()).filter(Boolean);
                parts.forEach(part => {
                    // ตรวจสอบว่าเป็น URL หรือเป็น SVG Code
                    if (part.includes('drive.google.com') || part.startsWith('http') || part.startsWith('<svg')) {
                        if (!libraryMap[qCategoryName]) libraryMap[qCategoryName] = new Set();
                        libraryMap[qCategoryName].add(part);
                        totalItems++;
                    }
                });
            };

            extractMedia(q.img);     // ดึงจากรูปโจทย์
            extractMedia(q.choices); // ดึงจากตัวเลือก
        });

        const $container = $('#library-grid-container');
        $container.empty();

        if (totalItems === 0) {
            $container.html('<div class="col-12 text-center text-muted py-5">ยังไม่มีสื่อหรือ SVG ในวิชานี้</div>');
        } else {
            for (const [catName, mediaSet] of Object.entries(libraryMap)) {
                $container.append(`<div class="library-group-header"><i class="fas fa-folder-open"></i> หัวข้อ: ${catName}</div>`);

                mediaSet.forEach(item => {
                    let previewHtml = "";

                    // กรณีเป็น SVG Code
                    if (item.startsWith('<svg')) {
                        // เข้ารหัส Code SVG ทั้งหมดเพื่อไม่ให้เครื่องหมายคำพูดไปพัง HTML
                        const encodedSvg = encodeURIComponent(item);

                        previewHtml = `
        <div class="library-item svg-item" onclick="selectImageFromLibraryEncoded('${window.escJs(encodedSvg)}')" title="คลิกเพื่อใช้ SVG นี้">
            <div class="svg-preview-box">${item}</div>
        </div>`;
                    }

                    // กรณีเป็นรูปภาพปกติ (URL)
                    else {
                        previewHtml = `
                        <div class="library-item" onclick="selectImageFromLibrary('${window.escJs(item)}')" title="คลิกเพื่อใช้รูปนี้">
                            <img src="${transformUrl(item)}" loading="lazy">
                        </div>`;
                    }
                    $container.append(previewHtml);
                });
            }
        }
        $('#imageLibraryModal').modal('show');
    }

function selectImageFromLibrary(content) {
    const cleanContent = content.trim();

    if (currentLibraryTarget.type === 'main') {
        // --- สำหรับรูปโจทย์หลัก (Main Images) ---
        // เช็คว่าใน Array มีรูปนี้หรือยัง (ป้องกัน <svg xmlns...///<svg xmlns...)
        const isDuplicate = existingMainImages.some(item => item.trim() === cleanContent) ||
            pendingMainImages.some(item => item.trim() === cleanContent);

        if (isDuplicate) {
            Swal.fire({ icon: 'info', title: 'สื่อนี้ถูกเลือกไว้แล้ว', toast: true, position: 'top-end', showConfirmButton: false, timer: 1500 });
            return;
        }

        existingMainImages.push(cleanContent); // เพิ่มเข้าไปในลิสต์
        syncMainImageGallery(); // อัปเดต Gallery หน้าจอ
    } else if (currentLibraryTarget.type === 'explain') {
        const isDuplicate = existingExplainMedia.some(item => item.trim() === cleanContent) ||
            pendingExplainMedia.some(item => item.trim() === cleanContent);

        if (isDuplicate) {
            Swal.fire({ icon: 'info', title: 'สื่อนี้ถูกเลือกไว้แล้ว', toast: true, position: 'top-end', showConfirmButton: false, timer: 1500 });
            return;
        }

        existingExplainMedia.push(cleanContent);
        syncExplainMediaGallery();
    } else {
        // --- สำหรับตัวเลือก (Choices) ---
        const $row = $('#' + currentLibraryTarget.rowId);
        const $input = $row.find('.choice-text-input');

        // สำหรับ Choice แนะนำให้ "แทนที่" ไปเลย (เพราะ 1 ช้อยส์มักมี 1 รูป/1 SVG)
        $input.val(cleanContent);

        renderChoicePreview($input);
        syncChoicesToHiddenInput();
    }

    $('#imageLibraryModal').modal('hide');
    Swal.fire({ icon: 'success', title: 'เลือกสื่อเรียบร้อยแล้ว', toast: true, position: 'top-end', showConfirmButton: false, timer: 1000 });
}


function getBase64(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.readAsDataURL(file);
            reader.onload = () => resolve(reader.result);
            reader.onerror = error => reject(error);
        });
    }

async function handleFileUpload(input, type) {
        if (!input.files || !input.files[0]) return;

        const file = input.files[0];
        const qId = $('#edit-q-id').val();

        if (!qId) {
            Swal.fire('Error', 'ไม่พบรหัสข้อสอบ กรุณาตรวจสอบว่ามี ID ข้อสอบหรือไม่', 'error');
            input.value = '';
            return;
        }

        // 1. สร้าง URL ชั่วคราวจากไฟล์ในเครื่อง (โชว์รูปได้ทันทีระดับ Millisecond)
        const localPreviewUrl = URL.createObjectURL(file);

        let $targetTextInput;
        let $row;
        let $uploadIcon = $(input).closest('label').find('i');

        // 2. แสดง Preview ทันที และล็อคช่อง Input ป้องกันการแก้ไขระหว่างอัปโหลด
        if (type === 'Main') {
            $row = $(input).closest('.image-input-item');
            $targetTextInput = $row.find('.image-url-input');

            $targetTextInput.val(localPreviewUrl).prop('disabled', true);
            $uploadIcon.removeClass('fa-upload').addClass('fa-spinner fa-spin text-warning');
            syncImagesToHiddenInput(); // เรียกให้ Gallery อัปเดตโชว์รูปทันที

        } else {
            $row = $(input).closest('.choice-item');
            $targetTextInput = $row.find('.choice-text-input');
            const $previewContainer = $row.find('.choice-preview-container');

            $targetTextInput.prop('disabled', true);
            $previewContainer.find('img').attr('src', localPreviewUrl);
            $previewContainer.find('.text-muted').html('<i class="fas fa-spinner fa-spin text-warning"></i> กำลังอัปโหลดลง Drive...');
            $previewContainer.show();
        }

        // 3. เริ่มกระบวนการอัปโหลดไป Drive (ทำเบื้องหลัง)
        activeUploadsCount++; // เพิ่มจำนวนงานที่กำลังทำ
        const reader = new FileReader();

        reader.onload = async function (e) {
            const base64 = e.target.result;

            try {
                // ไม่ใช้ $('#loading-overlay').show() แล้ว ให้ผู้ใช้ทำอย่างอื่นต่อได้เลย
                const res = await sendWithRetry({
                    action: 'uploadImage',
                    username: currentUser.username,
                    data: Object.assign(
                        { base64: base64, questionId: qId, type: type },
                        getUploadRouteHints(JSON.parse($('#edit-category-hidden').val() || "[]"))
                    )
                });

                if (res.result === 'success' && res.url) {
                    // เมื่อเสร็จแล้ว เอาลิงก์ Drive ของจริงมาใส่แทนที่
                    $targetTextInput.val(res.url);

                    // แจ้งเตือนเงียบๆ แบบ Toast (ไม่เด้งบังหน้าจอ)
                    Swal.fire({
                        icon: 'success',
                        title: 'อัปโหลดรูปเสร็จสมบูรณ์',
                        toast: true,
                        position: 'bottom-end',
                        showConfirmButton: false,
                        timer: 2000
                    });
                } else {
                    throw new Error(res.message || "เซิร์ฟเวอร์ไม่ได้ส่งลิงก์กลับมา");
                }
            } catch (err) {
                console.error("Upload Error:", err);
                Swal.fire('อัปโหลดล้มเหลว', err.message, 'error');
                $targetTextInput.val(''); // ล้างช่องถ้าอัปโหลดพัง
            } finally {
                // 4. เคลียร์สถานะ คืนค่า UI กลับเป็นปกติ
                activeUploadsCount--;
                $targetTextInput.prop('disabled', false);
                input.value = ''; // เคลียร์ไฟล์
                URL.revokeObjectURL(localPreviewUrl); // คืนหน่วยความจำให้เบราว์เซอร์

                if (type === 'Main') {
                    $uploadIcon.removeClass('fa-spinner fa-spin text-warning').addClass('fa-upload text-white');
                    syncImagesToHiddenInput();
                } else {
                    const $previewContainer = $row.find('.choice-preview-container');
                    $previewContainer.find('.text-muted').text('Choice Image Preview');
                    syncChoicesToHiddenInput();
                }
            }
        };

        // กรณีอ่านไฟล์ไม่สำเร็จ
        reader.onerror = function (error) {
            activeUploadsCount--;
            Swal.fire('Error', 'เบราว์เซอร์ไม่สามารถอ่านไฟล์รูปนี้ได้', 'error');
            $targetTextInput.prop('disabled', false);
        };

        reader.readAsDataURL(file); // เริ่มอ่านไฟล์เพื่อส่งไป Apps Script
    }

async function removeImageRowWithTrash(btn) {
        const $row = $(btn).closest('.image-input-item');
        const urlValue = $row.find('input[type="text"]').val().trim();

        // ถ้ามี URL ให้ถามก่อนว่าจะย้ายลงถังขยะไหม
        if (urlValue !== "") {
            const isTrashed = await handleImageTrash(urlValue);
            if (!isTrashed) return; // ถ้าไม่สำเร็จ หรือยกเลิก ไม่ต้องลบ Row
        }

        const rowCount = $('#dynamic-images-container .image-input-item').length;
        if (rowCount <= 1) {
            $row.find('input').val('');
        } else {
            $row.remove();
        }
        syncImagesToHiddenInput();
    }

async function promptRestoreImage() {
        const { value: url } = await Swal.fire({
            title: 'กู้คืนรูปภาพจากถังขยะ',
            input: 'url',
            inputLabel: 'วางลิงก์รูปภาพที่ต้องการกู้คืน',
            showCancelButton: true
        });

        if (!url) return;

        try {
            $('#loading-overlay').fadeIn(200).css('display', 'flex').find('h5').text('กำลังกู้คืนไฟล์...');
            const res = await sendWithRetry({ action: 'restoreImage', username: currentUser.username, data: { url: url } });

            if (res.result === 'success') {
                if ($('#editQuestionModal').hasClass('show')) {
                    const result = await Swal.fire({
                        title: 'กู้คืนสำเร็จ!',
                        text: 'นำลิงก์ไปวางที่ไหนดี?',
                        icon: 'success',
                        showDenyButton: true,
                        showCancelButton: true,
                        confirmButtonText: 'รูปโจทย์ (Main)',
                        denyButtonText: 'ตัวเลือก (Choice)',
                        cancelButtonText: 'ปิดหน้าต่าง'
                    });

                    if (result.isConfirmed) {
                        addImageRow(res.url);
                        syncImagesToHiddenInput();
                    } else if (result.isDenied) {
                        addChoiceRow(res.url);
                        syncChoicesToHiddenInput();
                    }
                } else {
                    Swal.fire('สำเร็จ', 'กู้คืนรูปภาพเรียบร้อย', 'success');
                }
                scheduleSync();
            } else { throw new Error(res.message); }
        } catch (e) { Swal.fire('Error', e.message, 'error'); }
        finally { $('#loading-overlay').hide(); }
    }

async function handleImageTrash(url) {
        // ถ้าไม่ใช่ลิงก์ Google Drive (เช่น เป็นช่องว่าง หรือ require_img) ให้ส่งค่า true เพื่อให้ลบแถวได้เลย
        if (!url || !url.includes('drive.google.com')) return true;

        const result = await Swal.fire({
            title: 'ย้ายรูปลงถังขยะใน Drive?',
            text: "ไฟล์จะถูกย้ายไปที่โฟลเดอร์ RecycleBin และกู้คืนได้ภายใน 10 วัน",
            icon: 'warning',
            showCancelButton: true,
            confirmButtonColor: '#d33',
            cancelButtonColor: '#6c757d',
            confirmButtonText: 'ย้ายลงถังขยะ',
            cancelButtonText: 'ยกเลิก'
        });

        if (result.isConfirmed) {
            try {
                $('#loading-overlay').fadeIn(200).css('display', 'flex').find('h5').text('กำลังลบไฟล์ใน Drive...');

                const res = await sendWithRetry({
                    action: 'deleteImage',
                    username: currentUser.username,
                    data: { url: url }
                });

                if (res.result === 'success') {
                    Swal.fire({
                        icon: 'success',
                        title: 'สำเร็จ',
                        text: 'ย้ายไฟล์ลงถังขยะแล้ว',
                        timer: 1500,
                        showConfirmButton: false
                    });
                    return true; // อนุญาตให้โค้ดส่วนถัดไปลบช่อง Input ทิ้ง
                } else {
                    throw new Error(res.message);
                }
            } catch (e) {
                Swal.fire('Error', 'ไม่สามารถลบรูปได้: ' + e.message, 'error');
                return false; // ไม่อนุญาตให้ลบช่อง Input (เผื่อไว้ลองใหม่)
            } finally {
                $('#loading-overlay').hide();
            }
        }
        return false; // กรณีผู้ใช้กด 'ยกเลิก'
    }

// คัดลอกโจทย์+ตัวเลือกที่กำลังแก้ไขอยู่ในฟอร์ม (ไม่บังคับว่าต้องติ๊กคำตอบถูกก่อน ต่างจาก askAIExpert)
function copyEditFormQuestion() {
    const problem = ($('#edit-problem').val() || '').trim();

    let choices = [];
    $('#dynamic-choices-container .choice-item').each(function () {
        const text = $(this).find('.choice-text-input').val();
        if (text && text.trim() !== "") choices.push(text.trim());
    });

    window.copyQuestionPrompt(problem, choices);
}

async function askAIExpert() {
    // 1. ดึงข้อมูลจากฟอร์มปัจจุบัน
    const problem = $('#edit-problem').val().trim();
    const explanationField = $('#edit-explanation');
    const statusText = $('#ai-status-text');
    const quotaBadge = $('#ai-quota-badge');
    const btn = $('#btn-ask-ai');

    // 2. รวบรวมตัวเลือก (Choices) ทั้งหมดที่พิมพ์ไว้
    let choices = [];
    $('#dynamic-choices-container .choice-item').each(function () {
        // ดึงเฉพาะ Text (ข้ามรูปภาพถ้ามี)
        const text = $(this).find('.choice-text-input').val();
        if (text && text.trim() !== "") {
            choices.push(text.trim());
        }
    });

    // 3. ดึงคำตอบที่ติ๊กเลือกไว้ (Correct Answer)
    const answer = $('#dynamic-choices-container .choice-item:has(.choice-radio:checked) .choice-text-input').val();

    // 4. ตรวจสอบความพร้อมของข้อมูล
    if (!problem) {
        Swal.fire('ข้อมูลไม่ครบ', 'กรุณากรอกโจทย์ก่อนใช้ AI', 'warning');
        return;
    }
    if (choices.length === 0 || !answer) {
        Swal.fire('ข้อมูลไม่ครบ', 'กรุณาระบุตัวเลือกและเลือกคำตอบที่ถูกต้องก่อนใช้ AI เพื่อให้ตรวจสอบได้แม่นยำ', 'warning');
        return;
    }

    // 5. ดึงรูปภาพทั้งหมดของโจทย์ที่พร้อมใช้งาน (กรองค่าว่างและคำว่า require_img ออก)
    let imageUrls = [];
    if (editImageArray && editImageArray.length > 0) {
        imageUrls = editImageArray.filter(url => url && !url.toLowerCase().includes('require_img'));
    }

    // 6. เตรียม UI ขณะรอ
    btn.prop('disabled', true).html('<i class="fas fa-spinner fa-spin me-1"></i> AI Processing...');
    statusText.fadeIn();
    explanationField.css('opacity', '0.5');

    // 7. สร้างชุดคำสั่ง (Prompt) ที่มอบภารกิจให้ AI ตรวจสอบ Guideline ปัจจุบันผ่าน Google Search
    const prompt = `คุณคืออาจารย์แพทย์ผู้เชี่ยวชาญด้านแพทยศาสตรศึกษา (Medical Education Expert) ที่มีทักษะการสอนที่ยอดเยี่ยม
[TASK]
1. ตรวจสอบว่าโจทย์ ตัวเลือก และภาพประกอบที่แนบส่งมาด้วย (ถ้ามี) มีความสัมพันธ์และสมเหตุสมผลตามหลักวิชาการแพทย์ในปัจจุบันมากน้อยเพียงใด
2. เขียนคำอธิบายเฉลย (Explanation) เป็นภาษาไทย prose ลื่นไหลเป็นธรรมชาติ ผสมภาษาอังกฤษ (Medical Terminology) ตามระดับทักษะที่แพทย์และนิสิตแพทย์ใช้กันจริงในชีวิตประจำวัน
3. ห้ามทำเป็นหัวข้อหรือขึ้นบรรทัดใหม่ ให้เขียนอธิบายรวมกันเป็น 1 ย่อหน้าต่อเนื่อง (Single continuous paragraph)
4. หากประเด็นในโจทย์เกี่ยวข้องกับเกณฑ์การประเมิน เกณฑ์การตรวจวัด หรือแนวทางปฏิบัติการรักษาที่เป็นมาตรฐานสากล (เช่น แนวทางของ AHA/ACC, KDIGO, GINA, GOLD, IDSA, GINA หรือเกณฑ์อ้างอิงทางคลินิกอื่นๆ) ให้ค้นหาข้อมูลผ่านระบบ Google Search เพื่อเปรียบเทียบและอ้างอิงกับแนวปฏิบัติการรักษาล่าสุด (Updated Guidelines) ที่เป็นปัจจุบันที่สุดเสมอก่อนให้คำตอบ

[DATA]
- โจทย์: "${problem}"
- ตัวเลือกทั้งหมด: ${choices.map((c, i) => `${String.fromCharCode(65 + i)}. ${c}`).join(', ')}
- คำตอบที่ถูกต้องที่ระบุไว้: "${answer}"

[INSTRUCTION & WRITING STYLE]
- ภาษา: ใช้โทนเป็นกันเอง อธิบายอย่างมีเหตุมีผลคล้ายคุณหมอรุ่นพี่หรืออาจารย์แพทย์ที่ใจดีกำลังสอนบอร์ด อธิบายอย่างชัดเจน มีความลื่นไหลเป็นเนื้อเดียวกัน
- การวิเคราะห์รูปภาพ: หากภาพแนบประกอบที่ส่งมาด้วย (เช่น ฟิล์ม X-ray, คลื่นไฟฟ้าหัวใจ ECG, หรือภาพถ่ายทางพยาธิวิทยา) มีข้อมูลพยาธิสภาพ ให้ดึงมาใช้ร่วมในการอธิบายกลไกของโจทย์ด้วย
- ความยาว: 4 - 6 ประโยคเท่านั้น ห้ามเกินนี้เด็ดขาด
- รูปแบบ: ย่อหน้าเดียวต่อเนื่อง มีการเชื่อมประโยคอย่างลื่นไหล ไม่มีพอยต์ย่อย ไม่มีขึ้นบรรทัดใหม่สำหรับตัวเลือก โดยใช้ประโยคเชื่อมโยงธรรมชาติ เช่น "ส่วนข้อ B ผิดเพราะ... (due to...)", "ข้อ C ผิดเพราะ..."
- ลำดับการอธิบาย:
  1. เริ่มต้นวิเคราะห์ทันทีด้วยการชี้ diagnostic clues ในโจทย์ที่นำไปสู่คำตอบ "${answer}" ตามด้วย causal chain ของกลไกทางพยาธิสรีรวิทยา (Pathophysiology) หรือโครงสร้างทางกายวิภาคที่เกี่ยวข้องแบบเหตุ-ผลต่อเนื่องกัน (A → B → C) โดยอิงหลักฐานหรือคำแนะนำจากแนวทางการรักษาสากลล่าสุดที่เกี่ยวข้อง
  2. เปรียบเทียบและชี้แจงเหตุผลของตัวเลือกอื่นๆ ที่เหลือทีละข้อให้ชัดเจนว่าเป็นพยาธิสภาพของอะไร หรือทำไมจึงยังไม่ถูกต้องในบริบทของโจทย์ข้อนี้ โดยใช้รูปประโยคเชื่อมโยงธรรมชาติ เช่น "ส่วนข้อ B ผิดเพราะ... (due to...)", "ข้อ C ผิดเพราะ..."

[STRICT RULES]
- เริ่มต้นเขียนคำอธิบายขึ้นต้นทันที ห้ามมีคำพูดเกริ่นนำใดๆ ทั้งสิ้น เช่น "คำอธิบายคือ:", "เฉลยข้อนี้:", "แน่นอน" หรือเขียนสรุปข้อความ "My Assessment"
- ตอบเฉพาะย่อหน้าคำอธิบายเป็นภาษาไทยผสมคำศัพท์ภาษาอังกฤษทางการแพทย์
- ห้ามใช้สัญลักษณ์ตัวหนา (**) หรือเครื่องหมายคำพูดครอบประโยคในผลลัพธ์
- เขียนเนื้อหาทั้งหมดเสร็จสิ้นภายใต้ 1 ย่อหน้ายาวต่อเนื่อง ห้ามใช้การขึ้นบรรทัดใหม่ (\\n) หรือระบบ Bullet lists เด็ดขาด
- ห้ามเริ่มด้วย: "คำอธิบายคือ:", "เฉลยข้อนี้:", "แน่นอน", "ข้อนี้...", หรือประโยคสรุปใดๆ
- ห้ามเกิน 6 ประโยค — ถ้าเขียนเกินให้ตัดตั้งแต่ตอนเขียน ไม่ใช่ตอนสรุป
- ห้ามใช้ ** (bold), bullet, หรือ \\n ทุกกรณี
- ข้อยกเว้นของกฎห้าม ** และห้ามขึ้นต้นด้วยประโยคสรุป: หากโจทย์หรือเฉลยที่ให้มาระบุชัดว่าข้อนี้มีตัวเลือกที่ถูกต้องได้มากกว่า 1 ข้อ หรือเป็นข้อให้คะแนนฟรี (อาจารย์เฉลยถูกหลายข้อ) ให้ขึ้นต้นย่อหน้าด้วยแท็ก **[⚠️ หมายเหตุข้อสอบจริง]:** (อนุญาตให้ใช้ ** ได้เฉพาะแท็กนี้เท่านั้น) ชี้แจงสั้นๆ ว่าทำไมตัวเลือกเหล่านั้นถึงถูกได้ทั้งคู่ และทำไมระบบจึงตั้ง "${answer}" เป็นเฉลยหลัก (เช่น First-line / Gold standard ตาม Guideline ปัจจุบัน) แล้วจึงอธิบายกลไกต่อในย่อหน้าเดียวกัน — ห้ามอนุมานเงื่อนไขนี้เองถ้าไม่มีหลักฐานชัดเจน ให้เขียนตามปกติ และห้ามใส่ /// ในข้อความหมายเหตุ
- ห้ามอธิบายตัวเลือกผิดแต่ละข้อแยกประโยค — รวมในประโยคเดียวหรือสองประโยคได้

[EXAMPLE STYLE]
"Ligament of Treitz (suspensory muscle of the duodenum) เป็น landmark สำคัญที่ใช้กำหนด duodenojejunal flexure ซึ่งเป็นจุดเริ่มต้นของ jejunum ใน clinical surgery ใช้บ่งชี้ upper vs lower GI bleeding (proximal to ligament = upper GI) ส่วนข้อ B ผิดเพราะ transverse colon ถูก suspend โดย transverse mesocolon ข้อ C ผิดเพราะ hepatoduodenal ligament ประกอบด้วย portal triad (portal vein, hepatic artery, bile duct) ข้อ D ผิดเพราะ descending colon ยึดกับ posterior abdominal wall โดย peritoneal attachment โดยตรง ข้อ E ผิดเพราะ gastrosplenic ligament เป็นโครงสร้างที่เชื่อมกระเพาะกับม้าม"
`;

    try {
        // 8. ส่งข้อมูลไปยัง Backend (Apps Script) พร้อมส่งรูปภาพประกอบในรูป payload ไปวิเคราะห์
        const res = await sendWithRetry({
            action: 'askAIExpert',
            prompt: prompt,
            provider: 'Gemini',
            images: imageUrls,
            username: currentUser.username
        }, 2); // 2 attempts: echo 404 ชั่วคราวของ Google retry เองได้ (เหมือน askMultiAIForEditModal)

        if (res.result === 'success') {
            let text = res.answer;

            // --- Logic การสกัดคำอธิบายตามเงื่อนไข ---

            // 1. หาตำแหน่งของเครื่องหมาย : ตัวแรก
            const colonIndex = text.indexOf(':');

            if (colonIndex !== -1) {
                // ตัดข้อความตั้งแต่หลัง : เป็นต้นไป
                let subText = text.substring(colonIndex + 1).trim();

                // 2. ใช้ Regex ค้นหา: 
                // เริ่มจากตัวอักษรไทยตัวแรก [\u0E00-\u0E7F]
                // ไปจนถึงภาษาไทยตัวสุดท้ายตามด้วยจุด [\u0E00-\u0E7F]\.
                const thaiPattern = /([\u0E00-\u0E7F].*[\u0E00-\u0E7F]\.)/s;
                const match = subText.match(thaiPattern);

                if (match && match[0]) {
                    // ได้ข้อความที่ต้องการแล้ว
                    let finalThai = match[0].trim();
                    explanationField.val(finalThai);
                } else {
                    // Fallback: หากหาตาม Pattern ไม่เจอ (กรณี AI ไม่ใส่จุด) 
                    // ให้ดึงส่วนที่เป็นภาษาไทยทั้งหมดมาแทน
                    const onlyThaiMatch = /([\u0E00-\u0E7F].*)/s.exec(subText);
                    explanationField.val(onlyThaiMatch ? onlyThaiMatch[0].trim() : subText);
                }
            } else {
                // กรณีไม่มี : เลย (AI ตอบมาแค่เนื้อหา)
                explanationField.val(text.trim());
            }

            // 9. อัปเดตป้ายโควต้า
            quotaBadge.html(`<i class="fas fa-bolt text-warning"></i> AI Quota: ${res.quota}`).fadeIn();

            // 10. แจ้งเตือนถ้า AI ตรวจพบความผิดปกติ (เช่น ติ๊กคำตอบผิดข้อ)
            if (res.answer.includes("⚠️")) {
                Swal.fire({
                    title: 'AI พบความผิดปกติ!',
                    text: 'AI ตรวจพบว่าคำตอบที่ติ๊กไว้ไม่ตรงกับตัวเลือก กรุณาตรวจสอบอีกครั้ง',
                    icon: 'warning',
                    confirmButtonColor: '#f6c23e'
                });
            } else {
                Swal.fire({
                    icon: 'success',
                    title: 'AI ช่วยเขียนสำเร็จ',
                    toast: true,
                    position: 'top-end',
                    showConfirmButton: false,
                    timer: 2000
                });
            }
        } else {
            Swal.fire('AI Error', res.message || 'AI ไม่สามารถประมวลผลได้ในขณะนี้', 'error');
        }
    } catch (e) {
        console.error("AI Error:", e);
        Swal.fire('Connection Error', 'ไม่สามารถติดต่อ AI Expert ได้: ' + e.message, 'error');
    } finally {
        // 11. คืนค่า UI กลับเป็นปกติ
        btn.prop('disabled', false).html('<i class="fas fa-robot me-1"></i> ใช้ AI ช่วยเขียน & ตรวจโจทย์');
        statusText.hide();
        explanationField.css('opacity', '1');
    }
}

function isMediaMatch(str1, str2) {
    if (!str1 || !str2) return false;

    // ฟังก์ชันช่วยทำความสะอาดข้อความ
    const clean = (s) => {
        return s.toString()
            .replace(/\s+/g, '')        // ลบช่องว่างทั้งหมด
            .replace(/['"]/g, '')       // ลบเครื่องหมายคำพูดทั้ง ' และ "
            .replace(/^[a-z]\.\s*/i, '') // ลบ prefix เช่น A. หรือ a. ออก
            .toLowerCase();             // ทำเป็นตัวพิมพ์เล็ก
    };

    return clean(str1) === clean(str2);
}

function renderExplainMediaUI(mediaArray) {
    existingExplainMedia = (mediaArray || [])
        .map(u => u.trim())
        .filter(u => u !== "");

    pendingExplainMedia = [];
    syncExplainMediaGallery();
}

async function handleExplainMediaSelection(input) {
    if (!input.files || input.files.length === 0) return;
    const compressedResults = [];
    for (let i = 0; i < input.files.length; i++) {
        const file = input.files[i];
        const base64 = await getBase64(file);
        if (file.type.includes('image/')) {
            const comp = await compressImage(base64, 800, 800);
            compressedResults.push(comp);
        } else if (file.type === 'application/pdf') {
            if (file.size > 10 * 1024 * 1024) { // จำกัดขนาด PDF ที่ 10MB
                Swal.fire('ข้อผิดพลาด', 'ขนาดเอกสาร PDF ต้องไม่เกิน 10MB', 'error');
                continue;
            }
            compressedResults.push(base64);
        }
    }
    pendingExplainMedia = pendingExplainMedia.concat(compressedResults);
    syncExplainMediaGallery();
    input.value = '';
}

function syncExplainMediaGallery() {
    explainImageArray = [...existingExplainMedia, ...pendingExplainMedia];

    if (explainImageIndex >= explainImageArray.length) {
        explainImageIndex = Math.max(0, explainImageArray.length - 1);
    }
    updateExplainMediaGallery();
    syncExplainMediaToHiddenInput();
}

function updateExplainMediaGallery() {
    const $container = $('#explain-media-gallery-container');
    const $img = $('#explain-gallery-img');
    const $svgRender = $('#explain-gallery-svg-render');
    const $pdfRender = $('#explain-gallery-pdf-render');
    const $prevBtn = $('#prev-explain-media-btn');
    const $nextBtn = $('#next-explain-media-btn');
    const $counter = $('#explain-media-counter');

    if (explainImageArray.length === 0) {
        $container.hide();
        return;
    }

    $container.show();

    let currentSrc = explainImageArray[explainImageIndex];
    const type = getMediaType(currentSrc);

    $img.hide();
    $svgRender.hide().empty();
    $pdfRender.hide();

    if (type === 'pdf') {
        $('#explain-pdf-preview-link').attr('href', window.transformUrl(currentSrc));
        $pdfRender.show().css('display', 'flex');
    } else if (type === 'svg') {
        $svgRender.html(window.cleanHtml(currentSrc)).show();
    } else {
        if (currentSrc.startsWith('http')) {
            $img.attr('src', transformUrl(currentSrc)).show();
        } else {
            $img.attr('src', currentSrc).show(); // สำหรับ Base64
        }
    }

    if (explainImageArray.length > 1) {
        $prevBtn.show(); $nextBtn.show();
        $counter.show().text(`${explainImageIndex + 1} / ${explainImageArray.length}`);
    } else {
        $prevBtn.hide(); $nextBtn.hide(); $counter.hide();
    }
}

function removeCurrentExplainMediaFromGallery() {
    let isExisting = explainImageIndex < existingExplainMedia.length;

    if (isExisting) {
        let urlToRemove = existingExplainMedia[explainImageIndex];
        Swal.fire({
            title: 'ลบสื่อประกอบคำอธิบาย?',
            text: "สื่อจะถูกนำออกจากคำอธิบาย และไฟล์จะย้ายลงถังขยะเมื่อกด Save Changes",
            icon: 'warning',
            showCancelButton: true,
            confirmButtonText: 'ลบภาพและลิงก์'
        }).then(async (result) => {
            if (result.isConfirmed) {
                removedImageUrls.push(urlToRemove);
                existingExplainMedia.splice(explainImageIndex, 1);
                syncExplainMediaGallery();
                bgToast.fire({ icon: 'success', title: 'นำรูปภาพและลิงก์ออกแล้ว (อย่าลืมกด Save Changes)', timer: 2000 });
            }
        });
    } else {
        let pendingIndex = explainImageIndex - existingExplainMedia.length;
        pendingExplainMedia.splice(pendingIndex, 1);
        syncExplainMediaGallery();
    }
}

function syncExplainMediaToHiddenInput() {
    const mediaSet = new Set();
    explainImageArray.forEach(val => {
        const cleanVal = val.trim();
        if (cleanVal !== "") mediaSet.add(cleanVal);
    });
    const finalResult = Array.from(mediaSet).join('///');
    $('#edit-explain-media').val(finalResult);
}

/**
 * ย่อ error ดิบจาก backend ให้ operator อ่านออก
 * solveWithModel_ ต่อ payload ดิบ 200 ตัวอักษรท้ายข้อความ ("returned non-JSON: {...")
 * ซึ่งดัน Swal ยาวจนหาสาเหตุจริงไม่เจอ — เก็บส่วนที่บอกสาเหตุ ตัด payload ทิ้ง
 */
function cleanVerifyError(raw) {
    let m = String(raw == null ? '' : raw).trim();
    if (!m) return 'ไม่ทราบสาเหตุ — กรุณาลองใหม่อีกครั้ง';
    if (/โควต้า|quota|\b429\b/i.test(m)) return 'โควต้า AI หมดสำหรับวันนี้ — ลองใหม่พรุ่งนี้ หรือเติม API key';
    m = m.replace(/\s*returned non-JSON\s*:[\s\S]*$/i, ' — ตอบกลับไม่ใช่ JSON')
         .replace(/\s*returned invalid choice\s*:[\s\S]*$/i, ' — คืนหมายเลขตัวเลือกที่ตีความไม่ได้')
         .replace(/\s+/g, ' ')
         .trim();
    return m.length > 200 ? m.slice(0, 200) + '…' : m;
}

// Multi-AI model picks: per-browser preference; backend re-validates against the live catalog every run.
const DB_VERIFY_PICKS_KEY = 'mdkku_db_verify_models';
let dbVerifyOptions = null; // listModels.verify.admin = {solvers, judges, defaults}

function getDbVerifyPicks() {
    try {
        const p = JSON.parse(localStorage.getItem(DB_VERIFY_PICKS_KEY) || 'null');
        return p && p.solverA && p.solverB && p.judge ? p : null;
    } catch (e) { return null; }
}

function verifyModelLabel(id) {
    id = String(id || '');
    return id.startsWith('aistudio:') ? id.slice(9) + ' (AI Studio)' : id;
}

function mvSubNote(served, requested) {
    return (requested && served !== requested)
        ? ` <span class="badge bg-warning text-dark">สำรองแทน ${escapeHtml(verifyModelLabel(requested))}</span>` : '';
}

async function pickMultiAIModels() {
    if (!dbVerifyOptions) {
        try {
            const res = await sendWithRetry({ action: 'listModels' }, 2);
            if (!res || res.result !== 'success' || !res.verify || !res.verify.admin) throw new Error('no verify options');
            dbVerifyOptions = res.verify.admin;
        } catch (e) {
            Swal.fire('โหลดรายชื่อโมเดลไม่สำเร็จ', 'backend อาจยังไม่ได้ deploy เวอร์ชันที่รองรับการเลือกโมเดล', 'error');
            return;
        }
    }
    if ($('#btn-multiverify').prop('disabled')) return; // verify กำลังรัน — ห้ามเปลี่ยน picks กลางคัน
    const o = dbVerifyOptions;
    const cur = getDbVerifyPicks() || o.defaults;
    const hints = o.hints || {}; // listModels.verify.admin.hints = {modelId: 'บทบาทสั้นๆ'} (backend เป็นแหล่งเดียว)
    const sel = (key, label, list, val) => `
        <label class="d-flex align-items-center gap-2 mb-2 small text-start"><span style="width:80px">${label}</span>
        <select class="form-select form-select-sm" data-k="${key}">
            ${list.map(m => `<option value="${escapeHtml(m)}"${m === val ? ' selected' : ''}>${escapeHtml(verifyModelLabel(m) + (hints[m] ? ' · ' + hints[m] : ''))}</option>`).join('')}
        </select></label>`;
    // Model A ≠ B: ปิด option ที่อีกช่องเลือกอยู่ + ปิดปุ่มยืนยันถ้าค่าที่จำไว้ซ้ำกัน
    const guardPair = () => {
        const box = Swal.getHtmlContainer();
        const a = box.querySelector('select[data-k="solverA"]'), b = box.querySelector('select[data-k="solverB"]');
        [...a.options].forEach(op => { op.disabled = op.value === b.value && op.value !== a.value; });
        [...b.options].forEach(op => { op.disabled = op.value === a.value && op.value !== b.value; });
        const same = a.value === b.value;
        Swal.getConfirmButton().disabled = same;
        if (same) Swal.showValidationMessage('Model A และ B ต้องไม่ซ้ำกัน'); else Swal.resetValidationMessage();
    };
    const r = await Swal.fire({
        title: 'เลือกโมเดล Multi-AI',
        html: sel('solverA', 'Model A', o.solvers, cur.solverA) + sel('solverB', 'Model B', o.solvers, cur.solverB) +
            sel('judge', 'Arbiter', o.judges, cur.judge) +
            '<div class="small text-muted">โมเดลที่เลือกไม่ว่าง → ใช้โมเดลสำรอง แล้วแจ้งในผลตรวจ</div>',
        showCancelButton: true, showDenyButton: true,
        confirmButtonText: 'ใช้ชุดนี้', denyButtonText: 'ค่าเริ่มต้น', cancelButtonText: 'ยกเลิก',
        didOpen: () => {
            Swal.getHtmlContainer().querySelectorAll('select[data-k^="solver"]').forEach(s => s.addEventListener('change', guardPair));
            guardPair();
        },
        preConfirm: () => {
            const p = {};
            Swal.getHtmlContainer().querySelectorAll('select').forEach(s => { p[s.dataset.k] = s.value; });
            if (p.solverA === p.solverB) { Swal.showValidationMessage('Model A และ B ต้องไม่ซ้ำกัน'); return false; }
            return p;
        }
    });
    try {
        if (r.isConfirmed) localStorage.setItem(DB_VERIFY_PICKS_KEY, JSON.stringify(r.value));
        else if (r.isDenied) localStorage.removeItem(DB_VERIFY_PICKS_KEY);
    } catch (e) { /* no storage → defaults every run */ }
}

/**
 * Multi-AI verify for edit modal (2-Model + Arbiter) — button in Explanation tab.
 * Collects form, POSTs verifyQuestionBatch [qData], shows result card + "Apply to Form" button.
 */
async function askMultiAIForEditModal() {
    const qid = $('#edit-q-id').val();
    const problem = $('#edit-problem').val().trim();

    // สร้าง choices และหา index ของเฉลยใน pass เดียวกัน — กัน index เพี้ยนเมื่อมีแถวรูปภาพ
    let choices = [];
    let rowIndexes = [];   // map choices[i] → ลำดับแถวจริงใน DOM (ใช้ตอน Apply to Form)
    let correctAnswer = -1;
    $('#dynamic-choices-container .choice-item').each(function (domIdx) {
        const raw = $(this).find('.choice-text-input').val().trim();
        if (!raw) return;
        if ($(this).find('.choice-radio').is(':checked')) correctAnswer = choices.length;
        // ตัดรูป Drive/SVG ออกก่อนส่งเข้า prompt (invariant เดียวกับ buildExplainPrompt)
        const isMedia = raw.startsWith('<svg') || raw.includes('drive.google.com') ||
                        raw.startsWith('http') || raw === '[IMAGE_PENDING]';
        choices.push(isMedia ? '[รูปภาพ]' : raw);
        rowIndexes.push(domIdx);
    });

    if (!problem || choices.length === 0) {
        Swal.fire('ข้อมูลไม่ครบ', 'กรุณากรอกโจทย์และตัวเลือกก่อน', 'warning');
        return;
    }
    if (correctAnswer < 0) {
        Swal.fire('ยังไม่ได้เลือกเฉลย', 'กรุณาติ๊กเฉลยปัจจุบันก่อน เพื่อให้ AI เทียบกับ DB ได้', 'warning');
        return;
    }

    const requestQid = qid;   // admin อาจสลับข้อระหว่างรอ — ใช้เทียบก่อนเรนเดอร์
    const btn = $('#btn-multiverify');
    btn.prop('disabled', true).html('<i class="fas fa-spinner fa-spin me-1"></i> กำลังให้ 2 โมเดลคิดเทียบกัน อาจใช้เวลา 15–45 วินาที กรุณาอย่าปิด/รีเฟรชหน้า');
    // picks ถูกอ่านตอนส่ง request — ล็อกปุ่มเลือกโมเดลจนกว่าผลจะกลับ
    $('#btn-multiverify-models').prop('disabled', true);

    const qData = { qid, questionText: problem, choices, correctAnswer };
    const reportData = $('#editQuestionModal').data('reportData');
    if (reportData) {
        qData.suggestedAnswer = reportData.suggestedAnswer || null;
        qData.reportDetail = reportData.reportDetail || null;
    }

    try {
        // 2 attempts: debate + arbiter ใช้ 20-40s — echo redirect ของ Google บางครั้งทำ response หาย
        // แล้วตกไป doGet เปล่าที่ตอบ "Action not defined"; sendWithRetry ถือเป็น retryable (backoff ≥2s)
        // verifyQuestionBatch ไม่แก้ข้อมูลข้อสอบ ยิงซ้ำจึงปลอดภัย (เสียแค่โควต้า AI อีกรอบ) — ไม่เพิ่มเป็น 3 เพราะรอนานเกิน
        const res = await sendWithRetry({
            action: 'verifyQuestionBatch',
            questions: [qData],
            username: currentUser.username,
            sessionToken: (typeof sessionToken === 'string' && sessionToken) || undefined,
            models: getDbVerifyPicks() || undefined
        }, 2);

        if (res.result !== 'success' || !res.verified || res.verified.length === 0) {
            // backend เก็บสาเหตุจริงไว้ใน errors[] (solver คืน JSON เพี้ยน, โควต้าหมด ฯลฯ)
            // ถ้าโยนแต่ res.message operator จะเห็นแค่ 'Verify failed' ซึ่งบอกอะไรไม่ได้เลย
            const detail = (Array.isArray(res.errors) && res.errors.length > 0 && res.errors[0].error)
                || res.message
                || 'Verify failed';
            throw new Error(detail);
        }

        // ถ้า admin เปิดข้ออื่นไปแล้ว ผลลัพธ์นี้เป็นของข้อเก่า — ทิ้งเงียบๆ
        if ($('#edit-q-id').val() !== requestQid) return;

        const v = res.verified[0];
        renderMultiAIResult(v, choices, rowIndexes);
    } catch (err) {
        // guard เดิมต้องอยู่ก่อน Swal — admin สลับข้อระหว่างรอแล้ว modal ต้องไม่ถูกทับ
        if ($('#edit-q-id').val() !== requestQid) return;
        Swal.fire({
            icon: 'error',
            title: 'Verify ล้มเหลว',
            text: cleanVerifyError(err.message)
        });
    } finally {
        btn.prop('disabled', false).html('🤖 ตรวจสอบด้วย Multi-AI (2-Model + Arbiter)');
        $('#btn-multiverify-models').prop('disabled', false);
    }
}

/**
 * ล้าง transcript ของข้อก่อนหน้าออกจาก modal
 * ใช้ .remove() ไม่ใช่ .empty() — กล่องถูก inject ใหม่ทุกครั้งที่เรนเดอร์
 * และ stash .data('mv') ต้องถูกทิ้งไปพร้อม element ไม่งั้น Apply to Form
 * จะยิงเฉลยของข้อเก่าใส่ข้อใหม่
 */
function resetMultiAIPanel() {
    $('#multiverify-result').remove();
    $('#btn-multiverify').prop('disabled', false).html('🤖 ตรวจสอบด้วย Multi-AI (2-Model + Arbiter)');
    $('#btn-multiverify-models').prop('disabled', false);
}

/**
 * แสดง transcript เต็มของ Multi-AI: การ์ด Model A/B, badge consensus/disagreement,
 * การ์ด Arbiter (ถ้ามีการตัดสิน) และปุ่ม Apply to Form
 * backend เก่าไม่ส่ง solvers/distractors/judgeConfidence — ทุกบล็อกจึงเรนเดอร์เฉพาะเมื่อมีข้อมูลจริง
 */
function renderMultiAIResult(v, choices, rowIndexes) {
    const md = (t) => (typeof window.renderMarkdownSafe === 'function')
        ? window.renderMarkdownSafe(t || '')
        : escapeHtml(String(t == null ? '' : t));

    const choiceLabel = (n) => {
        const txt = choices[n];
        return (txt === undefined)
            ? `<span class="text-danger">${escapeHtml(String(n))}) (นอกช่วงตัวเลือก)</span>`
            : `${escapeHtml(String(n))}) ${escapeHtml(txt)}`;
    };

    const solvers = Array.isArray(v.solvers) ? v.solvers : [];
    const solverErrors = Array.isArray(v.solverErrors) ? v.solverErrors : [];
    // arbiter ล่ม/หมดโควต้า → backend ส่งเฉลยเดิมใน DB กลับมาเป็น placeholder ไม่ใช่ผลตรวจ
    // ต้องกันทุกจุดที่สื่อว่า "ยืนยันแล้ว": badge เขียว, การ์ด Arbiter, ปุ่ม Apply
    const judgeFailed = v.confidence === 'judge-failed-fallback';
    // A===B ≠ DB + judge ล่ม → backend เชื่อ solver consensus (เปิด Apply ได้ แต่ยังไม่ใช่ arbiter-verified)
    const solverConsensusUnjudged = v.confidence === 'solver-consensus-unjudged';
    // สีการ์ด: A=ฟ้า, B=ม่วง (ลำดับตาม solvers ที่ backend ส่งมา)
    const tints = [
        { bg: '#eef5ff', border: '#5b8def', label: 'Model A' },
        { bg: '#f4eefc', border: '#8e5bd6', label: 'Model B' }
    ];
    const solverCards = solvers.map((s, i) => {
        const t = tints[i] || { bg: '#f8f9fa', border: '#adb5bd', label: 'Model ' + (i + 1) };
        return `
        <div class="mb-2 p-2 rounded" style="background:${t.bg}; border-left:4px solid ${t.border};">
            <div class="fw-bold small mb-1" style="color:${t.border};">
                <i class="fas fa-robot me-1"></i>${t.label} — ${escapeHtml(verifyModelLabel(s.model || '?'))}${mvSubNote(s.model, s.requested)}
            </div>
            <div class="small mb-1"><strong>เลือก:</strong> ${choiceLabel(s.choice)}</div>
            <div class="mv-md small">${md(s.rationale)}</div>
        </div>`;
    }).join('');

    const failedCards = solverErrors.map(e => `
        <div class="mb-2 p-2 rounded" style="background:#f1f3f5; border-left:4px solid #adb5bd; opacity:0.85;">
            <div class="fw-bold small mb-1 text-muted">
                <i class="fas fa-triangle-exclamation me-1"></i>${escapeHtml(String(e.model || '?'))} — ตอบไม่สำเร็จ
            </div>
            <div class="small text-muted">${escapeHtml(String(e.error || ''))}</div>
        </div>`).join('');

    // tri-state: A===B คือเห็นตรงกัน แม้ judge จะทำงาน (กรณี A===B แต่ต่างจาก DB)
    let verdictBadge;
    if (solverConsensusUnjudged) {
        verdictBadge = '<span class="badge bg-info text-dark">🤝 Solver Consensus (ต่างจาก DB) — Arbiter ล่ม ใช้ความเห็นโมเดล</span>';
    } else if (judgeFailed) {
        // ต้องเป็นสาขาแรกของ disagreement path — กรณี A≠B แล้ว judge ล่ม
        verdictBadge = '<span class="badge bg-warning text-dark">⚠️ Arbiter ตัดสินไม่สำเร็จ — ยังไม่ยืนยัน (แสดงเฉลยเดิมใน DB)</span>';
    } else if (solvers.length === 1 || solverErrors.length > 0) {
        // โมเดลเดียวตอบสำเร็จ = ไม่มีสัญญาณ consensus เลย ห้ามขึ้น badge เขียวเด็ดขาด
        verdictBadge = '<span class="badge bg-danger">⚠️ ตรวจได้โมเดลเดียว — ยังไม่ยืนยัน</span>';
    } else if (solvers.length >= 2) {
        verdictBadge = (solvers[0].choice === solvers[1].choice)
            ? '<span class="badge bg-success">✅ 100% Consensus</span>'
            : '<span class="badge bg-warning text-dark">⚠️ Disagreement → Escalated to Arbiter</span>';
    } else {
        verdictBadge = v.judgeUsed
            ? '<span class="badge bg-warning text-dark">⚠️ Disagreement → Escalated to Arbiter</span>'
            : '<span class="badge bg-success">✅ 100% Consensus</span>';
    }
    // "ตรงกับเฉลยใน DB" เฉพาะ consensus-verified เท่านั้น (A===B===DB)
    if (!judgeFailed && !solverConsensusUnjudged && !v.judgeUsed && solvers.length >= 2 &&
        solvers[0].choice === solvers[1].choice) {
        verdictBadge += ' <span class="badge bg-secondary ms-1">ตรงกับเฉลยใน DB</span>';
    }

    // arbiter ล่ม — บอกสาเหตุตรงๆ แทนการ์ดคำตัดสินที่ไม่มีอยู่จริง
    let judgeFailCard = '';
    if (judgeFailed || solverConsensusUnjudged) {
        const tip = solverConsensusUnjudged
            ? 'ทั้งสองโมเดลเห็นตรงกันต่างจาก DB — แสดง<strong>คำตอบของโมเดล</strong> (ยังไม่ผ่าน Arbiter) กด Apply ได้ถ้าเห็นด้วย หรือกด Verify ใหม่'
            : 'เฉลยที่แสดงด้านล่างคือ<strong>เฉลยเดิมใน DB</strong> ยังไม่ผ่านการตรวจสอบ — กรุณาตัดสินเอง หรือกด Verify ใหม่';
        judgeFailCard = `
        <div class="mb-2 p-2 rounded" style="background:#fff4e5; border-left:4px solid #f0ad4e;">
            <div class="fw-bold small mb-1" style="color:#a1670a;">
                <i class="fas fa-gavel me-1"></i>Arbiter — ${escapeHtml(String(v.judgeModel || 'judge'))} ตัดสินไม่สำเร็จ
            </div>
            <div class="small text-muted">${escapeHtml(String(v.judgeError || 'ไม่ทราบสาเหตุ'))}</div>
            <div class="small mt-1">${tip}</div>
        </div>`;
    }

    // Arbiter card — มีเฉพาะตอน judge ตัดสินสำเร็จจริง
    let arbiterCard = '';
    if (v.judgeUsed && !judgeFailed && !solverConsensusUnjudged) {
        const rawConf = String(v.judgeConfidence || v.confidence || '').toLowerCase();
        const confBadge = (rawConf === 'high')
            ? '<span class="badge bg-success">Confidence: High</span>'
            : (rawConf === 'moderate')
                ? '<span class="badge bg-warning text-dark">Confidence: Moderate</span>'
                : '';
        const d = v.distractors || {};
        const distractorRows = Object.keys(d).sort((a, b) => Number(a) - Number(b)).map(k => `
            <li class="mb-1"><strong>${choiceLabel(Number(k))}</strong>
                <div class="mv-md small text-muted">${md(d[k])}</div>
            </li>`).join('');
        arbiterCard = `
        <div class="mb-2 p-2 rounded" style="background:#fff7e6; border-left:4px solid #d99a00;">
            <div class="fw-bold small mb-1" style="color:#a67500;">
                <i class="fas fa-gavel me-1"></i>Arbiter — ${escapeHtml(verifyModelLabel(v.judgeModel || 'judge'))}${mvSubNote(v.judgeModel, v.requested && v.requested.judge)} ${confBadge}
            </div>
            <div class="small mb-1"><strong>คำตัดสิน:</strong> ${choiceLabel(v.verifiedAnswer)}</div>
            <div class="mv-md small mb-2">${md(v.rationale)}</div>
            ${distractorRows ? `<div class="small fw-bold mb-1">ทำไมตัวเลือกอื่นผิด:</div><ul class="ps-3 mb-0">${distractorRows}</ul>` : ''}
        </div>`;
    }

    // ไม่มีการ์ด solver (backend เก่า) → ยังต้องเห็น rationale ที่ส่งมา
    const legacyRationale = (!solvers.length && !v.judgeUsed && v.rationale)
        ? `<div class="mv-md small mb-2 p-2 rounded" style="background:#f8f9fa;">${md(v.rationale)}</div>`
        : '';

    // judge อาจคืน index นอกช่วง — ปิดปุ่ม Apply แทนที่จะติ๊กผิดข้อ
    // judgeFailed: targetRow มีค่าจริง (เฉลย DB อยู่ในช่วงเสมอ) เช็ค undefined อย่างเดียวไม่พอ
    // solverConsensusUnjudged: เปิด Apply ได้ (admin ยังต้องกดยืนยัน) เพราะทั้งสองโมเดลเห็นตรงกัน
    const targetRow = rowIndexes[v.verifiedAnswer];
    const applyBtn = judgeFailed
        ? '<span class="text-danger small"><i class="fas fa-triangle-exclamation me-1"></i>ยังไม่ยืนยัน — ไม่มีปุ่ม Apply กรุณาตรวจสอบเอง</span>'
        : (targetRow === undefined)
            ? '<span class="text-danger small">AI คืนหมายเลขตัวเลือกนอกช่วง — ตรวจสอบเอง</span>'
            : `<button type="button" class="btn btn-sm btn-primary" id="btn-apply-multiai">
            <i class="fas fa-magic me-1"></i> Apply to Form${solverConsensusUnjudged ? ' (จาก Solver Consensus)' : ''}
        </button>`;

    const answerLabel = judgeFailed
        ? 'เฉลยเดิมใน DB (ยังไม่ยืนยัน)'
        : (solverConsensusUnjudged ? 'Solver Consensus Answer (ยังไม่ผ่าน Arbiter)' : 'Verified Answer');

    const html = `
    <div class="alert alert-light border mt-3" id="multiverify-result">
        <h6 class="fw-bold mb-2"><i class="fas fa-comments text-primary me-1"></i> Multi-AI Debate Transcript</h6>
        <div class="mb-2">${verdictBadge}</div>
        ${solverCards}
        ${failedCards}
        ${judgeFailCard}
        ${arbiterCard}
        ${legacyRationale}
        <div class="mb-2 small"><strong>${answerLabel}:</strong> ${choiceLabel(v.verifiedAnswer)}</div>
        ${applyBtn}
    </div>`;

    const $existing = $('#multiverify-result');
    if ($existing.length) $existing.replaceWith(html);
    else $('#edit-explanation').after(html);

    const $card = $('#multiverify-result');
    // '///' คือ delimiter ของ explain/media — ถ้าหลุดเข้าช่อง explanation จะทำให้ field แตกตอน save
    const explainText = String(v.rationale || '').replace(/\/{3,}/g, '/').trim();
    $card.data('mv', { row: targetRow, explanation: explainText });
    $card.find('#btn-apply-multiai').on('click', function () { applyMultiAIToForm(); });

    if (typeof window.renderAllMath === 'function') window.renderAllMath($card);
}

async function applyMultiAIToForm() {
    const payload = $('#multiverify-result').data('mv');
    if (!payload || payload.row === undefined) return;
    const choiceIndex = payload.row;

    // เขียนทับคำอธิบายเดิม = เสียข้อมูล ถามก่อนเสมอถ้าช่องไม่ว่าง
    const $exp = $('#edit-explanation');
    let writeExplain = !!payload.explanation;
    if (writeExplain && $exp.val().trim() !== '') {
        const confirmRes = await Swal.fire({
            icon: 'question',
            title: 'ทับคำอธิบายเดิม?',
            text: 'ช่องคำอธิบายมีข้อความอยู่แล้ว ต้องการแทนที่ด้วยคำอธิบายจาก AI หรือไม่',
            showCancelButton: true,
            confirmButtonText: 'แทนที่',
            cancelButtonText: 'เก็บของเดิม'
        });
        writeExplain = confirmRes.isConfirmed;
    }

    $('#dynamic-choices-container .choice-item').each(function (i) {
        $(this).find('.choice-radio').prop('checked', i === choiceIndex);
    });
    syncChoicesToHiddenInput();
    renderChoicePreview($('#dynamic-choices-container .choice-item').eq(choiceIndex).find('.choice-text-input'));
    if (writeExplain) $exp.val(payload.explanation).trigger('input');

    Swal.fire({
        icon: 'success',
        title: writeExplain ? 'อัปเดตเฉลยและคำอธิบายแล้ว' : 'เฉลยถูกอัปเดตแล้ว',
        text: 'ตรวจสอบแล้วกด Save Changes เพื่อบันทึก',
        toast: true,
        position: 'top-end',
        showConfirmButton: false,
        timer: 2000
    });
}
