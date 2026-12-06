// work_draft_guard.js
// 입력 손실 방지 (편의성 개선 1단계)
// 1) 작업일지 임시저장: 작성 중인 내용을 이 기기 localStorage에만 자동 저장한다(서버 동기화 X, markDirty X).
//    - 저장(saveWorkLog)으로 닫히면 임시저장은 지운다.
//    - 앱이 꺼지거나 새로고침돼도 남아 있다가, 같은 작업일지를 다시 열거나 앱을 다시 켜면 불러오기를 제안한다.
// 2) 닫기 확인: 취소 버튼·Esc·뒤로가기로 닫을 때, 바뀐 내용이 있으면 한 번 묻는다(requestCloseWorkModal).
// 3) 카드 삭제 되돌리기: 카드 X로 휴지통에 보낸 뒤 6초 동안 "되돌리기" 토스트를 보여준다.
// 반드시 다른 작업일지 모듈(work_enhancements / work_tag_compact 등)보다 뒤에 로드해야 한다(가장 바깥 래퍼).

(() => {
    const DRAFT_KEY = 'wm_work_draft_v1';
    const FIELD_IDS = ['workDateInput', 'workTime', 'taskNo', 'customerName', 'workAddress', 'workContent', 'workNote'];
    const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
    const $ = (id) => document.getElementById(id);
    const modalOpen = () => $('workModal')?.style.display === 'flex';

    // ─── 작업일지 상태 스냅샷 (태그 목록 같은 설정값은 제외, 이번 작업일지의 선택값만) ───
    const snapshot = () => {
        const fields = {};
        FIELD_IDS.forEach((id) => { const el = $(id); if (el) fields[id] = el.value; });
        return {
            fields,
            isWorkDuty: !!window.isWorkDuty,
            workOTCount: Number(window.workOTCount) || 0,
            workStartTime: window.workStartTime || null,
            workEndTime: window.workEndTime || null,
            activeTaskTypes: clone(window.activeTaskTypes || []),
            selectedCoworkers: clone(window.selectedCoworkers || []),
            activeStatus: window.activeStatus || null,
            activeEquips: clone(window.activeEquips || {}),
            activeCustomGroupSelections: clone(window.activeCustomGroupSelections || {}),
            activeWorkTagQuantities: clone(window.activeWorkTagQuantities || {}),
            currentWorkExcludedGroups: clone(window.currentWorkExcludedGroups || []),
            workImgs: clone(window.workImgs || [])
        };
    };

    const applySnapshot = (s) => {
        Object.entries(s.fields || {}).forEach(([id, value]) => { const el = $(id); if (el) el.value = value; });
        window.isWorkDuty = !!s.isWorkDuty;
        window.workOTCount = Number(s.workOTCount) || 0;
        window.workStartTime = s.workStartTime || null;
        window.workEndTime = s.workEndTime || null;
        window.activeTaskTypes = clone(s.activeTaskTypes || []);
        window.selectedCoworkers = clone(s.selectedCoworkers || []);
        window.activeStatus = s.activeStatus || null;
        window.activeEquips = clone(s.activeEquips || {});
        window.activeCustomGroupSelections = clone(s.activeCustomGroupSelections || {});
        window.activeWorkTagQuantities = clone(s.activeWorkTagQuantities || {});
        window.currentWorkExcludedGroups = clone(s.currentWorkExcludedGroups || []);
        // 사진이 너무 커서 임시저장에서 빠졌으면 지금 화면의 사진은 그대로 둔다
        if (!s.imgsDropped) window.workImgs = clone(s.workImgs || []);

        window.updateWorkDateLabel?.();
        const duty = $('workDutyBtn');
        if (duty) {
            duty.style.color = window.isWorkDuty ? 'red' : 'var(--w-black)';
            duty.classList.toggle('active-btn', window.isWorkDuty);
        }
        window.renderWorkDuration?.();
        window.renderWorkOT?.();
        window.renderAllWorkGroups?.();
        window.renderWorkPhotoGrid?.();
        window.applyTagCompactMode?.();
        window.setWorkEditLocked?.(false);
    };

    // ─── 임시저장 읽기/쓰기 (localStorage 전용 — 동기화 표시를 만들지 않는다) ───
    const readDraft = () => {
        try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch { return null; }
    };
    const removeDraft = () => { try { localStorage.removeItem(DRAFT_KEY); } catch {} };
    const writeDraft = (draft) => {
        try { localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); return; } catch {}
        // 용량 초과: 사진(특히 data: 이미지)을 빼고 다시 시도
        try {
            const slim = { ...draft, state: { ...draft.state, workImgs: [], imgsDropped: true } };
            localStorage.setItem(DRAFT_KEY, JSON.stringify(slim));
        } catch {}
    };

    let session = null; // { target, baseline }
    const targetOf = () => (window.currentWorkId ? String(window.currentWorkId) : 'new');
    const isDirty = () => !!session && modalOpen() && JSON.stringify(snapshot()) !== session.baseline;

    const flushDraft = () => {
        clearTimeout(flushDraft.timer);
        if (!session || !modalOpen()) return;
        if (isDirty()) {
            writeDraft({ target: session.target, savedAt: Date.now(), state: snapshot() });
        } else if (readDraft()?.target === session.target) {
            removeDraft();
        }
    };
    const scheduleFlush = () => {
        clearTimeout(flushDraft.timer);
        flushDraft.timer = setTimeout(flushDraft, 400);
    };
    window.isWorkDraftDirty = isDirty;

    const describeDraft = (d) => {
        const f = d?.state?.fields || {};
        const date = (f.workDateInput || '').slice(5).replace('-', '/');
        const what = [f.customerName, f.workAddress, f.workContent].map((v) => String(v || '').trim()).find(Boolean) || '';
        const t = new Date(d.savedAt || Date.now());
        const at = `${t.getMonth() + 1}/${t.getDate()} ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
        return `${date ? date + ' ' : ''}${what ? '"' + what.slice(0, 20) + '" ' : ''}(${at} 임시저장)`;
    };

    const offerRestore = () => {
        const draft = readDraft();
        if (!draft || !session || draft.target !== session.target || !modalOpen()) return;
        if (confirm(`작성 중이던 작업일지가 있습니다.\n${describeDraft(draft)}\n\n불러올까요? (취소하면 임시저장을 지웁니다)`)) {
            window.pushWorkUndo?.(); // 되돌리기(↶)로 불러오기 전 상태로 돌아갈 수 있게
            applySnapshot(draft.state);
            if (draft.state.imgsDropped) alert('사진은 용량이 커서 임시저장되지 않았습니다. 사진만 다시 넣어주세요.');
        } else {
            removeDraft();
        }
    };

    // ─── openWorkModal / closeWorkModal 래핑 ───
    const origOpen = window.openWorkModal;
    window.openWorkModal = (...args) => {
        flushDraft(); // 다른 작업일지가 열려 있었다면 먼저 남겨 둔다
        const result = origOpen?.(...args);
        if (modalOpen()) {
            // 기준점은 열자마자(빠른 입력이 주소를 채우기 전) 찍는다 → 빠른 입력 내용도 '바뀐 내용'으로 본다
            session = { target: targetOf(), baseline: JSON.stringify(snapshot()) };
            if (readDraft()?.target === session.target) setTimeout(offerRestore, 0);
        }
        return result;
    };

    const origClose = window.closeWorkModal;
    window.closeWorkModal = (...args) => {
        // 어떤 경로로든 정상적으로 닫히면(저장 후 닫기 포함) 이 작업일지의 임시저장은 지운다
        clearTimeout(flushDraft.timer);
        if (session && readDraft()?.target === session.target) removeDraft();
        session = null;
        return origClose?.(...args);
    };

    // 사용자가 직접 닫을 때(취소 버튼·Esc·뒤로가기) 쓰는 입구
    window.requestCloseWorkModal = () => {
        if (!modalOpen()) return true;
        if (window.closeTagCompactPanel?.(true)) return false; // 태그 말풍선만 닫기
        if (window.isWorkLayoutMode) { window.setWorkLayoutMode?.(false); return false; }
        if (isDirty() && !confirm('작성 중인 내용이 저장되지 않았습니다.\n저장하지 않고 닫을까요?')) return false;
        window.closeWorkModal();
        return true;
    };

    // 입력이 바뀔 때마다 임시저장(조금 모아서)
    const modal = $('workModal');
    if (modal) {
        ['input', 'change', 'click', 'pointerup'].forEach((type) => modal.addEventListener(type, () => setTimeout(scheduleFlush, 0)));
    }
    // 앱이 백그라운드로 가거나 꺼지기 직전에는 즉시 저장
    document.addEventListener('visibilitychange', () => { if (document.hidden) flushDraft(); });
    window.addEventListener('pagehide', flushDraft);

    // 앱을 다시 켰을 때 남은 임시저장이 있으면 알려준다
    const announceLeftoverDraft = () => {
        const draft = readDraft();
        if (!draft || modalOpen()) return;
        const isNew = draft.target === 'new';
        if (!isNew && !(window.logs || []).some((l) => String(l.id) === draft.target)) { removeDraft(); return; }
        showActionToast(`작성 중이던 작업일지가 있습니다 ${describeDraft(draft)}`, '불러오기', () => {
            window.openWorkModal(isNew ? null : draft.target);
        }, 10000);
    };
    const waitForApp = (tries = 0) => {
        const app = $('app-container');
        if (app && app.style.display !== 'none' && Array.isArray(window.logs)) { setTimeout(announceLeftoverDraft, 1200); return; }
        if (tries < 120) setTimeout(() => waitForApp(tries + 1), 500);
    };
    waitForApp();

    // ─── 버튼 달린 토스트 ───
    function showActionToast(message, actionLabel, onAction, ms = 6000) {
        let toast = $('wmActionToast');
        if (!toast) {
            toast = document.createElement('div');
            toast.id = 'wmActionToast';
            toast.className = 'wm-action-toast';
            toast.innerHTML = '<span class="wm-action-toast-text"></span><button type="button" class="w95-btn wm-action-toast-btn"></button>';
            document.body.appendChild(toast);
        }
        toast.querySelector('.wm-action-toast-text').textContent = message;
        const btn = toast.querySelector('.wm-action-toast-btn');
        btn.textContent = actionLabel;
        btn.onclick = (e) => {
            e.stopPropagation();
            hideActionToast();
            onAction();
        };
        toast.style.display = 'flex';
        clearTimeout(showActionToast.timer);
        showActionToast.timer = setTimeout(hideActionToast, ms);
    }
    function hideActionToast() {
        clearTimeout(showActionToast.timer);
        const toast = $('wmActionToast');
        if (toast) toast.style.display = 'none';
    }
    window.showActionToast = showActionToast;

    // ─── 카드 삭제 되돌리기 ───
    let recentDeleted = []; // 여러 장을 연달아 지우면 한 토스트로 묶는다
    let recentResetTimer = null;
    const isCommute = (log) => log && (log.cat === 'commute_in' || log.cat === 'commute_out');

    const undoDeletes = (ids) => {
        let restored = 0;
        ids.forEach((id) => {
            const log = (window.trash || []).find((t) => String(t.id) === String(id));
            if (!log) return;
            window.deleteFromLocalStore('trash', id);
            window.saveToLocalStore('logs', log);
            if (isCommute(log) && window.updateCommuteDetailByDate) {
                window.updateCommuteDetailByDate(log.y, log.m, log.d);
                window.saveLocal(`commute-restore:${id}`);
            }
            restored++;
        });
        if (document.getElementById('trashLayer')?.style.display === 'flex') window.renderTrash?.();
        window.showWorkNavigationToast?.(restored ? `${restored}개를 되돌렸습니다.` : '되돌릴 카드가 없습니다.');
    };

    const origDelete = window.deleteEntry;
    window.deleteEntry = async (id, ...rest) => {
        const existed = (window.logs || []).some((l) => String(l.id) === String(id));
        const result = await origDelete?.(id, ...rest);
        if (!existed) return result;
        recentDeleted.push(id);
        clearTimeout(recentResetTimer);
        recentResetTimer = setTimeout(() => { recentDeleted = []; }, 6000);
        const ids = [...recentDeleted];
        showActionToast(ids.length > 1 ? `카드 ${ids.length}개를 휴지통으로 보냈습니다` : '카드를 휴지통으로 보냈습니다', '되돌리기', () => {
            recentDeleted = [];
            undoDeletes(ids);
        }, 6000);
        return result;
    };
})();
