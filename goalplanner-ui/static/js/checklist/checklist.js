// Monthly Checklist (Microsoft Loop-style Notepad Lists)

const checklistState = {
    mode: (() => {
        try {
            return localStorage.getItem("goalplanner_checklist_mode") === "yearly" ? "yearly" : "monthly";
        } catch (e) {
            return "monthly";
        }
    })(),
    year: (() => {
        try {
            const y = parseInt(localStorage.getItem("goalplanner_checklist_year"), 10);
            if (!Number.isNaN(y) && y > 0) return y;
        } catch (e) {}
        return new Date().getFullYear();
    })(),
    month: (() => {
        try {
            const m = parseInt(localStorage.getItem("goalplanner_checklist_month"), 10);
            if (!Number.isNaN(m) && m >= 1 && m <= 12) return m;
        } catch (e) {}
        return new Date().getMonth() + 1;
    })(),
    items: [],
    // Active blank notepad line inserted via Enter (or Tab before typing)
    draft: null, // { year, month, parent_id, after_id, title }
    editingDateItemId: null,
    pendingFocus: null, // { type: "item"|"draft"|"bottom", id?, year?, month?, cursor? }
    bulkDeleteMode: false,
    selectedIds: new Set(),
    collapsedParentIds: (() => {
        try {
            const raw = JSON.parse(localStorage.getItem("goalplanner_checklist_collapsed") || "[]");
            if (Array.isArray(raw)) return new Set(raw.map(Number).filter(n => !Number.isNaN(n)));
        } catch (e) {}
        return new Set();
    })()
};
window.checklistState = checklistState;

function saveChecklistCollapsedState() {
    try {
        localStorage.setItem("goalplanner_checklist_collapsed", JSON.stringify([...checklistState.collapsedParentIds]));
    } catch (e) {}
}

function toggleChecklistParentCollapse(parentId, event) {
    if (event) {
        event.preventDefault();
        event.stopPropagation();
    }
    const id = Number(parentId);
    if (checklistState.collapsedParentIds.has(id)) {
        checklistState.collapsedParentIds.delete(id);
    } else {
        checklistState.collapsedParentIds.add(id);
    }
    saveChecklistCollapsedState();
    renderMonthlyChecklist();
    if (window.lucide) lucide.createIcons();
}
window.toggleChecklistParentCollapse = toggleChecklistParentCollapse;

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
    const isYearly = checklistState.mode === "yearly";
    const targetMonth = isYearly ? 0 : checklistState.month;
    const periodItems = checklistState.items.filter(
        it => it.year === checklistState.year && it.month === targetMonth
    );
    const hasAnyTasks = periodItems.length > 0;

    const editBtn = document.getElementById("checklist-edit-btn");
    const sortBtn = document.getElementById("checklist-sort-btn");
    const mobileEditFab = document.getElementById("checklist-mobile-edit-fab");
    const mobileAddFab = document.getElementById("checklist-mobile-fab");

    if (editBtn) editBtn.disabled = !hasAnyTasks;
    if (sortBtn) sortBtn.disabled = periodItems.length < 2;
    if (mobileEditFab) {
        mobileEditFab.disabled = !hasAnyTasks;
        mobileEditFab.classList.toggle("hidden", checklistState.bulkDeleteMode);
    }
    if (mobileAddFab) {
        mobileAddFab.classList.toggle("hidden", checklistState.bulkDeleteMode);
    }
}

function openChecklistEditMenuModal() {
    const modal = document.getElementById("checklist-edit-menu-modal");
    if (!modal) return;
    const { maxY } = getChecklistYearBounds();
    const isYearly = checklistState.mode === "yearly";
    const targetMonth = isYearly ? 0 : checklistState.month;
    const periodItems = checklistState.items.filter(
        it => it.year === checklistState.year && it.month === targetMonth
    );
    const hasUncompleted = periodItems.some(it => !it.is_completed);
    const nextYear = checklistState.month >= 12 ? checklistState.year + 1 : checklistState.year;

    const moveOpt = document.getElementById("checklist-edit-opt-move");
    const bulkDelOpt = document.getElementById("checklist-edit-opt-bulk-delete");
    if (moveOpt) moveOpt.disabled = isYearly || !hasUncompleted || nextYear > maxY;
    if (bulkDelOpt) bulkDelOpt.disabled = periodItems.length === 0;

    modal.classList.remove("hidden");
    if (window.lucide) lucide.createIcons();
}

function closeChecklistEditMenuModal() {
    const modal = document.getElementById("checklist-edit-menu-modal");
    if (modal) modal.classList.add("hidden");
}

function enterChecklistBulkDeleteMode() {
    checklistState.bulkDeleteMode = true;
    checklistState.selectedIds = new Set();
    checklistState.draft = null;
    renderMonthlyChecklist();
}

function exitChecklistBulkDeleteMode() {
    checklistState.bulkDeleteMode = false;
    checklistState.selectedIds = new Set();
    renderMonthlyChecklist();
}

function toggleChecklistBulkSelect(itemId) {
    if (!checklistState.bulkDeleteMode) return;
    if (checklistState.selectedIds.has(itemId)) {
        checklistState.selectedIds.delete(itemId);
    } else {
        checklistState.selectedIds.add(itemId);
    }
    renderMonthlyChecklist();
}

function toggleChecklistBulkSelectAll() {
    if (!checklistState.bulkDeleteMode) return;
    const targetMonth = checklistState.mode === "yearly" ? 0 : checklistState.month;
    const periodItems = checklistState.items.filter(
        it => it.year === checklistState.year && it.month === targetMonth
    );
    const allSelected = periodItems.length > 0 && periodItems.every(it => checklistState.selectedIds.has(it.id));
    if (allSelected) {
        checklistState.selectedIds.clear();
    } else {
        periodItems.forEach(it => checklistState.selectedIds.add(it.id));
    }
    renderMonthlyChecklist();
}

function confirmChecklistBulkDelete() {
    const selected = Array.from(checklistState.selectedIds);
    if (selected.length === 0) return;

    const snapshot = checklistState.items.slice();
    const toRemove = new Set();
    selected.forEach(id => {
        toRemove.add(id);
        getChecklistDescendantIds(id, checklistState.items).forEach(d => toRemove.add(d));
    });

    toRemove.forEach(id => checklistDirtyItems.delete(id));
    checklistState.items = checklistState.items.filter(it => !toRemove.has(it.id));
    checklistState.bulkDeleteMode = false;
    checklistState.selectedIds = new Set();
    renderMonthlyChecklist();

    const realIds = selected.filter(id => id > 0);
    if (realIds.length === 0) return;

    (async () => {
        try {
            const res = await fetch("/api/checklist/bulk-delete", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ item_ids: realIds })
            });
            const json = await res.json();
            if (json.success) {
                if (window.showToast) {
                    const cnt = toRemove.size;
                    showToast(`Deleted ${cnt} task${cnt === 1 ? "" : "s"}`, "success");
                }
            } else {
                checklistState.items = snapshot;
                renderMonthlyChecklist();
                if (window.showToast) showToast(json.error || "Failed to delete tasks", "error");
            }
        } catch (err) {
            checklistState.items = snapshot;
            renderMonthlyChecklist();
            if (window.showToast) showToast("Network error deleting tasks", "error");
        }
    })();
}

function onChecklistModeChange(mode) {
    checklistState.mode = mode === "yearly" ? "yearly" : "monthly";
    checklistState.bulkDeleteMode = false;
    checklistState.selectedIds = new Set();
    try {
        localStorage.setItem("goalplanner_checklist_mode", checklistState.mode);
    } catch (e) {}
    checklistState.draft = null;
    syncChecklistModeToggleUI();
    updateChecklistNavButtons();
    loadMonthlyChecklist();
}

function saveChecklistPeriodToStorage() {
    try {
        localStorage.setItem("goalplanner_checklist_year", String(checklistState.year));
        localStorage.setItem("goalplanner_checklist_month", String(checklistState.month));
    } catch (e) {}
}

