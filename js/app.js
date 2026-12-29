// ─────────────────────────────────────────────────────
// JS/APP.JS
// ─────────────────────────────────────────────────────

$(document).ready(function () {
        // ล้างรหัสผ่านที่ระบบล็อกอินแบบเก่าเคยเก็บไว้ (เลิกใช้แล้ว — เหลือ Google SSO ทางเดียว)
        localStorage.removeItem('mdkku_admin_user');
        localStorage.removeItem('mdkku_admin_pass');

        const lastSection = localStorage.getItem('mdkku_manager_last_section') || 'dashboard';
        showSection(lastSection);

        // เมื่อมีการพิมพ์หรือวางลิงก์ในช่องรูปโจทย์ ให้แสดงพรีวิวทันที
        $(document).on('input', '.image-url-input', function () {
            syncImagesToHiddenInput();
        });

        // เมื่อมีการพิมพ์หรือวางลิงก์ในช่องตัวเลือก ให้เก็บค่าทันที
        $(document).on('input', '.choice-text-input', function () {
            syncChoicesToHiddenInput();
        });

        $(document).on('change', '.choice-radio', function () {
            syncChoicesToHiddenInput();
        });

        // ---------------------------------------------------------
        // 1. ระบบดักจับการกด Ctrl+V (Paste) แบบอิสระ (Global Paste)
        // ---------------------------------------------------------
        $(document).on('click', '.choice-item', function (e) {
            // ลบสถานะ Focus จากกล่องอื่นก่อน
            $('.choice-item').removeClass('active-focus');
            // เพิ่มสถานะ Focus ให้กล่องที่คลิก
            $(this).addClass('active-focus');

            // ถ้าเป็นการคลิกที่ Input โดยตรง ไม่ต้องป้องกัน Default
            // แต่ถ้าคลิกที่ตัวกล่องเปล่าๆ ให้ช่วย Focus เข้าไปที่ Input (ถ้ามี)
            if (!$(e.target).is('input')) {
                $(this).find('.choice-text-input').focus();
            }
        });

        // ---------------------------------------------------------
        // ระบบดักจับการกด Ctrl+V (Paste) พร้อมแสดงพรีวิวทันที
        // ---------------------------------------------------------
        $(document).on('paste', function (e) {
            // ทำงานเฉพาะเมื่อ Modal แก้ไขเปิดอยู่เท่านั้น
            if (!$('#editQuestionModal').hasClass('show')) return;

            let items = (e.clipboardData || e.originalEvent.clipboardData).items;
            let imagePasted = false;

            // ตรวจสอบว่าแอดมินกำลัง Focus อยู่ที่ Choice row ไหน (ผ่าน class active-focus)
            let $targetChoiceRow = $('.choice-item.active-focus');

            for (let index in items) {
                let item = items[index];
                if (item.kind === 'file' && item.type.includes('image/')) {
                    imagePasted = true;
                    let blob = item.getAsFile();

                    // สร้าง Local URL เพื่อให้แสดงรูปภาพบนหน้าจอทันที (ไม่ต้องรอ Process base64)
                    const localBlobUrl = URL.createObjectURL(blob);

                    // เริ่มกระบวนการแปลงไฟล์และบีบอัดภาพ (ทำงานเบื้องหลัง)
                    getBase64(blob).then(async (base64) => {
                        const compressedBase64 = await compressImage(base64, 800, 800);

                        if ($targetChoiceRow.length > 0) {
                            // --- กรณีวางลงในตัวเลือก (Choice) ---
                            let rowId = $targetChoiceRow.attr('id');

                            // เก็บข้อมูลเข้าตัวแปรส่วนกลางสำหรับเตรียมอัปโหลดตอนกด Save
                            choiceImagesData[rowId] = {
                                type: 'pending',
                                data: compressedBase64, // ข้อมูล base64 สำหรับส่งไป Server
                                blob: localBlobUrl      // ข้อมูล URL สำหรับแสดงผลบนหน้าจอทันที
                            };

                            const $input = $targetChoiceRow.find('.choice-text-input');
                            $input.val('[IMAGE_PENDING]'); // ตั้งค่าชั่วคราว

                            // สั่ง Render พรีวิวในแถว Choice นั้นทันที
                            renderChoicePreview($input);
                            syncChoicesToHiddenInput();
                        } else {
                            // --- กรณีวางทั่วไป (เพิ่มเข้าในรูปภาพโจทย์หลัก) ---
                            // เพิ่ม base64 เข้าไปในคิวรออัปโหลด
                            pendingMainImages.push(compressedBase64);

                            // สั่งอัปเดต Gallery ภาพโจทย์หลักทันที
                            syncMainImageGallery();
                        }
                    });
                }
            }

            if (imagePasted) {
                // ป้องกันไม่ให้ Browser วางตัวอักษรขยะลงใน input
                e.preventDefault();

                // แจ้งเตือนสถานะความสำเร็จแบบรวดเร็ว
                Swal.fire({
                    icon: 'success',
                    title: 'วางรูปภาพสำเร็จ',
                    toast: true,
                    position: 'top-end',
                    showConfirmButton: false,
                    timer: 800
                });
            }
        });
    // ---------------------------------------------------------
    // 2. ระบบลากแล้ววาง (Drag & Drop) สำหรับกล่องอัพโหลด
    // ---------------------------------------------------------
    const $dropzone = $('#main-image-upload-zone');

    // กล่องอัปโหลด/ป้ายที่กดได้แต่ไม่ใช่ <button> : ให้ Enter และ Space กดได้เหมือนปุ่ม
    $(document).on('keydown', '[role="button"][tabindex="0"]:not(button, a)', function (e) {
        if (e.target !== this || (e.key !== 'Enter' && e.key !== ' ')) return;
        e.preventDefault();
        this.click();
    });

    $dropzone.on('dragover', function (e) {
        e.preventDefault();
        e.stopPropagation();
        $(this).addClass('dragover'); // เปลี่ยนสีกล่องเมื่อลากไฟล์มาจ่อ
    });

    $dropzone.on('dragleave', function (e) {
        e.preventDefault();
        e.stopPropagation();
        $(this).removeClass('dragover'); // คืนสีเดิมเมื่อลากไฟล์ออก
    });

    $dropzone.on('drop', function (e) {
        e.preventDefault();
        e.stopPropagation();
        $(this).removeClass('dragover');

        // รับไฟล์ที่ถูก Drop ลงมา
        let files = e.originalEvent.dataTransfer.files;
        if (files.length === 0) return;

        let promises = [];
        for (let i = 0; i < files.length; i++) {
            if (files[i].type.includes('image/')) {
                promises.push(getBase64(files[i]));
            }
        }

        if (promises.length > 0) {
            Promise.all(promises).then(base64Array => {
                pendingMainImages = pendingMainImages.concat(base64Array);
                syncMainImageGallery();
                Swal.fire({
                    icon: 'success', title: 'เพิ่มรูปภาพสำเร็จ', toast: true, position: 'top-end', showConfirmButton: false, timer: 1500
                });
            });
        } else {
            Swal.fire('ข้อผิดพลาด', 'กรุณาลากเฉพาะไฟล์รูปภาพเท่านั้น', 'warning');
        }
    });

    const $explainDropzone = $('#explain-media-upload-zone');

    $explainDropzone.on('dragover', function (e) {
        e.preventDefault();
        e.stopPropagation();
        $(this).addClass('dragover');
    });

    $explainDropzone.on('dragleave', function (e) {
        e.preventDefault();
        e.stopPropagation();
        $(this).removeClass('dragover');
    });

    $explainDropzone.on('drop', function (e) {
        e.preventDefault();
        e.stopPropagation();
        $(this).removeClass('dragover');

        let files = e.originalEvent.dataTransfer.files;
        if (files.length === 0) return;

        (async () => {
            const compressedResults = [];
            for (let i = 0; i < files.length; i++) {
                const file = files[i];
                if (file.type.includes('image/') || file.type === 'application/pdf') {
                    const base64 = await getBase64(file);
                    if (file.type.includes('image/')) {
                        const comp = await compressImage(base64, 800, 800);
                        compressedResults.push(comp);
                    } else {
                        if (file.size > 10 * 1024 * 1024) {
                            Swal.fire('ข้อผิดพลาด', 'ขนาดเอกสาร PDF ต้องไม่เกิน 10MB', 'error');
                            continue;
                        }
                        compressedResults.push(base64);
                    }
                }
            }

            if (compressedResults.length > 0) {
                pendingExplainMedia = pendingExplainMedia.concat(compressedResults);
                syncExplainMediaGallery();
                Swal.fire({
                    icon: 'success', title: 'เพิ่มและย่อขนาดสื่อสำเร็จ', toast: true, position: 'top-end', showConfirmButton: false, timer: 1500
                });
            } else {
                Swal.fire('ข้อผิดพลาด', 'กรุณาลากเฉพาะไฟล์รูปภาพหรือ PDF เท่านั้น', 'warning');
            }
        })();
    });
    // ล้างค่าเมื่อปิด Modal (Cancel)
    $('#editQuestionModal').on('hidden.bs.modal', function () {
        existingMainImages = [];
        pendingMainImages = [];
        existingExplainMedia = [];
        pendingExplainMedia = [];
        choiceImagesData = {};
        removedImageUrls = [];
        $('#main-image-hidden-input').val('');
        $('#explain-media-hidden-input').val('');
        syncMainImageGallery();
        syncExplainMediaGallery();
        resetMultiAIPanel();
        // กัน reportData ของข้อเก่าค้างไปโผล่ใน verify prompt ของข้อถัดไป
        // (save path snapshot ค่านี้ไว้ตั้งแต่ต้นฟังก์ชันแล้ว จึงล้างตรงนี้ได้)
        $('#editQuestionModal').removeData('reportData');
    });

    // --- 2.1 Image Gallery Controls Binding (Edit Modal) ---
    $('#prev-img-btn').click(() => {
        if (editImageArray.length > 0) {
            editImageIndex = (editImageIndex - 1 + editImageArray.length) % editImageArray.length;
            updateEditImageGallery();
        }
    });
    $('#next-img-btn').click(() => {
        if (editImageArray.length > 0) {
            editImageIndex = (editImageIndex + 1) % editImageArray.length;
            updateEditImageGallery();
        }
    });
    $('#prev-explain-media-btn').click(() => {
        if (explainImageArray.length > 0) {
            explainImageIndex = (explainImageIndex - 1 + explainImageArray.length) % explainImageArray.length;
            updateExplainMediaGallery();
        }
    });
    $('#next-explain-media-btn').click(() => {
        if (explainImageArray.length > 0) {
            explainImageIndex = (explainImageIndex + 1) % explainImageArray.length;
            updateExplainMediaGallery();
        }
    });

        // --- 2.2 Responsive Sidebar Toggle Bindings ---
        $("#menu-toggle").on('click', function (e) {
            e.preventDefault();
            $("#wrapper").toggleClass("toggled");
        });

        $("#sidebar-close-btn").on('click', function (e) {
            e.preventDefault();
            $("#wrapper").removeClass("toggled");
        });

        // Click outside to close (Only on Mobile screens)
        // Note: the dimmed backdrop is #wrapper.toggled:before (layout.css), a fixed
        // full-viewport pseudo-element painted above #page-content-wrapper. Clicks on it
        // resolve to #wrapper itself, not #page-content-wrapper, so the handler must bind
        // there and check e.target === this to distinguish "hit the backdrop" from
        // "hit a real child element".
        $("#wrapper").on('click', function (e) {
            if (e.target === this && $(window).width() < 768 && $(this).hasClass("toggled")) {
                $(this).removeClass("toggled");
            }
        });

        $(document).on('click', '.dashboard-diff-btn', function (e) {
            e.preventDefault();
            const oldVal = $(this).attr('data-old');
            const newVal = $(this).attr('data-new');
            viewDiff(oldVal, newVal);
        });

        $(document).on('input', '#subjID', function () {
            const val = $(this).val().toUpperCase();
            const match = globalData.structure.find(s => s.SubjectID === val);
            if (match) {
                $('#subjName').val(match.SubjectName);
                $('#yearVal').val(match.Year);
            }
        });

        // Initial Responsive State
        if ($(window).width() < 768) {
            $("#wrapper").removeClass("toggled");
        }

        // --- 2.3 Vote Modal Bindings ---
        $('#btn-open-vote').on('click', () => {
            $('#questionDetailModal').modal('hide');

            if (!current_question || !current_question.questionId) {
                Swal.fire('Error', 'ไม่พบข้อมูลข้อสอบ กรุณาลองใหม่', 'error');
                return;
            }

            let qText = current_question.problem || '';
            $('#vote-question-preview').text(qText.substring(0, 150) + (qText.length > 150 ? "..." : ""));

            renderCurrentCategory(current_question);
            fetchPendingVotes(current_question.questionId);

            $('#vote-rows-container').empty();
            addVoteRow();

            $('#vote-category-modal').css('display', 'flex');
        });

        $('#btn-close-vote-modal').on('click', () => $('#vote-category-modal').css('display', 'none'));
        $('#btn-add-vote-row').on('click', addVoteRow);
        $('#btn-submit-vote').on('click', () => {
            const votes = [];
            $('.vote-row').each(function () {
                const categoryId = $(this).find('.category-select').val();
                if (categoryId) {
                    const currentCategory = Array.isArray(current_question.category) ? current_question.category : [current_question.category];
                    if (!currentCategory.includes(categoryId)) {
                        votes.push(categoryId);
                    }
                }
            });

            const uniqueVotes = [...new Set(votes)];

            if (uniqueVotes.length === 0) {
                Swal.fire('Warning', "กรุณาเลือกหัวข้ออย่างน้อย 1 หัวข้อ (และต้องไม่ซ้ำกับหัวข้อเดิม)", 'warning');
                return;
            }

            submitVoteData(uniqueVotes);
        });

        // --- 2.4 Report Modal Bindings ---
        $('#cancel-report').on('click', () => $('#report-card').fadeOut());
    // #submit-report logic is large, so keep it inside document.ready but after global functions.
    $('#submit-report').on('click', async function () {

        // 1. ดึง Category ID และแปลงเป็น String
        let currentCategoryIds = current_question.category || [];
        let categoryString = Array.isArray(currentCategoryIds) ? currentCategoryIds.join(", ") : currentCategoryIds;

        // 2. หา "Subject" (วิชา) จาก Category ID
        let subjectFrom = "Unknown Subject";

        if (globalData.category && Array.isArray(currentCategoryIds) && currentCategoryIds.length > 0) {
            let firstCatId = String(currentCategoryIds[0]).trim();
            const matchedCategoryInfo = globalData.category.find(t => String(t.CategoryID) === firstCatId);

            if (matchedCategoryInfo && matchedCategoryInfo.SubjectRef) {
                subjectFrom = matchedCategoryInfo.SubjectRef;
            }
        }

        // 3. ส่วนตรวจสอบ Input (Validation)
        const $select = $('#report-correct-choice-select');
        const $inputNew = $('#report-new-choice-input');
        const $reason = $('#report_text');

        const selectedVal = $select.val();
        const newVal = $inputNew.val().trim();
        const reasonVal = $reason.val().trim();

        if (selectedVal === 'newanswer' && !newVal) {
            Swal.fire('แจ้งเตือน', 'กรุณาพิมพ์คำตอบที่ถูกต้องใหม่ในช่องด้านล่าง', 'warning');
            setTimeout(() => $inputNew.focus(), 500);
            return;
        }

        if (reasonVal === '') {
            Swal.fire('แจ้งเตือน', 'กรุณาระบุเหตุผลของปัญหา', 'warning');
            setTimeout(() => $reason.focus(), 500);
            return;
        }

        // --- ส่วนจัดการข้อมูลก่อนส่ง (Data Processing) ---
        // 4. จัดการคำตอบที่เสนอ (Suggested Choice)
        let suggestedChoice = (selectedVal === 'newanswer') ? newVal : selectedVal;
        if (suggestedChoice && (suggestedChoice.includes('drive.google') || suggestedChoice.startsWith('http'))) {
            suggestedChoice = transformUrl(suggestedChoice);
        }

        // 5. จัดการรูปโจทย์ (Question Images)
        let questionImagesString = "";
        if (current_question.img) {
            const rawImgs = current_question.img.split("///");
            const processedImgs = rawImgs.map(url => transformUrl(url.trim()));
            questionImagesString = processedImgs.join("///");
        }

        // 6. จัดการตัวเลือกทั้งหมด (Format ให้ดูง่ายขึ้น)
        const allChoices = (current_question.choices || "").split("///").map((s, i) => {
            const letter = String.fromCharCode(65 + i);
            let choiceText = s.trim();
            const isCurrentAnswer = choiceText === (current_question.answer || "").trim();
            return `${letter}. ${isCurrentAnswer ? '(เฉลยปัจจุบัน) ' : ''}${choiceText}`;
        }).join("\n");

        // --- ส่วนการส่งข้อมูล (Fetch) ---
        const $btn = $(this);
        $btn.prop('disabled', true).html('<i class="fas fa-spinner fa-spin"></i> Sending...');

        const reportData = {
            action: 'submitReport',
            from: subjectFrom,
            category: categoryString,
            questionId: current_question.questionId,
            question: current_question.problem,
            questionImages: questionImagesString,
            allChoices: allChoices,
            suggestedChoice: suggestedChoice,
            report: reasonVal
        };

        try {
            const resJson = await sendWithRetry(reportData);

            if (resJson.result === 'success') {
                Swal.fire('สำเร็จ', 'ขอบคุณที่แจ้งปัญหา! ข้อมูลจะถูกส่งให้ทีมงานตรวจสอบ', 'success');
                $('#report-card').fadeOut();
                scheduleSync(); // report slice มากับ delta sync ทั้งก้อน
            } else {
                throw new Error(resJson.error || 'Server reported error');
            }
        } catch (error) {
            console.error(error);
            Swal.fire('Error', 'ไม่สามารถส่งรายงานได้: ' + error.message, 'error');
        } finally {
            $btn.prop('disabled', false).text('ส่งรายงาน (Submit)');
        }
    });

        // --- 2.5 Initial Data & Table Setup ---
        initPublicTable();
        initAdminTable();
        setupConverterMultiEdit();

        // Async init: hydrate + await auth → choose delta or full
        (async function() {
            try {
                // Stage 1: hydrate cache + paint immediately (no network)
                await hydrateCacheAndRender();

                // Stage 2: resolve auth before choosing sync path
                await resumeSharedGoogleSession();

                // Stage 3: baseline+auth exist → delta, else → full
                await syncOrLoad();
            } catch (e) {
                console.error('[init] initial sync failed:', e);
            } finally {
                // ปล่อยคิวงานรอง (badge AI Models, slice ของ DEVELOPER) — ต้องปล่อยแม้ sync พัง ไม่งั้นค้างตลอด
                _resolveInitialSync();
            }
        })();

        startVersionPolling();

        // --- 2.6 Warn User Before Closing Tab if Background Uploads are Active ---
        window.onbeforeunload = function () {
            // เช็คว่ามีงาน Background รันอยู่หรือไม่ (ถ้าคุณมีตัวแปรนับงาน)
            if (activeUploadsCount > 0) {
                return "ระบบกำลังอัปโหลดรูปภาพเบื้องหลัง หากปิดตอนนี้ข้อมูลอาจบันทึกไม่สำเร็จ?";
            }
        };
    });

