// Monthly Checklist (Microsoft Loop-style Notepad Lists)

const checklistState = {
    mode: (() => {
        try {
            return localStorage.getItem("goalplanner_checklist_mode") === "yearly" ? "yearly" : "monthly";
        } catch (e) {
            return "monthly";
        }
    })(),
    year: new Date().getFullYear(),
    month: new Date().getMonth() + 1,
    items: [],
    // Active blank notepad line inserted via Enter (or Tab before typing)
    draft: null, // { year, month, parent_id, after_id, title }
    editingDateItemId: null,
    pendingFocus: null // { type: "item"|"draft"|"bottom", id?, year?, month?, cursor? }
};
window.checklistState = checklistState;

const checklistSaveTimers = {};
const checklistCreatingMap = {};
const checklistDirtyItems = new Set();
let isRenderingChecklist = false;

const CHECKLIST_MONTH_NAMES = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
];

function escapeChecklistHtml(str) {
    return String(str || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function getChecklistYearBounds() {
    const now = new Date();
    const minY = (window.state && (state.startYear || state.createdYear)) || now.getFullYear();
    const maxY = (window.state && state.maxYear) || (now.getFullYear() + 1);
    return { minY, maxY };
}

function syncChecklistModeToggleUI() {
    const isYearly = checklistState.mode === "yearly";
    const mBtn = document.getElementById("checklist-mode-btn-monthly");
    const yBtn = document.getElementById("checklist-mode-btn-yearly");
    if (mBtn && yBtn) {
        mBtn.classList.toggle("active", !isYearly);
        mBtn.classList.toggle("bg-blue-600", !isYearly);
        mBtn.classList.toggle("text-white", !isYearly);
        mBtn.classList.toggle("shadow-sm", !isYearly);
        mBtn.classList.toggle("text-slate-400", isYearly);

        yBtn.classList.toggle("active", isYearly);
        yBtn.classList.toggle("bg-blue-600", isYearly);
        yBtn.classList.toggle("text-white", isYearly);
        yBtn.classList.toggle("shadow-sm", isYearly);
        yBtn.classList.toggle("text-slate-400", !isYearly);
    }

    const monthWrapper = document.querySelector('.custom-select-wrapper[data-for="checklist-month-select"]');
    if (monthWrapper) {
        monthWrapper.classList.toggle("hidden", isYearly);
    }
    const monthNative = document.getElementById("checklist-month-select");
    if (monthNative && monthNative.dataset.customized !== "1") {
        monthNative.classList.toggle("hidden", isYearly);
    }
    const moveUncompBtn = document.getElementById("checklist-move-uncompleted-btn");
    if (moveUncompBtn) {
        moveUncompBtn.classList.toggle("hidden", isYearly);
    }
}

function syncChecklistDateSelects() {
    const monthSelect = document.getElementById("checklist-month-select");
    const yearSelect = document.getElementById("checklist-year-select");
    if (monthSelect) {
        monthSelect.value = String(checklistState.month);
        if (typeof syncCustomSelectUI === "function") syncCustomSelectUI("checklist-month-select");
    }
    if (yearSelect) {
        yearSelect.value = String(checklistState.year);
        if (typeof syncCustomSelectUI === "function") syncCustomSelectUI("checklist-year-select");
    }
    updateChecklistNavButtons();
}

function updateChecklistNavButtons() {
    const prevBtn = document.getElementById("checklist-prev-btn");
    const nextBtn = document.getElementById("checklist-next-btn");
    const todayBtn = document.getElementById("checklist-today-btn");
    const now = new Date();
    const { minY, maxY } = getChecklistYearBounds();
    const isYearly = checklistState.mode === "yearly";

    if (prevBtn) {
        prevBtn.disabled = isYearly
            ? (checklistState.year <= minY)
            : (checklistState.year <= minY && checklistState.month <= 1);
    }
    if (nextBtn) {
        nextBtn.disabled = isYearly
            ? (checklistState.year >= maxY)
            : (checklistState.year >= maxY && checklistState.month >= 12);
    }
    if (todayBtn) {
        const nowYear = now.getFullYear();
        const nowMonth = now.getMonth() + 1;
        todayBtn.disabled = isYearly
            ? (checklistState.year === nowYear)
            : (checklistState.year === nowYear && checklistState.month === nowMonth);
    }
    updateMoveUncompletedButton();
}

function updateMoveUncompletedButton() {
    const moveUncompBtn = document.getElementById("checklist-move-uncompleted-btn");
    if (!moveUncompBtn) return;
    const { maxY } = getChecklistYearBounds();
    const isYearly = checklistState.mode === "yearly";
    const hasUncompleted = checklistState.items.some(
        it => it.year === checklistState.year && it.month === checklistState.month && !it.is_completed
    );
    const nextYear = checklistState.month >= 12 ? checklistState.year + 1 : checklistState.year;
    moveUncompBtn.disabled = isYearly || !hasUncompleted || nextYear > maxY;
}

function onChecklistModeChange(mode) {
    checklistState.mode = mode === "yearly" ? "yearly" : "monthly";
    try {
        localStorage.setItem("goalplanner_checklist_mode", checklistState.mode);
    } catch (e) {}
    checklistState.draft = null;
    syncChecklistModeToggleUI();
    updateChecklistNavButtons();
    loadMonthlyChecklist();
}

function changeChecklistPeriod(delta) {
    const { minY, maxY } = getChecklistYearBounds();
    checklistState.draft = null;
    if (checklistState.mode === "yearly") {
        checklistState.year = Math.min(maxY, Math.max(minY, checklistState.year + delta));
        syncChecklistDateSelects();
        loadMonthlyChecklist();
        return;
    }

    checklistState.month += delta;
    if (checklistState.month > 12) {
        if (checklistState.year < maxY) {
            checklistState.month = 1;
            checklistState.year += 1;
        } else {
            checklistState.month = 12;
        }
    } else if (checklistState.month < 1) {
        if (checklistState.year > minY) {
            checklistState.month = 12;
            checklistState.year -= 1;
        } else {
            checklistState.month = 1;
        }
    }
    syncChecklistDateSelects();
    loadMonthlyChecklist();
}

function jumpToCurrentChecklistPeriod() {
    const now = new Date();
    checklistState.draft = null;
    checklistState.year = now.getFullYear();
    checklistState.month = now.getMonth() + 1;
    syncChecklistDateSelects();
    loadMonthlyChecklist();
}

function onChecklistDateSelectChange() {
    checklistState.draft = null;
    const monthSelect = document.getElementById("checklist-month-select");
    const yearSelect = document.getElementById("checklist-year-select");
    if (monthSelect) checklistState.month = parseInt(monthSelect.value, 10) || checklistState.month;
    if (yearSelect) checklistState.year = parseInt(yearSelect.value, 10) || checklistState.year;
    updateChecklistNavButtons();
    loadMonthlyChecklist();
}

async function loadMonthlyChecklist() {
    syncChecklistModeToggleUI();
    syncChecklistDateSelects();

    const container = document.getElementById("monthly-checklist-container");
    if (!container) return;

    try {
        const params = new URLSearchParams({
            mode: checklistState.mode,
            year: String(checklistState.year)
        });
        if (checklistState.mode === "monthly") {
            params.set("month", String(checklistState.month));
        }

        const res = await fetch(`/api/checklist?${params.toString()}`);
        const json = await res.json();
        if (!json.success) return;

        checklistState.items = json.items || [];
        renderMonthlyChecklist();
    } catch (err) {
        console.error("Failed to load monthly checklist:", err);
        container.innerHTML = `<div class="bg-slate-900 border border-slate-800 rounded-2xl p-6 text-center text-xs text-red-400">Failed to load checklist.</div>`;
    }
}

function formatChecklistDateNoYear(dateInput) {
    if (!dateInput) return "";
    const parts = String(dateInput).split("-");
    if (parts.length === 3) {
        const m = parseInt(parts[1], 10);
        const d = parseInt(parts[2], 10);
        const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        if (m >= 1 && m <= 12 && !isNaN(d)) {
            return `${d} ${months[m - 1]}`;
        }
    }
    return window.formatDateShort ? window.formatDateShort(dateInput) : String(dateInput);
}

function getChecklistLocalTodayStr() {
    if (window.getClientLocalTodayStr) return window.getClientLocalTodayStr();
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function renderChecklistDateSlot(item) {
    const isCompleted = Boolean(item.is_completed);
    const curVal = isCompleted ? (item.completed_date || "") : (item.deadline || "");

    if (curVal) {
        const formatted = formatChecklistDateNoYear(curVal);
        if (isCompleted) {
            return `
                <button type="button" onclick="openChecklistDateEditor(${item.id}, this, event)" class="checklist-date-pill inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700/70 text-[11px] font-medium text-slate-300 transition-colors flex-shrink-0" title="Completed on (click to edit)">
                    <i data-lucide="check-circle-2" class="w-3 h-3 text-emerald-400"></i>
                    <span>${escapeChecklistHtml(formatted)}</span>
                </button>
            `;
        }

        const isOverdue = curVal < getChecklistLocalTodayStr();
        const badgeCls = isOverdue
            ? "checklist-deadline-overdue bg-red-500/15 hover:bg-red-500/25 border-red-500/40 text-red-400"
            : "checklist-date-pill bg-slate-800/80 hover:bg-slate-700/80 border-slate-700/70 text-slate-300";
        const iconCls = isOverdue ? "text-red-400" : "text-amber-400";
        return `
            <button type="button" onclick="openChecklistDateEditor(${item.id}, this, event)" class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-medium transition-colors flex-shrink-0 ${badgeCls}" title="${isOverdue ? "Deadline passed (click to edit)" : "Deadline (click to edit)"}">
                <i data-lucide="clock" class="w-3 h-3 ${iconCls}"></i>
                <span>${escapeChecklistHtml(formatted)}</span>
            </button>
        `;
    }

    return `
        <button type="button" onclick="openChecklistDateEditor(${item.id}, this, event)" class="checklist-date-empty-btn inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-dashed border-slate-700/80 hover:border-slate-500 text-[11px] text-slate-500 hover:text-slate-300 transition-colors flex-shrink-0" title="${isCompleted ? "Add completion date" : "Add optional deadline"}">
            <i data-lucide="calendar-plus" class="w-3 h-3"></i>
            <span>${isCompleted ? "Completed on" : "Deadline"}</span>
        </button>
    `;
}

function renderChecklistItemRow(item, isSubtask = false) {
    const done = Boolean(item.is_completed);
    const safeTitle = escapeChecklistHtml(item.title);

    const checkBtnHtml = done
        ? `<button type="button" onclick="toggleChecklistItem(${item.id}, false)" class="w-5 h-5 rounded-full bg-violet-600 hover:bg-violet-500 text-white flex items-center justify-center flex-shrink-0 transition-transform active:scale-90 shadow-sm" title="Mark incomplete">
                <i data-lucide="check" class="w-3 h-3 stroke-[3]"></i>
           </button>`
        : `<button type="button" onclick="toggleChecklistItem(${item.id}, true)" class="checklist-circle-empty w-5 h-5 rounded-full border-2 border-slate-500 hover:border-violet-400 flex items-center justify-center flex-shrink-0 transition-colors" title="Mark completed"></button>`;

    const titleInputHtml = `
        <input type="text"
            id="checklist-item-input-${item.id}"
            data-item-id="${item.id}"
            value="${safeTitle}"
            autocomplete="off"
            oninput="onChecklistItemInput(${item.id}, this.value)"
            onkeydown="onChecklistItemKeydown(event, ${item.id})"
            onblur="flushChecklistItemTitle(${item.id})"
            class="checklist-notepad-input checklist-inline-input flex-1 min-w-0 bg-transparent text-sm font-medium focus:outline-none ${done ? "line-through text-slate-400" : "text-slate-100"}"
            placeholder=""
        >
    `;

    const isYearlyItem = item.month === 0;
    const prevLabel = isYearlyItem
        ? (isSubtask ? "Move subtask to previous year" : "Move to previous year")
        : (isSubtask ? "Move subtask to previous month" : "Move to previous month");
    const nextLabel = isYearlyItem
        ? (isSubtask ? "Move subtask to next year" : "Move to next year")
        : (isSubtask ? "Move subtask to next month" : "Move to next month");
    const moveToLabel = isYearlyItem
        ? (isSubtask ? "Move subtask to year" : "Move to year")
        : (isSubtask ? "Move subtask to month/year" : "Move to month/year");
    const deleteLabel = isSubtask ? "Delete subtask" : "Delete";

    const actionsHtml = `
        <div class="hidden sm:flex items-center gap-0.5 flex-shrink-0">
            <button type="button" onclick="moveChecklistItemRelative(${item.id}, ${item.year}, ${item.month}, -1)" class="checklist-row-action p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/80 transition-colors" title="${prevLabel}">
                <i data-lucide="chevron-left" class="w-3.5 h-3.5"></i>
            </button>
            <button type="button" onclick="moveChecklistItemRelative(${item.id}, ${item.year}, ${item.month}, 1)" class="checklist-row-action p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/80 transition-colors" title="${nextLabel}">
                <i data-lucide="chevron-right" class="w-3.5 h-3.5"></i>
            </button>
            <button type="button" onclick="openChecklistMoveModal(${item.id}, ${item.year}, ${item.month})" class="checklist-row-action p-1.5 rounded-lg text-slate-400 hover:text-indigo-400 hover:bg-slate-800/80 transition-colors" title="${moveToLabel}">
                <i data-lucide="calendar-arrow-up" class="w-3.5 h-3.5"></i>
            </button>
            <button type="button" onclick="deleteChecklistItem(${item.id})" class="checklist-row-action p-1.5 rounded-lg text-slate-400 hover:text-red-400 hover:bg-slate-800/80 transition-colors" title="${deleteLabel}">
                <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
            </button>
        </div>
        <div class="relative sm:hidden flex-shrink-0" onclick="event.stopPropagation()">
            <button type="button" onclick="toggleChecklistRowMenu(event, ${item.id})" class="checklist-row-action p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/80 transition-colors" aria-label="Task actions" title="Actions">
                <i data-lucide="more-vertical" class="w-4 h-4"></i>
            </button>
            <div id="checklist-row-menu-${item.id}" class="checklist-row-menu hidden absolute right-0 top-full mt-1 w-48 rounded-xl bg-slate-900 border border-slate-700/80 shadow-2xl py-1 z-40">
                <button type="button" onclick="closeChecklistRowMenus(); moveChecklistItemRelative(${item.id}, ${item.year}, ${item.month}, -1)" class="w-full px-3 py-2 text-left text-xs font-medium text-slate-200 hover:bg-slate-800 flex items-center gap-2 transition-colors">
                    <i data-lucide="chevron-left" class="w-3.5 h-3.5 text-slate-400"></i>
                    <span>${prevLabel}</span>
                </button>
                <button type="button" onclick="closeChecklistRowMenus(); moveChecklistItemRelative(${item.id}, ${item.year}, ${item.month}, 1)" class="w-full px-3 py-2 text-left text-xs font-medium text-slate-200 hover:bg-slate-800 flex items-center gap-2 transition-colors">
                    <i data-lucide="chevron-right" class="w-3.5 h-3.5 text-slate-400"></i>
                    <span>${nextLabel}</span>
                </button>
                <button type="button" onclick="closeChecklistRowMenus(); openChecklistMoveModal(${item.id}, ${item.year}, ${item.month})" class="w-full px-3 py-2 text-left text-xs font-medium text-slate-200 hover:bg-slate-800 flex items-center gap-2 transition-colors">
                    <i data-lucide="calendar-arrow-up" class="w-3.5 h-3.5 text-indigo-400"></i>
                    <span>${moveToLabel}</span>
                </button>
                <div class="my-1 border-t border-slate-800"></div>
                <button type="button" onclick="closeChecklistRowMenus(); deleteChecklistItem(${item.id})" class="w-full px-3 py-2 text-left text-xs font-semibold text-red-400 hover:bg-red-500/10 flex items-center gap-2 transition-colors">
                    <i data-lucide="trash-2" class="w-3.5 h-3.5 text-red-400"></i>
                    <span>${deleteLabel}</span>
                </button>
            </div>
        </div>
    `;

    return `
        <div class="checklist-row group flex items-center gap-2.5 sm:gap-3 px-2.5 py-1.5 rounded-xl hover:bg-slate-800/40 transition-colors ${isSubtask ? "ml-7 sm:ml-8" : ""}">
            ${checkBtnHtml}
            ${titleInputHtml}
            ${renderChecklistDateSlot(item)}
            ${actionsHtml}
        </div>
    `;
}

function renderDraftRow(draft) {
    const isSub = Boolean(draft.parent_id);
    const safeVal = escapeChecklistHtml(draft.title || "");
    return `
        <div class="checklist-row flex items-center gap-2.5 sm:gap-3 px-2.5 py-1.5 rounded-xl bg-slate-800/20 ${isSub ? "ml-7 sm:ml-8" : ""}">
            <span class="checklist-circle-empty w-5 h-5 rounded-full border-2 border-slate-500 flex-shrink-0"></span>
            <input type="text"
                id="checklist-draft-input"
                value="${safeVal}"
                placeholder=""
                autocomplete="off"
                oninput="onChecklistDraftInput(this.value)"
                onkeydown="onChecklistDraftKeydown(event)"
                onblur="onChecklistDraftBlur()"
                class="checklist-notepad-input checklist-inline-input flex-1 min-w-0 bg-transparent text-sm font-medium text-white placeholder-slate-500 focus:outline-none"
            >
        </div>
    `;
}

function sortChecklistItemsForDisplay(list) {
    return [...list].sort((a, b) => {
        const ac = a.is_completed ? 1 : 0;
        const bc = b.is_completed ? 1 : 0;
        if (ac !== bc) return ac - bc;

        if (!ac) {
            // Incomplete: items with deadlines first, sorted by approaching date (ASC)
            const ad = a.deadline || "";
            const bd = b.deadline || "";
            if (Boolean(ad) !== Boolean(bd)) return ad ? -1 : 1;
            if (ad && bd && ad !== bd) return ad.localeCompare(bd);
        } else {
            // Completed: sorted by completion date (DESC, most recent first; undated last)
            const acd = a.completed_date || "";
            const bcd = b.completed_date || "";
            if (Boolean(acd) !== Boolean(bcd)) return acd ? -1 : 1;
            if (acd && bcd && acd !== bcd) return bcd.localeCompare(acd);
        }

        if ((a.sort_order || 0) !== (b.sort_order || 0)) return (a.sort_order || 0) - (b.sort_order || 0);
        return (a.id || 0) - (b.id || 0);
    });
}

function renderMonthChecklistSection(year, month, itemsForMonth) {
    const parents = sortChecklistItemsForDisplay(itemsForMonth.filter(it => !it.parent_id));
    const childrenByParent = {};
    itemsForMonth.filter(it => it.parent_id).forEach(sub => {
        childrenByParent[sub.parent_id] = childrenByParent[sub.parent_id] || [];
        childrenByParent[sub.parent_id].push(sub);
    });
    Object.keys(childrenByParent).forEach(pid => {
        childrenByParent[pid] = sortChecklistItemsForDisplay(childrenByParent[pid]);
    });

    const isYearly = month === 0;
    const periodLabel = isYearly ? `${year}` : `${CHECKLIST_MONTH_NAMES[month - 1]} ${year}`;

    const draft = checklistState.draft && checklistState.draft.year === year && checklistState.draft.month === month
        ? checklistState.draft
        : null;
    let draftRendered = false;

    let rowsHtml = "";
    parents.forEach(parent => {
        rowsHtml += renderChecklistItemRow(parent, false);

        const subs = childrenByParent[parent.id] || [];
        subs.forEach(sub => {
            rowsHtml += renderChecklistItemRow(sub, true);
            if (draft && draft.after_id === sub.id) {
                rowsHtml += renderDraftRow(draft);
                draftRendered = true;
            }
        });

        if (draft && !draftRendered && (draft.after_id === parent.id || (draft.parent_id === parent.id && !draft.after_id))) {
            rowsHtml += renderDraftRow(draft);
            draftRendered = true;
        }
    });

    if (draft && !draftRendered) {
        rowsHtml += renderDraftRow(draft);
    }

    if (parents.length === 0 && !draft) {
        rowsHtml = `
            <div onclick="document.getElementById('checklist-bottom-input-${year}-${month}')?.focus()" class="px-3 py-4 text-center text-xs text-slate-400 cursor-text select-none">
                No tasks added for ${periodLabel} yet. Start typing below or click <span class="font-semibold text-blue-400">+ Add</span>.
            </div>
        `;
    }

    const headerHtml = "";

    return `
        <div class="checklist-month-card bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 shadow-xl space-y-2">
            ${headerHtml}
            <div class="space-y-0.5">
                ${rowsHtml}
            </div>

            ${!draft ? `
            <!-- Notepad Bottom Blank Line: circle appears on focus / Enter -->
            <div class="checklist-row checklist-bottom-row flex items-center gap-2.5 sm:gap-3 px-2.5 py-1.5 rounded-xl">
                <span class="checklist-bottom-circle checklist-circle-empty w-5 h-5 rounded-full border-2 border-slate-500 flex-shrink-0 opacity-0 transition-opacity"></span>
                <input type="text"
                    id="checklist-bottom-input-${year}-${month}"
                    placeholder=""
                    autocomplete="off"
                    oninput="onChecklistBottomInput(this, ${year}, ${month})"
                    onkeydown="onChecklistBottomKeydown(event, ${year}, ${month})"
                    class="checklist-notepad-input checklist-inline-input flex-1 min-w-0 bg-transparent text-sm text-white placeholder-slate-500 focus:outline-none"
                >
            </div>
            ` : ""}
        </div>
    `;
}

function renderMonthlyChecklist() {
    const container = document.getElementById("monthly-checklist-container");
    if (!container) return;

    isRenderingChecklist = true;
    if (checklistState.mode === "monthly") {
        const itemsForMonth = checklistState.items.filter(
            it => it.year === checklistState.year && it.month === checklistState.month
        );
        container.innerHTML = renderMonthChecklistSection(checklistState.year, checklistState.month, itemsForMonth);
    } else {
        const itemsForYear = checklistState.items.filter(
            it => it.year === checklistState.year && it.month === 0
        );
        container.innerHTML = renderMonthChecklistSection(checklistState.year, 0, itemsForYear);
    }

    if (window.lucide) lucide.createIcons();
    updateMoveUncompletedButton();

    if (checklistState.pendingFocus) {
        const pf = checklistState.pendingFocus;
        checklistState.pendingFocus = null;
        let targetEl = null;
        if (pf.type === "item") {
            targetEl = document.getElementById(`checklist-item-input-${pf.id}`);
        } else if (pf.type === "draft") {
            targetEl = document.getElementById("checklist-draft-input");
        } else if (pf.type === "bottom") {
            targetEl = document.getElementById(`checklist-bottom-input-${pf.year}-${pf.month}`);
        }
        if (targetEl) {
            targetEl.focus();
            if (typeof pf.cursor === "number" && targetEl.setSelectionRange) {
                try { targetEl.setSelectionRange(pf.cursor, pf.cursor); } catch (e) {}
            }
        }
    }
    isRenderingChecklist = false;

    if (checklistState.editingDateItemId) {
        const inp = document.getElementById(`checklist-date-input-${checklistState.editingDateItemId}`);
        if (inp) {
            inp.focus();
            if (inp.showPicker) {
                try { inp.showPicker(); } catch (e) {}
            }
        }
    }
}

// ----------------- Notepad Keyboard & Auto-Create Handlers ----------------- //

function getOrderedMonthItems(year, month) {
    const itemsForMonth = checklistState.items.filter(it => it.year === year && it.month === month);
    const parents = sortChecklistItemsForDisplay(itemsForMonth.filter(it => !it.parent_id));
    const childrenByParent = {};
    itemsForMonth.filter(it => it.parent_id).forEach(sub => {
        childrenByParent[sub.parent_id] = childrenByParent[sub.parent_id] || [];
        childrenByParent[sub.parent_id].push(sub);
    });
    const ordered = [];
    parents.forEach(p => {
        ordered.push(p);
        sortChecklistItemsForDisplay(childrenByParent[p.id] || []).forEach(s => ordered.push(s));
    });
    return ordered;
}

function findUpperMainTask(year, month, currentItemId = null, afterId = null) {
    const ordered = getOrderedMonthItems(year, month);
    if (currentItemId !== null) {
        const idx = ordered.findIndex(it => it.id === currentItemId);
        for (let i = idx - 1; i >= 0; i--) {
            if (!ordered[i].parent_id) return ordered[i];
        }
        return null;
    }
    if (afterId !== null) {
        const idx = ordered.findIndex(it => it.id === afterId);
        for (let i = idx; i >= 0; i--) {
            if (!ordered[i].parent_id) return ordered[i];
        }
    }
    // Otherwise return the last main task in the month
    for (let i = ordered.length - 1; i >= 0; i--) {
        if (!ordered[i].parent_id) return ordered[i];
    }
    return null;
}

function onChecklistItemInput(itemId, value) {
    const item = checklistState.items.find(it => it.id === itemId);
    if (item) item.title = value;
    checklistDirtyItems.add(itemId);

    if (checklistSaveTimers[itemId]) clearTimeout(checklistSaveTimers[itemId]);
    checklistSaveTimers[itemId] = setTimeout(() => {
        flushChecklistItemTitle(itemId);
    }, 400);
}

async function flushChecklistItemTitle(itemId) {
    if (checklistSaveTimers[itemId]) {
        clearTimeout(checklistSaveTimers[itemId]);
        delete checklistSaveTimers[itemId];
    }
    if (!checklistDirtyItems.has(itemId)) return;

    const input = document.getElementById(`checklist-item-input-${itemId}`);
    const title = input ? input.value.trim() : "";
    if (!title) return;
    checklistDirtyItems.delete(itemId);

    try {
        await fetch(`/api/checklist/${itemId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ title })
        });
    } catch (err) {}
}

function moveChecklistInputFocus(currentInput, direction) {
    const card = currentInput.closest(".checklist-month-card");
    if (!card) return;
    const inputs = Array.from(card.querySelectorAll("input.checklist-notepad-input"));
    const idx = inputs.indexOf(currentInput);
    if (idx === -1) return;
    const targetIdx = idx + direction;
    if (targetIdx < 0 || targetIdx >= inputs.length) return;
    const target = inputs[targetIdx];
    const cursor = currentInput.selectionStart || 0;
    const pos = Math.min(cursor, target.value.length);
    target.focus();
    if (target.setSelectionRange) {
        try { target.setSelectionRange(pos, pos); } catch (e) {}
    }
}

async function onChecklistItemKeydown(event, itemId) {
    const item = checklistState.items.find(it => it.id === itemId);
    if (!item) return;
    const input = event.target;
    const cursor = input.selectionStart || 0;

    if (event.key === "ArrowUp") {
        event.preventDefault();
        moveChecklistInputFocus(input, -1);
        return;
    }

    if (event.key === "ArrowDown") {
        event.preventDefault();
        moveChecklistInputFocus(input, 1);
        return;
    }

    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        await flushChecklistItemTitle(itemId);
        checklistState.pendingFocus = { type: "item", id: itemId, cursor };
        await toggleChecklistItem(itemId, !item.is_completed);
        return;
    }

    if (event.key === "Enter") {
        event.preventDefault();
        await flushChecklistItemTitle(itemId);
        checklistState.draft = {
            year: item.year,
            month: item.month,
            parent_id: item.parent_id || null,
            after_id: item.id,
            title: ""
        };
        checklistState.pendingFocus = { type: "draft", cursor: 0 };
        renderMonthlyChecklist();
        return;
    }

    if (event.key === "Tab") {
        event.preventDefault();
        await flushChecklistItemTitle(itemId);

        if (event.shiftKey) {
            // Shift+Tab: promote subtask back to main task
            if (!item.parent_id) return;
            const res = await fetch(`/api/checklist/${itemId}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ parent_id: null })
            });
            const json = await res.json();
            if (json.success) {
                checklistState.pendingFocus = { type: "item", id: itemId, cursor };
                await loadMonthlyChecklist();
            } else if (window.showToast) {
                showToast(json.error || "Cannot unindent task", "error");
            }
        } else {
            // Tab: make this main task a subtask of the upper main task
            if (item.parent_id) return;
            const upperMain = findUpperMainTask(item.year, item.month, item.id, null);
            if (!upperMain) return;
            const res = await fetch(`/api/checklist/${itemId}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ parent_id: upperMain.id })
            });
            const json = await res.json();
            if (json.success) {
                checklistState.pendingFocus = { type: "item", id: itemId, cursor };
                await loadMonthlyChecklist();
            } else if (window.showToast) {
                showToast(json.error || "Cannot make subtask", "error");
            }
        }
        return;
    }

    if (event.key === "Backspace" && input.value === "") {
        event.preventDefault();
        const ordered = getOrderedMonthItems(item.year, item.month);
        const idx = ordered.findIndex(it => it.id === item.id);
        const prevItem = idx > 0 ? ordered[idx - 1] : null;
        if (prevItem) {
            checklistState.pendingFocus = { type: "item", id: prevItem.id, cursor: (prevItem.title || "").length };
        }
        await deleteChecklistItem(item.id);
    }
}

async function createChecklistFromDraft(draft) {
    const clean = (draft.title || "").trim();
    if (!clean) return null;
    const key = `draft-${draft.year}-${draft.month}`;
    if (checklistCreatingMap[key]) return null;
    checklistCreatingMap[key] = true;
    try {
        const res = await fetch("/api/checklist", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                year: draft.year,
                month: draft.month,
                title: clean,
                parent_id: draft.parent_id || null,
                after_id: draft.after_id || null
            })
        });
        const json = await res.json();
        if (json.success) return json.item;
        if (window.showToast) showToast(json.error || "Failed to add task", "error");
        return null;
    } finally {
        checklistCreatingMap[key] = false;
    }
}

function onChecklistDraftInput(value) {
    if (!checklistState.draft) return;
    checklistState.draft.title = value;

    if (checklistSaveTimers.draft) clearTimeout(checklistSaveTimers.draft);
    if (!value.trim()) return;

    checklistSaveTimers.draft = setTimeout(async () => {
        const draft = checklistState.draft;
        if (!draft || !draft.title.trim()) return;
        const inp = document.getElementById("checklist-draft-input");
        const cursor = inp ? (inp.selectionStart || draft.title.length) : draft.title.length;
        const created = await createChecklistFromDraft(draft);
        if (created) {
            checklistState.draft = null;
            checklistState.pendingFocus = { type: "item", id: created.id, cursor };
            await loadMonthlyChecklist();
        }
    }, 350);
}

async function onChecklistDraftKeydown(event) {
    const draft = checklistState.draft;
    if (!draft) return;
    const input = event.target;
    const cursor = input.selectionStart || 0;

    if (event.key === "ArrowUp") {
        event.preventDefault();
        moveChecklistInputFocus(input, -1);
        return;
    }

    if (event.key === "ArrowDown") {
        event.preventDefault();
        moveChecklistInputFocus(input, 1);
        return;
    }

    if (event.key === "Enter") {
        event.preventDefault();
        if (checklistSaveTimers.draft) clearTimeout(checklistSaveTimers.draft);
        const title = input.value.trim();
        if (!title) return;

        draft.title = title;
        const created = await createChecklistFromDraft(draft);
        if (created) {
            checklistState.draft = {
                year: created.year,
                month: created.month,
                parent_id: created.parent_id || null,
                after_id: created.id,
                title: ""
            };
            checklistState.pendingFocus = { type: "draft", cursor: 0 };
            await loadMonthlyChecklist();
        }
        return;
    }

    if (event.key === "Tab") {
        event.preventDefault();
        if (event.shiftKey) {
            draft.parent_id = null;
        } else {
            const upperMain = findUpperMainTask(draft.year, draft.month, null, draft.after_id);
            if (upperMain) {
                draft.parent_id = upperMain.id;
            }
        }
        checklistState.pendingFocus = { type: "draft", cursor };
        renderMonthlyChecklist();
        return;
    }

    if (event.key === "Backspace" && input.value === "") {
        event.preventDefault();
        if (checklistSaveTimers.draft) clearTimeout(checklistSaveTimers.draft);
        const prevId = draft.after_id;
        checklistState.draft = null;
        if (prevId) {
            const prev = checklistState.items.find(it => it.id === prevId);
            checklistState.pendingFocus = { type: "item", id: prevId, cursor: prev ? prev.title.length : 0 };
        }
        renderMonthlyChecklist();
    }
}

async function onChecklistDraftBlur() {
    if (isRenderingChecklist) return;
    if (checklistSaveTimers.draft) clearTimeout(checklistSaveTimers.draft);
    const draft = checklistState.draft;
    if (!draft) return;
    if (draft.title && draft.title.trim()) {
        const created = await createChecklistFromDraft(draft);
        if (created) {
            checklistState.draft = null;
            await loadMonthlyChecklist();
        }
    } else {
        setTimeout(() => {
            if (isRenderingChecklist) return;
            if (document.activeElement && document.activeElement.id === "checklist-draft-input") return;
            if (checklistState.draft && (!checklistState.draft.title || !checklistState.draft.title.trim())) {
                checklistState.draft = null;
                renderMonthlyChecklist();
            }
        }, 80);
    }
}

// Bottom Blank Line ("just typing anything in new line should create a task")
function onChecklistBottomInput(inputEl, year, month) {
    const val = inputEl.value;
    const key = `bottom-${year}-${month}`;
    if (checklistSaveTimers[key]) clearTimeout(checklistSaveTimers[key]);
    if (!val.trim()) return;

    checklistSaveTimers[key] = setTimeout(async () => {
        const latest = inputEl.value.trim();
        if (!latest) return;
        const cursor = inputEl.selectionStart || latest.length;
        const created = await createChecklistFromDraft({ year, month, parent_id: null, after_id: null, title: latest });
        if (created) {
            checklistState.pendingFocus = { type: "item", id: created.id, cursor };
            await loadMonthlyChecklist();
        }
    }, 350);
}

async function onChecklistBottomKeydown(event, year, month) {
    const inputEl = event.target;
    const key = `bottom-${year}-${month}`;

    if (event.key === "ArrowUp") {
        event.preventDefault();
        moveChecklistInputFocus(inputEl, -1);
        return;
    }

    if (event.key === "ArrowDown") {
        event.preventDefault();
        moveChecklistInputFocus(inputEl, 1);
        return;
    }

    if (event.key === "Enter") {
        event.preventDefault();
        if (checklistSaveTimers[key]) clearTimeout(checklistSaveTimers[key]);
        const title = inputEl.value.trim();
        if (!title) return;
        const created = await createChecklistFromDraft({ year, month, parent_id: null, after_id: null, title });
        if (created) {
            checklistState.draft = {
                year: created.year,
                month: created.month,
                parent_id: null,
                after_id: created.id,
                title: ""
            };
            checklistState.pendingFocus = { type: "draft", cursor: 0 };
            await loadMonthlyChecklist();
        }
        return;
    }

    if (event.key === "Tab" && !event.shiftKey) {
        event.preventDefault();
        if (checklistSaveTimers[key]) clearTimeout(checklistSaveTimers[key]);
        const upperMain = findUpperMainTask(year, month, null, null);
        if (!upperMain) return;
        const curVal = inputEl.value;
        const cursor = inputEl.selectionStart || 0;
        checklistState.draft = {
            year,
            month,
            parent_id: upperMain.id,
            after_id: null,
            title: curVal
        };
        checklistState.pendingFocus = { type: "draft", cursor };
        renderMonthlyChecklist();
    }
}

function insertDraftBelowItem(parentId) {
    const parent = checklistState.items.find(it => it.id === parentId);
    if (!parent) return;
    checklistState.draft = {
        year: parent.year,
        month: parent.month,
        parent_id: parent.id,
        after_id: null,
        title: ""
    };
    checklistState.pendingFocus = { type: "draft", cursor: 0 };
    renderMonthlyChecklist();
}

async function toggleChecklistItem(itemId, newState) {
    const existing = checklistState.items.find(it => it.id === itemId);
    const payload = { is_completed: newState };
    if (newState) {
        if (existing && !existing.completed_date) {
            const d = new Date();
            payload.completed_date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        }
    } else {
        payload.completed_date = "";
    }

    try {
        const res = await fetch(`/api/checklist/${itemId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        });
        const json = await res.json();
        if (json.success) {
            await loadMonthlyChecklist();
        } else if (window.showToast) {
            showToast(json.error || "Failed to update task", "error");
        }
    } catch (err) {
        if (window.showToast) showToast("Network error updating task", "error");
    }
}