function changeChecklistPeriod(delta) {
    const { minY, maxY } = getChecklistYearBounds();
    checklistState.draft = null;
    checklistState.bulkDeleteMode = false;
    checklistState.selectedIds = new Set();
    if (checklistState.mode === "yearly") {
        checklistState.year = Math.min(maxY, Math.max(minY, checklistState.year + delta));
        saveChecklistPeriodToStorage();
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
    saveChecklistPeriodToStorage();
    syncChecklistDateSelects();
    loadMonthlyChecklist();
}

function jumpToCurrentChecklistPeriod() {
    const now = new Date();
    checklistState.draft = null;
    checklistState.bulkDeleteMode = false;
    checklistState.selectedIds = new Set();
    checklistState.year = now.getFullYear();
    checklistState.month = now.getMonth() + 1;
    saveChecklistPeriodToStorage();
    syncChecklistDateSelects();
    loadMonthlyChecklist();
}

function onChecklistDateSelectChange() {
    checklistState.draft = null;
    checklistState.bulkDeleteMode = false;
    checklistState.selectedIds = new Set();
    const monthSelect = document.getElementById("checklist-month-select");
    const yearSelect = document.getElementById("checklist-year-select");
    if (monthSelect) checklistState.month = parseInt(monthSelect.value, 10) || checklistState.month;
    if (yearSelect) checklistState.year = parseInt(yearSelect.value, 10) || checklistState.year;
    saveChecklistPeriodToStorage();
    updateChecklistNavButtons();
    loadMonthlyChecklist();
}

async function loadMonthlyChecklist() {
    const { minY, maxY } = getChecklistYearBounds();
    if (checklistState.year < minY) checklistState.year = minY;
    if (checklistState.year > maxY) checklistState.year = maxY;
    saveChecklistPeriodToStorage();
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
        <button type="button" onclick="openChecklistDateEditor(${item.id}, this, event)" class="checklist-date-empty-btn inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-dashed border-slate-700/80 hover:border-slate-500 text-[11px] text-slate-500 hover:text-slate-300 transition-colors flex-shrink-0" title="${isCompleted ? "Add completion date" : "Add due date"}">
            <i data-lucide="calendar-plus" class="w-3 h-3"></i>
            <span>${isCompleted ? "Completed on" : "Due"}</span>
        </button>
    `;
}

function getChecklistIndentClass(depth) {
    if (depth >= 2) return "ml-10 sm:ml-16";
    if (depth === 1) return "ml-5 sm:ml-8";
    return "";
}

function getChecklistItemDepth(item, itemsList = checklistState.items) {
    if (!item || !item.parent_id) return 0;
    const byId = new Map(itemsList.map(it => [it.id, it]));
    let depth = 0;
    let curr = item;
    for (let i = 0; i < 5; i++) {
        if (!curr || !curr.parent_id) break;
        depth += 1;
        curr = byId.get(curr.parent_id);
    }
    return Math.min(depth, 2);
}

function getChecklistSubtreeDepth(itemId, itemsList = checklistState.items) {
    const children = itemsList.filter(it => it.parent_id === itemId);
    if (children.length === 0) return 0;
    let maxChild = 0;
    for (const c of children) {
        const d = getChecklistSubtreeDepth(c.id, itemsList);
        if (d > maxChild) maxChild = d;
    }
    return 1 + maxChild;
}

function getChecklistDescendantIds(itemId, itemsList = checklistState.items) {
    const descendants = new Set();
    let frontier = [itemId];
    for (let i = 0; i < 5 && frontier.length > 0; i++) {
        const next = [];
        for (const it of itemsList) {
            if (frontier.includes(it.parent_id) && !descendants.has(it.id)) {
                descendants.add(it.id);
                next.push(it.id);
            }
        }
        frontier = next;
    }
    return descendants;
}

function renderChecklistItemRow(item, depth = 0) {
    const isSubtask = depth > 0;
    const done = Boolean(item.is_completed);
    const safeTitle = escapeChecklistHtml(capitalizeChecklistFirst(item.title));
    const isBulk = Boolean(checklistState.bulkDeleteMode);
    const isSelected = isBulk && checklistState.selectedIds.has(item.id);

    if (isBulk) {
        const selectBoxHtml = isSelected
            ? `<span class="w-5 h-5 rounded-md bg-red-500 border-2 border-red-500 text-white flex items-center justify-center flex-shrink-0 shadow-sm">
                    <i data-lucide="check" class="w-3 h-3 stroke-[3]"></i>
               </span>`
            : `<span class="w-5 h-5 rounded-md border-2 border-slate-500 flex items-center justify-center flex-shrink-0 transition-colors"></span>`;

        const bulkLabel = item.grid_task_title
            ? (safeTitle ? `${escapeChecklistHtml(item.grid_task_title)} — ${safeTitle}` : escapeChecklistHtml(item.grid_task_title))
            : safeTitle;
        return `
            <div onclick="toggleChecklistBulkSelect(${item.id})" class="checklist-row group flex items-center gap-2.5 sm:gap-3 px-2.5 py-2 rounded-xl cursor-pointer select-none transition-colors ${isSelected ? "bg-red-500/10 border border-red-500/30" : "hover:bg-slate-800/40 border border-transparent"} ${getChecklistIndentClass(depth)}">
                ${selectBoxHtml}
                <span class="flex-1 min-w-0 truncate text-sm font-medium ${done ? "line-through text-slate-400" : "text-slate-100"}">${bulkLabel}</span>
            </div>
        `;
    }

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
    const nextLabel = isYearlyItem ? "Move to next year" : "Move to next month";
    const moveToLabel = isYearlyItem ? "Move to year" : "Move to month/year";
    const deleteLabel = isSubtask ? "Delete subtask" : "Delete";

    const actionsHtml = `
        <div class="hidden sm:flex items-center gap-0.5 flex-shrink-0">
            <button type="button" onclick="moveChecklistItemRelative(${item.id}, ${item.year}, ${item.month}, 1)" class="checklist-row-action p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800/80 transition-colors" title="${nextLabel}">
                <i data-lucide="arrow-right" class="w-3.5 h-3.5"></i>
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
                ${depth < 2 ? `<button type="button" onclick="closeChecklistRowMenus(); addChecklistSubtask(${item.id})" class="w-full px-3 py-2 text-left text-xs font-medium text-emerald-400 hover:bg-slate-800 flex items-center gap-2 transition-colors">
                    <i data-lucide="corner-down-right" class="w-3.5 h-3.5 text-emerald-400"></i>
                    <span>Add Subtask</span>
                </button>` : ""}
                ${(depth < 2 && findIndentTarget(item.year, item.month, item.id, null, depth) && (depth + 1 + getChecklistSubtreeDepth(item.id) <= 2)) ? `<button type="button" onclick="closeChecklistRowMenus(); indentChecklistItem(${item.id})" class="w-full px-3 py-2 text-left text-xs font-medium text-slate-200 hover:bg-slate-800 flex items-center gap-2 transition-colors">
                    <i data-lucide="indent-increase" class="w-3.5 h-3.5 text-slate-400"></i>
                    <span>Make Subtask</span>
                </button>` : ""}
                ${depth > 0 ? `<button type="button" onclick="closeChecklistRowMenus(); outdentChecklistItem(${item.id})" class="w-full px-3 py-2 text-left text-xs font-medium text-slate-200 hover:bg-slate-800 flex items-center gap-2 transition-colors">
                    <i data-lucide="indent-decrease" class="w-3.5 h-3.5 text-slate-400"></i>
                    <span>Make Parent</span>
                </button>` : ""}
                <div class="my-1 border-t border-slate-800"></div>
                <button type="button" onclick="closeChecklistRowMenus(); moveChecklistItemRelative(${item.id}, ${item.year}, ${item.month}, 1)" class="w-full px-3 py-2 text-left text-xs font-medium text-slate-200 hover:bg-slate-800 flex items-center gap-2 transition-colors">
                    <i data-lucide="arrow-right" class="w-3.5 h-3.5 text-slate-400"></i>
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

    const linkedPillColorCls = done
        ? "bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/30 text-emerald-400"
        : "bg-blue-500/10 hover:bg-blue-500/20 border-blue-500/25 text-blue-400";
    const linkedPillHtml = (depth < 2 && item.grid_task_id && item.grid_task_title)
        ? `<button type="button" onclick="openInlineGridTaskDropdown(this, 'item', ${item.year}, ${item.month}, event, ${item.id})" class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-semibold flex-shrink-0 max-w-[140px] sm:max-w-[160px] transition-colors ${linkedPillColorCls}" title="Linked to Daily Grid: ${escapeChecklistHtml(item.grid_task_title)} (click to change)">
                <i data-lucide="link-2" class="w-3 h-3 flex-shrink-0"></i>
                <span class="truncate">${escapeChecklistHtml(item.grid_task_title)}</span>
                <i data-lucide="chevron-down" class="w-3 h-3 opacity-75 flex-shrink-0"></i>
           </button>`
        : "";

    const linkToGridBtnHtml = (depth < 2 && !(item.grid_task_id && item.grid_task_title))
        ? `<button type="button" onclick="openInlineGridTaskDropdown(this, 'item', ${item.year}, ${item.month}, event, ${item.id})" class="checklist-date-empty-btn inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-dashed border-slate-700/80 hover:border-slate-500 text-[11px] text-slate-500 hover:text-slate-300 transition-colors flex-shrink-0" title="Link to Daily Grid">
                <i data-lucide="link-2" class="w-3 h-3"></i>
                <span class="hidden sm:inline">Link to Grid</span>
           </button>`
        : "";

    const hasChildren = depth < 2 && checklistState.items.some(it => Number(it.parent_id) === Number(item.id));
    const isCollapsed = hasChildren && checklistState.collapsedParentIds.has(Number(item.id));
    const leadHandleHtml = hasChildren
        ? `<span role="button" tabindex="0" onclick="toggleChecklistParentCollapse(${item.id}, event)" onkeydown="if(event.key==='Enter'||event.key===' '){toggleChecklistParentCollapse(${item.id}, event);}" class="checklist-drag-handle group/handle w-4 h-4 -ml-1 flex items-center justify-center rounded text-slate-400 hover:text-white hover:bg-white/[0.08] cursor-grab active:cursor-grabbing flex-shrink-0 select-none transition-colors" title="${isCollapsed ? 'Click to expand · Drag to reorder' : 'Click to collapse · Drag to reorder'}" aria-label="${isCollapsed ? 'Expand subtasks' : 'Collapse subtasks'}">${isCollapsed ? `<i data-lucide="chevron-right" class="w-3.5 h-3.5"></i>` : `<i data-lucide="grip-vertical" class="w-3.5 h-3.5 opacity-70 group-hover/handle:hidden"></i><i data-lucide="chevron-down" class="w-3.5 h-3.5 hidden group-hover/handle:block"></i>`}</span>`
        : `<span class="checklist-drag-handle w-4 h-4 -ml-1 flex items-center justify-center text-slate-400 opacity-55 hover:opacity-100 cursor-grab active:cursor-grabbing flex-shrink-0 select-none transition-opacity" title="Drag to reorder"><i data-lucide="grip-vertical" class="w-3.5 h-3.5"></i></span>`;

    return `
        <div class="checklist-row group flex items-center gap-2 sm:gap-3 px-1.5 sm:px-2.5 py-1 sm:py-1.5 rounded-xl hover:bg-slate-800/40 transition-colors ${getChecklistIndentClass(depth)}"
             draggable="true"
             data-checklist-id="${item.id}"
             data-parent-id="${item.parent_id || ""}"
             data-year="${item.year}"
             data-month="${item.month}"
             ondragstart="onChecklistDragStart(event)"
             ondragover="onChecklistDragOver(event)"
             ondragleave="onChecklistDragLeave(event)"
             ondrop="onChecklistDrop(event)"
             ondragend="onChecklistDragEnd(event)">
            ${leadHandleHtml}
            ${checkBtnHtml}
            ${linkedPillHtml}
            ${titleInputHtml}
            ${linkToGridBtnHtml}
            ${renderChecklistDateSlot(item)}
            ${actionsHtml}
        </div>
    `;
}

// ----------------- Checklist Drag & Drop Reordering (Same-Parent Only) ----------------- //
let draggedChecklistId = null;
let draggedChecklistParentId = null;
let draggedChecklistYear = null;
let draggedChecklistMonth = null;

function _normChecklistParentId(val) {
    if (val === null || val === undefined || val === "") return null;
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? n : null;
}

function clearChecklistDragClasses() {
    document.querySelectorAll(".checklist-row.dragging-row, .checklist-row.drag-over-top, .checklist-row.drag-over-bottom").forEach(el => {
        el.classList.remove("dragging-row", "drag-over-top", "drag-over-bottom");
    });
}

function onChecklistDragStart(e) {
    if (e.target.tagName === "INPUT" || e.target.closest("button") || e.target.closest("a")) {
        e.preventDefault();
        return false;
    }
    const row = e.currentTarget;
    draggedChecklistId = Number(row.dataset.checklistId);
    if (!Number.isFinite(draggedChecklistId)) return false;
    draggedChecklistParentId = _normChecklistParentId(row.dataset.parentId);
    draggedChecklistYear = Number(row.dataset.year);
    draggedChecklistMonth = Number(row.dataset.month);
    row.classList.add("dragging-row");
    if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", String(draggedChecklistId));
    }
}