$(document).on('hidden.bs.modal', '.modal', function () {
        handleDeferredUpdate();
    });

$('#cancel-report, #btn-close-vote-modal').on('click', function () {
        // หน่วงเวลาเล็กน้อยรอให้แอนิเมชัน FadeOut จบ
        setTimeout(handleDeferredUpdate, 400);
    });

// resolve เมื่อ data sync รอบแรกตอนเปิดหน้าจบ (สำเร็จหรือพังก็ตาม)
// request รองตอนเปิดหน้า (getAIModels, getLogsPage, getAdminList) await ตัวนี้ก่อนยิง — กันยิง GAS พร้อมกันหลายตัว:
// execution ที่อ่านสเปรดชีตพร้อมกันถ่วงกันเองจนค้าง 35-60s แล้วจบที่ 404
let _resolveInitialSync;
const initialSyncReady = new Promise(resolve => { _resolveInitialSync = resolve; });

// แอดมินที่ล็อกอิน Google แล้ว (sessionToken แนบอัตโนมัติใน sendWithRetry).
// ใช้ทั้งใน initApp, fetchData และ syncData จึงต้องเป็นตัวเดียวกัน
function hasAdminAuth() {
    return !!(currentUser && (currentUser.username || currentUser.email) && isAdmin && sessionToken);
}

