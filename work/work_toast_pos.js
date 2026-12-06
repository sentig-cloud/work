// work_toast_pos.js
// 알림 문구(토스트) 위치 설정 — 휴대폰 아래 제스처 영역과 겹치지 않게 위/가운데/아래(높게)/아래 중에서 고른다.
// 기기마다 제스처 영역이 다르므로 이 기기 localStorage에만 저장한다(서버 동기화 X, markDirty X).
// 실제 위치는 <html>의 wm-toast-<값> 클래스로 work_style.css가 정한다.

(() => {
    const KEY = 'wm_toast_pos';
    const VALUES = ['top', 'middle', 'high', 'bottom'];
    const read = () => {
        const v = localStorage.getItem(KEY);
        return VALUES.includes(v) ? v : 'bottom';
    };

    const apply = (v) => {
        const root = document.documentElement;
        VALUES.forEach((x) => root.classList.toggle(`wm-toast-${x}`, x === v));
    };

    const syncRadios = () => {
        const v = read();
        document.querySelectorAll('input[name="wmToastPos"]').forEach((el) => { el.checked = el.value === v; });
    };

    window.getToastPosition = read;
    window.setToastPosition = (v) => {
        if (!VALUES.includes(v)) return;
        try { localStorage.setItem(KEY, v); } catch {}
        apply(v);
        syncRadios();
    };

    const preview = () => {
        if (window.showActionToast) window.showActionToast('알림 문구가 여기에 나타납니다', '확인', () => {}, 2500);
        else window.showWorkNavigationToast?.('알림 문구가 여기에 나타납니다');
    };

    apply(read());

    document.addEventListener('change', (e) => {
        const el = e.target;
        if (el?.name !== 'wmToastPos') return;
        window.setToastPosition(el.value);
        preview();
    });
    document.addEventListener('click', (e) => {
        if (e.target.closest?.('#wmToastPosPreview')) { preview(); return; }
        // 설정 창을 열거나 페이지를 옮길 때 현재 값으로 표시
        if (e.target.closest?.('#ttSettingsBtn, [data-go], #ttSettingsBackBtn')) setTimeout(syncRadios, 0);
    }, true);
    // 설정 검색으로 바로 보이는 경우
    document.addEventListener('input', (e) => { if (e.target?.id === 'ttSettingsSearch') syncRadios(); }, true);
    const origOpenMain = window.openMainSettings;
    if (typeof origOpenMain === 'function') {
        window.openMainSettings = (...args) => { const r = origOpenMain(...args); syncRadios(); return r; };
    }
    syncRadios();
})();