function onChecklistDragOver(e) {
    if (draggedChecklistId === null) return;
    const row = e.currentTarget;
    const targetId = Number(row.dataset.checklistId);
    const targetParentId = _normChecklistParentId(row.dataset.parentId);
    const targetYear = Number(row.dataset.year);
    const targetMonth = Number(row.dataset.month);

    const sameSiblingGroup =
        targetId !== draggedChecklistId &&
        targetParentId === draggedChecklistParentId &&
        targetYear === draggedChecklistYear &&
        targetMonth === draggedChecklistMonth;

    if (!sameSiblingGroup) {
        if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
        row.classList.remove("drag-over-top", "drag-over-bottom");
        return;
    }

    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
    const rect = row.getBoundingClientRect();
    const isAfter = e.clientY > rect.top + rect.height / 2;
    row.classList.toggle("drag-over-top", !isAfter);
    row.classList.toggle("drag-over-bottom", isAfter);
}

function onChecklistDragLeave(e) {
    const row = e.currentTarget;
    row.classList.remove("drag-over-top", "drag-over-bottom");
}

async function reorderChecklistSiblings(srcId, targetId, srcParentId, srcYear, srcMonth, insertAfter) {
    if (srcId === null || targetId === srcId) return;
    const siblings = sortChecklistItemsForDisplay(
        checklistState.items.filter(it =>
            Number(it.year) === srcYear &&
            Number(it.month) === srcMonth &&
            _normChecklistParentId(it.parent_id) === srcParentId
        )
    );

    const fromIdx = siblings.findIndex(it => Number(it.id) === srcId);
    const toIdx = siblings.findIndex(it => Number(it.id) === targetId);
    if (fromIdx === -1 || toIdx === -1) return;

    const [moved] = siblings.splice(fromIdx, 1);
    let insertIdx = siblings.findIndex(it => Number(it.id) === targetId);
    if (insertAfter) insertIdx += 1;
    siblings.splice(insertIdx, 0, moved);

    siblings.forEach((it, idx) => {
        it.sort_order = idx + 1;
    });

    renderMonthlyChecklist();
    if (window.lucide) lucide.createIcons();

    try {
        const realIds = [];
        for (const it of siblings) {
            const rid = await resolveChecklistItemId(it.id);
            if (rid > 0) realIds.push(rid);
        }
        if (realIds.length > 0) {
            await fetch("/api/checklist/reorder", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ item_ids: realIds })
            });
        }
    } catch (err) {
        if (typeof showToast === "function") showToast("Failed to save checklist order", "error");
    }
}

async function onChecklistDrop(e) {
    e.preventDefault();
    const row = e.currentTarget;
    const targetId = Number(row.dataset.checklistId);
    const targetParentId = _normChecklistParentId(row.dataset.parentId);
    const targetYear = Number(row.dataset.year);
    const targetMonth = Number(row.dataset.month);
    const rect = row.getBoundingClientRect();
    const insertAfter = e.clientY > rect.top + rect.height / 2;

    const srcId = draggedChecklistId;
    const srcParentId = draggedChecklistParentId;
    const srcYear = draggedChecklistYear;
    const srcMonth = draggedChecklistMonth;
    clearChecklistDragClasses();
    draggedChecklistId = null;

    if (
        srcId === null ||
        targetId === srcId ||
        targetParentId !== srcParentId ||
        targetYear !== srcYear ||
        targetMonth !== srcMonth
    ) {
        return;
    }

    await reorderChecklistSiblings(srcId, targetId, srcParentId, srcYear, srcMonth, insertAfter);
}

// Touch drag-and-drop support for mobile (same-parent only)
let _touchDragState = null;

if (!window._checklistTouchDragBound) {
    window._checklistTouchDragBound = true;

    document.addEventListener("touchstart", (e) => {
        const handle = e.target.closest(".checklist-drag-handle");
        if (!handle || e.touches.length !== 1) return;
        const row = handle.closest(".checklist-row");
        if (!row) return;
        const id = Number(row.dataset.checklistId);
        if (!Number.isFinite(id)) return;
        const t = e.touches[0];
        _touchDragState = {
            srcId: id,
            srcParentId: _normChecklistParentId(row.dataset.parentId),
            srcYear: Number(row.dataset.year),
            srcMonth: Number(row.dataset.month),
            srcRow: row,
            startX: t.clientX,
            startY: t.clientY,
            active: false,
            targetId: null,
            insertAfter: false
        };
    }, { passive: true });

    document.addEventListener("touchmove", (e) => {
        if (!_touchDragState || e.touches.length !== 1) return;
        const t = e.touches[0];
        const dy = Math.abs(t.clientY - _touchDragState.startY);
        const dx = Math.abs(t.clientX - _touchDragState.startX);
        if (!_touchDragState.active) {
            if (dy < 6 && dx < 6) return;
            _touchDragState.active = true;
            _touchDragState.srcRow.classList.add("dragging-row");
        }
        e.preventDefault();
        document.querySelectorAll(".checklist-row.drag-over-top, .checklist-row.drag-over-bottom").forEach(el => {
            el.classList.remove("drag-over-top", "drag-over-bottom");
        });
        const overEl = document.elementFromPoint(t.clientX, t.clientY);
        const targetRow = overEl ? overEl.closest(".checklist-row") : null;
        if (!targetRow) {
            _touchDragState.targetId = null;
            return;
        }
        const targetId = Number(targetRow.dataset.checklistId);
        const targetParentId = _normChecklistParentId(targetRow.dataset.parentId);
        const targetYear = Number(targetRow.dataset.year);
        const targetMonth = Number(targetRow.dataset.month);
        const valid =
            targetId !== _touchDragState.srcId &&
            targetParentId === _touchDragState.srcParentId &&
            targetYear === _touchDragState.srcYear &&
            targetMonth === _touchDragState.srcMonth;
        if (!valid) {
            _touchDragState.targetId = null;
            return;
        }
        const rect = targetRow.getBoundingClientRect();
        const isAfter = t.clientY > rect.top + rect.height / 2;
        targetRow.classList.toggle("drag-over-top", !isAfter);
        targetRow.classList.toggle("drag-over-bottom", isAfter);
        _touchDragState.targetId = targetId;
        _touchDragState.insertAfter = isAfter;
    }, { passive: false });

    const finishTouchDrag = () => {
        if (!_touchDragState) return;
        const st = _touchDragState;
        _touchDragState = null;
        clearChecklistDragClasses();
        if (!st.active) return;
        // Suppress synthetic click after drag so parent handle doesn't toggle collapse
        const suppressClick = (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
        };
        document.addEventListener("click", suppressClick, { capture: true, once: true });
        setTimeout(() => document.removeEventListener("click", suppressClick, { capture: true }), 80);
        if (st.targetId !== null) {
            reorderChecklistSiblings(st.srcId, st.targetId, st.srcParentId, st.srcYear, st.srcMonth, st.insertAfter);
        }
    };

    document.addEventListener("touchend", finishTouchDrag, { passive: true });
    document.addEventListener("touchcancel", finishTouchDrag, { passive: true });
}

function onChecklistDragEnd() {
    clearChecklistDragClasses();
    draggedChecklistId = null;
}

window.onChecklistDragStart = onChecklistDragStart;
window.onChecklistDragOver = onChecklistDragOver;
window.onChecklistDragLeave = onChecklistDragLeave;
window.onChecklistDrop = onChecklistDrop;
window.onChecklistDragEnd = onChecklistDragEnd;