// Hydrate from IndexedDB + paint (no network) — instant first-paint before auth/sync
async function hydrateCacheAndRender() {
    document.body.classList.toggle('questions-stale', !!(await getCacheDB('global_questions_stale')));
    const cacheKey = 'global_admin_data';
    const localData = await getCacheDB(cacheKey);
    if (localData && !globalData.questions.length) {
        globalData = localData;
        finalizeDataLoading();
    }
}

// โหลดข้อสอบจาก Supabase ไม่ได้ ⇒ ใช้ข้อสอบเดิมในเครื่องต่อ แต่ต้องบอกแอดมินว่าอาจเก่า (บันทึกทับทั้งแถว)
// เก็บลง cache เพราะ syncData ต้องรู้ว่ายังค้าง question delta แม้เวอร์ชันของ GAS ตรงแล้ว
// ค่าใน cache: true = โหลดไม่ได้, ตัวเลข = กลับมาแล้วแต่ให้ไล่ delta ต่อจนถึงเวลานั้น, false = ปกติ
async function setQuestionsStale(stale) {
    document.body.classList.toggle('questions-stale', !!stale);
    await setCacheDB('global_questions_stale', stale);
}

// backend ส่งการแก้ที่ค้างช่วงล่มตามมาทุก 10 นาที (runSupabaseMirrorSweep) โดยเวอร์ชันของ GAS ไม่ขยับ
// ถ้าเลิกถือว่าเก่าทันทีที่โหลดได้ครั้งแรก NOT_MODIFIED จะข้ามการแก้เหล่านั้นไปเงียบๆ
const QUESTIONS_CATCH_UP_MS = 20 * 60 * 1000;
async function questionsLoaded() {
    const stale = await getCacheDB('global_questions_stale');
    if (!stale) return;
    const until = stale === true ? Date.now() + QUESTIONS_CATCH_UP_MS : stale;
    await setQuestionsStale(Date.now() < until && until);
}

// มีข้อมูลเดิมครบ ⇒ ดึงเฉพาะส่วนที่เปลี่ยน ; ไม่ครบหรือยังไม่ล็อกอิน ⇒ fetchData
// fetchData โหลดข้อสอบทั้งฐานเสมอ (~65 MB ก่อนบีบอัด) ห้ามเรียกตรงถ้าเครื่องมีข้อมูลอยู่แล้ว
// refetchSlices: ให้ GAS ส่งหมวด/รายงาน/ประกาศมาใหม่ทั้งชุด แม้เวอร์ชันไม่เปลี่ยน (ของในเครื่องอาจเพี้ยน)
async function syncOrLoad(refetchSlices = false) {
    const keys = ['global_admin_ver', 'global_admin_sync_ts'];
    if (USE_SUPABASE_QUESTIONS) keys.push('global_questions_ts');
    const saved = await Promise.all(keys.map(k => getCacheDB(k)));
    if (!globalData.questions.length || !hasAdminAuth() || !saved.every(Boolean)) return fetchData(refetchSlices);
    if (refetchSlices) await setCacheDB('global_admin_ver', 'sb-pending');
    return syncData();
}