function openChecklistDateEditor(itemId, anchorEl, event) {
    if (event) event.stopPropagation();
    const item = checklistState.items.find(it => it.id === itemId);
    if (!item || !anchorEl || typeof window.openCustomDatePicker !== "function") return;
    const isCompleted = Boolean(item.is_completed);
    const fieldName = isCompleted ? "completed_date" : "deadline";
    const curVal = isCompleted ? (item.completed_date || "") : (item.deadline || "");
    window.openCustomDatePicker({
        anchorEl,
        value: curVal,
        onSelect: (newVal) => {
            if (newVal !== curVal) {
                saveChecklistDateField(itemId, fieldName, newVal);
            }
        },
        onClear: () => {
            if (curVal) clearChecklistDateField(itemId, fieldName);
        }
    });
}

function closeChecklistDateEditor(itemId) {
    setTimeout(() => {
        if (checklistState.editingDateItemId === itemId) {
            checklistState.editingDateItemId = null;
            renderMonthlyChecklist();
        }
    }, 150);
}

function onChecklistDateInputBlur(itemId, fieldName, originalVal, newVal) {
    if (newVal !== originalVal) {
        saveChecklistDateField(itemId, fieldName, newVal);
    } else {
        closeChecklistDateEditor(itemId);
    }
}