function renderDraftRow(draft, depth = 0) {
    const safeVal = escapeChecklistHtml(draft.title || "");
    const hasText = Boolean((draft.title || "").trim());
    const showGridLink = depth < 2;
    return `
        <div class="checklist-row flex items-center gap-2 sm:gap-3 px-1.5 sm:px-2.5 py-1 sm:py-1.5 rounded-xl bg-slate-800/20 ${getChecklistIndentClass(depth)}">
            <span class="w-4 h-4 -ml-1 flex items-center justify-center text-slate-500 opacity-35 flex-shrink-0 select-none pointer-events-none" aria-hidden="true"><i data-lucide="grip-vertical" class="w-3.5 h-3.5"></i></span>
            <span class="checklist-circle-empty w-5 h-5 rounded-full border-2 border-slate-500 flex-shrink-0"></span>
            ${showGridLink ? `<div id="checklist-draft-grid-link-wrap" class="flex-shrink-0 ${hasText ? "hidden" : ""}">
                <button type="button" onmousedown="event.preventDefault()" onclick="openInlineGridTaskDropdown(this, 'draft', ${draft.year}, ${draft.month}, event)" class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700/70 text-[11px] font-medium text-slate-300 hover:text-white transition-colors" title="Select task from Daily Grid">
                    <i data-lucide="link-2" class="w-3 h-3 text-blue-400"></i>
                    <span class="hidden sm:inline">Daily Grid</span>
                    <i data-lucide="chevron-down" class="w-3 h-3 text-slate-400"></i>
                </button>
            </div>` : ""}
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
        if ((a.sort_order || 0) !== (b.sort_order || 0)) return (a.sort_order || 0) - (b.sort_order || 0);
        return (a.id || 0) - (b.id || 0);
    });
}

function compareChecklistItemsByStatusAndDates(a, b) {
    const ac = a.is_completed ? 1 : 0;
    const bc = b.is_completed ? 1 : 0;
    if (ac !== bc) return ac - bc;

    if (!ac) {
        // Incomplete: items with due date first (ASC), then items without due date in the middle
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
}

function sortCurrentChecklistItems() {
    const targetMonth = checklistState.mode === "yearly" ? 0 : checklistState.month;
    const periodItems = checklistState.items.filter(
        it => it.year === checklistState.year && it.month === targetMonth
    );
    if (periodItems.length < 2) return;

    const parents = [...periodItems.filter(it => !it.parent_id)].sort(compareChecklistItemsByStatusAndDates);
    const childrenByParent = {};
    periodItems.filter(it => it.parent_id).forEach(sub => {
        childrenByParent[sub.parent_id] = childrenByParent[sub.parent_id] || [];
        childrenByParent[sub.parent_id].push(sub);
    });
    Object.keys(childrenByParent).forEach(pid => {
        childrenByParent[pid].sort(compareChecklistItemsByStatusAndDates);
    });

    const orderedIds = [];
    function collectSorted(node, depth) {
        orderedIds.push(node.id);
        if (depth < 2) {
            (childrenByParent[node.id] || []).forEach(kid => collectSorted(kid, depth + 1));
        }
    }
    parents.forEach(p => collectSorted(p, 0));

    orderedIds.forEach((id, idx) => {
        const it = checklistState.items.find(x => x.id === id);
        if (it) it.sort_order = idx + 1;
    });
    renderMonthlyChecklist();

    const realIds = orderedIds.filter(id => id > 0);
    if (realIds.length > 0) {
        fetch("/api/checklist/reorder", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ item_ids: realIds })
        }).catch(() => {});
    }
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
    const draftParent = draft && draft.parent_id
        ? itemsForMonth.find(it => it.id === draft.parent_id)
        : null;
    const draftDepth = draftParent ? Math.min(2, getChecklistItemDepth(draftParent, itemsForMonth) + 1) : 0;
    let draftRendered = false;

    let rowsHtml = "";
    function renderTreeNode(node, depth) {
        rowsHtml += renderChecklistItemRow(node, depth);
        if (draft && !draftRendered && draft.after_id === node.id) {
            rowsHtml += renderDraftRow(draft, draftDepth);
            draftRendered = true;
        }
        const isNodeCollapsed = checklistState.collapsedParentIds.has(Number(node.id));
        const hasDraftInside = draft && !draftRendered && Number(draft.parent_id) === Number(node.id);
        if (depth < 2 && (!isNodeCollapsed || hasDraftInside)) {
            const kids = childrenByParent[node.id] || [];
            kids.forEach(kid => renderTreeNode(kid, depth + 1));
        }
        if (draft && !draftRendered && draft.parent_id === node.id && !draft.after_id) {
            rowsHtml += renderDraftRow(draft, draftDepth);
            draftRendered = true;
        }
    }

    parents.forEach(parent => renderTreeNode(parent, 0));

    if (draft && !draftRendered) {
        rowsHtml += renderDraftRow(draft, draftDepth);
    }

    if (parents.length === 0 && !draft) {
        rowsHtml = "";
    }

    const isBulk = Boolean(checklistState.bulkDeleteMode);
    const selectedCount = isBulk ? checklistState.selectedIds.size : 0;
    const allSelected = isBulk && itemsForMonth.length > 0 && itemsForMonth.every(it => checklistState.selectedIds.has(it.id));

    const headerHtml = isBulk ? `
        <div class="flex flex-wrap items-center justify-between gap-2 pb-3 mb-2 border-b border-slate-800">
            <div class="flex items-center gap-2">
                <span class="text-xs sm:text-sm font-semibold text-white">Select tasks to delete</span>
                <span class="px-2 py-0.5 rounded-lg bg-slate-800 border border-slate-700 text-[11px] font-bold text-slate-300">${selectedCount} selected</span>
            </div>
            <div class="flex items-center gap-1.5 sm:gap-2">
                <button type="button" onclick="toggleChecklistBulkSelectAll()" class="h-8 px-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700/70 text-xs font-medium text-slate-200 transition-all">
                    ${allSelected ? "Deselect All" : "Select All"}
                </button>
                <button type="button" onclick="exitChecklistBulkDeleteMode()" class="h-8 px-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700/70 text-xs font-medium text-slate-300 transition-all">
                    Cancel
                </button>
                <button type="button" onclick="confirmChecklistBulkDelete()" ${selectedCount === 0 ? "disabled" : ""} class="h-8 px-3 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold flex items-center gap-1.5 shadow-md shadow-red-600/20 transition-all active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed">
                    <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                    <span>Delete (${selectedCount})</span>
                </button>
            </div>
        </div>
    ` : "";

    return `
        <div class="checklist-month-card bg-slate-900 border border-slate-800 rounded-2xl p-2 sm:p-5 shadow-xl space-y-2">
            ${headerHtml}
            <div class="space-y-0.5">
                ${rowsHtml}
                ${!draft && !isBulk ? `
                <!-- Notepad Bottom Blank Line: circle appears on focus / Enter -->
                <div class="checklist-row checklist-bottom-row flex items-center gap-2 sm:gap-3 px-1.5 sm:px-2.5 py-1 sm:py-1.5 rounded-xl">
                    <span class="w-4 h-4 -ml-1 flex items-center justify-center text-slate-500 opacity-0 flex-shrink-0 select-none pointer-events-none" aria-hidden="true"><i data-lucide="grip-vertical" class="w-3.5 h-3.5"></i></span>
                    <span class="checklist-bottom-circle checklist-circle-empty w-5 h-5 rounded-full border-2 border-slate-500 flex-shrink-0 opacity-0 transition-opacity"></span>
                    <input type="text"
                        id="checklist-bottom-input-${year}-${month}"
                        placeholder="Click here to add new task"
                        autocomplete="off"
                        oninput="onChecklistBottomInput(this, ${year}, ${month})"
                        onkeydown="onChecklistBottomKeydown(event, ${year}, ${month})"
                        class="checklist-notepad-input checklist-inline-input flex-1 min-w-0 bg-transparent text-sm text-white placeholder-slate-500 focus:outline-none"
                    >
                    <div class="checklist-bottom-previews hidden sm:flex items-center gap-1.5 flex-shrink-0 pointer-events-none select-none opacity-40" aria-hidden="true">
                        <span class="checklist-bottom-preview-link inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-dashed border-slate-700/80 text-[11px] text-slate-400 flex-shrink-0">
                            <i data-lucide="link-2" class="w-3 h-3"></i>
                            <span>Link to Grid</span>
                        </span>
                        <span class="checklist-bottom-preview-due inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-dashed border-slate-700/80 text-[11px] text-slate-400 flex-shrink-0">
                            <i data-lucide="calendar-plus" class="w-3 h-3"></i>
                            <span>Due</span>
                        </span>
                    </div>
                </div>
                ` : ""}
            </div>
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
    function collect(node, depth) {
        ordered.push(node);
        if (depth < 2) {
            sortChecklistItemsForDisplay(childrenByParent[node.id] || []).forEach(k => collect(k, depth + 1));
        }
    }
    parents.forEach(p => collect(p, 0));
    return ordered;
}

function findIndentTarget(year, month, currentItemId = null, afterId = null, targetParentDepth = 0) {
    const ordered = getOrderedMonthItems(year, month);
    let startIdx = ordered.length - 1;
    if (currentItemId !== null) {
        startIdx = ordered.findIndex(it => it.id === currentItemId) - 1;
    } else if (afterId !== null) {
        startIdx = ordered.findIndex(it => it.id === afterId);
    }
    for (let i = startIdx; i >= 0; i--) {
        const d = getChecklistItemDepth(ordered[i], ordered);
        if (d === targetParentDepth) return ordered[i];
        // When looking for a depth-1 sibling above, stop if we cross back to a depth-0 root
        if (targetParentDepth === 1 && d === 0) return null;
    }
    return null;
}

function findUpperMainTask(year, month, currentItemId = null, afterId = null) {
    return findIndentTarget(year, month, currentItemId, afterId, 0);
}

function capitalizeChecklistFirst(str) {
    if (!str) return "";
    return str.charAt(0).toUpperCase() + str.slice(1);
}

function onChecklistItemInput(itemId, value) {
    const capped = capitalizeChecklistFirst(value);
    if (capped !== value) {
        const inp = document.getElementById(`checklist-item-input-${itemId}`);
        if (inp) {
            const pos = inp.selectionStart;
            inp.value = capped;
            if (typeof pos === "number") inp.setSelectionRange(pos, pos);
        }
    }
    const item = checklistState.items.find(it => it.id === itemId);
    if (item) item.title = capped;
    checklistDirtyItems.add(itemId);
}

const checklistPendingCreates = new Map();

async function resolveChecklistItemId(itemId) {
    if (itemId > 0) return itemId;
    const pending = checklistPendingCreates.get(itemId);
    if (!pending) return null;
    const realItem = await pending;
    return realItem ? realItem.id : null;
}