async function fetchData(forceRefresh = false, isAutoPoll = false) {
    if (isFetching || (isAutoPoll && window._convBusy)) return;
    beginFetchLock();

    const cacheKey = 'global_admin_data';
    const verKey = 'global_admin_ver';

    // 1. โหลดข้อมูลเดิมที่มีในเครื่องขึ้นมาโชว์ก่อน (ถ้ามี)
    const localData = await getCacheDB(cacheKey);
    const localVer = await getCacheDB(verKey);

    if (localData && !globalData.questions.length) {
        globalData = localData;
        finalizeDataLoading();
    }

    // ยังไม่ล็อกอิน: getAllData ต้องมี session แอดมิน — โชว์ cache เดิม (ถ้ามี) แล้วให้ล็อกอิน
    // หลังล็อกอิน auth-google.js เรียก syncOrLoad() ซ้ำเอง
    if (!hasAdminAuth()) {
        isFetching = false;
        $('#loading-overlay').hide();
        if (!isAutoPoll) {
            if (!sessionToken) $('#loginModal').modal('show');
            bgToast.fire({ icon: 'info', title: 'กรุณาเข้าสู่ระบบเพื่อโหลดข้อมูลล่าสุด' });
        }
        return;
    }

    let reconcile = false;
    try {
        // questions + slice เล็ก (structure/category/votes/announcements) มาจาก Supabase; report มาจาก GAS
        // GAS getAdminSync reconcile เบื้องหลังหลังโหลด (ดู finally) — GAS คือตัวจริง Postgres อาจตามหลังชีท
        // เงื่อนไข hasAdminAuth() ไม่ใช่เรื่อง security แต่เป็นเรื่อง egress: ถ้าปล่อยให้ผู้ที่ยังไม่ล็อกอินมาทางนี้
        // แล้วตกไป getAllData 26MB + Supabase 27.7MB ในโหลดเดียว แย่กว่าเส้นทางเดิมสองเท่า
        const loaded = (USE_SUPABASE_QUESTIONS && hasAdminAuth())
            ? await loadFullFromSupabase(isAutoPoll).catch(e => {
                // มีข้อสอบเดิมในเครื่อง: ใช้ต่อได้ (ดู catch ด้านล่าง); poll ห้ามลากทั้งก้อน
                if (isAutoPoll || globalData.questions.length) throw e;
                console.warn('[fetchData] Supabase:', e);
                return loadFullDuringOutage();
            })
            : await loadFullFromGAS(forceRefresh, localData, localVer, isAutoPoll);

        // null = NOT_MODIFIED, error, หรืออ่านได้ไม่ครบ — คง globalData/cache เดิมไว้ ห้ามเขียนทับ
        if (!loaded) {
            isFetching = false;
            return;
        }

        // --- พบเวอร์ชันใหม่ ---
        const updateToast = Swal.mixin({
            toast: true, position: 'top-end', showConfirmButton: false, timerProgressBar: true
        });

        // โหลดสำรองนานเป็นนาที: ระหว่างนั้นแอดมินอาจเปิดกล่องอื่นอยู่ toast ต้องไม่ปิดกล่องนั้น
        const showToast = !isAutoPoll && !(Swal.isVisible() && !Swal.getPopup().classList.contains('swal2-toast'));
        if (showToast) {
            updateToast.fire({ icon: 'info', title: 'พบเวอร์ชันใหม่ กำลังซิงค์ข้อมูล...' });
        }

        const newData = loaded.newData;

        // บันทึกลง Cache (IndexedDB) ทันที
        await setCacheDB(cacheKey, newData);
        await setCacheDB(verKey, loaded.serverVersion);
        // seed จุดอ้างอิงเวลาสำหรับ getAdminSync delta (serverTime จาก cache อาจเก่าได้สูงสุด 30 นาที — ปลอดภัย: over-fetch ทิศทางเดียว)
        await setCacheDB('global_admin_sync_ts', loaded.syncTs);
        // cursor ของ questions แยกจาก GAS โดยเจตนา — คนละแหล่ง คนละนาฬิกา
        // ค่านี้มาจาก data_version() ของ DB (หรือ serverTime ของ GAS ตอนโหลดสำรองช่วงล่ม) ห้าม fallback เป็น Date.now() ของเครื่อง client
        if (loaded.questionsCursor) await setCacheDB('global_questions_ts', loaded.questionsCursor);
        if (loaded.supabaseDown) await setQuestionsStale(true);
        else await questionsLoaded();
        reconcile = !!loaded.reconcileWithGAS;

            // 3. ตรวจสอบว่าแอดมินกำลังยุ่งอยู่หรือไม่ (เปิด Modal ใดๆ อยู่)
            const isUserBusy = $('.modal.show').length > 0 ||
                $('#report-card').is(':visible') ||
                $('#vote-category-modal').is(':visible');

            if (isUserBusy) {
                // อัปเดตข้อมูลในตัวแปร globalData ไว้รอ แต่ห้ามวาดตารางใหม่
                globalData = newData;
                console.log("New version cached silently. UI update deferred.");

                if (showToast) {
                    updateToast.fire({
                        icon: 'success',
                        title: 'โหลดเวอร์ชันใหม่เสร็จแล้ว',
                        text: 'ระบบจะอัปเดตข้อมูลบนหน้าจอเมื่อคุณปิดหน้าต่างแก้ไขนี้',
                        timer: 4000
                    });
                }
            } else {
                // ไม่ได้ยุ่งอยู่ -> อัปเดต UI ทันที
                globalData = newData;
                finalizeDataLoading();
                if (showToast) {
                    updateToast.fire({ icon: 'success', title: 'อัปเดตข้อมูลสำเร็จ!', timer: 2000 });
                }
            }

        } catch (error) {
            console.error("Fetch Data Error:", error);
            if (USE_SUPABASE_QUESTIONS && globalData.questions.length) {
                await setQuestionsStale(true);
                reconcile = true; // รายงาน/หมวด/ประกาศมาจาก GAS ยังโหลดได้
                // Swal มีได้ทีละกล่อง: toast จะปิดข้อความผลบันทึกที่แอดมินยังไม่ได้อ่าน
                if (!isAutoPoll && !Swal.isVisible()) bgToast.fire({ icon: 'warning', title: 'โหลดข้อสอบล่าสุดไม่ได้ ใช้ข้อสอบเดิมในเครื่องไปก่อน', timer: 4000 });
            } else if (!isAutoPoll) {
                Swal.fire({ icon: 'error', title: 'การเชื่อมต่อผิดพลาด', text: 'ไม่สามารถโหลดข้อมูลใหม่ได้' });
            }
        } finally {
            isFetching = false;
            $('#loading-overlay').hide(); // เผื่อกรณีค้าง
            if (reconcile) setTimeout(function () { syncData(false); }, 1500); // GAS = authoritative; พังก็แค่ log, poll 60s ลองใหม่
        }
    }

// admins + logs เป็นข้อมูลของ DEVELOPER เท่านั้น — backend ใหม่ไม่ส่งมากับ getAllData/getAdminSync แล้ว
// (โหลดแยกผ่าน fetchDeveloperSlice ตอนเปิดหน้า) ⇒ คงค่าที่ DEVELOPER โหลดไว้ ไม่ให้ sync รอบถัดไปล้างทิ้ง
// role อื่นได้ [] เสมอ ซึ่งล้างของเก่าที่ค้างใน IndexedDB ไปด้วย
function keepDevSlice(fresh, field) {
    if (fresh) return fresh;
    return (currentUser.role === 'DEVELOPER' && globalData[field]) || [];
}

// ดึง admins/logs ผ่าน action ที่ตรวจ role ฝั่ง server (getAdminList / getLogsPage แบบ POST)
// backend เก่ายังไม่มี action นี้ → ตอบ result:'error' → คืน false แล้วใช้ค่าที่ติดมากับ sync ตามเดิม
async function fetchDeveloperSlice(action, field, extra) {
    await initialSyncReady; // เปิดหน้ามาที่ section logs/admin-manager — รอ sync รอบแรกก่อน
    try {
        const res = await sendWithRetry(Object.assign({
            action: action,
            username: currentUser.username
        }, extra));
        if (!res || res.result !== 'success' || !Array.isArray(res[field])) return false;
        globalData[field] = res[field];
        return true;
    } catch (e) {
        console.warn('[fetchDeveloperSlice] ' + action + ':', e);
        return false;
    }
}

// เส้นทางเดิม: getAllData ก้อนเดียวผูกตรวจเช็คเวอร์ชัน (POST, ต้องมี session แอดมิน)
// คืน null = ไม่มีอะไรให้เขียนทับ (NOT_MODIFIED หรือ error)
async function loadFullFromGAS(forceRefresh, localData, localVer, isAutoPoll) {
    // --- ตรรกะบีบอัด Round-trip: เรียกข้อมูลชุดเดียวแบบผูกตรวจเช็คเวอร์ชัน (ลดเวลาโหลดลง 50%) ---
    const payload = { action: 'getAllData' };
    if (!forceRefresh && localData && localVer) payload.clientVer = localVer;
    const resJson = await sendWithRetry(payload);

    // --- กรณีที่ 1: เวอร์ชันตรงกัน (เซิร์ฟเวอร์ดีด NOT_MODIFIED ทันทีโดยไม่ประมวลผลต่อ) ---
    if (resJson.status === 'NOT_MODIFIED') {
        if (!isAutoPoll) {
            // แจ้งเตือนแอดมินเบาๆ ว่าข้อมูลล่าสุดแล้ว (เฉพาะตอนกด Refresh เอง)
            Swal.fire({
                icon: 'success', title: 'ข้อมูลเป็นปัจจุบันแล้ว',
                toast: true, position: 'top-end', showConfirmButton: false, timer: 2000
            });
        }
        return null;
    }

    // เซิร์ฟเวอร์ยังคำนวณ getAllData 26MB อยู่ (inflight guard) หรือเกิน 90s timeout guard — คง globalData/cache เดิมไว้ ห้ามเขียนทับด้วย questions ว่าง
    if (resJson.result === 'error') {
        console.warn('[fetchData] getAllData error:', resJson.message);
        if (!isAutoPoll) {
            Swal.fire({
                icon: 'warning', title: 'โหลดข้อมูลไม่สำเร็จ', text: resJson.message,
                toast: true, position: 'top-end', showConfirmButton: false, timer: 4000
            });
        }
        return null;
    }

    return fullLoadFromReply(resJson);
}

// Supabase ล่มและเครื่องนี้ไม่มีข้อสอบเลย: ขอทั้งก้อนจาก GAS (วัด 2026-12-27: 62MB, 45 วิ)
// ล็อก isFetching ปล่อยตัวเองใน 15 วิ ⇒ กดรีเฟรชระหว่างรอต้องได้คำขอเดิม ไม่ใช่ยิงก้อนใหม่ซ้อน
let outageLoad = null;
function loadFullDuringOutage() {
    if (!outageLoad) outageLoad = requestFullDuringOutage().finally(() => { outageLoad = null; });
    return outageLoad;
}