async function moveAllUncompletedToNextMonth() {
    const sourceYear = checklistState.year;
    const sourceMonth = checklistState.month;
    let targetYear = sourceYear;
    let targetMonth = sourceMonth + 1;
    if (targetMonth > 12) {
        targetMonth = 1;
        targetYear += 1;
    }
    const { maxY } = getChecklistYearBounds();
    if (targetYear > maxY) {
        if (window.showToast) showToast("Next month is outside configured year bounds", "error");
        return;
    }
    try {
        const res = await fetch("/api/checklist/move-uncompleted", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                source_year: sourceYear,
                source_month: sourceMonth,
                target_year: targetYear,
                target_month: targetMonth
            })
        });
        const json = await res.json();
        if (json.success) {
            const cnt = json.moved_count || 0;
            if (window.showToast) {
                showToast(
                    cnt > 0
                        ? `Moved ${cnt} uncompleted task${cnt === 1 ? "" : "s"} to ${CHECKLIST_MONTH_NAMES[targetMonth - 1]} ${targetYear}`
                        : "No uncompleted tasks to move",
                    cnt > 0 ? "success" : "info"
                );
            }
            await loadMonthlyChecklist();
        } else if (window.showToast) {
            showToast(json.error || "Failed to move uncompleted tasks", "error");
        }
    } catch (err) {
        if (window.showToast) showToast("Network error moving tasks", "error");
    }
}

