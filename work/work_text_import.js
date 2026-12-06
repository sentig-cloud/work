// work_text_import.js
// "글 넣기": 추출앱 등에서 받은 작업 글을 붙여넣어 작업일지를 일괄 등록한다.
//
// 받는 글 형식(대략):
//   [업무보조] 11/17 23:24 · 2건        ← 제목 줄(넣지 않음)
//   [1]                                  ← 건 구분
//   이름: 김태훈
//   주소: 경상남도 통영시 무전동 1034-3 로운빌딩 1층
//   가입번호: 530068007941              ← 실제로는 타스크 번호(12자리)
//   타스크 번호: (없음)
//   TLI 번호: TLI-261113-003857
// - 여러 글을 이어 붙여도 되고, [n] 없이 "이름:"이 다시 나오면 새 건으로 본다.
// - 이름→고객명, 주소→주소, 가입번호/타스크 번호→타스크 번호(먼저 나온 값), TLI 번호→작업내용 맨 앞.
// - 그 밖의 "항목: 값" 줄과 형식 밖 줄은 특이사항에 붙인다.
// - 추출앱 연동: 주소 뒤에 #import=<글을 encodeURIComponent 한 값> 을 붙여 열면 이 창이 그 글로 열린다.

(() => {
    const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const pad = n => String(n).padStart(2, '0');
    const toast = msg => window.showWorkNavigationToast ? window.showWorkNavigationToast(msg) : alert(msg);
    const opt = () => window.getCardToolsSettings?.() || {};

    // ─── 파싱 ───
    // 위에서부터 차례로 본다. 번호·주소·연락처를 먼저 걸러야 "가입자번호", "고객주소" 같은 것이 이름으로 가지 않는다.
    const KEY_MAP = [
        [/tli/, 'tli'],
        [/^(신청구분|타스크구분|task구분)$/, 'classification'],
        // 받는 글의 "가입번호"는 실제로 타스크 번호(12자리)다
        [/^(가입|타스크|task)(번호|no)?$/, 'taskNo'],
        [/주소/, 'address'],
        [/(연락처|전화|휴대폰|핸드폰|폰번호)/, 'phone'],
        [/(번호|no$|id$|코드)/, null],          // 그 밖의 번호류는 이름이 아니다(특이사항으로)
        [/^(작업내용|내용|메모)$/, 'content'],
        [/^(시간|방문시간|작업시간)$/, 'time'],
        // 이름 계열 단어가 들어 있으면 고객명: 이름·성명·성함·고객(명)·계약자·가입자·상호·명의자·신청자·수령인·사용자·업체명
        [/(이름|성명|성함|고객|계약자|가입자|상호|명의자?|신청자|신청인|수령인|사용자|업체명|대표자)/, 'name']
    ];
    const normLabel = label => String(label).replace(/[\s()[\]{}<>/·・,._\-*#]+/g, '').toLowerCase();
    const keyOf = label => {
        // 띄어쓰기·괄호·기호는 빼고 비교한다: "이름(가입자)" → "이름가입자", "고객 명" → "고객명"
        const hit = KEY_MAP.find(([re]) => re.test(normLabel(label)));
        return hit ? hit[1] : null;
    };
    // 콜론 없이 "이름 홍길동" / "상호 ○○상회" 처럼 온 줄
    const NO_COLON_LABEL = /^(이름|성명|성함|고객명?|계약자명?|가입자명?|상호명?|명의자|신청자|수령인|업체명|주소|가입번호|타스크\s*번호|TLI\s*번호|연락처)\s+(\S.*)$/i;
    const isEmptyValue = v => /^\(?\s*(없음|미정|해당없음|-|n\/a)?\s*\)?$/i.test(String(v).trim());

    window.parseWorkImportText = text => {
        const entries = [];
        let cur = null;
        const start = () => { cur = { name: '', address: '', taskNo: '', tli: '', phone: '', content: '', time: '', classification: [], extra: [], nameLabels: [], rawLines: [] }; entries.push(cur); };
        String(text || '').replace(/\r/g, '').split('\n').forEach(raw => {
            // 메신저에서 복사하면 섞여 오는 보이지 않는 문자는 지우고, 특수 공백·다른 모양의 콜론은 보통 것으로 바꾼다
            const line = raw
                .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff\u00ad]/g, '')
                .replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, ' ')
                .replace(/[\u2236\ua789\ufe55\ufe13]/g, ':')
                .trim();
            if (!line) return;
            if (/^\[\s*\d+\s*\]$/.test(line) || /^\d+\s*[.)]$/.test(line) || /^[-=━─]{3,}$/.test(line)) { cur = null; return; }
            if (/^\[[^\]]*[^\d\s\]][^\]]*\]/.test(line)) { cur = null; return; } // [업무보조] … 제목 줄
            // 글머리표(- • · * ▶ ■ ○ 등)는 떼고 본다
            const body = line.replace(/^[-•·*▶▷►■□◆◇○●※]+\s*/, '');
            const m = body.match(/^([^:：]{1,15}?)\s*[:：]\s*(.*)$/) || body.match(NO_COLON_LABEL);
            if (!m) { if (cur) { cur.rawLines.push(line); cur.extra.push(line); } return; }
            const key = keyOf(m[1]);
            const value = isEmptyValue(m[2]) ? '' : m[2].trim();
            // [n] 없이 이어진 글: 같은 이름표(예: "이름")가 다시 나오면 새 건.
            // "상호"와 "이름"처럼 다른 이름표는 한 건 안에서 합친다(○○상회 홍길동).
            const label = normLabel(m[1]);
            if (!cur || (key === 'name' && cur.nameLabels.includes(label))) start();
            cur.rawLines.push(line);
            if (key === 'name') cur.nameLabels.push(label);
            if (key === 'classification') { if (value) cur.classification.push(value); }
            else if (key === 'taskNo') { if (!cur.taskNo) cur.taskNo = value; } // 가입번호·타스크 번호 중 먼저 나온 값
            else if (key) cur[key] = cur[key] ? `${cur[key]} ${value}`.trim() : value;
            else if (value) cur.extra.push(`${m[1].trim()}: ${value}`);
        });
        return entries.filter(e => e.name || e.address || e.tli || e.taskNo);
    };

    // ─── 상품 번호 표시: 530068007941(인) 530068007942(전) 530068007943(티) 530068007944(티) ───
    // - 인=인터넷, 전=전화, 티=TV. 같은 표시가 두 번이면(티 두 개) 그 상품이 2개라는 뜻이다.
    // - 같은 번호가 여러 줄에 되풀이돼도 한 번만 센다(번호+종류 기준).
    // - 타스크 번호로는 인터넷(인) 가입번호 12자리만 쓴다.
    // - 표시가 번호 앞에 와도(“(인) 5300…”) 알아본다.
    const CODE_KIND = { '인': '인', '인터넷': '인', '티': '티', '티비': '티', 'tv': '티', '전': '전', '전화': '전' };
    const CODE_RE_AFTER = /(\d{6,})\s*[（(]\s*(인터넷|인|티비|tv|티|전화|전)\s*[)）]/gi;
    const CODE_RE_BEFORE = /[（(]\s*(인터넷|인|티비|tv|티|전화|전)\s*[)）]\s*(\d{6,})/gi;
    window.extractLineCodes = textOrLines => {
        const text = Array.isArray(textOrLines) ? textOrLines.join('\n') : String(textOrLines || '');
        const seen = new Set();
        const counts = { '인': 0, '티': 0, '전': 0 };
        let internetNo = '';
        const add = (num, rawKind) => {
            const kind = CODE_KIND[String(rawKind).toLowerCase()];
            if (!kind) return;
            const key = `${num}|${kind}`;
            if (seen.has(key)) return;
            seen.add(key);
            counts[kind]++;
            if (kind === '인' && !internetNo && /^\d{12}$/.test(num)) internetNo = num;
        };
        // 줄마다 형식을 정한다: 표시가 번호보다 먼저 나오면 "(인) 5300…" 형식, 아니면 "5300…(인)" 형식.
        // (한 형식으로만 읽어야 "5300…(전) 5300…(인)"의 (전)이 다음 번호 것으로 두 번 세지지 않는다)
        const MARK = /[（(]\s*(?:인터넷|인|티비|tv|티|전화|전)\s*[)）]/i;
        text.split('\n').forEach(line => {
            const markAt = line.search(MARK);
            if (markAt < 0) return;
            const numAt = line.search(/\d{6,}/);
            const before = numAt < 0 || markAt < numAt;
            if (before) for (const m of line.matchAll(CODE_RE_BEFORE)) add(m[2], m[1]);
            else for (const m of line.matchAll(CODE_RE_AFTER)) add(m[1], m[2]);
        });
        return { counts, internetNo, found: seen.size > 0 };
    };

    window.classifyWorkImport = e => {
        const values = Array.isArray(e.classification) ? e.classification : [];
        const text = values.join(' ').replace(/\s+/g, '');
        if (/해지/.test(text)) return '해지';
        if (/설변/.test(text)) return /댁내/.test(text) ? '설변(댁내)' : '설변';
        if (/신규/.test(text)) return '신규';
        if (/변경/.test(text)) return '변경';
        if (/^(?:a\/?s|as건)$/i.test(text)) return 'AS';
        if (!text && e.tli) return 'AS';
        return '';
    };

    window.getImportedGroupSelections = e => {
        const groups = window.groups || [];
        const settings = opt().importGroups || {};
        const enabled = id => settings[id] !== false;
        const category = window.classifyWorkImport(e);
        const canonical = v => String(v || '').replace(/[\s/]/g, '').toLowerCase();
        const selections = {};
        const classificationText = (e.classification || []).join(' ');
        for (const group of groups) {
            if (!group || !enabled(group.id) || ['equipments', 'duration', 'memoTags'].includes(group.id)) continue;
            const tags = (group.tags || []).filter(t => t && t.name);
            const matched = tags.filter(t => {
                const name = canonical(t.name);
                return name && ((category && canonical(category) === name) ||
                    (classificationText && canonical(classificationText) === name));
            }).map(t => t.name);
            if (matched.length) selections[group.id] = group.selectionMode === 'single' ? matched.slice(0, 1) : matched;
        }
        const equipment = {};
        if (enabled('equipments') && category !== 'AS') {
            const lines = e.rawLines || [];
            // 인·전·티: 번호마다 하나씩 센다 — 한 줄에 (티)(티)처럼 두 번 나오면 티 2개
            const counts = { ...window.extractLineCodes(lines).counts, 'CCTV': 0 };
            for (let i = 0; i < lines.length; i++) {
                const line = lines[i];
                if (/^(?:상품명|서비스명|타스크(?:명|구분))\s*[:：].*cctv/i.test(line)) counts.CCTV++;
                else if (/^(?:상품명|서비스명|타스크(?:명|구분))\s*[:：]?\s*$/.test(line) && /cctv/i.test(lines[i + 1] || '')) counts.CCTV++;
            }
            const tags = groups.find(g => g?.id === 'equipments')?.tags || [];
            for (const tag of tags) {
                const name = String(tag?.name || '');
                const key = /^cctv$/i.test(name) ? 'CCTV' : name;
                if (counts[key]) equipment[name] = counts[key];
            }
        }
        return { selections, equipment, category };
    };

    // 타스크 번호: (인) 표시가 붙은 인터넷 가입번호 12자리가 있으면 그것, 없으면 가입번호/타스크 번호 칸의 12자리
    window.importTaskNoOf = e => {
        const internetNo = window.extractLineCodes(e.rawLines || []).internetNo;
        if (internetNo) return internetNo;
        return (e.taskNo || '').match(/\d{12}/)?.[0] || (e.taskNo || '').replace(/\s+/g, '');
    };

    // ─── 작업일지로 바꾸기 ───
    function toLog(e, y, m, d, fallbackTime, id) {
        const tli = (e.tli || '').replace(/\s+/g, '');
        const contentParts = [tli, e.content].filter(Boolean);
        const noteParts = [e.phone ? `연락처 ${e.phone}` : '', ...(e.classification || []).map(v => `구분: ${v}`), ...e.extra].filter(Boolean);
        const time = /^\d{1,2}:\d{2}/.test(e.time) ? e.time.replace(/^(\d):/, '0$1:').slice(0, 5) : fallbackTime;
        const sameDayDuty = (window.logs || []).some(l => l && l.cat === 'work' && l.y === y && l.m === m && l.d === d && l.isDuty);
        const auto = window.getImportedGroupSelections(e);
        const customGroups = {};
        for (const [id, names] of Object.entries(auto.selections)) {
            if (!['taskTypes', 'coworkers', 'statuses'].includes(id)) customGroups[id] = names;
        }
        return {
            id, y, m, d, cat: 'work',
            workTime: time || '',
            taskNo: window.importTaskNoOf(e),
            customerName: e.name,
            address: e.address,
            taskType: (auto.selections.taskTypes || []).join(', '),
            content: contentParts.join('\n'),
            note: noteParts.join('\n'),
            otCount: 0,
            status: auto.selections.statuses?.[0] || null,
            personalCheck: null,
            coworkers: auto.selections.coworkers || [],
            equips: auto.equipment,
            imgs: [],
            time: window.getCurrentTimeString?.() || '',
            isDuty: sameDayDuty,
            startTime: null, endTime: null, totalMin: null,
            customGroups,
            tagQuantities: {},
            excludedGroups: [],
            importedFrom: 'text'
        };
    }

    // 같은 날짜에 이미 같은 작업이 있는지(타스크 번호·TLI 또는 고객명+주소)
    function findDuplicate(e, y, m, d) {
        const norm = v => String(v || '').replace(/\s+/g, '');
        return (window.logs || []).find(l => {
            if (!l || l.cat !== 'work' || l.y !== y || l.m !== m || l.d !== d) return false;
            const text = norm(`${l.content || ''} ${l.note || ''}`);
            const taskNo = norm(window.importTaskNoOf(e));
            if (taskNo && norm(l.taskNo) === taskNo) return true;
            if (e.tli && text.includes(norm(e.tli))) return true;
            return !!e.name && !!e.address && norm(l.customerName) === norm(e.name) && norm(l.address) === norm(e.address);
        });
    }

    // ─── 화면 ───
    let parsed = [];
    function ensureModal() {
        let modal = document.getElementById('textImportModal');
        if (modal) return modal;
        modal = document.createElement('div');
        modal.id = 'textImportModal';
        modal.className = 'modal-overlay';
        modal.style.zIndex = '2700';
        modal.innerHTML = `
            <div class="modal-box w95-window ti-box">
                <div class="w95-titlebar"><span><i class="fa-solid fa-file-lines"></i> 글 넣기 · 작업 일괄 등록</span><button type="button" class="w95-btn" data-act="close">X</button></div>
                <div class="ti-body">
                    <div class="ti-row">
                        <label class="ti-field"><span>넣을 날짜</span><input type="date" id="tiDate" class="w95-in"></label>
                        <label class="ti-field"><span>시간 <small>(비우면 없음)</small></span><input type="time" id="tiTime" class="w95-in"></label>
                    </div>
                    <div class="ti-paste-head">
                        <b>받은 글</b>
                        <button type="button" class="w95-btn" data-act="clip"><i class="fa-solid fa-paste"></i> 클립보드에서</button>
                        <button type="button" class="w95-btn" data-act="clear">지우기</button>
                    </div>
                    <textarea id="tiText" class="w95-in" spellcheck="false" placeholder="[업무보조] 11/17 · 2건&#10;&#10;[1]&#10;이름: 홍길동&#10;주소: 경남 통영시 ...&#10;가입번호(타스크): 5300...&#10;타스크 번호: (없음)&#10;TLI 번호: TLI-261113-003857&#10;&#10;여러 글을 이어 붙여도 됩니다."></textarea>
                    <div class="ti-list-head"><b id="tiCount">인식된 작업 0건</b><label><input type="checkbox" id="tiAll" checked> 전체 선택</label><button type="button" class="w95-btn" data-act="add">추가</button></div>
                    <div id="tiList" class="ti-list"></div>
                </div>
                <div class="modal-footer ti-footer">
                    <button type="button" class="w95-btn ti-go" data-act="save" id="tiSave">넣기</button>
                    <button type="button" class="w95-btn" data-act="close">취소</button>
                </div>
            </div>`;
        document.body.appendChild(modal);
        let timer = null;
        const text = modal.querySelector('#tiText');
        text.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(refresh, 200); });
        modal.querySelector('#tiDate').addEventListener('change', refresh);
        modal.querySelector('#tiAll').addEventListener('change', e => {
            modal.querySelectorAll('#tiList input[type="checkbox"]').forEach(c => { c.checked = e.target.checked; });
            updateSaveLabel();
        });
        modal.querySelector('#tiList').addEventListener('change', updateSaveLabel);
        modal.addEventListener('click', async e => {
            const act = e.target.closest('[data-act]')?.dataset.act;
            if (act === 'close') closeModal();
            else if (act === 'clear') { text.value = ''; refresh(); text.focus(); }
            else if (act === 'save') saveAll();
            else if (act === 'add') addMissing();
            else if (act === 'clip') {
                try {
                    const clip = await navigator.clipboard.readText();
                    if (!clip) return toast('클립보드가 비어 있습니다');
                    text.value = text.value.trim() ? `${text.value.trim()}\n\n${clip}` : clip;
                    refresh();
                } catch (_) { toast('클립보드를 읽을 수 없습니다. 칸을 길게 눌러 붙여넣어 주세요'); }
            }
        });
        return modal;
    }

    const selectedDate = () => {
        const v = document.getElementById('tiDate')?.value || '';
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
        return m ? { y: +m[1], m: +m[2], d: +m[3] } : null;
    };

    function refresh() {
        const modal = ensureModal();
        parsed = window.parseWorkImportText(modal.querySelector('#tiText').value);
        const date = selectedDate();
        const skipDup = opt().importSkipDup !== false;
        modal.querySelector('#tiCount').textContent = `인식된 작업 ${parsed.length}건`;
        modal.querySelector('#tiList').innerHTML = parsed.length ? parsed.map((e, i) => {
            const dup = date ? findDuplicate(e, date.y, date.m, date.d) : null;
            const lines = [
                e.address ? `<span class="ti-addr">${esc(e.address)}</span>` : '',
                [e.tli ? `<span class="ti-tli">${esc(e.tli)}</span>` : '', window.importTaskNoOf(e) ? `타스크 ${esc(window.importTaskNoOf(e))}` : ''].filter(Boolean).join(' · '),
                e.extra.length ? `<span class="ti-extra">+ ${esc(e.extra.join(' / '))}</span>` : ''
            ].filter(Boolean).map(t => `<div>${t}</div>`).join('');
            return `<label class="ti-item${dup ? ' is-dup' : ''}"><input type="checkbox" data-idx="${i}" ${dup && skipDup ? '' : 'checked'}>
                <span class="ti-item-body"><b><em>${i + 1}</em>${esc(e.name || '(이름 없음)')}${dup ? '<i class="ti-dup">이미 있음</i>' : ''}</b>${lines}</span></label>`;
        }).join('') : '<div class="ti-empty">붙여넣은 글에서 작업을 찾지 못했습니다.<br>"이름:", "주소:" 같은 줄이 있는지 확인해 주세요.</div>';
        const boxes = [...modal.querySelectorAll('#tiList input[type="checkbox"]')];
        modal.querySelector('#tiAll').checked = boxes.length > 0 && boxes.every(box => box.checked);
        modal.querySelector('#tiAll').indeterminate = boxes.some(box => box.checked) && boxes.some(box => !box.checked);
        updateSaveLabel();
    }

    function updateSaveLabel() {
        const n = document.querySelectorAll('#tiList input[type="checkbox"]:checked').length;
        const btn = document.getElementById('tiSave');
        if (btn) { btn.textContent = n ? `${n}건 넣기` : '넣기'; btn.disabled = !n; }
    }

    function saveAll() {
        const date = selectedDate();
        if (!date) return alert('넣을 날짜를 고르세요.');
        const picks = [...document.querySelectorAll('#tiList input[type="checkbox"]:checked')].map(c => parsed[Number(c.dataset.idx)]).filter(Boolean);
        if (!picks.length) return alert('넣을 작업을 선택하세요.');
        const time = document.getElementById('tiTime').value || '';
        const used = new Set((window.logs || []).map(l => String(l?.id)));
        let base = Date.now();
        picks.forEach(e => {
            while (used.has(String(base))) base++;
            const id = String(base); used.add(id);
            window.saveToLocalStore('logs', toLog(e, date.y, date.m, date.d, time, id));
        });
        closeModal();
        window.currentYear = date.y; window.curMonth = date.m; window.curDay = date.d;
        const label = document.getElementById('monthLabel');
        if (label) label.innerText = `${date.m}월`;
        const pop = document.getElementById('popupLayer');
        if (pop && getComputedStyle(pop).display !== 'none') window.renderCal?.(date.y, date.m - 1);
        else window.openPop?.(date.m);
        toast(`${date.m}/${date.d}에 ${picks.length}건 넣었습니다`);
    }

    function addMissing() {
        const date = selectedDate();
        if (!date) return alert('넣을 날짜를 고르세요.');
        const picks = [...document.querySelectorAll('#tiList input[type="checkbox"]:checked')].map(c => parsed[Number(c.dataset.idx)]).filter(Boolean);
        if (!picks.length) return alert('추가할 작업을 선택하세요.');
        const time = document.getElementById('tiTime').value || '';
        const norm = v => String(v || '').replace(/\s+/g, '');
        let added = 0, updated = 0, skipped = 0, nextId = Date.now();
        for (const entry of picks) {
            const matches = (window.logs || []).filter(l => {
                if (!l || l.cat !== 'work' || l.y !== date.y || l.m !== date.m || l.d !== date.d) return false;
                const incomingTask = norm(window.importTaskNoOf(entry));
                const sameTask = incomingTask && norm(l.taskNo) === incomingTask;
                const sameTli = entry.tli && norm(`${l.content || ''} ${l.note || ''}`).includes(norm(entry.tli));
                const samePerson = entry.name && entry.address && norm(l.customerName) === norm(entry.name) && norm(l.address) === norm(entry.address);
                return sameTask || sameTli || samePerson;
            });
            if (matches.length > 1) { skipped++; continue; }
            if (!matches.length) {
                while ((window.logs || []).some(l => String(l.id) === String(nextId))) nextId++;
                window.saveToLocalStore('logs', toLog(entry, date.y, date.m, date.d, time, String(nextId++)));
                added++; continue;
            }
            const old = matches[0];
            const incoming = toLog(entry, date.y, date.m, date.d, time, old.id);
            const oldTli = String(`${old.content || ''} ${old.note || ''}`).match(/TLI\s*[-–]?\s*\d+(?:\s*[-–]\s*\d+)+/i)?.[0];
            if ((incoming.taskNo && old.taskNo && norm(incoming.taskNo) !== norm(old.taskNo)) ||
                (entry.tli && oldTli && norm(entry.tli).toLowerCase() !== norm(oldTli).toLowerCase())) { skipped++; continue; }
            const merged = { ...old, customGroups: { ...(old.customGroups || {}) }, equips: { ...(old.equips || {}) } };
            for (const key of ['taskNo', 'customerName', 'address', 'workTime']) if (!merged[key] && incoming[key]) merged[key] = incoming[key];
            for (const key of ['content', 'note']) {
                const existing = String(merged[key] || '').split(/\n|<br\s*\/?\s*>/i).filter(Boolean);
                const additions = String(incoming[key] || '').split('\n').filter(line => line && !existing.includes(line));
                if (additions.length) merged[key] = [merged[key], ...additions].filter(Boolean).join('\n');
            }
            const union = (a, b) => [...new Set([...(a || []), ...(b || [])])];
            merged.taskType = union(String(old.taskType || '').split(', ').filter(Boolean), String(incoming.taskType || '').split(', ').filter(Boolean)).join(', ');
            merged.coworkers = union(old.coworkers, incoming.coworkers);
            if (!merged.status) merged.status = incoming.status;
            for (const [id, names] of Object.entries(incoming.customGroups)) merged.customGroups[id] = union(Array.isArray(merged.customGroups[id]) ? merged.customGroups[id] : (merged.customGroups[id] ? [merged.customGroups[id]] : []), names);
            for (const [name, qty] of Object.entries(incoming.equips)) merged.equips[name] = Math.max(Number(merged.equips[name] || 0), qty);
            if (JSON.stringify(merged) !== JSON.stringify(old)) { window.saveToLocalStore('logs', merged); updated++; }
        }
        refresh();
        toast(`새 작업 ${added}건 · 보충 ${updated}건${skipped ? ` · 확인 필요 ${skipped}건` : ''}`);
    }

    function closeModal() {
        const modal = document.getElementById('textImportModal');
        if (modal) modal.style.display = 'none';
    }

    window.openTextImport = (initialText = '') => {
        const modal = ensureModal();
        const y = window.currentYear || new Date().getFullYear();
        const m = window.curMonth || new Date().getMonth() + 1;
        const d = window.curDay || new Date().getDate();
        modal.querySelector('#tiDate').value = `${y}-${pad(m)}-${pad(d)}`;
        modal.querySelector('#tiTime').value = '';
        const text = modal.querySelector('#tiText');
        text.value = initialText || '';
        modal.style.display = 'flex';
        refresh();
        if (!initialText) setTimeout(() => text.focus(), 50);
    };

    // ─── 추출앱 연동: #import=<글> 또는 ?import=<글> 로 열면 바로 글 넣기 창 ───
    function takeImportParam() {
        const read = src => { const m = /(?:^|[#?&])import=([^&]*)/.exec(src); return m ? m[1] : null; };
        const raw = read(location.hash) ?? read(location.search);
        if (raw === null) return null;
        let text = '';
        try { text = decodeURIComponent(raw.replace(/\+/g, ' ')); } catch (_) { text = raw; }
        history.replaceState(history.state, document.title, location.pathname); // 새로고침 때 다시 넣지 않도록
        return text;
    }
    const pending = takeImportParam();
    if (pending) {
        // 로그인 후 앱이 보일 때까지 기다렸다가 연다
        let tries = 0;
        const wait = setInterval(() => {
            const app = document.getElementById('app-container');
            if ((app && app.style.display !== 'none' && Array.isArray(window.logs)) || ++tries > 240) {
                clearInterval(wait);
                if (tries <= 240) window.openTextImport(pending);
            }
        }, 500);
    }

// ─── 작업일지 입력칸 붙여넣기 자동 반영 ───
    // (인)(전)(티) 번호 줄이나 받은 작업 글(이름:/주소:/가입번호:/TLI 번호:)을 작업일지 칸에 붙여넣으면
    // 글자를 그대로 넣는 대신: 타스크 번호 = 인터넷(인) 12자리, 사용 장비 = 인·전·티 개수(티 두 개면 2),
    // 비어 있는 고객명·주소 채우기, TLI는 작업내용 맨 앞에. AS 건은 장비를 건드리지 않는다.
    // 반영할 것이 없으면 false를 돌려주고 평소처럼 붙여넣는다.
    window.applySmartWorkPaste = text => {
        const modal = document.getElementById('workModal');
        if (!modal || modal.style.display !== 'flex' || window.isWorkLayoutMode) return false;
        const codes = window.extractLineCodes(text);
        const entry = window.parseWorkImportText(text)[0] || null;
        const structured = !!entry && !!(entry.tli || entry.taskNo || (entry.name && entry.address));
        if (!codes.found && !structured) return false;

        const $ = id => document.getElementById(id);
        const done = [];
        window.pushWorkUndo?.();
        const taskNo = codes.internetNo || (entry ? window.importTaskNoOf(entry) : '');
        const taskEl = $('taskNo');
        if (taskNo && taskEl && !taskEl.disabled) {
            taskEl.value = taskNo;
            window.formatTaskNoInput?.(taskEl);
            done.push('타스크 ' + taskNo);
        }
        if (entry) {
            const fill = (id, value, label) => {
                const el = $(id);
                if (value && el && !el.disabled && !el.value.trim()) { el.value = value; done.push(label); }
            };
            fill('customerName', entry.name, '고객명');
            fill('workAddress', entry.address, '주소');
            const tli = (entry.tli || '').replace(/\s+/g, '');
            const contentEl = $('workContent');
            if (tli && contentEl && !contentEl.disabled && !contentEl.value.replace(/\s+/g, '').includes(tli)) {
                contentEl.value = [tli, contentEl.value].filter(Boolean).join('\n');
                done.push('TLI');
            }
        }
        const isAS = entry ? window.classifyWorkImport(entry) === 'AS' : false;
        if (codes.found && !isAS) {
            const tags = (window.getGroupById?.('equipments')?.tags || window.equipments || []).map(t => String(t?.name || '')).filter(Boolean);
            const next = { ...(window.activeEquips || {}) };
            const parts = [];
            for (const kind of ['인', '전', '티']) {
                const n = codes.counts[kind];
                const name = tags.find(t => t === kind);
                if (!n || !name) continue;
                next[name] = n;
                parts.push(kind + n);
            }
            if (parts.length) {
                window.activeEquips = next;
                window.renderEquips?.();
                window.applyTagCompactMode?.();
                done.push(parts.join(' '));
            }
        }
        if (!done.length) return false;
        ['taskNo', 'customerName', 'workAddress', 'workContent'].forEach(id => $(id)?.dispatchEvent(new Event('input', { bubbles: true })));
        navigator.vibrate?.(15);
        toast('붙여넣기 반영: ' + done.join(' · '));
        return true;
    };

    // 길게 눌러 나오는 일반 '붙여넣기'(브라우저 기본)도 같은 규칙으로
    document.addEventListener('paste', e => {
        const el = e.target;
        if (!el || !el.closest?.('#workModal') || !/^(INPUT|TEXTAREA)$/.test(el.tagName)) return;
        const text = e.clipboardData?.getData('text') || '';
        if (text && window.applySmartWorkPaste(text)) e.preventDefault();
    }, true);
})();