async function requestFullDuringOutage() {
    if (!Swal.isVisible()) bgToast.fire({ icon: 'info', title: 'ฐานข้อมูลข้อสอบมีปัญหา กำลังโหลดจากระบบสำรอง อาจใช้เวลา 1-2 นาที', timer: undefined });
    // backend ที่ใช้อยู่รับทาง GET เท่านั้น รุ่นถัดไปตอบ GET ว่า forbidden แล้วรับทาง POST ที่มี session แทน
    let resJson = await fetchGAS(() => `${APPSCRIPT_URL}?action=getAllData&_=${Date.now()}`);
    if (resJson.result === 'error' && resJson.message === 'forbidden') resJson = await sendWithRetry({ action: 'getAllData' });
    if (!Array.isArray(resJson.questions) || !resJson.questions.length) throw new Error('getAllData: ' + (resJson.message || 'ไม่มีข้อสอบ'));

    const full = fullLoadFromReply(resJson);
    return {
        ...full,
        serverVersion: 'sb-pending',    // ให้ getAdminSync รอบถัดไปส่ง slice ล่าสุดมาเสมอ
        // เวลาของ GAS ใช้เป็น cursor ได้: การแก้ที่ค้างช่วงล่มถูกส่งเข้า Supabase ทีหลัง updated_at จึงใหม่กว่านี้
        // serverTime ถูกจดหลังอ่านข้อสอบเสร็จ (backend ตัดที่ 90 วิ) จึงถอย 5 นาที กันการแก้ที่เกิดระหว่างอ่าน
        questionsCursor: resJson.serverTime ? sbCursorFrom({ serverTime: new Date(resJson.serverTime - 5 * 60 * 1000).toISOString() }) : null,
        supabaseDown: true,
        reconcileWithGAS: true
    };
}

// คำตอบของ getAllData → รูปแบบเดียวกับที่ loadFullFromSupabase คืน
function fullLoadFromReply(data) {
    // ประมวลผลข้อมูล (Logic เดิม)
    const processedQuestions = (data.questions || []).map(q => {
        if (typeof q.category === 'string' && q.category.startsWith('[')) {
            try { q.category = parseCategoryJson(q.category); }
            catch (e) { q.category = [q.category]; }
        } else if (typeof q.category === 'string') {
            q.category = [q.category];
        }
        return q;
    });

    return {
        serverVersion: data.v || new Date().getTime().toString(),
        syncTs: data.serverTime || Date.now(),
        questionsCursor: null, // เส้นทางนี้ไม่แตะ Supabase
        newData: {
            questions: processedQuestions,
            report: data.report || [],
            structure: data.structure || [],
            category: data.category || [],
            votes: data.votes || [],
            logs: keepDevSlice(data.logs, 'logs'),
            admins: keepDevSlice(data.admins, 'admins'),
            announcements: data.announcements || []
        }
    };
}

// เส้นทางใหม่: questions + slice เล็กจาก Supabase (PostgREST, anon key) — GAS ไม่อยู่ใน blocking path
async function loadFullFromSupabase(isAutoPoll) {
    // dataVersion ถูกอ่านก่อนเดินหน้า pagination (ใน fetchSupabaseQuestionsFull)
    // Postgres ตามหลังชีท ⇒ ผลนี้เป็นแค่ first paint; GAS getAdminSync reconcile เบื้องหลังใน fetchData.finally
    const [{ rows, dataVersion }, slices] = await Promise.all([fetchSupabaseQuestionsFull(), fetchSupabaseAdminSlices()]);

    // §8.7(2): หน้าที่หายไปหนึ่งหน้าจะ "เร็วและดูถูกต้อง" ทุกประการ — นับเทียบกับ DB คือทางเดียวที่จับได้
    const expected = Number(dataVersion && dataVersion.questionCount);
    if (!isNaN(expected) && rows.length !== expected) {
        console.warn('[fetchData] Supabase อ่านได้ไม่ครบ: ' + rows.length + ' แถว คาด ' + expected + ' — ไม่เขียนทับ cache');
        if (!isAutoPoll) {
            Swal.fire({
                icon: 'warning', title: 'โหลดข้อสอบไม่ครบ',
                text: 'ได้ ' + rows.length + ' จาก ' + expected + ' ข้อ — ระบบคงข้อมูลเดิมไว้',
                toast: true, position: 'top-end', showConfirmButton: false, timer: 4000
            });
        }
        return null;
    }

    // structure/category ว่าง = อ่านพลาด: openEditModal บล็อกเมื่อ category ว่าง และเขียนทับ cache จะล้างของเดิม
    if (!slices.structure.length || !slices.category.length) {
        console.warn('[fetchData] Supabase structure/category ว่าง — ไม่เขียนทับ cache');
        if (!isAutoPoll) {
            Swal.fire({
                icon: 'warning', title: 'โหลดโครงสร้างไม่สำเร็จ',
                text: 'โครงสร้างวิชา/หมวดว่าง — ระบบคงข้อมูลเดิมไว้',
                toast: true, position: 'top-end', showConfirmButton: false, timer: 4000
            });
        }
        return null;
    }

    // §9.9: v_questions คืน category เป็น JSON array จริงอยู่แล้ว — ไม่ต้องผ่าน processedQuestions
    return {
        serverVersion: 'sb-pending',            // sentinel: syncData(background) แทนด้วย v จริงของ GAS
        syncTs: Date.parse(dataVersion && dataVersion.serverTime) || Date.now(),
        questionsCursor: sbCursorFrom(dataVersion),
        reconcileWithGAS: true,
        newData: {
            questions: rows,
            report: globalData.report || [],    // ของเดิมไปก่อน — syncData เติมจาก GAS ใน ~1.5 วิ
            reportPending: !(globalData.report || []).length, // ยังไม่เคยได้จาก GAS: ห้ามขึ้นว่า "ไม่มีรายงาน"
            structure: slices.structure, category: slices.category,
            votes: slices.votes, announcements: slices.announcements,
            logs: keepDevSlice(null, 'logs'), admins: keepDevSlice(null, 'admins')
        }
    };
}

function handleDeferredUpdate() {
        const isUserBusy = $('.modal.show').length > 0 ||
            $('#report-card').is(':visible') ||
            $('#vote-category-modal').is(':visible');

        if (!isUserBusy && globalData.questions.length > 0) {
            console.log("Applying deferred UI update...");
            refreshTables();
            updateDashboard();
            renderReportList();
        }
    }

function finalizeDataLoading() {
        updateDashboard();
        populateFilters();
        if (!$('#sec-structure').hasClass('hidden')) renderAiGeneratePanel();
                //renderReportList();

        refreshTables(true); // true = รักษาหน้าปัจจุบันไว้

        // Only refresh report list if not currently editing a report
        if (!$('#sec-report-inbox').hasClass('hidden')) {
            renderReportList();
        }
    }

// ─── Delta sync (getAdminSync) — ดึง small slices + question delta แทนโหลด getAllData เต็ม 24MB ───
let _syncDebounceTimer = null;

// Debounced sync หลัง admin action — burst หลาย action ติดกัน ⇒ sync เดียวหลัง action สุดท้าย ~3 วิ
function scheduleSync(delayMs = 3000) {
    if (_syncDebounceTimer) clearTimeout(_syncDebounceTimer);
    _syncDebounceTimer = setTimeout(() => {
        _syncDebounceTimer = null;
        syncData();
    }, delayMs);
}

// allowFullReload=false ⇒ ห้ามตกไปเส้นทาง getAllData (26MB / ~135s ตอน cache miss)
//   ใช้กับ auto-poll + กลับมาโฟกัสแท็บ: ถ้าเครื่องยังไม่มี baseline การ poll จะลาก 26MB ซ้ำทุกครั้ง
//   → execution หนักซ้อนกันจนคิวของบัญชีเจ้าของเต็ม แล้วไปตายที่เพดาน 6 นาที
//   โหลดเต็มทำครั้งเดียวตอนเข้าหน้า (initApp → fetchData) หรือกดรีเฟรชเองเท่านั้น
// merge delta แบบเดิม: GAS อนุมานการลบจาก "id อยู่ใน changedIds แต่ไม่มีแถวส่งกลับมา"
function mergeQuestionDeltaFromGAS(resJson) {
    // ประมวลผล category แบบเดียวกับ fetchData
    const changed = (resJson.changedQuestions || []).map(q => {
        if (typeof q.category === 'string' && q.category.startsWith('[')) {
            try { q.category = parseCategoryJson(q.category); }
            catch (e) { q.category = [q.category]; }
        } else if (typeof q.category === 'string') {
            q.category = [q.category];
        }
        return q;
    });
    const changedMap = new Map(changed.map(q => [String(q.questionId).trim(), q]));
    const changedIdSet = new Set((resJson.changedIds || []).map(id => String(id).trim()));

    const merged = [];
    for (const q of globalData.questions) {
        const qid = String(q.questionId).trim();
        if (changedMap.has(qid)) {
            merged.push(changedMap.get(qid)); // แถวใหม่จาก server ทับของเดิม
            changedMap.delete(qid);
        } else if (changedIdSet.has(qid)) {
            // log บอกว่าเปลี่ยน แต่ server ไม่ส่งแถวกลับมา ⇒ ถูกลบแล้ว — drop
        } else {
            merged.push(q);
        }
    }
    // ข้อใหม่ที่ local ยังไม่มี (เพิ่ม/import ใหม่)
    for (const q of changedMap.values()) merged.push(q);

    return { merged, changedCount: changed.length, nextQuestionsCursor: null };
}