async function saveChecklistDateField(itemId, fieldName, dateVal) {
    checklistState.editingDateItemId = null;
    try {
        const res = await fetch(`/api/checklist/${itemId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ [fieldName]: dateVal || "" })
        });
        const json = await res.json();
        if (json.success) {
            await loadMonthlyChecklist();
        } else if (window.showToast) {
            showToast(json.error || "Failed to update date", "error");
        }
    } catch (err) {
        if (window.showToast) showToast("Network error updating date", "error");
    }
}

async function clearChecklistDateField(itemId, fieldName) {
    await saveChecklistDateField(itemId, fieldName, "");
}

async function moveChecklistItemRelative(itemId, curYear, curMonth, delta) {
    let targetYear = curYear;
    let targetMonth = curMonth;
    if (curMonth === 0) {
        targetYear += delta;
        targetMonth = 0;
    } else {
        targetMonth = curMonth + delta;
        if (targetMonth > 12) {
            targetMonth = 1;
            targetYear += 1;
        } else if (targetMonth < 1) {
            targetMonth = 12;
            targetYear -= 1;
        }
    }
    const { minY, maxY } = getChecklistYearBounds();
    if (targetYear < minY || targetYear > maxY) {
        if (window.showToast) showToast("Target year is outside configured bounds", "error");
        return;
    }
    await moveChecklistItemTo(itemId, targetYear, targetMonth);
}

async function moveChecklistItemTo(itemId, targetYear, targetMonth) {
    try {
        const res = await fetch(`/api/checklist/${itemId}/move`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ year: targetYear, month: targetMonth })
        });
        const json = await res.json();
        if (json.success) {
            const destLabel = targetMonth === 0 ? `${targetYear}` : `${CHECKLIST_MONTH_NAMES[targetMonth - 1]} ${targetYear}`;
            if (window.showToast) showToast(`Moved to ${destLabel}`, "success");
            await loadMonthlyChecklist();
        } else if (window.showToast) {
            showToast(json.error || "Failed to move task", "error");
        }
    } catch (err) {
        if (window.showToast) showToast("Network error moving task", "error");
    }
}

function closeChecklistRowMenus() {
    document.querySelectorAll(".checklist-row-menu:not(.hidden)").forEach(menu => {
        menu.classList.add("hidden");
    });
}

function toggleChecklistRowMenu(event, itemId) {
    if (event) event.stopPropagation();
    const target = document.getElementById(`checklist-row-menu-${itemId}`);
    if (!target) return;
    const isHidden = target.classList.contains("hidden");
    closeChecklistRowMenus();
    if (isHidden) {
        target.classList.remove("hidden");
    }
}

if (!window._checklistRowMenuDocListenerAdded) {
    document.addEventListener("click", () => closeChecklistRowMenus());
    window._checklistRowMenuDocListenerAdded = true;
}

async function deleteChecklistItem(itemId) {
    try {
        const res = await fetch(`/api/checklist/${itemId}`, { method: "DELETE" });
        const json = await res.json();
        if (json.success) {
            await loadMonthlyChecklist();
        } else if (window.showToast) {
            showToast(json.error || "Failed to delete task", "error");
        }
    } catch (err) {
        if (window.showToast) showToast("Network error deleting task", "error");
    }
}

// Add Modal
function openChecklistAddModal() {
    const modal = document.getElementById("checklist-add-modal");
    const titleInp = document.getElementById("checklist-add-title");
    const monthGroup = document.getElementById("checklist-add-month-group");
    const yearGroup = document.getElementById("checklist-add-year-group");
    const monthSel = document.getElementById("checklist-add-month");
    const yearSel = document.getElementById("checklist-add-year");
    const deadlineInp = document.getElementById("checklist-add-deadline");
    if (!modal) return;

    const isYearly = checklistState.mode === "yearly";
    if (monthGroup) monthGroup.classList.toggle("hidden", isYearly);
    if (yearGroup) yearGroup.classList.toggle("col-span-2", isYearly);

    if (titleInp) titleInp.value = "";
    if (deadlineInp) deadlineInp.value = "";
    updateChecklistAddDeadlineBtn();
    if (monthSel) {
        monthSel.value = String(checklistState.month);
        if (typeof syncCustomSelectUI === "function") syncCustomSelectUI("checklist-add-month");
    }
    if (yearSel) {
        yearSel.value = String(checklistState.year);
        if (typeof syncCustomSelectUI === "function") syncCustomSelectUI("checklist-add-year");
    }
    modal.classList.remove("hidden");
    if (titleInp) setTimeout(() => titleInp.focus(), 50);
}

function updateChecklistAddDeadlineBtn() {
    const deadlineInp = document.getElementById("checklist-add-deadline");
    const labelEl = document.getElementById("checklist-add-deadline-label");
    const clearBtn = document.getElementById("checklist-add-deadline-clear");
    const val = deadlineInp ? deadlineInp.value : "";
    if (labelEl) {
        if (val) {
            labelEl.textContent = window.formatDateShort ? window.formatDateShort(val) : val;
            labelEl.classList.remove("text-slate-400");
            labelEl.classList.add("text-white");
        } else {
            labelEl.textContent = "Select date (optional)";
            labelEl.classList.add("text-slate-400");
            labelEl.classList.remove("text-white");
        }
    }
    if (clearBtn) clearBtn.classList.toggle("hidden", !val);
}

function openChecklistAddDeadlinePicker(anchorEl, event) {
    if (event) event.stopPropagation();
    const deadlineInp = document.getElementById("checklist-add-deadline");
    if (!deadlineInp || typeof window.openCustomDatePicker !== "function") return;
    window.openCustomDatePicker({
        anchorEl,
        value: deadlineInp.value || "",
        onSelect: (newVal) => {
            deadlineInp.value = newVal || "";
            updateChecklistAddDeadlineBtn();
        },
        onClear: () => {
            deadlineInp.value = "";
            updateChecklistAddDeadlineBtn();
        }
    });
}

function clearChecklistAddDeadline() {
    const deadlineInp = document.getElementById("checklist-add-deadline");
    if (deadlineInp) deadlineInp.value = "";
    updateChecklistAddDeadlineBtn();
}

function closeChecklistAddModal() {
    if (typeof window.closeCustomDatePicker === "function") window.closeCustomDatePicker();
    const modal = document.getElementById("checklist-add-modal");
    if (modal) modal.classList.add("hidden");
}

async function submitChecklistAddModal(e) {
    if (e) e.preventDefault();
    const titleInp = document.getElementById("checklist-add-title");
    const monthSel = document.getElementById("checklist-add-month");
    const yearSel = document.getElementById("checklist-add-year");
    const deadlineInp = document.getElementById("checklist-add-deadline");
    const title = titleInp ? titleInp.value.trim() : "";
    const isYearly = checklistState.mode === "yearly";
    const month = isYearly ? 0 : (monthSel ? parseInt(monthSel.value, 10) : checklistState.month);
    const year = yearSel ? parseInt(yearSel.value, 10) : checklistState.year;
    const deadline = deadlineInp ? deadlineInp.value : "";
    if (!title) return;

    try {
        const res = await fetch("/api/checklist", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ year, month, title, deadline: deadline || null })
        });
        const json = await res.json();
        if (json.success) {
            closeChecklistAddModal();
            checklistState.year = year;
            if (!isYearly) {
                checklistState.month = month;
            }
            await loadMonthlyChecklist();
        } else if (window.showToast) {
            showToast(json.error || "Failed to add task", "error");
        }
    } catch (err) {
        if (window.showToast) showToast("Network error adding task", "error");
    }
}

// Move Modal
function openChecklistMoveModal(itemId, curYear, curMonth) {
    const modal = document.getElementById("checklist-move-modal");
    const idInp = document.getElementById("checklist-move-item-id");
    const monthGroup = document.getElementById("checklist-move-month-group");
    const yearGroup = document.getElementById("checklist-move-year-group");
    const monthSel = document.getElementById("checklist-move-month");
    const yearSel = document.getElementById("checklist-move-year");
    if (!modal) return;

    const isYearly = curMonth === 0;
    modal.dataset.isYearly = isYearly ? "1" : "0";
    if (monthGroup) monthGroup.classList.toggle("hidden", isYearly);
    if (yearGroup) yearGroup.classList.toggle("col-span-2", isYearly);

    if (idInp) idInp.value = String(itemId);
    if (monthSel && !isYearly) {
        monthSel.value = String(curMonth);
        if (typeof syncCustomSelectUI === "function") syncCustomSelectUI("checklist-move-month");
    }
    if (yearSel) {
        yearSel.value = String(curYear);
        if (typeof syncCustomSelectUI === "function") syncCustomSelectUI("checklist-move-year");
    }
    modal.classList.remove("hidden");
}

function closeChecklistMoveModal() {
    const modal = document.getElementById("checklist-move-modal");
    if (modal) modal.classList.add("hidden");
}

async function submitChecklistMoveModal(e) {
    if (e) e.preventDefault();
    const modal = document.getElementById("checklist-move-modal");
    const idInp = document.getElementById("checklist-move-item-id");
    const monthSel = document.getElementById("checklist-move-month");
    const yearSel = document.getElementById("checklist-move-year");
    const itemId = idInp ? parseInt(idInp.value, 10) : null;
    const isYearly = modal && modal.dataset.isYearly === "1";
    const month = isYearly ? 0 : (monthSel ? parseInt(monthSel.value, 10) : null);
    const year = yearSel ? parseInt(yearSel.value, 10) : null;
    if (!itemId || month === null || isNaN(month) || !year) return;

    closeChecklistMoveModal();
    await moveChecklistItemTo(itemId, year, month);
}

window.loadMonthlyChecklist = loadMonthlyChecklist;
window.onChecklistModeChange = onChecklistModeChange;
window.changeChecklistPeriod = changeChecklistPeriod;
window.jumpToCurrentChecklistPeriod = jumpToCurrentChecklistPeriod;
window.onChecklistDateSelectChange = onChecklistDateSelectChange;
window.updateChecklistNavButtons = updateChecklistNavButtons;
window.onChecklistItemInput = onChecklistItemInput;
window.flushChecklistItemTitle = flushChecklistItemTitle;
window.onChecklistItemKeydown = onChecklistItemKeydown;
window.onChecklistDraftInput = onChecklistDraftInput;
window.onChecklistDraftKeydown = onChecklistDraftKeydown;
window.onChecklistDraftBlur = onChecklistDraftBlur;
window.onChecklistBottomInput = onChecklistBottomInput;
window.onChecklistBottomKeydown = onChecklistBottomKeydown;
window.insertDraftBelowItem = insertDraftBelowItem;
window.toggleChecklistItem = toggleChecklistItem;
window.openChecklistDateEditor = openChecklistDateEditor;
window.closeChecklistDateEditor = closeChecklistDateEditor;
window.onChecklistDateInputBlur = onChecklistDateInputBlur;
window.moveAllUncompletedToNextMonth = moveAllUncompletedToNextMonth;
window.saveChecklistDateField = saveChecklistDateField;
window.clearChecklistDateField = clearChecklistDateField;
window.moveChecklistItemRelative = moveChecklistItemRelative;
window.toggleChecklistRowMenu = toggleChecklistRowMenu;
window.closeChecklistRowMenus = closeChecklistRowMenus;
window.openChecklistAddModal = openChecklistAddModal;
window.openChecklistAddDeadlinePicker = openChecklistAddDeadlinePicker;
window.clearChecklistAddDeadline = clearChecklistAddDeadline;
window.closeChecklistAddModal = closeChecklistAddModal;
window.submitChecklistAddModal = submitChecklistAddModal;
window.openChecklistMoveModal = openChecklistMoveModal;
window.closeChecklistMoveModal = closeChecklistMoveModal;
window.submitChecklistMoveModal = submitChecklistMoveModal;