async function flushChecklistItemTitle(itemId, useKeepalive = false) {
    if (checklistSaveTimers[itemId]) {
        clearTimeout(checklistSaveTimers[itemId]);
        delete checklistSaveTimers[itemId];
    }
    if (!checklistDirtyItems.has(itemId)) return;

    const input = document.getElementById(`checklist-item-input-${itemId}`);
    const title = input ? input.value.trim() : "";
    const item = checklistState.items.find(it => it.id === itemId);
    if (!title && !(item && item.grid_task_id)) {
        const hasChildren = checklistState.items.some(it => Number(it.parent_id) === Number(itemId));
        if (!hasChildren) {
            checklistDirtyItems.delete(itemId);
            deleteChecklistItem(itemId);
        }
        return;
    }

    if (item) item.title = title;

    // Defer network PATCH until optimistic temp item receives its server ID.
    if (itemId < 0) return;

    checklistDirtyItems.delete(itemId);

    try {
        await fetch(`/api/checklist/${itemId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ title }),
            keepalive: useKeepalive
        });
    } catch (err) {}
}

if (!window._checklistUnloadFlushAdded) {
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "hidden" && checklistDirtyItems.size > 0) {
            Array.from(checklistDirtyItems).forEach(id => flushChecklistItemTitle(id, true));
        }
    });
    window.addEventListener("pagehide", () => {
        if (checklistDirtyItems.size > 0) {
            Array.from(checklistDirtyItems).forEach(id => flushChecklistItemTitle(id, true));
        }
    });
    window._checklistUnloadFlushAdded = true;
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

function jumpChecklistInputFocus(currentInput, toEnd = false) {
    const card = currentInput.closest(".checklist-month-card");
    if (!card) return;
    const inputs = Array.from(card.querySelectorAll("input.checklist-notepad-input"));
    if (inputs.length === 0) return;
    const target = toEnd ? inputs[inputs.length - 1] : inputs[0];
    target.focus();
    if (target.setSelectionRange) {
        const pos = toEnd ? target.value.length : 0;
        try { target.setSelectionRange(pos, pos); } catch (e) {}
    }
}

function onChecklistItemKeydown(event, itemId) {
    const item = checklistState.items.find(it => it.id === itemId);
    if (!item) return;
    const input = event.target;
    const cursor = input.selectionStart || 0;
    const mod = event.ctrlKey || event.metaKey;

    if (mod && event.key === "ArrowUp") {
        event.preventDefault();
        jumpChecklistInputFocus(input, false);
        return;
    }

    if (mod && event.key === "ArrowDown") {
        event.preventDefault();
        jumpChecklistInputFocus(input, true);
        return;
    }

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

    if (mod && event.key === "Enter") {
        event.preventDefault();
        flushChecklistItemTitle(itemId);
        checklistState.pendingFocus = { type: "item", id: itemId, cursor };
        toggleChecklistItem(itemId, !item.is_completed);
        return;
    }

    if (mod && !event.shiftKey && event.key.toLowerCase() === "d") {
        event.preventDefault();
        flushChecklistItemTitle(itemId);
        openChecklistDateEditor(itemId, item.is_completed ? "completed_date" : "deadline");
        return;
    }

    if (mod && !event.shiftKey && event.key.toLowerCase() === "m") {
        event.preventDefault();
        flushChecklistItemTitle(itemId);
        if (typeof openChecklistMoveModal === "function") {
            openChecklistMoveModal(itemId);
        }
        return;
    }

    if (event.key === "Escape") {
        event.preventDefault();
        flushChecklistItemTitle(itemId);
        input.blur();
        return;
    }

    if (event.key === "Enter") {
        event.preventDefault();
        const rawVal = input.value;
        const selStart = input.selectionStart ?? rawVal.length;
        const selEnd = input.selectionEnd ?? selStart;
        const leftPart = rawVal.slice(0, selStart).trim();
        const rightPart = rawVal.slice(selEnd).trim();

        if (leftPart && rightPart) {
            input.value = leftPart;
            item.title = leftPart;
            checklistDirtyItems.add(itemId);
            flushChecklistItemTitle(itemId);
            checklistState.draft = null;
            optimisticCreateChecklistItem(
                {
                    year: item.year,
                    month: item.month,
                    parent_id: item.parent_id || null,
                    after_id: item.id,
                    title: rightPart
                },
                (tempItem) => {
                    checklistState.pendingFocus = { type: "item", id: tempItem.id, cursor: 0 };
                }
            );
            return;
        }

        flushChecklistItemTitle(itemId);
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
        flushChecklistItemTitle(itemId);
        if (event.shiftKey) {
            outdentChecklistItem(itemId, cursor);
        } else {
            indentChecklistItem(itemId, cursor);
        }
        return;
    }

    const isForceDelete = (mod && event.shiftKey && event.key === "Backspace") || (mod && event.key === "Delete");
    if (isForceDelete || (event.key === "Backspace" && input.value === "")) {
        event.preventDefault();
        const ordered = getOrderedMonthItems(item.year, item.month);
        const idx = ordered.findIndex(it => it.id === item.id);
        const prevItem = idx > 0 ? ordered[idx - 1] : null;
        if (prevItem) {
            checklistState.pendingFocus = { type: "item", id: prevItem.id, cursor: (prevItem.title || "").length };
        }
        deleteChecklistItem(item.id);
    }
}

function optimisticCreateChecklistItem(draft, afterInsertFn) {
    const liveTitle = capitalizeChecklistFirst((draft.title || "").trimStart());
    const clean = liveTitle.trim();
    if (!clean && !draft.grid_task_id) return null;

    const tempId = -(Date.now() + Math.floor(Math.random() * 10000));
    let sortOrder = 0;
    const sameBucket = checklistState.items.filter(it => it.year === draft.year && it.month === draft.month);
    if (draft.after_id) {
        const afterItem = sameBucket.find(it => it.id === draft.after_id);
        sortOrder = afterItem ? (afterItem.sort_order || 0) + 1 : sameBucket.length + 1;
        sameBucket.forEach(it => {
            if ((it.sort_order || 0) >= sortOrder) it.sort_order = (it.sort_order || 0) + 1;
        });
    } else {
        const maxOrder = sameBucket.reduce((m, it) => Math.max(m, it.sort_order || 0), 0);
        sortOrder = maxOrder + 10;
    }

    const tempItem = {
        id: tempId,
        year: draft.year,
        month: draft.month,
        title: liveTitle,
        is_completed: false,
        completed_date: "",
        deadline: "",
        grid_task_id: draft.grid_task_id || null,
        grid_task_title: draft.grid_task_title || null,
        parent_id: draft.parent_id || null,
        sort_order: sortOrder
    };

    checklistState.items.push(tempItem);
    if (typeof afterInsertFn === "function") {
        afterInsertFn(tempItem);
    }
    renderMonthlyChecklist();

    const syncPromise = (async () => {
        try {
            const realParentId = draft.parent_id ? await resolveChecklistItemId(draft.parent_id) : null;
            const realAfterId = draft.after_id ? await resolveChecklistItemId(draft.after_id) : null;

            const res = await fetch("/api/checklist", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    year: draft.year,
                    month: draft.month,
                    title: clean,
                    parent_id: realParentId,
                    after_id: realAfterId,
                    grid_task_id: draft.grid_task_id || null
                })
            });
            const json = await res.json();
            if (json.success && json.item) {
                const idx = checklistState.items.findIndex(it => it.id === tempId);
                if (idx === -1) {
                    // Temp item was deleted optimistically before POST completed.
                    await fetch(`/api/checklist/${json.item.id}`, { method: "DELETE" }).catch(() => {});
                    return null;
                }

                const liveInput = document.getElementById(`checklist-item-input-${tempId}`);
                const activeCursor = (document.activeElement === liveInput && liveInput) ? (liveInput.selectionStart || 0) : null;
                const latestTitle = (document.activeElement === liveInput && liveInput)
                    ? liveInput.value
                    : (liveInput ? liveInput.value.trim() : tempItem.title);
                const realItem = {
                    ...json.item,
                    title: latestTitle || json.item.title,
                    is_completed: tempItem.is_completed,
                    completed_date: tempItem.completed_date,
                    parent_id: tempItem.parent_id > 0 || tempItem.parent_id === null ? tempItem.parent_id : json.item.parent_id
                };
                checklistState.items[idx] = realItem;
                checklistDirtyItems.delete(tempId);

                checklistState.items.forEach(it => {
                    if (it.parent_id === tempId) it.parent_id = realItem.id;
                });
                if (checklistState.draft) {
                    if (checklistState.draft.after_id === tempId) checklistState.draft.after_id = realItem.id;
                    if (checklistState.draft.parent_id === tempId) checklistState.draft.parent_id = realItem.id;
                }
                if (checklistState.pendingFocus && checklistState.pendingFocus.id === tempId) {
                    checklistState.pendingFocus.id = realItem.id;
                }
                if (activeCursor !== null) {
                    checklistState.pendingFocus = { type: "item", id: realItem.id, cursor: activeCursor };
                }

                renderMonthlyChecklist();

                if (latestTitle && latestTitle !== json.item.title) {
                    fetch(`/api/checklist/${realItem.id}`, {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ title: latestTitle })
                    }).catch(() => {});
                }
                return realItem;
            }

            checklistState.items = checklistState.items.filter(it => it.id !== tempId);
            renderMonthlyChecklist();
            if (window.showToast) showToast(json.error || "Failed to add task", "error");
            return null;
        } catch (err) {
            checklistState.items = checklistState.items.filter(it => it.id !== tempId);
            renderMonthlyChecklist();
            if (window.showToast) showToast("Network error adding task", "error");
            return null;
        } finally {
            checklistPendingCreates.delete(tempId);
        }
    })();

    checklistPendingCreates.set(tempId, syncPromise);
    return tempItem;
}

function onChecklistDraftInput(value) {
    if (!checklistState.draft) return;
    const capped = capitalizeChecklistFirst(value);
    if (capped !== value) {
        const inp = document.getElementById("checklist-draft-input");
        if (inp) {
            const pos = inp.selectionStart;
            inp.value = capped;
            if (typeof pos === "number") inp.setSelectionRange(pos, pos);
        }
    }
    checklistState.draft.title = capped;

    const linkWrap = document.getElementById("checklist-draft-grid-link-wrap");
    if (linkWrap) linkWrap.classList.toggle("hidden", Boolean(value.trim()));
    if (value.trim()) closeInlineGridTaskDropdown();

    if (checklistSaveTimers.draft) clearTimeout(checklistSaveTimers.draft);
    if (!value.trim()) return;

    checklistSaveTimers.draft = setTimeout(() => {
        const draft = checklistState.draft;
        if (!draft || !draft.title.trim()) return;
        const inp = document.getElementById("checklist-draft-input");
        const cursor = inp ? (inp.selectionStart || draft.title.length) : draft.title.length;
        checklistState.draft = null;
        optimisticCreateChecklistItem(draft, (tempItem) => {
            checklistState.pendingFocus = { type: "item", id: tempItem.id, cursor };
        });
    }, 250);
}

function onChecklistDraftKeydown(event) {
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

    if (event.key === "Escape") {
        event.preventDefault();
        if (checklistSaveTimers.draft) clearTimeout(checklistSaveTimers.draft);
        const prevId = draft.after_id;
        checklistState.draft = null;
        if (prevId) {
            const prev = checklistState.items.find(it => it.id === prevId);
            checklistState.pendingFocus = { type: "item", id: prevId, cursor: prev ? prev.title.length : 0 };
        }
        renderMonthlyChecklist();
        return;
    }

    if (event.key === "Enter") {
        event.preventDefault();
        if (checklistSaveTimers.draft) clearTimeout(checklistSaveTimers.draft);
        const rawVal = input.value;
        const selStart = input.selectionStart ?? rawVal.length;
        const selEnd = input.selectionEnd ?? selStart;
        const leftPart = rawVal.slice(0, selStart).trim();
        const rightPart = rawVal.slice(selEnd).trim();
        if (!leftPart) return;

        draft.title = leftPart;
        if (rightPart) {
            checklistState.draft = null;
            optimisticCreateChecklistItem(draft, (tempItem) => {
                optimisticCreateChecklistItem(
                    {
                        year: tempItem.year,
                        month: tempItem.month,
                        parent_id: tempItem.parent_id || null,
                        after_id: tempItem.id,
                        title: rightPart
                    },
                    (secondItem) => {
                        checklistState.pendingFocus = { type: "item", id: secondItem.id, cursor: 0 };
                    }
                );
            });
            return;
        }

        optimisticCreateChecklistItem(draft, (tempItem) => {
            checklistState.draft = {
                year: tempItem.year,
                month: tempItem.month,
                parent_id: tempItem.parent_id || null,
                after_id: tempItem.id,
                title: ""
            };
            checklistState.pendingFocus = { type: "draft", cursor: 0 };
        });
        return;
    }

    if (event.key === "Tab") {
        event.preventDefault();
        const curParent = draft.parent_id ? checklistState.items.find(it => it.id === draft.parent_id) : null;
        const curDraftDepth = curParent ? Math.min(2, getChecklistItemDepth(curParent) + 1) : 0;
        if (event.shiftKey) {
            if (curDraftDepth === 0) return;
            draft.parent_id = (curParent && curParent.parent_id) ? curParent.parent_id : null;
        } else {
            if (curDraftDepth >= 2) return;
            const targetParent = findIndentTarget(draft.year, draft.month, null, draft.after_id, curDraftDepth);
            if (targetParent) {
                draft.parent_id = targetParent.id;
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

function captureActiveChecklistFocus() {
    const active = document.activeElement;
    if (!active || !active.classList || !active.classList.contains("checklist-notepad-input")) return;
    const cursor = typeof active.selectionStart === "number" ? active.selectionStart : 0;
    if (active.dataset && active.dataset.itemId) {
        checklistState.pendingFocus = { type: "item", id: Number(active.dataset.itemId), cursor };
    } else if (active.id && active.id.startsWith("checklist-bottom-input-")) {
        const parts = active.id.replace("checklist-bottom-input-", "").split("-");
        if (parts.length === 2) {
            checklistState.pendingFocus = { type: "bottom", year: Number(parts[0]), month: Number(parts[1]), cursor };
        }
    }
}

function onChecklistDraftBlur() {
    if (isRenderingChecklist) return;
    if (checklistSaveTimers.draft) clearTimeout(checklistSaveTimers.draft);
    const draft = checklistState.draft;
    if (!draft) return;
    if (draft.title && draft.title.trim()) {
        checklistState.draft = null;
        setTimeout(() => {
            captureActiveChecklistFocus();
            optimisticCreateChecklistItem(draft);
        }, 0);
    } else {
        setTimeout(() => {
            if (isRenderingChecklist) return;
            if (document.activeElement && document.activeElement.id === "checklist-draft-input") return;
            if (checklistState.draft && (!checklistState.draft.title || !checklistState.draft.title.trim())) {
                checklistState.draft = null;
                captureActiveChecklistFocus();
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

    checklistSaveTimers[key] = setTimeout(() => {
        const raw = inputEl.value.trimStart();
        if (!raw.trim()) return;
        const latest = capitalizeChecklistFirst(raw);
        const cursor = inputEl.selectionStart || latest.length;
        optimisticCreateChecklistItem(
            { year, month, parent_id: null, after_id: null, title: latest },
            (tempItem) => {
                checklistState.pendingFocus = { type: "item", id: tempItem.id, cursor };
            }
        );
    }, 250);
}

function onChecklistBottomKeydown(event, year, month) {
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

    if (event.key === "Escape") {
        event.preventDefault();
        if (checklistSaveTimers[key]) clearTimeout(checklistSaveTimers[key]);
        inputEl.value = "";
        inputEl.blur();
        return;
    }

    if (event.key === "Enter") {
        event.preventDefault();
        if (checklistSaveTimers[key]) clearTimeout(checklistSaveTimers[key]);
        const title = inputEl.value.trim();
        if (!title) return;
        optimisticCreateChecklistItem(
            { year, month, parent_id: null, after_id: null, title },
            (tempItem) => {
                checklistState.pendingFocus = { type: "item", id: tempItem.id, cursor: tempItem.title.length };
            }
        );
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

function toggleChecklistItem(itemId, newState) {
    const existing = checklistState.items.find(it => it.id === itemId);
    if (!existing) return;

    const prevCompleted = existing.is_completed;
    const prevDate = existing.completed_date;

    const payload = { is_completed: newState };
    if (!newState) {
        payload.completed_date = "";
    }

    existing.is_completed = newState;
    if (payload.completed_date !== undefined) {
        existing.completed_date = payload.completed_date;
    }

    // Optimistically auto-complete parent(s) if all children are now marked done
    const optimisticParentSnapshots = [];
    if (newState && existing.parent_id) {
        let curParentId = existing.parent_id;
        for (let i = 0; i < 4 && curParentId; i++) {
            const parentObj = checklistState.items.find(it => Number(it.id) === Number(curParentId));
            if (!parentObj) break;
            const siblings = checklistState.items.filter(it => Number(it.parent_id) === Number(curParentId));
            if (siblings.length > 0 && siblings.every(s => Boolean(s.is_completed))) {
                const latestDate = siblings
                    .map(s => s.completed_date || "")
                    .filter(Boolean)
                    .sort()
                    .pop() || "";
                optimisticParentSnapshots.push({
                    obj: parentObj,
                    is_completed: parentObj.is_completed,
                    completed_date: parentObj.completed_date
                });
                parentObj.is_completed = true;
                parentObj.completed_date = latestDate;
                curParentId = parentObj.parent_id;
            } else {
                break;
            }
        }
    }
    renderMonthlyChecklist();

    (async () => {
        const realId = await resolveChecklistItemId(itemId);
        if (!realId) return;
        try {
            const res = await fetch(`/api/checklist/${realId}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload)
            });
            const json = await res.json();
            if (!json.success) {
                existing.is_completed = prevCompleted;
                existing.completed_date = prevDate;
                optimisticParentSnapshots.forEach(sn => {
                    sn.obj.is_completed = sn.is_completed;
                    sn.obj.completed_date = sn.completed_date;
                });
                renderMonthlyChecklist();
                if (window.showToast) showToast(json.error || "Failed to update task", "error");
            } else {
                if (json.item && Array.isArray(json.item.auto_completed_parents)) {
                    json.item.auto_completed_parents.forEach(ap => {
                        const pObj = checklistState.items.find(it => Number(it.id) === Number(ap.id));
                        if (pObj) {
                            pObj.is_completed = Boolean(ap.is_completed);
                            pObj.completed_date = ap.completed_date || pObj.completed_date;
                        }
                    });
                    renderMonthlyChecklist();
                }
                if (json.item && json.item.grid_synced) {
                    if (typeof refreshHeaderStreak === "function") refreshHeaderStreak();
                    if (window.showToast) {
                        const gTitle = json.item.grid_task_title || json.item.effective_grid_task_title || "Daily Grid task";
                        showToast(`Ticked '${gTitle}' in Daily Grid`, "success");
                    }
                }
            }
        } catch (err) {
            existing.is_completed = prevCompleted;
            existing.completed_date = prevDate;
            optimisticParentSnapshots.forEach(sn => {
                sn.obj.is_completed = sn.is_completed;
                sn.obj.completed_date = sn.completed_date;
            });
            renderMonthlyChecklist();
            if (window.showToast) showToast("Network error updating task", "error");
        }
    })();
}

function getChecklistLocalTodayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function openChecklistDateEditor(itemId, anchorEl, event) {
    if (event) event.stopPropagation();
    const item = checklistState.items.find(it => it.id === itemId);
    if (!item || !anchorEl || typeof window.openCustomDatePicker !== "function") return;
    const isCompleted = Boolean(item.is_completed);
    const fieldName = isCompleted ? "completed_date" : "deadline";
    const curVal = isCompleted ? (item.completed_date || "") : (item.deadline || "");
    const hasEffectiveGridLink = Boolean(item.grid_task_id || (item.parent_id && getChecklistAncestorGridLink(item.parent_id)));
    window.openCustomDatePicker({
        anchorEl,
        value: curVal,
        maxDate: isCompleted ? getChecklistLocalTodayStr() : null,
        onSelect: (newVal) => {
            if (newVal !== curVal || (isCompleted && hasEffectiveGridLink)) {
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
            if (json.item && json.item.grid_synced) {
                if (typeof refreshHeaderStreak === "function") refreshHeaderStreak();
                if (window.showToast) {
                    const gTitle = json.item.grid_task_title || json.item.effective_grid_task_title || "Daily Grid task";
                    showToast(`Ticked '${gTitle}' in Daily Grid`, "success");
                }
            }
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

function addChecklistSubtask(parentId) {
    const parent = checklistState.items.find(it => Number(it.id) === Number(parentId));
    if (!parent) return;
    if (getChecklistItemDepth(parent) >= 2) {
        if (window.showToast) showToast("Maximum 3 levels of nesting supported", "error");
        return;
    }
    if (checklistState.collapsedParentIds.has(Number(parent.id))) {
        checklistState.collapsedParentIds.delete(Number(parent.id));
        saveChecklistCollapsedState();
    }
    checklistState.draft = {
        year: parent.year,
        month: parent.month,
        parent_id: parent.id,
        after_id: null,
        title: ""
    };
    checklistState.pendingFocus = { type: "draft" };
    renderMonthlyChecklist();
    if (window.lucide) lucide.createIcons();
}

function outdentChecklistItem(itemId, cursor = null) {
    const item = checklistState.items.find(it => Number(it.id) === Number(itemId));
    if (!item) return;
    const curDepth = getChecklistItemDepth(item);
    if (curDepth === 0 || !item.parent_id) return;
    const prevParentId = item.parent_id;
    const curParent = checklistState.items.find(it => Number(it.id) === Number(prevParentId));
    const newParentId = (curParent && curParent.parent_id) ? curParent.parent_id : null;
    item.parent_id = newParentId;
    if (cursor !== null) {
        checklistState.pendingFocus = { type: "item", id: item.id, cursor };
    }
    renderMonthlyChecklist();
    if (window.lucide) lucide.createIcons();

    (async () => {
        const realId = await resolveChecklistItemId(item.id);
        const realNewParentId = newParentId ? await resolveChecklistItemId(newParentId) : null;
        if (!realId) return;
        try {
            const res = await fetch(`/api/checklist/${realId}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ parent_id: realNewParentId })
            });
            const json = await res.json();
            if (!json.success) {
                item.parent_id = prevParentId;
                renderMonthlyChecklist();
                if (window.showToast) showToast(json.error || "Cannot move task up a level", "error");
            }
        } catch (err) {
            item.parent_id = prevParentId;
            renderMonthlyChecklist();
            if (window.showToast) showToast("Network error updating task", "error");
        }
    })();
}

function indentChecklistItem(itemId, cursor = null) {
    const item = checklistState.items.find(it => Number(it.id) === Number(itemId));
    if (!item) return;
    const curDepth = getChecklistItemDepth(item);
    if (curDepth >= 2) return;
    const targetParent = findIndentTarget(item.year, item.month, item.id, null, curDepth);
    if (!targetParent) return;
    const subtreeDepth = getChecklistSubtreeDepth(item.id);
    if (curDepth + 1 + subtreeDepth > 2) {
        if (window.showToast) showToast("Maximum 3 levels of nesting supported", "error");
        return;
    }
    const prevParentId = item.parent_id;
    item.parent_id = targetParent.id;
    if (checklistState.collapsedParentIds.has(Number(targetParent.id))) {
        checklistState.collapsedParentIds.delete(Number(targetParent.id));
        saveChecklistCollapsedState();
    }
    if (cursor !== null) {
        checklistState.pendingFocus = { type: "item", id: item.id, cursor };
    }
    renderMonthlyChecklist();
    if (window.lucide) lucide.createIcons();

    (async () => {
        const [realId, realParentId] = await Promise.all([
            resolveChecklistItemId(item.id),
            resolveChecklistItemId(targetParent.id)
        ]);
        if (!realId || !realParentId) return;
        try {
            const res = await fetch(`/api/checklist/${realId}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ parent_id: realParentId })
            });
            const json = await res.json();
            if (!json.success) {
                item.parent_id = prevParentId;
                renderMonthlyChecklist();
                if (window.showToast) showToast(json.error || "Cannot make subtask", "error");
            }
        } catch (err) {
            item.parent_id = prevParentId;
            renderMonthlyChecklist();
            if (window.showToast) showToast("Network error updating task", "error");
        }
    })();
}

window.addChecklistSubtask = addChecklistSubtask;
window.indentChecklistItem = indentChecklistItem;
window.outdentChecklistItem = outdentChecklistItem;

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

function deleteChecklistItem(itemId) {
    const snapshot = checklistState.items.slice();
    const descIds = getChecklistDescendantIds(itemId, checklistState.items);
    descIds.add(itemId);
    descIds.forEach(id => checklistDirtyItems.delete(id));
    checklistState.items = checklistState.items.filter(it => !descIds.has(it.id));
    renderMonthlyChecklist();

    if (itemId < 0) return;

    (async () => {
        try {
            const res = await fetch(`/api/checklist/${itemId}`, { method: "DELETE" });
            const json = await res.json();
            if (!json.success) {
                checklistState.items = snapshot;
                renderMonthlyChecklist();
                if (window.showToast) showToast(json.error || "Failed to delete task", "error");
            }
        } catch (err) {
            checklistState.items = snapshot;
            renderMonthlyChecklist();
            if (window.showToast) showToast("Network error deleting task", "error");
        }
    })();
}

function toggleChecklistShortcutsModal(forceClose = false) {
    let modal = document.getElementById("checklist-shortcuts-modal");
    if (forceClose) {
        if (modal) modal.classList.add("hidden");
        return;
    }
    if (!modal) {
        modal = document.createElement("div");
        modal.id = "checklist-shortcuts-modal";
        modal.className = "fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4";
        modal.innerHTML = `
            <div class="bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-2xl w-full max-w-md shadow-2xl overflow-hidden" onclick="event.stopPropagation()">
                <div class="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-subtle)]">
                    <h3 class="text-sm font-semibold text-[var(--text-primary)]">Checklist Keyboard Shortcuts</h3>
                    <button type="button" onclick="toggleChecklistShortcutsModal(true)" class="text-[var(--text-muted)] hover:text-[var(--text-primary)] text-lg leading-none">&times;</button>
                </div>
                <div class="p-4 space-y-2 text-xs text-[var(--text-secondary)]">
                    <div class="flex justify-between"><span>New task below</span><kbd class="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">Enter</kbd></div>
                    <div class="flex justify-between"><span>Toggle complete</span><kbd class="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">Ctrl / Cmd + Enter</kbd></div>
                    <div class="flex justify-between"><span>Indent / Unindent subtask</span><kbd class="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">Tab / Shift + Tab</kbd></div>
                    <div class="flex justify-between"><span>Move up / down</span><kbd class="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">↑ / ↓</kbd></div>
                    <div class="flex justify-between"><span>Jump to top / bottom</span><kbd class="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">Ctrl / Cmd + ↑ / ↓</kbd></div>
                    <div class="flex justify-between"><span>Edit date</span><kbd class="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">Ctrl / Cmd + D</kbd></div>
                    <div class="flex justify-between"><span>Move to month / year</span><kbd class="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">Ctrl / Cmd + M</kbd></div>
                    <div class="flex justify-between"><span>Delete task</span><kbd class="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">Ctrl / Cmd + Shift + Backspace</kbd></div>
                    <div class="flex justify-between"><span>Focus new task line</span><kbd class="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">N</kbd></div>
                    <div class="flex justify-between"><span>Blur / Close</span><kbd class="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">Esc</kbd></div>
                </div>
            </div>
        `;
        modal.addEventListener("click", () => toggleChecklistShortcutsModal(true));
        document.body.appendChild(modal);
        return;
    }
    modal.classList.toggle("hidden");
}

if (!window._checklistGlobalShortcutsAdded) {
    document.addEventListener("keydown", (event) => {
        const view = document.getElementById("checklist-view");
        if (!view || view.classList.contains("hidden")) return;

        const shortcutsModal = document.getElementById("checklist-shortcuts-modal");
        if (event.key === "Escape" && shortcutsModal && !shortcutsModal.classList.contains("hidden")) {
            event.preventDefault();
            toggleChecklistShortcutsModal(true);
            return;
        }

        const active = document.activeElement;
        const isTyping = active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.tagName === "SELECT" || active.isContentEditable);
        if (isTyping) return;

        const openModal = document.querySelector(".fixed.inset-0:not(.hidden)");
        if (openModal) return;

        if (!event.ctrlKey && !event.metaKey && !event.altKey && (event.key === "n" || event.key === "N")) {
            const bottomInput = view.querySelector(".checklist-bottom-input, input.checklist-notepad-input:last-of-type");
            if (bottomInput) {
                event.preventDefault();
                bottomInput.focus();
            }
        } else if (!event.ctrlKey && !event.metaKey && !event.altKey && event.key === "?") {
            event.preventDefault();
            toggleChecklistShortcutsModal(false);
        }
    });
    window._checklistGlobalShortcutsAdded = true;
}

// Add Modal & Daily Grid Link Helpers
let cachedDailyGridTasks = [];
let inlineGridDropdownCtx = null;

async function fetchDailyGridTasksCached() {
    if (window.state && state.gridMode === "monthly" && Array.isArray(state.tasks) && state.tasks.length > 0) {
        cachedDailyGridTasks = state.tasks.filter(t => {
            const lt = (t.title || "").trim().toLowerCase();
            return lt !== "goal" && lt !== "full day";
        });
        return cachedDailyGridTasks;
    }
    try {
        const res = await fetch("/api/tasks?scope=monthly");
        const json = await res.json();
        if (json.success && Array.isArray(json.tasks)) {
            cachedDailyGridTasks = json.tasks.filter(t => {
                const lt = (t.title || "").trim().toLowerCase();
                return lt !== "goal" && lt !== "full day";
            });
        }
    } catch (e) {}
    return cachedDailyGridTasks;
}

function closeInlineGridTaskDropdown() {
    const menu = document.getElementById("checklist-inline-grid-menu");
    if (menu) menu.classList.add("hidden");
    inlineGridDropdownCtx = null;
}

function getChecklistAncestorGridLink(startParentId) {
    let currId = startParentId;
    for (let i = 0; i < 5 && currId; i++) {
        const parent = checklistState.items.find(it => Number(it.id) === Number(currId));
        if (!parent) break;
        if (parent.grid_task_id) {
            return { id: Number(parent.grid_task_id), title: parent.grid_task_title || "Parent" };
        }
        currId = parent.parent_id;
    }
    return null;
}

async function openInlineGridTaskDropdown(anchorEl, mode, year, month, event, itemId = null) {
    if (event) event.stopPropagation();
    let menu = document.getElementById("checklist-inline-grid-menu");
    if (menu && !menu.classList.contains("hidden") && inlineGridDropdownCtx && inlineGridDropdownCtx.anchorEl === anchorEl) {
        closeInlineGridTaskDropdown();
        return;
    }

    inlineGridDropdownCtx = { anchorEl, mode, year, month, itemId };
    const tasks = await fetchDailyGridTasksCached();
    if (!inlineGridDropdownCtx) return;

    if (!menu) {
        menu = document.createElement("div");
        menu.id = "checklist-inline-grid-menu";
        menu.className = "custom-select-menu fixed z-50 w-64 rounded-xl bg-slate-950 border border-slate-700/80 shadow-2xl hidden";
        menu.addEventListener("click", (e) => e.stopPropagation());
        document.body.appendChild(menu);
    }

    let ancestorLink = null;
    if (mode === "draft" && checklistState.draft && checklistState.draft.parent_id) {
        ancestorLink = getChecklistAncestorGridLink(checklistState.draft.parent_id);
    } else if (mode === "item" && itemId !== null) {
        const curItem = checklistState.items.find(it => Number(it.id) === Number(itemId));
        if (curItem && curItem.parent_id) {
            ancestorLink = getChecklistAncestorGridLink(curItem.parent_id);
        }
    }

    if (ancestorLink) {
        const childSubs = tasks.filter(t => Number(t.parent_id) === Number(ancestorLink.id));
        let html = "";
        if (mode === "item") {
            html += `<button type="button" onclick="selectInlineGridTask(null)" class="custom-select-option w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium text-red-400">Unlink Daily Grid Task</button>`;
        }
        if (childSubs.length === 0) {
            html += `<div class="px-3 py-2 text-xs text-slate-400">No subtasks found.</div>`;
        } else {
            childSubs.forEach(sub => {
                html += `<button type="button" onclick="selectInlineGridTask(${sub.id})" class="custom-select-option w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5">${escapeChecklistHtml(sub.title)}</button>`;
            });
        }
        menu.innerHTML = html;
    } else {
        const parents = tasks.filter(t => !t.parent_id);
        const subsByParent = {};
        tasks.filter(t => t.parent_id).forEach(s => {
            subsByParent[s.parent_id] = subsByParent[s.parent_id] || [];
            subsByParent[s.parent_id].push(s);
        });

        if (parents.length === 0) {
            menu.innerHTML = `<div class="px-3 py-2 text-xs text-slate-400">No Daily Grid tasks found.</div>`;
        } else {
            let html = `<div class="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Select Daily Grid Task</div>`;
            if (mode === "item") {
                html += `<button type="button" onclick="selectInlineGridTask(null)" class="custom-select-option w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium text-red-400">Unlink Daily Grid Task</button>`;
            }
            parents.forEach(p => {
                const pLabel = p.category ? `${escapeChecklistHtml(p.title)} <span class="text-slate-400">(${escapeChecklistHtml(p.category)})</span>` : escapeChecklistHtml(p.title);
                html += `<button type="button" onclick="selectInlineGridTask(${p.id})" class="custom-select-option w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center justify-between gap-2">${pLabel}</button>`;
                (subsByParent[p.id] || []).forEach(sub => {
                    html += `<button type="button" onclick="selectInlineGridTask(${sub.id})" class="custom-select-option w-full text-left pl-5 pr-2.5 py-1.5 rounded-lg text-xs text-slate-300 flex items-center gap-1.5">↳ ${escapeChecklistHtml(sub.title)}</button>`;
                });
            });
            menu.innerHTML = `<div class="custom-select-scroll custom-scrollbar" style="max-height:16rem">${html}</div>`;
        }
    }

    const rect = anchorEl.getBoundingClientRect();
    menu.classList.remove("hidden");
    const menuRect = menu.getBoundingClientRect();
    let top = rect.bottom + 6;
    if (top + menuRect.height > window.innerHeight - 12 && rect.top - menuRect.height - 6 > 12) {
        top = rect.top - menuRect.height - 6;
    }
    let left = rect.left;
    if (left + menuRect.width > window.innerWidth - 12) {
        left = Math.max(12, window.innerWidth - menuRect.width - 12);
    }
    menu.style.top = `${top}px`;
    menu.style.left = `${left}px`;
}

function selectInlineGridTask(taskId) {
    const ctx = inlineGridDropdownCtx;
    closeInlineGridTaskDropdown();
    if (!ctx) return;

    if (ctx.mode === "item" && ctx.itemId !== null) {
        const item = checklistState.items.find(it => it.id === ctx.itemId);
        if (!item) return;

        const prevGridId = item.grid_task_id;
        const prevGridTitle = item.grid_task_title;
        const prevTitle = item.title;

        if (taskId === null) {
            item.grid_task_id = null;
            item.grid_task_title = null;
            if (!(item.title || "").trim()) {
                item.title = prevGridTitle || "Task";
            }
        } else {
            const found = cachedDailyGridTasks.find(t => Number(t.id) === Number(taskId));
            if (!found) return;
            item.grid_task_id = found.id;
            item.grid_task_title = found.title;
            if ((item.title || "").trim().toLowerCase() === (found.title || "").trim().toLowerCase()) {
                item.title = "";
            }
        }
        renderMonthlyChecklist();

        (async () => {
            const realId = await resolveChecklistItemId(item.id);
            if (!realId) return;
            try {
                const payload = { grid_task_id: item.grid_task_id };
                if (item.title !== prevTitle) payload.title = item.title;
                const res = await fetch(`/api/checklist/${realId}`, {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(payload)
                });
                const json = await res.json();
                if (!json.success) {
                    item.grid_task_id = prevGridId;
                    item.grid_task_title = prevGridTitle;
                    item.title = prevTitle;
                    renderMonthlyChecklist();
                    if (window.showToast) showToast(json.error || "Failed to update link", "error");
                } else if (json.item && json.item.grid_synced) {
                    if (typeof refreshHeaderStreak === "function") refreshHeaderStreak();
                    if (window.showToast) {
                        const gTitle = json.item.grid_task_title || json.item.effective_grid_task_title || "Daily Grid task";
                        showToast(`Ticked '${gTitle}' in Daily Grid`, "success");
                    }
                }
            } catch (err) {
                item.grid_task_id = prevGridId;
                item.grid_task_title = prevGridTitle;
                item.title = prevTitle;
                renderMonthlyChecklist();
                if (window.showToast) showToast("Network error updating link", "error");
            }
        })();
        return;
    }

    const found = cachedDailyGridTasks.find(t => Number(t.id) === Number(taskId));
    if (!found) return;

    if (ctx.mode === "draft" && checklistState.draft) {
        if (checklistSaveTimers.draft) clearTimeout(checklistSaveTimers.draft);
        const draft = {
            ...checklistState.draft,
            title: "",
            grid_task_id: found.id,
            grid_task_title: found.title
        };
        checklistState.draft = null;
        optimisticCreateChecklistItem(draft, (tempItem) => {
            checklistState.pendingFocus = { type: "item", id: tempItem.id, cursor: 0 };
        });
    } else if (ctx.mode === "bottom") {
        const key = `bottom-${ctx.year}-${ctx.month}`;
        if (checklistSaveTimers[key]) clearTimeout(checklistSaveTimers[key]);
        optimisticCreateChecklistItem(
            {
                year: ctx.year,
                month: ctx.month,
                parent_id: null,
                after_id: null,
                title: "",
                grid_task_id: found.id,
                grid_task_title: found.title
            },
            (tempItem) => {
                checklistState.pendingFocus = { type: "item", id: tempItem.id, cursor: 0 };
            }
        );
    }
}

if (!window._checklistInlineGridDocListener) {
    document.addEventListener("click", () => closeInlineGridTaskDropdown());
    window._checklistInlineGridDocListener = true;
}

async function populateChecklistAddGridTaskDropdown() {
    const sel = document.getElementById("checklist-add-grid-task");
    if (!sel) return;
    sel.innerHTML = `<option value="">None (Standalone)</option>`;

    try {
        const regularTasks = await fetchDailyGridTasksCached();

        const parents = regularTasks.filter(t => !t.parent_id);
        const subsByParent = {};
        regularTasks.filter(t => t.parent_id).forEach(s => {
            subsByParent[s.parent_id] = subsByParent[s.parent_id] || [];
            subsByParent[s.parent_id].push(s);
        });

        parents.forEach(p => {
            const opt = document.createElement("option");
            opt.value = String(p.id);
            opt.textContent = p.category ? `${p.title} (${p.category})` : p.title;
            sel.appendChild(opt);

            (subsByParent[p.id] || []).forEach(sub => {
                const subOpt = document.createElement("option");
                subOpt.value = String(sub.id);
                subOpt.textContent = `↳ ${sub.title} (${p.title})`;
                sel.appendChild(subOpt);
            });
        });
    } catch (e) {}

    sel.value = "";
    if (typeof rebuildCustomSelectMenu === "function") rebuildCustomSelectMenu("checklist-add-grid-task");
    if (typeof syncCustomSelectUI === "function") syncCustomSelectUI("checklist-add-grid-task");
}

function onChecklistAddGridTaskChange(val) {
    if (!val) return;
    const titleInp = document.getElementById("checklist-add-title");
    if (!titleInp || titleInp.value.trim() !== "") return;
    const found = cachedDailyGridTasks.find(t => String(t.id) === String(val));
    if (found && found.title) {
        titleInp.value = found.title;
    }
}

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
    populateChecklistAddGridTaskDropdown();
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
    const gridTaskSel = document.getElementById("checklist-add-grid-task");
    const title = titleInp ? titleInp.value.trim() : "";
    const isYearly = checklistState.mode === "yearly";
    const month = isYearly ? 0 : (monthSel ? parseInt(monthSel.value, 10) : checklistState.month);
    const year = yearSel ? parseInt(yearSel.value, 10) : checklistState.year;
    const deadline = deadlineInp ? deadlineInp.value : "";
    const gridTaskId = gridTaskSel && gridTaskSel.value ? parseInt(gridTaskSel.value, 10) : null;
    if (!title) return;

    try {
        const res = await fetch("/api/checklist", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ year, month, title, deadline: deadline || null, grid_task_id: gridTaskId })
        });
        const json = await res.json();
        if (json.success) {
            closeChecklistAddModal();
            checklistState.year = year;
            if (!isYearly) {
                checklistState.month = month;
            }
            saveChecklistPeriodToStorage();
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