// id ที่เซิร์ฟเวอร์แจ้งแล้วว่าถูกลบ: cursor เลยไปแล้วจะไม่แจ้งซ้ำ การย้อนกลับในเครื่องจึงห้ามใส่แถวพวกนี้คืน
const deletedOnServer = new Set();

// merge delta จาก Supabase: การลบเปลี่ยนรูปไปเลย — แถวที่ถูกลบ "ถูกส่งกลับมา" พร้อม deletedAt (D16)
// v_questions_delta ไม่กรองแถวที่ลบอ่อนออก จึงเป็น view เดียวที่เห็น tombstone
async function mergeQuestionDeltaFromSupabase(sinceIso) {
    const { rows, dataVersion } = await fetchSupabaseQuestionsDelta(sinceIso);

    // rows เรียงตาม updatedAt แล้ว — สถานะสุดท้ายของแต่ละ id คือตัวที่ชนะ
    const changedMap = new Map();
    const tombstones = new Set();
    for (const q of rows) {
        const qid = String(q.questionId).trim();
        if (q.deletedAt) {
            tombstones.add(qid);
            changedMap.delete(qid);
        } else {
            changedMap.set(qid, q);
            tombstones.delete(qid);
        }
    }
    for (const qid of changedMap.keys()) deletedOnServer.delete(qid);
    for (const qid of tombstones) deletedOnServer.add(qid);

    const merged = [];
    for (const q of globalData.questions) {
        const qid = String(q.questionId).trim();
        if (tombstones.has(qid)) continue; // ถูกลบแล้ว — ถอดออกจาก cache
        if (changedMap.has(qid)) {
            merged.push(changedMap.get(qid));
            changedMap.delete(qid);
        } else {
            merged.push(q);
        }
    }
    // ข้อใหม่ที่ local ยังไม่มี — tombstone ของ id ที่ไม่เคยมีใน cache ไม่ตกมาถึงตรงนี้ (ไม่อยู่ใน changedMap)
    for (const q of changedMap.values()) merged.push(q);

    return { merged, changedCount: rows.length, nextQuestionsCursor: sbCursorFrom(dataVersion) };
}

async function syncData(allowFullReload = true) {
    if (isFetching) return;
    if (window._convBusy) { if (window.DEBUG) console.log('[Sync] ข้ามรอบ — กำลังแปลง PDF'); return; }
    if (!navigator.onLine && !allowFullReload) return;
    // จองสิทธิ์ก่อน await ตัวแรก กัน syncData ซ้อนกัน; ต้องปล่อยก่อน return/fetchData เพราะ fetchData เช็ค isFetching เอง
    beginFetchLock();

    let localVer, lastSyncTs;
    try {
        localVer = await getCacheDB('global_admin_ver');
        lastSyncTs = await getCacheDB('global_admin_sync_ts');
    } catch (e) { isFetching = false; throw e; } // IndexedDB พัง — ห้ามค้าง isFetching=true
    const hasAuth = hasAdminAuth();

    // ไม่มี local copy / ไม่มีจุดอ้างอิงเวลา / ยังไม่ล็อกอิน → เส้นทาง getAllData เดิม (version-gated)
    if (!globalData.questions.length || !localVer || !lastSyncTs || !hasAuth) {
        isFetching = false;
        if (!allowFullReload) {
            console.log('[Sync] ข้ามรอบนี้ — ยังไม่มี baseline สำหรับ delta sync และ auto-poll ไม่ดึง getAllData เต็มก้อน');
            return;
        }
        return fetchData(false, true);
    }

    // เครื่องที่ cache เกิดก่อนสวิตช์นี้จะมี global_admin_sync_ts แต่ยังไม่มี global_questions_ts
    // initApp Stage 3 ดูแค่ตัวแรก จึงส่งมาที่ syncData — ถ้าปล่อยตกไป full pull ตอน auto-poll
    // จะกลายเป็น 27.7MB ทุก 60 วินาที (โควตา egress 5GB/เดือน) fence เดียวกับข้างบนจึงต้องคุมด้วย
    let questionsCursor = null;
    try {
        questionsCursor = USE_SUPABASE_QUESTIONS ? await getCacheDB('global_questions_ts') : null;
    } catch (e) { isFetching = false; throw e; }
    if (USE_SUPABASE_QUESTIONS && !questionsCursor) {
        isFetching = false;
        if (!allowFullReload) {
            console.log('[Sync] ข้ามรอบนี้ — ยังไม่มี cursor ของ questions (Supabase) และ auto-poll ไม่ดึงเต็มก้อน');
            return;
        }
        return fetchData(false, true);
    }

    try {
        const resJson = await sendWithRetry({
            action: 'getAdminSync',
            username: currentUser.username,
            clientVer: localVer,
            since: lastSyncTs,
            // questions มาจาก Supabase ⇒ delta ของ GAS ถูกทิ้งอยู่แล้ว — บอก backend ไม่ต้องสแกน Logs/Questions
            // (lastSyncTs เก่า = อ่าน Logs ทั้งชีต + Questions 24k แถว → ค้าง 60s+ แล้ว 404)
            skipQuestionDelta: !!USE_SUPABASE_QUESTIONS
        });

        const notModified = resJson.status === 'NOT_MODIFIED';
        if (notModified) {
            // เวอร์ชันตรง = ไม่มีการเขียนใดๆ จนถึง serverTime — เลื่อนจุดอ้างอิงได้ปลอดภัย
            await setCacheDB('global_admin_sync_ts', resJson.serverTime || Date.now());
            if (!USE_SUPABASE_QUESTIONS || !(await getCacheDB('global_questions_stale'))) return;
        } else if (resJson.result !== 'success') throw new Error(resJson.message || 'getAdminSync error');

        // 1. merge question delta ตาม questionId
        let delta, stale = false;
        if (USE_SUPABASE_QUESTIONS) {
            try { delta = await mergeQuestionDeltaFromSupabase(questionsCursor); }
            catch (e) {
                // Supabase ล่ม: คง cursor เดิมไว้ให้รอบหน้าไล่ทัน แต่ slice จาก GAS ต้องไม่หายไปด้วย
                console.warn('[syncData] question delta:', e);
                stale = true;
            }
            if (stale) await setQuestionsStale(true);
            if (stale && notModified) return;
        } else {
            delta = mergeQuestionDeltaFromGAS(resJson);
        }
        const { merged, changedCount, nextQuestionsCursor } = delta || { merged: globalData.questions, changedCount: 0, nextQuestionsCursor: null };

        // รอบไล่ตามที่ไม่มีอะไรใหม่: cursor เท่าเดิม (แถวล่าสุดถูกส่งซ้ำเสมอเพราะถอย SAFETY_MS จึงเช็กจำนวนแถวไม่ได้)
        // ไม่วาดตารางซ้ำ ไม่งั้นเด้งกลับหน้า 1 ทุกนาที
        if (notModified && nextQuestionsCursor === questionsCursor) {
            await questionsLoaded();
            return;
        }

        // 2. replace small slices ทั้งก้อน
        const newData = notModified ? { ...globalData, questions: merged } : {
            questions: merged,
            report: resJson.report || [],
            structure: resJson.structure || [],
            category: resJson.category || [],
            votes: resJson.votes || [],
            logs: keepDevSlice(resJson.logs, 'logs'),
            admins: keepDevSlice(resJson.admins, 'admins'),
            announcements: resJson.announcements || []
        };

        // ใช้รายการใหม่ก่อน await: ถ้าเซิร์ฟเวอร์ปฏิเสธการลบระหว่างเขียน cache แถวที่คืนต้องลงรายการนี้ ไม่ใช่รายการเก่าที่กำลังทิ้ง
        globalData = newData;
        await setCacheDB('global_admin_data', newData);
        if (!notModified) {
            await setCacheDB('global_admin_ver', resJson.v);
            await setCacheDB('global_admin_sync_ts', resJson.serverTime || Date.now());
        }
        if (nextQuestionsCursor) await setCacheDB('global_questions_ts', nextQuestionsCursor);
        if (USE_SUPABASE_QUESTIONS && !stale) await questionsLoaded(); // หลังเขียน cache ครบ ไม่งั้นปิดแท็บคาไว้ = delta หายเงียบ

        const isUserBusy = $('.modal.show').length > 0 ||
            $('#report-card').is(':visible') ||
            $('#vote-category-modal').is(':visible');

        if (isUserBusy) {
            console.log('[syncData] Delta merged (' + changedCount + ' changed). UI update deferred.');
        } else {
            finalizeDataLoading();
        }
    } catch (error) {
        console.error('[syncData] Error:', error);
    } finally {
        isFetching = false;
    }
}

window.versionCheckInterval = null;
window._idleTimeout = null;
window._currentPollingMode = 'ACTIVE';
window._isUserIdle = false;

function startVersionPolling() {
    if (versionCheckInterval) clearInterval(versionCheckInterval);
    if (window._idleTimeout) clearTimeout(window._idleTimeout);

    var INTERVALS = {
        ACTIVE: 60000,   // 1 minute (Standard refresh window)
        IDLE: 300000,    // 5 minutes (Inactivity mode)
        HIDDEN: 900000   // 15 minutes (Background minimized window)
    };

    function getOptimalMode() {
        if (document.hidden) {
            return 'HIDDEN';
        }
        if (window._isUserIdle) {
            return 'IDLE';
        }
        return 'ACTIVE';
    }

    function reschedulePolling() {
        var targetMode = getOptimalMode();
        if (window._currentPollingMode === targetMode && versionCheckInterval) {
            return;
        }

        if (window.DEBUG) console.log('[Polling] Switching admin check interval to ' + targetMode + ' (' + INTERVALS[targetMode] + 'ms)');
        window._currentPollingMode = targetMode;

        if (versionCheckInterval) clearInterval(versionCheckInterval);
        versionCheckInterval = setInterval(function () {
            if (window.DEBUG) console.log("Auto-checking for data updates...");
            syncData(false); // auto-poll: delta เท่านั้น ห้ามลาก getAllData 26MB
        }, INTERVALS[targetMode]);
    }

    function resetIdleTimer() {
        if (window._isUserIdle) {
            window._isUserIdle = false;
            reschedulePolling();
        }

        if (window._idleTimeout) clearTimeout(window._idleTimeout);
        window._idleTimeout = setTimeout(function () {
            window._isUserIdle = true;
            reschedulePolling();
        }, 300000); // Trigger idle threshold after 5 minutes of inactivity
    }

    // Monitor Admin activity
    document.addEventListener('mousemove', resetIdleTimer);
    document.addEventListener('keydown', resetIdleTimer);

    // Track tab focus state
    document.addEventListener('visibilitychange', function () {
        if (!document.hidden) {
            // Force instant version check when window comes back in focus
            // debounce 1.5s — สลับแท็บไปมาบ่อย ห้ามยิง sync ทุกครั้ง และห้ามกลายเป็น getAllData 26MB
            clearTimeout(window._visSyncTimer);
            window._visSyncTimer = setTimeout(() => syncData(false), 1500);
            resetIdleTimer();
        }
        reschedulePolling();
    });

    // Initialize timers
    resetIdleTimer();
    reschedulePolling();
    console.log('[Polling] Adaptive admin version polling system active');
}

function refreshTables(keepState = false) {
        // 1. ตาราง Public Search
        if (!$('#sec-public-search').hasClass('hidden') && $.fn.DataTable.isDataTable('#publicTable')) {
            const table = $('#publicTable').DataTable();
            table.clear().rows.add(globalData.questions).draw(!keepState); // draw(false) จะรักษาหน้าปัจจุบันไว้
            // บังคับ Re-search ตามค่าใน Select ล่าสุด
            table.column(0).search($('#search-subject-filter').val()).draw();
            table.column(1).search($('#search-category-filter').val()).draw();
        }

        // 2. ตาราง Admin Database
        if (!$('#sec-database').hasClass('hidden') && $.fn.DataTable.isDataTable('#adminTable')) {
            const table = $('#adminTable').DataTable();
            table.clear().rows.add(globalData.questions).draw(!keepState);
            table.column(1).search($('#db-subject-filter').val()).draw();
            table.column(2).search($('#db-category-filter').val()).draw();
        }

        // 3. ตาราง Logs
        if (!$('#sec-logs').hasClass('hidden')) {
            if ($.fn.DataTable.isDataTable('#logsTable')) {
                $('#logsTable').DataTable().clear().rows.add(globalData.logs || []).draw(false);
                updateLogsToolbar();
            } else {
                initLogsTable();
            }
        }

        // 4. หน้า Structure (รีเฟรชเมื่อเปิดหน้านี้เท่านั้น)
        if (!$('#sec-structure').hasClass('hidden')) {
            renderStructureTree($('#struct-subject-filter').val());
        }

        // 5. Dashboard (อัปเดตตัวเลข/ตารางรายงาน)
        if (!$('#sec-dashboard').hasClass('hidden')) {
            updateDashboard();
        }

        // 6. หน้าจัดการประกาศ (Banners)
        if (!$('#sec-announcements').hasClass('hidden')) {
            renderAnnouncementsList();
        }

        // เฉพาะตารางที่เปิดอยู่ — adjust ไล่อ่านทุกแถว และตารางที่ซ่อนอยู่จะ adjust เองตอนเปิดหน้านั้น
        if (!$('#sec-public-search').hasClass('hidden') && $.fn.DataTable.isDataTable('#publicTable')) {
            $('#publicTable').DataTable().columns.adjust();
        }
        if (!$('#sec-database').hasClass('hidden') && $.fn.DataTable.isDataTable('#adminTable')) {
            $('#adminTable').DataTable().columns.adjust();
        }

        if ($.fn.DataTable.isDataTable('#adminTable')) {
            const state = $('#adminTable').DataTable().state();
            if (state && state.columns) {
                const savedSubj = state.columns[1].search.search;
                const savedCat = state.columns[2].search.search;
                if (savedSubj) {
                    $('#db-subject-filter').val(savedSubj);
                    updateCategoryDropdown(savedSubj, '#db-category-filter');
                }
                if (savedCat) $('#db-category-filter').val(savedCat);
            }
        }

        if ($.fn.DataTable.isDataTable('#publicTable')) {
            const state = $('#publicTable').DataTable().state();
            if (state && state.columns) {
                const savedSubj = state.columns[0].search.search;
                const savedCat = state.columns[1].search.search;
                if (savedSubj) {
                    $('#search-subject-filter').val(savedSubj);
                    updateCategoryDropdown(savedSubj, '#search-category-filter');
                }
                if (savedCat) $('#search-category-filter').val(savedCat);
            }
        }
    }

function updateDashboard() {
        // 1. อัปเดตตัวเลข Stats
        $('#stat-total-q').text(globalData.questions ? globalData.questions.length : "0");
        const pendingCount = (globalData.report || []).filter(r => window.isPendingReport(r)).length;
        const reportPending = !!globalData.reportPending; // รอ getAdminSync รอบแรก
        $('#stat-pending-q').text(reportPending ? '...' : pendingCount);

        // อัปเดต Badge ที่ Sidebar ด้วย
        $('#sidebar-report-count').text(pendingCount).toggle(pendingCount > 0);

        $('#stat-resolved-q').text(reportPending ? '...' : (globalData.report || []).filter(r => !window.isPendingReport(r)).length);
        const requireImgCount = (globalData.questions || []).filter(q =>
            (q.img && q.img.toLowerCase().includes("require_img")) ||
            (q.choices && q.choices.toLowerCase().includes("require_img"))
        ).length;

        $('#stat-require-img').text(requireImgCount);

        // 2. อัปเดตตาราง Recent Updates
        const recentReports = (globalData.report || [])
            .sort((a, b) => new Date(b.Time) - new Date(a.Time))
            .slice(0, 50); // แสดงแค่ 50 รายการล่าสุดเพื่อให้หน้า Dashboard ไม่ยาวเกินไป

        let html = '';
        if (recentReports.length === 0) {
            html = '<tr><td colspan="5" class="text-center text-muted py-5">' +
                (reportPending ? 'กำลังโหลดรายงาน...' : 'ยังไม่มีประวัติการแจ้งปัญหา') + '</td></tr>';
        } else {
            recentReports.forEach(r => {
                const dateStr = formatDate(r.Time);
                // ข้อความใน Report มาจากผู้ใช้ทั่วไป (ไม่ต้องล็อกอิน) — escape ก่อนแทรกลง innerHTML
                const questionTextShort = r.Question ? escapeHtml(String(r.Question).substring(0, 40)) + '...' : '(ไม่ระบุ)';

                // สร้างลิงก์ Diff ถ้ามี Log
                let displayLink = `<span class="small text-dark">${questionTextShort}</span>`;
                const rQid = r.QuestionID || "";
                const qObj = globalData.questions.find(q => q.questionId === rQid);
                if (qObj) {
                    const log = (globalData.logs || [])
                        .filter(l => l.TargetID === qObj.questionId && l.OldValue)
                        .sort((a, b) => new Date(b.Timestamp) - new Date(a.Timestamp))[0]; // เอาอันล่าสุด

                    if (log) {
                        displayLink = `<a href="#" class="dashboard-diff-btn fw-bold text-decoration-none" 
                        data-old="${encodeURIComponent(log.OldValue)}" 
                        data-new="${encodeURIComponent(log.NewValue)}">
                        <i class="fas fa-search-plus me-1"></i> ${questionTextShort}</a>`;
                    }
                }

                const statusBadge = (String(r.Done).toUpperCase() === 'TRUE')
                    ? '<span class="badge bg-success-subtle text-success border border-success-subtle rounded-pill px-3">Resolved</span>'
                    : '<span class="badge bg-warning-subtle text-warning border border-warning-subtle rounded-pill px-3 text-dark">Pending</span>';

                html += `
                <tr>
                    <td data-label="วันที่"><small class="text-muted">${dateStr}</small></td>
                    <td data-label="โจทย์">${displayLink}</td>
                    <td data-label="ปัญหา"><small class="text-truncate d-inline-block" style="max-width: 200px;">${escapeHtml(r.ReportDetail) || '-'}</small></td>
                    <td data-label="Admin Note"><small class="text-primary italic">${escapeHtml(r.AdminNote) || '-'}</small></td>
                    <td data-label="สถานะ" class="text-md-center">${statusBadge}</td>
                </tr>`;
            });
        }
        $('#dashboardRecentTable tbody').html(html);
    }

function populateFilters() {
        // --- 1. เก็บค่าที่ User เลือกค้างไว้ในปัจจุบันก่อนจะโดน Reset ---
        const currentValues = {
            searchSubj: $('#search-subject-filter').val(),
            searchCat: $('#search-category-filter').val(),
            dbSubj: $('#db-subject-filter').val(),
            dbCat: $('#db-category-filter').val(),
            reportSubj: $('#report-subject-filter').val(),
            structSubj: $('#struct-subject-filter').val()
        };

        // --- 2. สร้างรายการ Subject Options ตามปกติ ---
        const subjects = [...new Set(globalData.structure.map(s => s.SubjectID))].sort();
        let subjOpts = '<option value="">All Subjects</option>';
        subjects.forEach(s => subjOpts += `<option value="${window.escHtml(s)}">${s}</option>`);

        // อัปเดต HTML ของ Subject Select ทุกตัว
        $('#search-subject-filter, #db-subject-filter, #struct-subject-filter, #report-subject-filter').html(subjOpts);
        $('#new-category-subject').html('<option value="">-- Select Subject --</option>' + subjOpts.replace('All Subjects', ''));

        // --- 3. สร้างรายการ Category Options (แบบ Group ตามวิชา) ---
        let categoryOpts = '<option value="">All Categories</option>';
        subjects.forEach(subj => {
            const catsInSubj = globalData.category.filter(c => c.SubjectRef === subj);
            if (catsInSubj.length > 0) {
                categoryOpts += `<optgroup label="${window.escHtml(subj)}">`;
                catsInSubj.forEach(t => {
                    categoryOpts += `<option value="${window.escHtml(t.CategoryID)}">${t.CategoryName}</option>`;
                });
                categoryOpts += `</optgroup>`;
            }
        });

        const orphanCats = globalData.category.filter(c => !c.SubjectRef || !subjects.includes(c.SubjectRef));
        if (orphanCats.length > 0) {
            categoryOpts += `<optgroup label="Others">`;
            orphanCats.forEach(t => {
                categoryOpts += `<option value="${window.escHtml(t.CategoryID)}">${t.CategoryName} (${t.CategoryID})</option>`;
            });
            categoryOpts += `</optgroup>`;
        }

        // อัปเดต HTML ของ Category Select
        $('#search-category-filter, #db-category-filter').html(categoryOpts);
        // Edit Mode แสดงเฉพาะหมวดหลัก; globalData.category ยังเก็บข้อมูลครบถ้วน
        updateCategoryDropdown('', '#db-category-filter');

        // --- 4. คืนค่าเดิมที่ User เคยเลือกไว้ (The "Remember" Logic) ---

        // คืนค่า Subject
        if (currentValues.searchSubj) $('#search-subject-filter').val(currentValues.searchSubj);
        if (currentValues.dbSubj) $('#db-subject-filter').val(currentValues.dbSubj);
        if (currentValues.reportSubj) $('#report-subject-filter').val(currentValues.reportSubj);
        if (currentValues.structSubj) $('#struct-subject-filter').val(currentValues.structSubj);

        // สำคัญ: เนื่องจาก Category ขึ้นกับ Subject ต้องสั่งอัปเดต List ของ Category 
        // เฉพาะอันที่ไม่ได้เลือก "All" ไว้ เพื่อให้ Option ใน Dropdown ถูกต้องตามวิชานั้น
        if (currentValues.searchSubj) updateCategoryDropdown(currentValues.searchSubj, '#search-category-filter');
        if (currentValues.dbSubj) updateCategoryDropdown(currentValues.dbSubj, '#db-category-filter');

        // คืนค่า Category
        if (currentValues.searchCat) $('#search-category-filter').val(currentValues.searchCat);
        if (currentValues.dbCat) $('#db-category-filter').val(currentValues.dbCat);

        // --- 5. จัดการ Datalist สำหรับหน้า Converter (เหมือนเดิม) ---
        const uniqueSubjects = [];
        const seen = new Set();
        globalData.structure.forEach(s => {
            if (!seen.has(s.SubjectID)) {
                uniqueSubjects.push(s);
                seen.add(s.SubjectID);
            }
        });
        $('#subjectIdList').html(uniqueSubjects.map(s => `<option value="${window.escHtml(s.SubjectID)}">`).join(''));
        $('#subjectNameList').html(uniqueSubjects.map(s => `<option value="${window.escHtml(s.SubjectName)}">`).join(''));
        populateConverterSubjectPicker(); // edit 2: year→subject cascade ในหน้า Converter

        // --- 6. ซิงค์ค่าที่ Filter ในตาราง (ถ้ามี) กับ Dropdown ตามที่ User เคยเลือกไว้ก่อนหน้า ---
        // colOffset: adminTable มีคอลัมน์ checkbox นำหน้า (Subject = 1, Category = 2)
        const syncTableFilterToDropdown = (tableId, subjSelectId, catSelectId, colOffset = 0) => {
            if ($.fn.DataTable.isDataTable(tableId)) {
                const state = $(tableId).DataTable().state();
                if (state && state.columns) {
                    const savedSubj = state.columns[colOffset].search.search;
                    const savedCat = state.columns[colOffset + 1].search.search;
                    if (savedSubj) {
                        $(subjSelectId).val(savedSubj);
                        updateCategoryDropdown(savedSubj, catSelectId);
                    }
                    if (savedCat) $(catSelectId).val(savedCat);
                }
            }
        };
        syncTableFilterToDropdown('#adminTable', '#db-subject-filter', '#db-category-filter', 1);
        syncTableFilterToDropdown('#publicTable', '#search-subject-filter', '#search-category-filter');
    }

function updateCategoryDropdown(subjectId, targetSelector) {
        // ... (โค้ด updateCategoryDropdown เดิม) ...
        let options = '<option value="">All Categories</option>';

        let filteredCats = subjectId
            ? globalData.category.filter(c => c.SubjectRef === subjectId)
            : globalData.category;

        // กรองหมวดย่อย/Extracted ออกจาก dropdown จัดการคลังข้อสอบ (Edit Mode)
        // ไม่แตะ globalData.category และไม่กระทบ DataTables search
        if (targetSelector === '#db-category-filter') {
            filteredCats = filteredCats.filter(c => {
                return !String(c.CategoryID).includes('_Extracted')
                    && !String(c.AccordionGroup || '').includes('(Extracted)');
            });
        }

        filteredCats.sort((a, b) => a.CategoryID.localeCompare(b.CategoryID));

        filteredCats.forEach(t => {
            options += `<option value="${window.escHtml(t.CategoryID)}">${t.CategoryName}</option>`;
        });

        $(targetSelector).html(options);
        // ... (จบโค้ด updateCategoryDropdown เดิม) ...
    }

// ค้นหมวดจาก CategoryID — ตารางเรียกทุกแถว (4 หมื่นกว่าข้อ) จึงไล่หาทีละหมวดไม่ไหว
// สร้างใหม่เมื่อ globalData.category ถูกแทนที่หรือจำนวนเปลี่ยน; เก็บตัว object จึงเห็นการแก้ SubjectRef ในที่เดิม
let _categoryById = null, _categoryByIdSrc = null, _categoryByIdLen = 0;
function findCategoryById(categoryId) {
    const list = globalData.category;
    if (_categoryByIdSrc !== list || _categoryByIdLen !== list.length) {
        _categoryById = new Map();
        for (const c of list) {
            const key = String(c.CategoryID).trim().toLowerCase();
            if (!_categoryById.has(key)) _categoryById.set(key, c); // id ซ้ำ → ใช้ตัวแรก
        }
        _categoryByIdSrc = list;
        _categoryByIdLen = list.length;
    }
    return _categoryById.get(String(categoryId).trim().toLowerCase());
}

function getSubjectFromCategory(categoryId) {
        // ... (โค้ด getSubjectFromCategory เดิม) ...
        if (!categoryId || !globalData.category || globalData.category.length === 0) return '-';

        const category = findCategoryById(Array.isArray(categoryId) ? categoryId[0] : categoryId);

        return category ? category.SubjectRef : '-';
        // ... (จบโค้ด getSubjectFromCategory เดิม) ...
    }
