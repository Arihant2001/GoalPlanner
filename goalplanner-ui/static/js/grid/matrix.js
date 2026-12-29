let currentMatrixData = null;

function getClientLocalTodayStr() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
}
window.getClientLocalTodayStr = getClientLocalTodayStr;

async function loadMatrix() {
    if (window.isCollabGridActive && window.isCollabGridActive()) {
        if (window.refreshActiveCollabIfNeeded) window.refreshActiveCollabIfNeeded();
        return;
    }
    const table = document.getElementById("matrix-table");
    if (!table) return;

    const year = state.currentYear;
    const month = state.currentMonth;
    const scope = (window.state && window.state.gridMode === "yearly") ? "yearly" : "monthly";

    table.innerHTML = `
        <tbody>
            <tr>
                <td class="text-center py-16 text-slate-500">
                    <div class="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500 mb-2"></div>
                    <div>Loading ${scope} matrix...</div>
                </td>
            </tr>
        </tbody>
    `;

    try {
        const localToday = getClientLocalTodayStr();
        const res = await fetch(`/api/matrix?year=${year}&month=${month}&scope=${scope}&today=${encodeURIComponent(localToday)}`);
        const json = await res.json();
        if (!json.success) {
            if (json.requires_login && window.showAuthModal) {
                window.showAuthModal();
                return;
            }
            table.innerHTML = `<tbody><tr><td class="text-center py-12 text-red-400">${json.error}</td></tr></tbody>`;
            return;
        }

        currentMatrixData = json.data;

        // Preserve custom habit order from local storage cache across load and sign in
        const savedOrderKey = `goalplanner_habit_order_${state.user?.id || 'default'}`;
        const savedOrderStr = localStorage.getItem(savedOrderKey);
        if (savedOrderStr && currentMatrixData && currentMatrixData.matrix) {
            try {
                const savedOrder = JSON.parse(savedOrderStr);
                if (Array.isArray(savedOrder) && savedOrder.length > 0) {
                    const fixedRows = currentMatrixData.matrix.filter(r => {
                        const t = r.task.title.trim().toLowerCase();
                        return t === "goal" || t === "full day";
                    });
                    const regularRows = currentMatrixData.matrix.filter(r => {
                        const t = r.task.title.trim().toLowerCase();
                        return t !== "goal" && t !== "full day" && !r.task.parent_id;
                    });
                    const subtaskRows = currentMatrixData.matrix.filter(r => Boolean(r.task.parent_id));

                    regularRows.sort((a, b) => {
                        const idxA = savedOrder.indexOf(a.task.id);
                        const idxB = savedOrder.indexOf(b.task.id);
                        if (idxA !== -1 && idxB !== -1) return idxA - idxB;
                        if (idxA !== -1) return -1;
                        if (idxB !== -1) return 1;
                        return (a.task.sort_order || 0) - (b.task.sort_order || 0);
                    });

                    const reassembled = [...fixedRows];
                    regularRows.forEach(parent => {
                        reassembled.push(parent);
                        const children = subtaskRows.filter(s => s.task.parent_id === parent.task.id);
                        reassembled.push(...children);
                    });
                    currentMatrixData.matrix = reassembled;
                }
            } catch (e) {
                console.warn("Failed to apply saved habit order:", e);
            }
        }

        // Sync threshold select with backend setting
        if (currentMatrixData.goal_threshold) {
            const thresholdSelect = document.getElementById("goal-threshold-select");
            if (thresholdSelect) {
                thresholdSelect.value = currentMatrixData.goal_threshold;
                if (window.syncCustomSelectUI) window.syncCustomSelectUI("goal-threshold-select");
            }
        }

        renderMatrix(currentMatrixData);

        // Always refresh monthly streak badge in background (even when viewing Yearly grid)
        if (window.refreshHeaderStreak) window.refreshHeaderStreak();
        if (window.loadHeatmap) window.loadHeatmap(false);

    } catch (err) {
        console.error("Error loading matrix:", err);
        table.innerHTML = `<tbody><tr><td class="text-center py-12 text-red-400">Failed to load matrix data</td></tr></tbody>`;
    }
}

// --- Subtask Collapse State Helper ---
function getCollapsedSubtaskSet() {
    try {
        const raw = localStorage.getItem("goalplanner_collapsed_subtasks");
        return new Set(raw ? JSON.parse(raw) : []);
    } catch (e) {
        return new Set();
    }
}

function setCollapsedSubtaskSet(set) {
    try {
        localStorage.setItem("goalplanner_collapsed_subtasks", JSON.stringify([...set]));
    } catch (e) {}
}

window.toggleParentSubtasks = function(parentId, event) {
    if (event) {
        event.preventDefault();
        event.stopPropagation();
    }
    const collapsed = getCollapsedSubtaskSet();
    if (collapsed.has(parentId)) {
        collapsed.delete(parentId);
    } else {
        collapsed.add(parentId);
    }
    setCollapsedSubtaskSet(collapsed);
    if (currentMatrixData) {
        renderMatrix(currentMatrixData);
    }
    if (window.loadTodayChecklist && window.state && window.state.activeView === "today") {
        window.loadTodayChecklist();
    }
};

// --- Responsive Column Geometry Helper (Sized to Longest Task Title) ---
let _measureCtx = null;
function measureTextWidthPx(text, font) {
    if (!_measureCtx) {
        const canvas = document.createElement("canvas");
        _measureCtx = canvas.getContext("2d");
    }
    _measureCtx.font = font;
    return _measureCtx.measureText(text || "").width;
}

function computeResponsiveColumnWidths(numDays, taskRows = [], isYearlyMode = false, isFiltered = false) {
    const wrapper = document.getElementById("matrix-scroll-wrapper") || document.getElementById("view-matrix");
    const containerWidth = wrapper ? wrapper.clientWidth : (window.innerWidth - 64);
    const isMobile = window.innerWidth < 640;
    const collapsedSet = getCollapsedSubtaskSet();
    const parentIdsWithSubtasks = new Set(
        taskRows.filter(r => r.task && r.task.parent_id).map(r => r.task.parent_id)
    );

    // Measure longest visible task / subtask title tightly; ensure corner header (> NOV 2026 [X/Y Tasks] [Filter N]) never protrudes
    const headerFloor = isFiltered ? 216 : 192;
    let maxNeededTaskWidth = headerFloor;
    taskRows.forEach(row => {
        const t = row.task;
        if (!t) return;
        const isSpecial = row.is_goal || row.is_full_day || ["goal", "full day"].includes(t.title.trim().toLowerCase());
        if (isSpecial) return;

        const isSub = Boolean(t.parent_id);
        if (isSub && collapsedSet.has(t.parent_id)) return;

        const font = isSub
            ? "400 12px system-ui, -apple-system, sans-serif"
            : (isMobile ? "700 12px system-ui, -apple-system, sans-serif" : "700 14px system-ui, -apple-system, sans-serif");
        const textPx = measureTextWidthPx(t.title, font);
        const hasSub = !isSub && parentIdsWithSubtasks.has(t.id);
        const overhead = isSub ? 86 : (hasSub ? 104 : 80);
        const needed = Math.ceil(textPx + overhead);
        if (needed > maxNeededTaskWidth) {
            maxNeededTaskWidth = needed;
        }
    });

    // Cap reasonably on tiny mobile screens so day cells stay usable; never shrink below headerFloor
    const maxCap = containerWidth < 640 ? Math.max(headerFloor, Math.floor(containerWidth * 0.60)) : 360;
    const taskWidth = Math.min(maxCap, maxNeededTaskWidth);
    const totalWidth = containerWidth < 640 ? 48 : 52;
    const available = containerWidth - 2;
    const remaining = available - taskWidth - totalWidth;
    const calcDayWidth = Math.floor(remaining / numDays);

    if (calcDayWidth >= 29 && containerWidth > 768) {
        const dayWidth = isYearlyMode ? Math.min(54, Math.max(38, calcDayWidth)) : Math.min(38, calcDayWidth);
        return {
            taskCol: `${taskWidth}px`,
            dayCol: `${dayWidth}px`,
            totalCol: `${totalWidth}px`,
            taskWidthNum: taskWidth,
            dayWidthNum: dayWidth,
            totalWidthNum: totalWidth,
            containerWidth: containerWidth,
            fitsScreen: true
        };
    } else {
        const dayWidth = isYearlyMode ? (containerWidth < 640 ? 38 : 42) : (containerWidth < 640 ? 32 : 34);
        return {
            taskCol: `${taskWidth}px`,
            dayCol: `${dayWidth}px`,
            totalCol: `${totalWidth}px`,
            taskWidthNum: taskWidth,
            dayWidthNum: dayWidth,
            totalWidthNum: totalWidth,
            containerWidth: containerWidth,
            fitsScreen: false
        };
    }
}

let lastScrolledMonthKey = null;
function scrollTodayIntoView(widths, todayIndex) {
    const wrapper = document.getElementById("matrix-scroll-wrapper");
    if (!wrapper || todayIndex < 0) return;

    const applyScroll = () => {
        const w = document.getElementById("matrix-scroll-wrapper");
        if (!w) return;
        const visibleMiddle = w.clientWidth - widths.taskWidthNum - widths.totalWidthNum;
        if (visibleMiddle <= 0) return;

        const todayHeader = w.querySelector(".today-header");
        let targetScroll;
        if (todayHeader && todayHeader.offsetWidth > 0) {
            const todayLeft = todayHeader.offsetLeft - widths.taskWidthNum;
            targetScroll = todayLeft - ((visibleMiddle - todayHeader.offsetWidth) / 2);
        } else {
            const todayOffsetFromDaysStart = todayIndex * widths.dayWidthNum;
            targetScroll = todayOffsetFromDaysStart - ((visibleMiddle - widths.dayWidthNum) / 2);
        }
        w.scrollLeft = Math.max(0, Math.round(targetScroll));
    };

    applyScroll();
    requestAnimationFrame(applyScroll);
    setTimeout(applyScroll, 60);
    setTimeout(applyScroll, 200);
    setTimeout(applyScroll, 450);
}

window.addEventListener("load", () => {
    if (currentMatrixData && (!window.state || window.state.activeView === "matrix")) {
        const todayIndex = (currentMatrixData.days || []).findIndex(d => d.is_today);
        if (todayIndex !== -1) {
            const widths = computeResponsiveColumnWidths(currentMatrixData.num_days, currentMatrixData.matrix || []);
            scrollTodayIntoView(widths, todayIndex);
        }
    }
});

// Debounced Window Resize Handler for Matrix
let matrixResizeTimer = null;
window.addEventListener("resize", () => {
    clearTimeout(matrixResizeTimer);
    matrixResizeTimer = setTimeout(() => {
        if (currentMatrixData && (!window.state || window.state.activeView === "matrix")) {
            lastScrolledMonthKey = null;
            renderMatrix(currentMatrixData);
        }
    }, 150);
});

function isMainGridMinimized(scope) {
    try {
        return localStorage.getItem(`goalplanner_grid_minimized_${scope || "monthly"}`) === "1";
    } catch (e) {
        return false;
    }
}

window.toggleMainGridMinimize = function(event) {
    if (event) {
        event.preventDefault();
        event.stopPropagation();
    }
    const scope = (currentMatrixData && currentMatrixData.scope) || (window.state && window.state.gridMode) || "monthly";
    const next = !isMainGridMinimized(scope);
    try {
        localStorage.setItem(`goalplanner_grid_minimized_${scope}`, next ? "1" : "0");
    } catch (e) {}
    if (currentMatrixData) {
        renderMatrix(currentMatrixData);
    }
};

function isArchiveGridMinimized(scope) {
    try {
        return localStorage.getItem(`goalplanner_archive_grid_minimized_${scope || "monthly"}`) === "1";
    } catch (e) {
        return false;
    }
}

let lastComputedMatrixWidths = null;
window.toggleArchiveGridMinimize = function(event) {
    if (event) {
        event.preventDefault();
        event.stopPropagation();
    }
    const scope = (currentMatrixData && currentMatrixData.scope) || (window.state && window.state.gridMode) || "monthly";
    const next = !isArchiveGridMinimized(scope);
    try {
        localStorage.setItem(`goalplanner_archive_grid_minimized_${scope}`, next ? "1" : "0");
    } catch (e) {}
    if (currentMatrixData) {
        const isYearlyMode = currentMatrixData.scope === "yearly";
        const widths = lastComputedMatrixWidths || computeResponsiveColumnWidths(currentMatrixData.num_days, currentMatrixData.matrix || [], isYearlyMode);
        renderArchiveGrid(currentMatrixData, widths, isYearlyMode);
        const wrapper = document.getElementById("matrix-scroll-wrapper");
        if (wrapper && lastComputedMatrixWidths && wrapper.clientWidth !== lastComputedMatrixWidths.containerWidth) {
            renderMatrix(currentMatrixData);
            return;
        }
        lucide.createIcons();
        if (window.renderCategoryFilterMenu) window.renderCategoryFilterMenu();
    }
};

function isYmInRange(ym, startM, endM) {
    if (startM && ym < startM) return false;
    if (endM && ym > endM) return false;
    return true;
}

function isYearlyRowActiveInMonth(row, dayIndex, data) {
    if (!data || data.scope !== "yearly") return true;
    if (row.active_months) return row.active_months[dayIndex] !== false;
    if (!row.task) return true;
    if (row.task.title.trim().toLowerCase() === "goal") return true;
    const d = (data.days || [])[dayIndex];
    const ym = d && d.date ? d.date.slice(0, 7) : "";
    if (!ym) return true;
    const inOwnRange = isYmInRange(ym, row.task.start_month, row.task.end_month);
    const archivedForYm = (data.archived_matrix || []).some(ar =>
        ar.task && (ar.task.id === row.task.id || (row.task.parent_id && ar.task.id === row.task.parent_id)) &&
        (ar.archive_entries || []).some(a => isYmInRange(ym, a.start_month, a.end_month))
    );
    return inOwnRange && !archivedForYm;
}

function computeDayRegularDoneCount(taskRows, dayIndex, archivedRows = [], isYearlyMode = false) {
    const uniqueRowsById = new Map();
    [...(taskRows || []), ...(archivedRows || [])].forEach(r => {
        if (!r || !r.task) return;
        const existing = uniqueRowsById.get(r.task.id);
        if (!existing) {
            uniqueRowsById.set(r.task.id, { task: r.task, done: Boolean(r.cells && r.cells[dayIndex]) });
        } else if (r.cells && r.cells[dayIndex]) {
            existing.done = true;
        }
    });

    let count = 0;
    if (isYearlyMode) {
        uniqueRowsById.forEach(({ task, done }) => {
            const tTitle = task.title.trim().toLowerCase();
            if (tTitle === "goal" || tTitle === "full day") return;
            if (!task.parent_id && done) count++;
        });
        return count;
    }

    const subtaskParentsChecked = new Set();
    uniqueRowsById.forEach(({ task, done }) => {
        if (task.parent_id && done) {
            subtaskParentsChecked.add(task.parent_id);
        }
    });
    uniqueRowsById.forEach(({ task, done }) => {
        const tTitle = task.title.trim().toLowerCase();
        if (tTitle === "goal" || tTitle === "full day") return;
        if (task.parent_id) {
            if (done) count++;
        } else if (done && !subtaskParentsChecked.has(task.id)) {
            count++;
        }
    });
    return count;
}

function renderMatrix(data, isRefitPass = false) {
    currentMatrixData = data;
    const isCollab = Boolean(data && data.is_collab);
    const table = document.getElementById("matrix-table");
    if (!table) return;
    const numDays = data.num_days;
    const days = data.days;
    const taskRows = data.matrix;
    const scope = data.scope || "monthly";
    const isMinimized = isMainGridMinimized(scope);

    if (scope === "yearly" && !isRefitPass) {
        taskRows.forEach(pRow => {
            const pt = pRow.task;
            if (!pt || pRow.is_goal || pRow.is_full_day || pt.parent_id) return;
            const subs = taskRows.filter(sr => sr.task && sr.task.parent_id === pt.id);
            if (subs.length === 0) return;
            for (let di = 0; di < numDays; di++) {
                const activeSubs = subs.filter(sr => isYearlyRowActiveInMonth(sr, di, data));
                if (activeSubs.length > 0) {
                    pRow.cells[di] = activeSubs.every(sr => Boolean(sr.cells[di]));
                }
            }
            pRow.total_completed = pRow.cells.filter(Boolean).length;
        });
    }
    const hiddenCategories = window.getHiddenCategorySet ? window.getHiddenCategorySet("goals") : new Set();

    const hiddenParentIds = new Set();
    taskRows.forEach(r => {
        const t = r.task;
        if (!t || r.is_goal || r.is_full_day || t.parent_id) return;
        const title = t.title.trim().toLowerCase();
        if (title === "goal" || title === "full day") return;
        const catKey = (t.category || "General").trim().toLowerCase();
        if (hiddenCategories.has(catKey)) {
            hiddenParentIds.add(t.id);
        }
    });

    const visibleTaskRows = taskRows.filter(r => {
        const t = r.task;
        if (!t) return false;
        if (hiddenParentIds.has(t.id) || (t.parent_id && hiddenParentIds.has(t.parent_id))) {
            return false;
        }
        return true;
    });

    const regularHabits = taskRows.filter(r => !r.is_goal && !r.is_full_day && !r.task.parent_id);
    const visibleRegularHabits = visibleTaskRows.filter(r => !r.is_goal && !r.is_full_day && !r.task.parent_id);
    const taskCountLabel = hiddenCategories.size > 0
        ? `${visibleRegularHabits.length}/${regularHabits.length} Tasks`
        : `${regularHabits.length} Tasks`;

    const isYearlyMode = data.scope === "yearly";
    const isFiltered = hiddenCategories.size > 0;
    const widths = computeResponsiveColumnWidths(numDays, visibleTaskRows, isYearlyMode, isFiltered);
    lastComputedMatrixWidths = widths;
    const exactTableWidth = `${widths.taskWidthNum + (numDays * widths.dayWidthNum) + widths.totalWidthNum}px`;
    table.style.setProperty("--task-col-width", widths.taskCol);
    table.style.setProperty("--day-col-width", widths.dayCol);
    table.style.setProperty("--total-col-width", widths.totalCol);
    table.style.width = exactTableWidth;

    let html = "";

    // 0. COLGROUP: Responsive Column Geometry
    html += `<colgroup>`;
    html += `<col style="width: ${widths.taskCol}; min-width: ${widths.taskCol}; max-width: ${widths.taskCol};">`;
    days.forEach(() => {
        html += `<col style="width: ${widths.dayCol}; min-width: ${widths.dayCol}; max-width: ${widths.dayCol};">`;
    });
    html += `<col style="width: ${widths.totalCol}; min-width: ${widths.totalCol}; max-width: ${widths.totalCol};">`;
    html += `</colgroup>`;

    // 1. THEAD: Header Block (Date Headers + Goal + Full Day)
    html += `<thead>`;

    // Row 1: Date Headers
    html += `<tr class="bg-slate-900 border-b border-slate-800">`;
    const cornerLabel = "Goals";
    html += `
        <th class="sticky-top-left bg-slate-900 border-r border-b border-slate-800 px-2 py-2 text-xs font-bold text-slate-300 overflow-hidden" style="border-left: 3.5px solid transparent !important;">
            <div class="flex items-center justify-between gap-1.5">
                <button type="button" onclick="toggleMainGridMinimize(event)" class="flex items-center gap-1 text-amber-400 font-extrabold tracking-wide uppercase whitespace-nowrap hover:text-amber-300 transition-colors cursor-pointer" title="${isMinimized ? 'Expand grid' : 'Minimise grid (show Goal only)'}">
                    <i data-lucide="${isMinimized ? 'chevron-right' : 'chevron-down'}" class="w-3.5 h-3.5 flex-shrink-0"></i>
                    <span>${cornerLabel}</span>
                </button>
                <div class="flex items-center gap-1 flex-shrink-0">
                    <span class="text-[10px] text-slate-400 px-1.5 py-0.5 rounded bg-slate-800 font-medium whitespace-nowrap">${taskCountLabel}</span>
                    <button type="button" id="category-filter-btn" onclick="toggleCategoryFilterMenu(event, this)" class="category-filter-btn h-5 px-1.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700/60 text-slate-300 text-[10px] font-medium flex items-center gap-1 transition-colors cursor-pointer flex-shrink-0" title="Filter tasks by category">
                        <i data-lucide="filter" class="w-3 h-3"></i>
                        <span id="category-filter-badge" class="category-filter-badge hidden text-[10px] font-bold leading-none">0</span>
                    </button>
                </div>
            </div>
        </th>
    `;
    days.forEach(d => {
        const weekendClass = (!isYearlyMode && d.is_weekend) ? "weekend-header text-amber-400/90 font-semibold" : "text-slate-300";
        const todayClass = d.is_today ? "today-header text-blue-400 font-bold" : "";
        if (isYearlyMode) {
            html += `
                <th class="sticky-header bg-slate-900 border-r border-b border-slate-800/60 text-center ${d.is_today ? 'p-[3px]' : 'p-1.5'} ${todayClass}" ${d.is_today ? 'style="height: 1px;"' : ''} title="${d.month_name} ${data.year}">
                    ${d.is_today
                        ? `<div class="today-pill w-full h-full flex items-center justify-center rounded-lg text-xs font-bold leading-none">${d.month_name}</div>`
                        : `<div class="text-xs font-bold leading-none py-1">${d.month_name}</div>`
                    }
                </th>
            `;
        } else {
            html += `
                <th class="sticky-header bg-slate-900 border-r border-b border-slate-800/60 text-center ${d.is_today ? 'p-[2px]' : 'p-1.5'} ${weekendClass} ${todayClass}" ${d.is_today ? 'style="height: 1px;"' : ''} title="${d.date} (${d.day_of_week})">
                    ${d.is_today
                        ? `<div class="today-pill w-full h-full flex flex-col items-center justify-center rounded-lg">
                               <div class="text-[10px] uppercase tracking-tighter opacity-85 leading-none">${d.day_letter}</div>
                               <div class="text-xs font-bold mt-0.5 leading-none">${d.day}</div>
                           </div>`
                        : `<div class="text-[10px] uppercase tracking-tighter opacity-70 leading-none">${d.day_letter}</div>
                           <div class="text-xs font-bold mt-0.5 leading-none">${d.day}</div>`
                    }
                </th>
            `;
        }
    });
    html += `
        <th class="sticky-summary-header bg-slate-900 border-l border-b border-slate-800 p-1 text-center text-xs font-bold text-slate-300">
            Total
        </th>
    </tr>`;

    // Render fixed Goal and Full Day rows inside thead!
    taskRows.forEach((row, rowIndex) => {
        const task = row.task;
        const isGoalTask = row.is_goal || task.title.trim().toLowerCase() === "goal";
        const isFullDayTask = row.is_full_day || task.title.trim().toLowerCase() === "full day";
        if ((isYearlyMode || isMinimized) && isFullDayTask) return;
        if (!isGoalTask && !isFullDayTask) return;

        const rowClass = isGoalTask ? "goal-row" : "fullday-row";
        const leftStickyClass = isGoalTask ? "sticky-goal-left border-r border-b border-slate-800" : "sticky-fullday-left border-r border-b-2 border-slate-700/80";
        const cellStickyClass = isGoalTask ? "sticky-goal-cell border-r border-b border-slate-800/60" : "sticky-fullday-cell border-r border-b-2 border-slate-700/80";
        const rightStickyClass = isGoalTask ? "sticky-goal-summary border-l border-b border-slate-800" : "sticky-fullday-summary border-l border-b-2 border-slate-700/80";
        const leftBorderColor = "transparent";

        html += `<tr id="task-row-${task.id}" class="${rowClass} transition-colors group select-none" data-task-id="${task.id}" data-row-index="${rowIndex}" ondragover="onFixedRowDragOver(event)" ondragleave="onFixedRowDragLeave(event)" ondrop="onFixedRowDrop(event)">`;

        // Left Sticky Cell: Task Title, Icon & Meta with vertical line accent on leftmost edge
        html += `
            <td class="${leftStickyClass} px-2 py-2 transition-colors" style="border-left: 3.5px solid ${leftBorderColor} !important;">
                <div class="flex items-center justify-between gap-1">
                    <div class="flex items-center gap-1.5 overflow-hidden flex-1 min-w-0">
                        <div class="p-1 flex items-center justify-center flex-shrink-0">
                            ${isGoalTask ? '<i data-lucide="target" class="w-3.5 h-3.5 text-amber-400"></i>' : '<i data-lucide="sun" class="w-3.5 h-3.5 text-amber-400"></i>'}
                        </div>
                        <div class="truncate flex-1 min-w-0">
                            <span class="font-bold text-xs sm:text-sm truncate block ${isGoalTask ? 'text-amber-400 font-black' : 'text-amber-300 font-bold'}">
                                ${isGoalTask ? 'Target' : task.title}
                            </span>
                        </div>
                    </div>
                    ${isGoalTask ? (() => {
                        const regularMain = taskRows.filter(r => {
                            const t = r.task;
                            if (!t) return false;
                            const title = t.title.trim().toLowerCase();
                            return !r.is_goal && !r.is_full_day && title !== "goal" && title !== "full day" && !t.parent_id;
                        });
                        let effectiveUnits = 0;
                        if (isYearlyMode) {
                            effectiveUnits = regularMain.length;
                        } else {
                            regularMain.forEach(r => {
                                const subCount = taskRows.filter(sr => sr.task && sr.task.parent_id === r.task.id).length;
                                effectiveUnits += subCount > 0 ? subCount : 1;
                            });
                        }
                        const maxGoalTarget = Math.max(1, Math.min(7, effectiveUnits));
                        const rawThreshold = Number(data.goal_threshold || (window.state ? window.state.goalThreshold : 3) || 3);
                        const selectedThreshold = Math.min(Math.max(1, rawThreshold), maxGoalTarget);
                        if (currentMatrixData) currentMatrixData._effectiveThreshold = selectedThreshold;
                        return `
                    <select id="goal-threshold-select" onchange="updateGoalThreshold(this.value)" onclick="event.stopPropagation()" class="flex-shrink-0 text-[11px] font-bold rounded cursor-pointer focus:outline-none" title="Auto-ticks Goal when this many tasks (or Full Day) are completed">
                        ${Array.from({ length: maxGoalTarget }, (_, i) => i + 1).map(n => `<option value="${n}" ${selectedThreshold === n ? 'selected' : ''}>${n}</option>`).join('')}
                    </select>
                    `;
                    })() : `
                    <span class="text-[10px] text-amber-400/80 px-1 py-0.5 rounded bg-amber-400/10 font-medium flex-shrink-0 whitespace-nowrap" title="If checked with >=1 task done, Goal counts as achieved">1 Task</span>
                    `}
                </div>
            </td>
        `;

        // Checkbox Cells for Days 1..N
        days.forEach((d, dayIndex) => {
            const isDone = row.cells[dayIndex] || false;
            if (isGoalTask) {
                const dayCount = computeDayRegularDoneCount(taskRows, dayIndex, data.archived_matrix || [], isYearlyMode);
                const domColor = isDone ? (getDayDominantColor(taskRows, dayIndex, data.archived_matrix || [], isYearlyMode) || "#eab308") : null;
                const goalStyle = isDone ? `background-color: ${domColor}; border-color: ${domColor}; box-shadow: 0 0 10px ${hexToRgba(domColor, 0.45)};` : "";
                html += `
                    <td class="text-center p-0 matrix-day-cell ${cellStickyClass}">
                        <div class="w-full h-full py-1.5 px-0.5 flex items-center justify-center">
                            <div id="goal-cell-${dayIndex}"
                                class="goal-count-box ${isDone ? 'achieved' : ''}"
                                style="${goalStyle}"
                                title="Target on ${d.date}: ${dayCount} completed (${isDone ? 'Achieved!' : 'Not achieved yet'})">${dayCount}</div>
                        </div>
                    </td>
                `;
            } else {
                let regDone = 0;
                taskRows.forEach(tr => {
                    const t = tr.task.title.trim().toLowerCase();
                    if (t !== "goal" && t !== "full day" && !tr.task.parent_id) {
                        if (tr.cells[dayIndex]) regDone++;
                    }
                });
                const canCheckFullDay = regDone >= 1;
                const isFullDayActive = isDone && canCheckFullDay;
                const fdColor = isFullDayActive ? (getDayDominantColor(taskRows, dayIndex, data.archived_matrix || [], isYearlyMode) || "#f59e0b") : null;

                html += `
                    <td class="text-center p-0 matrix-day-cell ${cellStickyClass}">
                        <div class="w-full h-full py-1.5 px-0.5 flex items-center justify-center">
                            <input type="checkbox" 
                                draggable="false"
                                id="fullday-cell-${dayIndex}"
                                class="matrix-checkbox ${canCheckFullDay ? 'cursor-pointer' : 'cursor-not-allowed opacity-30'}" 
                                ${isFullDayActive ? "checked" : ""} 
                                ${canCheckFullDay ? "" : "disabled"}
                                data-task-id="${task.id}" 
                                data-date="${d.date}" 
                                data-row-index="${rowIndex}" 
                                data-day-index="${dayIndex}"
                                onchange="onMatrixCellChange(this)"
                                style="${isFullDayActive ? `background-color: ${fdColor}; border-color: ${fdColor}; box-shadow: 0 0 8px ${hexToRgba(fdColor, 0.4)};` : ''}"
                                title="${canCheckFullDay ? `Full Day on ${d.date}: ${isFullDayActive ? 'Marked' : 'Check if 1 major habit took the entire day'}` : 'Check at least 1 habit first before marking Full Day'}">
                        </div>
                    </td>
                `;
            }
        });

        // Right Summary Cell
        html += `
            <td id="row-total-${rowIndex}" class="${rightStickyClass} p-1 text-center text-xs font-semibold text-slate-200 whitespace-nowrap">
                <span class="font-bold ${isGoalTask ? 'text-amber-400' : 'text-amber-500'} text-xs">${row.total_completed}</span><span class="text-slate-500 text-[10px] font-normal">/${numDays}</span>
            </td>
        </tr>`;
    });

    html += `</thead>`;

    // 2. TBODY: Regular Habit Rows (hidden when grid is minimised)
    html += `<tbody id="matrix-tbody" class="divide-y divide-slate-800/60">`;

    if (!isMinimized) taskRows.forEach((row, rowIndex) => {
        const task = row.task;
        const isGoalTask = row.is_goal || task.title.trim().toLowerCase() === "goal";
        const isFullDayTask = row.is_full_day || task.title.trim().toLowerCase() === "full day";
        if (isGoalTask || isFullDayTask) return; // Already rendered in thead!
        if (hiddenParentIds.has(task.id) || (task.parent_id && hiddenParentIds.has(task.parent_id))) return;

        const isSubtask = Boolean(row.is_subtask || task.parent_id);
        const collapsedSet = getCollapsedSubtaskSet();
        const isParentCollapsed = isSubtask && task.parent_id && collapsedSet.has(task.parent_id);
        const hiddenClass = isParentCollapsed ? "hidden" : "";

        // Check if this parent has subtasks
        const subtasks = !isSubtask ? taskRows.filter(r => r.task.parent_id === task.id) : [];
        const hasSubtasks = subtasks.length > 0;
        const isCollapsed = hasSubtasks && collapsedSet.has(task.id);

        const rowClass = isSubtask ? "subtask-row select-none" : "hover:bg-slate-800/30 select-none";
        const leftStickyClass = isSubtask 
            ? "sticky-col border-r border-b border-slate-800/60" 
            : "sticky-col border-r border-b border-slate-800/60 bg-slate-900 group-hover:bg-slate-800/80";
        const cellStickyClass = "border-r border-b border-slate-800/60";
        const rightStickyClass = isSubtask 
            ? "sticky-summary-col border-l border-b border-slate-800/60" 
            : "sticky-summary-col border-l border-b border-slate-800/60 bg-slate-900 group-hover:bg-slate-800/80";
        const draggableAttr = isCollab ? '' : `draggable="true" data-task-id="${task.id}" data-parent-id="${task.parent_id || ''}" data-row-index="${rowIndex}" ondragstart="onTaskDragStart(event)" ondragover="onTaskDragOver(event)" ondragleave="onTaskDragLeave(event)" ondrop="onTaskDrop(event)" ondragend="onTaskDragEnd(event)"`;

        html += `<tr id="task-row-${task.id}" class="${rowClass} ${hiddenClass} transition-colors group" ${draggableAttr}>`;

        // Left Sticky Cell: Task Title, Grip Handle, Collapse Toggle & Meta with category vertical line on leftmost edge
        const taskBorderColor = task.color || (isSubtask ? '#60a5fa' : '#3b82f6');
        const hasDescClass = (task.description || "").trim() ? "has-task-desc" : "";
        html += `
            <td class="${leftStickyClass} ${hasDescClass} px-2 py-2 transition-colors" style="border-left: 3.5px solid ${taskBorderColor} !important;">
                <div class="flex items-center justify-between gap-1">
                    <div class="flex items-center gap-1.5 overflow-hidden flex-1 min-w-0 ${isSubtask ? 'pl-4' : ''}">
                        <div class="drag-handle p-1 text-slate-500 hover:text-white rounded transition-colors flex items-center justify-center opacity-40 group-hover:opacity-100 flex-shrink-0" title="${isCollab ? 'Shared task' : (isSubtask ? 'Drag to reorder subtask position' : 'Drag to reorder task position')}">
                            <i data-lucide="grip-vertical" class="w-3.5 h-3.5"></i>
                        </div>
                        ${isSubtask ? `<i data-lucide="corner-down-right" class="w-3.5 h-3.5 text-blue-400/80 flex-shrink-0"></i>` : ''}
                        <div class="truncate flex-1 min-w-0 ${hasSubtasks ? 'cursor-pointer select-none' : ''}" ${hasSubtasks ? `onclick="toggleParentSubtasks(${task.id}, event)" data-gp-tooltip="${isCollapsed ? `Click to show ${subtasks.length} subtask${subtasks.length > 1 ? 's' : ''}` : `Click to hide ${subtasks.length} subtask${subtasks.length > 1 ? 's' : ''}`}"` : ''}>
                            <div class="flex items-center gap-1 truncate">
                                <span class="${isSubtask ? 'text-xs text-slate-300 font-normal leading-tight truncate' : 'font-bold text-xs sm:text-sm text-slate-100 truncate'}">
                                    ${task.title}
                                </span>
                            </div>
                            ${!isSubtask ? `<span class="text-[10px] text-slate-400 block truncate leading-tight mt-0.5">${task.category || 'General'}</span>` : ''}
                        </div>
                    </div>
                    <div class="flex items-center gap-1 flex-shrink-0">
                        ${hasSubtasks ? `
                        <button type="button" draggable="false" onclick="toggleParentSubtasks(${task.id}, event)" class="min-w-[20px] h-5 px-1.5 rounded-full bg-blue-500/15 hover:bg-blue-500/25 text-blue-400 text-[11px] font-bold flex items-center justify-center transition-colors select-none" title="${isCollapsed ? `Show ${subtasks.length} subtask${subtasks.length > 1 ? 's' : ''}` : `Hide ${subtasks.length} subtask${subtasks.length > 1 ? 's' : ''}`}">
                            ${subtasks.length}
                        </button>
                        ` : ''}
                        <button draggable="false" onclick='event.stopPropagation(); openEditTaskModal(${JSON.stringify(task).replace(/'/g, "&apos;")})' class="p-1 hover:text-white text-slate-400 rounded transition-colors" title="${isSubtask ? 'Edit Subtask' : 'Edit Task'}">
                            <i data-lucide="more-horizontal" class="w-3.5 h-3.5"></i>
                        </button>
                    </div>
                </div>
            </td>
        `;

        // Checkbox Cells for Days 1..N
        days.forEach((d, dayIndex) => {
            const isDone = row.cells[dayIndex] || false;
            const weekendCellClass = d.is_weekend ? "weekend-cell" : "";
            const todayCellClass = d.is_today ? "today-cell" : "";
            const isMonthActive = isYearlyRowActiveInMonth(row, dayIndex, data);

            if (!isMonthActive) {
                html += `<td class="text-center p-0 matrix-day-cell ${cellStickyClass} ${weekendCellClass} ${todayCellClass}"></td>`;
                return;
            }

            const attrBy = (row.attribution && row.attribution[d.date]) ? String(row.attribution[d.date]) : "";
            const currentUname = (window.state && window.state.user && window.state.user.username) ? String(window.state.user.username).toLowerCase() : "";
            const isLockedByOther = Boolean(isCollab && isDone && attrBy && currentUname && attrBy.toLowerCase() !== currentUname);
            const cellTitle = isLockedByOther
                ? `Checked by @${attrBy} (only @${attrBy} can edit)`
                : (attrBy ? `Checked by @${attrBy} on ${d.date}` : `${task.title} on ${d.date}`);

            html += `
                <td class="text-center p-0 matrix-day-cell ${cellStickyClass} ${weekendCellClass} ${todayCellClass}">
                    <div class="w-full h-full py-1.5 px-0.5 flex items-center justify-center">
                        <input type="checkbox" 
                            draggable="false"
                            class="matrix-checkbox ${isLockedByOther ? 'cursor-not-allowed opacity-75' : ''}" 
                            ${isDone ? "checked" : ""} 
                            ${isLockedByOther ? "disabled" : ""}
                            data-task-id="${task.id}" 
                            data-date="${d.date}" 
                            data-row-index="${rowIndex}" 
                            data-day-index="${dayIndex}"
                            onchange="onMatrixCellChange(this)"
                            style="${(isDone && !isSubtask) ? `background-color: ${task.color || '#3b82f6'}; border-color: ${task.color || '#3b82f6'};` : ''}"
                            title="${cellTitle.replace(/"/g, '&quot;')}">
                    </div>
                </td>
            `;
        });

        // Right Sticky Cell: Row Total with fraction (e.g. 4/31)
        html += `
            <td id="row-total-${rowIndex}" class="${rightStickyClass} p-1 text-center text-xs font-semibold text-slate-200 whitespace-nowrap">
                <span class="font-bold text-white text-xs">${row.total_completed}</span><span class="text-slate-500 text-[10px] font-normal">/${numDays}</span>
            </td>
        `;

        html += `</tr>`;
    });

    if (!isMinimized && isCollab && regularHabits.length === 0) {
        html += `<tr><td colspan="${numDays + 2}" class="p-0"><div class="sticky left-0 py-10 px-4 text-center text-xs text-slate-500" style="width: ${widths.containerWidth}px; max-width: 100%;">No shared tasks yet. Click <strong class="text-slate-300">Task</strong> to create one.</div></td></tr>`;
    }

    html += `</tbody>`;
    table.innerHTML = html;
    renderArchiveGrid(data, widths, isYearlyMode);
    const scrollWrapper = document.getElementById("matrix-scroll-wrapper");
    if (!isRefitPass && scrollWrapper && scrollWrapper.clientWidth !== widths.containerWidth) {
        renderMatrix(data, true);
        return;
    }
    lucide.createIcons();
    if (window.initCustomSelects) window.initCustomSelects();
    if (window.renderCategoryFilterMenu) window.renderCategoryFilterMenu();

    const monthKey = `${data.scope || 'monthly'}-${data.year}-${data.month}`;
    const todayIndex = days.findIndex(d => d.is_today);
    if (todayIndex !== -1) {
        lastScrolledMonthKey = monthKey;
        scrollTodayIntoView(widths, todayIndex);
    } else if (lastScrolledMonthKey !== monthKey) {
        lastScrolledMonthKey = monthKey;
        const wrapper = document.getElementById("matrix-scroll-wrapper");
        if (wrapper) wrapper.scrollLeft = 0;
    }
}

window.rerenderMatrix = function() {
    if (currentMatrixData) {
        renderMatrix(currentMatrixData);
    }
};

function renderArchiveGrid(data, widths, isYearlyMode) {
    const container = document.getElementById("archive-grid-container");
    const body = document.getElementById("archive-grid-body");
    const table = document.getElementById("archive-matrix-table");
    if (!container || !body || !table) return;

    const allArchivedRows = data.archived_matrix || [];
    const scope = data.scope || "monthly";
    const minimized = isArchiveGridMinimized(scope);
    const hiddenCategories = window.getHiddenCategorySet ? window.getHiddenCategorySet("archive") : new Set();

    const visibleArchivedRows = allArchivedRows.filter(row => {
        const t = row.task;
        if (!t) return false;
        const isSub = Boolean(row.is_subtask || t.parent_id);
        const catKey = (isSub ? (row.parent_category || "General") : (t.category || "General")).trim().toLowerCase();
        if (hiddenCategories.has(catKey)) return false;
        return true;
    });

    const totalArchCount = allArchivedRows.filter(r => !r.is_subtask).length;
    const visArchCount = visibleArchivedRows.filter(r => !r.is_subtask).length;
    const archCountLabel = hiddenCategories.size > 0
        ? `${visArchCount}/${totalArchCount} Tasks`
        : `${totalArchCount} Tasks`;

    body.classList.remove("hidden");

    const numDays = data.num_days;
    const days = data.days || [];
    const exactArchWidth = `${widths.taskWidthNum + (numDays * widths.dayWidthNum) + widths.totalWidthNum}px`;
    table.style.setProperty("--task-col-width", widths.taskCol);
    table.style.setProperty("--day-col-width", widths.dayCol);
    table.style.setProperty("--total-col-width", widths.totalCol);
    table.style.width = exactArchWidth;

    let html = `<colgroup>`;
    html += `<col style="width: ${widths.taskCol}; min-width: ${widths.taskCol}; max-width: ${widths.taskCol};">`;
    days.forEach(() => {
        html += `<col style="width: ${widths.dayCol}; min-width: ${widths.dayCol}; max-width: ${widths.dayCol};">`;
    });
    html += `<col style="width: ${widths.totalCol}; min-width: ${widths.totalCol}; max-width: ${widths.totalCol};">`;
    html += `</colgroup>`;

    html += `<thead><tr class="bg-slate-900 border-b border-slate-800">`;
    html += `
        <th class="sticky-top-left bg-slate-900 border-r border-b border-slate-800 px-2 py-2 text-xs font-bold text-slate-300 overflow-hidden" style="border-left: 3.5px solid transparent !important;">
            <div class="flex items-center justify-between gap-1.5">
                <button type="button" onclick="toggleArchiveGridMinimize(event)" class="flex items-center gap-1 text-amber-400 font-extrabold tracking-wide uppercase whitespace-nowrap hover:text-amber-300 transition-colors cursor-pointer" title="${minimized ? 'Expand Archive' : 'Minimise Archive'}">
                    <i data-lucide="${minimized ? 'chevron-right' : 'chevron-down'}" class="w-3.5 h-3.5 flex-shrink-0"></i>
                    <span>Archive</span>
                </button>
                <div class="flex items-center gap-1 flex-shrink-0">
                    <span class="text-[10px] text-slate-400 px-1.5 py-0.5 rounded bg-slate-800 font-medium whitespace-nowrap">${archCountLabel}</span>
                    <button type="button" id="archive-category-filter-btn" onclick="toggleCategoryFilterMenu(event, this, 'archive')" class="category-filter-btn h-5 px-1.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700/60 text-slate-300 text-[10px] font-medium flex items-center gap-1 transition-colors cursor-pointer flex-shrink-0" title="Filter archived tasks by category">
                        <i data-lucide="filter" class="w-3 h-3"></i>
                        <span class="category-filter-badge hidden text-[10px] font-bold leading-none">0</span>
                    </button>
                </div>
            </div>
        </th>
    `;
    days.forEach(d => {
        const weekendClass = (!isYearlyMode && d.is_weekend) ? "weekend-header text-amber-400/90 font-semibold" : "text-slate-300";
        const todayClass = d.is_today ? "today-header text-blue-400 font-bold" : "";
        if (isYearlyMode) {
            html += `
                <th class="sticky-header bg-slate-900 border-r border-b border-slate-800/60 text-center ${d.is_today ? 'p-[3px]' : 'p-1.5'} ${todayClass}" ${d.is_today ? 'style="height: 1px;"' : ''} title="${d.month_name} ${data.year}">
                    ${d.is_today
                        ? `<div class="today-pill w-full h-full flex items-center justify-center rounded-lg text-xs font-bold leading-none">${d.month_name}</div>`
                        : `<div class="text-xs font-bold leading-none py-1">${d.month_name}</div>`
                    }
                </th>
            `;
        } else {
            html += `
                <th class="sticky-header bg-slate-900 border-r border-b border-slate-800/60 text-center ${d.is_today ? 'p-[2px]' : 'p-1.5'} ${weekendClass} ${todayClass}" ${d.is_today ? 'style="height: 1px;"' : ''} title="${d.date} (${d.day_of_week})">
                    ${d.is_today
                        ? `<div class="today-pill w-full h-full flex flex-col items-center justify-center rounded-lg">
                               <div class="text-[10px] uppercase tracking-tighter opacity-85 leading-none">${d.day_letter}</div>
                               <div class="text-xs font-bold mt-0.5 leading-none">${d.day}</div>
                           </div>`
                        : `<div class="text-[10px] uppercase tracking-tighter opacity-70 leading-none">${d.day_letter}</div>
                           <div class="text-xs font-bold mt-0.5 leading-none">${d.day}</div>`
                    }
                </th>
            `;
        }
    });
    html += `<th class="sticky-summary-header bg-slate-900 border-l border-b border-slate-800 p-1 text-center text-xs font-bold text-slate-300">Total</th></tr></thead>`;

    html += `<tbody class="divide-y divide-slate-800/60">`;
    if (!minimized) {
        if (visibleArchivedRows.length === 0) {
            html += `<tr><td colspan="${numDays + 2}" class="p-0"><div class="sticky left-0 py-5 px-4 text-center text-xs text-slate-500" style="width: ${widths.containerWidth}px; max-width: 100%;">No tasks archived for this period.</div></td></tr>`;
        } else {
            const collapsedSet = getCollapsedSubtaskSet();
            const archivedParentIds = new Set(
                visibleArchivedRows.filter(r => !r.is_subtask && !r.task.parent_id).map(r => r.task.id)
            );

            visibleArchivedRows.forEach(row => {
                const task = row.task;
                const isSub = Boolean(row.is_subtask || task.parent_id);
                const parentInArchive = isSub && task.parent_id && archivedParentIds.has(task.parent_id);
                const isParentCollapsed = parentInArchive && collapsedSet.has(task.parent_id);
                const hiddenClass = isParentCollapsed ? "hidden" : "";

                const archSubtasks = !isSub ? visibleArchivedRows.filter(r => r.task.parent_id === task.id) : [];
                const hasSubtasks = archSubtasks.length > 0;
                const isCollapsed = hasSubtasks && collapsedSet.has(task.id);

                const taskBorderColor = task.color || (isSub ? '#60a5fa' : '#64748b');
                const entries = row.archive_entries || [];
                const firstEntry = entries[0];
                let periodLabel = firstEntry ? (firstEntry.label || "") : "";
                if (periodLabel.includes(" – ")) {
                    const parts = periodLabel.split(" – ");
                    if (parts.length === 2 && parts[0].trim() === parts[1].trim()) {
                        periodLabel = parts[0].trim();
                    }
                }
                const parentTaskObj = (isSub && task.parent_id)
                    ? ((data.tasks || []).find(t => t.id === task.parent_id) || ((data.matrix || []).find(r => r.task && r.task.id === task.parent_id) || {}).task)
                    : null;
                const resolvedParentTitle = row.parent_title || (parentTaskObj ? parentTaskObj.title : null);
                const resolvedParentCategory = row.parent_category || (parentTaskObj ? parentTaskObj.category : null);
                const categoryLabel = task.category || resolvedParentCategory || "General";

                const rowClass = parentInArchive ? "subtask-row" : "hover:bg-slate-800/30";
                const leftStickyClass = parentInArchive
                    ? "sticky-col border-r border-b border-slate-800/60"
                    : "sticky-col border-r border-b border-slate-800/60 bg-slate-900 group-hover:bg-slate-800/80";

                let subtitleHtml = "";
                if (!isSub) {
                    subtitleHtml = `<div class="text-[10px] text-slate-400 truncate leading-tight mt-0.5">${categoryLabel}</div>${periodLabel ? `<div class="text-[10px] text-amber-400/80 truncate leading-tight mt-0.5">${periodLabel}</div>` : ''}`;
                } else if (!parentInArchive) {
                    subtitleHtml = `${resolvedParentTitle ? `<div class="text-[10px] text-blue-400 font-medium truncate leading-tight mt-0.5">From ${resolvedParentTitle}</div>` : ''}${periodLabel ? `<div class="text-[10px] text-amber-400/80 truncate leading-tight mt-0.5">${periodLabel}</div>` : ''}`;
                }

                html += `<tr class="${rowClass} ${hiddenClass} opacity-85 hover:opacity-100 transition-opacity group">`;
                html += `
                    <td class="${leftStickyClass} px-2 py-2 transition-colors" style="border-left: 3.5px solid ${taskBorderColor} !important;">
                        <div class="flex items-center justify-between gap-1">
                            <div class="flex items-center gap-1.5 overflow-hidden flex-1 min-w-0 ${parentInArchive ? 'pl-4' : ''}">
                                ${(firstEntry && !parentInArchive) ? `
                                <button type="button" onclick="unarchiveTaskPeriod(${firstEntry.id})" class="p-1 text-emerald-400/80 hover:text-emerald-300 hover:bg-emerald-500/15 rounded transition-colors flex items-center justify-center flex-shrink-0 cursor-pointer" title="Restore from archive (${periodLabel})">
                                    <i data-lucide="rotate-ccw" class="w-3.5 h-3.5"></i>
                                </button>
                                ` : ''}
                                ${isSub ? '<i data-lucide="corner-down-right" class="w-3.5 h-3.5 text-blue-400/80 flex-shrink-0"></i>' : ''}
                                <div class="truncate flex-1 min-w-0 ${hasSubtasks ? 'cursor-pointer select-none' : ''}" ${hasSubtasks ? `onclick="toggleParentSubtasks(${task.id}, event)" title="${isCollapsed ? `Click to show ${archSubtasks.length} subtask${archSubtasks.length > 1 ? 's' : ''}` : `Click to hide ${archSubtasks.length} subtask${archSubtasks.length > 1 ? 's' : ''}`}"` : ''}>
                                    <div class="flex items-center gap-1 truncate">
                                        <span class="${parentInArchive ? 'text-xs text-slate-300 font-normal leading-tight truncate' : 'font-bold text-xs text-slate-200 truncate'}">${task.title}</span>
                                    </div>
                                    ${subtitleHtml}
                                </div>
                            </div>
                            ${(hasSubtasks || (firstEntry && !parentInArchive)) ? `
                            <div class="flex items-center gap-1 flex-shrink-0">
                                ${hasSubtasks ? `
                                <button type="button" draggable="false" onclick="toggleParentSubtasks(${task.id}, event)" class="min-w-[20px] h-5 px-1.5 rounded-full bg-blue-500/15 hover:bg-blue-500/25 text-blue-400 text-[11px] font-bold flex items-center justify-center transition-colors select-none" title="${isCollapsed ? `Show ${archSubtasks.length} subtask${archSubtasks.length > 1 ? 's' : ''}` : `Hide ${archSubtasks.length} subtask${archSubtasks.length > 1 ? 's' : ''}`}">
                                    ${archSubtasks.length}
                                </button>
                                ` : ''}
                                ${(firstEntry && !parentInArchive) ? `
                                <button type="button" draggable="false" onclick='event.stopPropagation(); openEditArchivePeriodModal(${JSON.stringify({ id: firstEntry.id, title: task.title, start_month: firstEntry.start_month || null, end_month: firstEntry.end_month || null }).replace(/'/g, "&apos;")})' class="p-1 hover:text-white text-slate-400 rounded transition-colors cursor-pointer" title="Edit archive period">
                                    <i data-lucide="more-horizontal" class="w-3.5 h-3.5"></i>
                                </button>
                                ` : ''}
                            </div>
                            ` : ''}
                        </div>
                    </td>
                `;
                days.forEach((d, dayIndex) => {
                    const isDone = row.cells[dayIndex] || false;
                    const weekendCellClass = (!isYearlyMode && d.is_weekend) ? "weekend-cell" : "";
                    const todayCellClass = d.is_today ? "today-cell" : "";
                    let isMonthArchived = true;
                    if (isYearlyMode) {
                        if (row.archived_months) {
                            isMonthArchived = row.archived_months[dayIndex] !== false;
                        } else {
                            const ym = (d.date || "").slice(0, 7);
                            isMonthArchived = entries.some(a => isYmInRange(ym, a.start_month, a.end_month));
                        }
                    }
                    if (!isMonthArchived) {
                        html += `<td class="text-center p-0 matrix-day-cell border-r border-b border-slate-800/60 ${weekendCellClass} ${todayCellClass}"></td>`;
                        return;
                    }
                    html += `
                        <td class="text-center p-0 matrix-day-cell border-r border-b border-slate-800/60 ${weekendCellClass} ${todayCellClass}">
                            <div class="w-full h-full py-1.5 px-0.5 flex items-center justify-center">
                                <input type="checkbox" disabled class="matrix-checkbox cursor-not-allowed opacity-40" ${isDone ? "checked" : ""}>
                            </div>
                        </td>
                    `;
                });
                html += `
                    <td class="sticky-summary-col border-l border-b border-slate-800/60 bg-slate-900 p-1 text-center text-xs font-semibold text-slate-400 whitespace-nowrap">
                        <span>${row.total_completed}</span><span class="text-slate-600 text-[10px] font-normal">/${numDays}</span>
                    </td>
                </tr>`;
            });
        }
    }
    html += `</tbody>`;
    table.innerHTML = html;
    syncMatrixHorizontalScroll();
    const mainWrap = document.getElementById("matrix-scroll-wrapper");
    const archWrap = document.getElementById("archive-grid-body");
    if (mainWrap && archWrap) {
        archWrap.scrollLeft = mainWrap.scrollLeft;
    }
}

let _scrollSyncBound = false;
let _isSyncingScroll = false;
function syncMatrixHorizontalScroll() {
    if (_scrollSyncBound) return;
    const mainWrap = document.getElementById("matrix-scroll-wrapper");
    const archWrap = document.getElementById("archive-grid-body");
    if (!mainWrap || !archWrap) return;
    _scrollSyncBound = true;

    mainWrap.addEventListener("scroll", () => {
        if (_isSyncingScroll) return;
        _isSyncingScroll = true;
        archWrap.scrollLeft = mainWrap.scrollLeft;
        requestAnimationFrame(() => { _isSyncingScroll = false; });
    });

    archWrap.addEventListener("scroll", () => {
        if (_isSyncingScroll) return;
        _isSyncingScroll = true;
        mainWrap.scrollLeft = archWrap.scrollLeft;
        requestAnimationFrame(() => { _isSyncingScroll = false; });
    });
}

function hexToRgba(hex, alpha) {
    if (!hex || typeof hex !== "string") return `rgba(234, 179, 8, ${alpha})`;
    let c = hex.trim().replace(/^#/, "");
    if (c.length === 3) c = c.split("").map(ch => ch + ch).join("");
    if (!/^[0-9a-fA-F]{6}$/.test(c)) return `rgba(234, 179, 8, ${alpha})`;
    const r = parseInt(c.slice(0, 2), 16);
    const g = parseInt(c.slice(2, 4), 16);
    const b = parseInt(c.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function getDayDominantColor(rows, dayIndex, archivedRows = [], isYearly = false) {
    const allRows = [...(rows || []), ...(archivedRows || [])];
    const parentColorById = new Map();
    const subtaskParentsChecked = new Set();

    allRows.forEach(r => {
        if (!r || !r.task) return;
        const t = (r.task.title || "").trim().toLowerCase();
        if (t === "goal" || t === "full day") return;
        if (!r.task.parent_id && r.task.color) {
            parentColorById.set(r.task.id, r.task.color);
        }
        if (r.task.parent_id && r.cells && r.cells[dayIndex]) {
            subtaskParentsChecked.add(r.task.parent_id);
        }
    });

    const stats = new Map();
    allRows.forEach((r, idx) => {
        if (!r || !r.task || !r.cells || !r.cells[dayIndex]) return;
        const t = (r.task.title || "").trim().toLowerCase();
        if (t === "goal" || t === "full day") return;
        if (isYearly) {
            if (r.task.parent_id) return;
        } else {
            if (!r.task.parent_id && subtaskParentsChecked.has(r.task.id)) return;
        }
        const rawColor = r.task.parent_id
            ? (parentColorById.get(r.task.parent_id) || r.task.color || "#3b82f6")
            : (r.task.color || "#3b82f6");
        const key = String(rawColor).trim().toLowerCase();
        const prev = stats.get(key);
        if (prev) {
            prev.count += 1;
        } else {
            stats.set(key, { color: rawColor, count: 1, firstIdx: idx });
        }
    });

    let best = null;
    stats.forEach(entry => {
        if (
            !best ||
            entry.count > best.count ||
            (entry.count === best.count && entry.firstIdx < best.firstIdx)
        ) {
            best = entry;
        }
    });
    return best ? best.color : null;
}

async function onMatrixCellChange(checkbox) {
    const taskId = parseInt(checkbox.dataset.taskId);
    const dateStr = checkbox.dataset.date;
    if (currentMatrixData && currentMatrixData.is_collab) {
        if (window.toggleCollabCell) {
            await window.toggleCollabCell(taskId, dateStr, checkbox);
        }
        return;
    }
    const numDays = (currentMatrixData && currentMatrixData.num_days) || 31;
    const rowIndex = parseInt(checkbox.dataset.rowIndex);
    const dayIndex = parseInt(checkbox.dataset.dayIndex);
    const isChecked = checkbox.checked;

    const task = currentMatrixData.matrix[rowIndex].task;
    const taskTitle = task.title.trim().toLowerCase();

    // Check count of regular habits completed on this date (subtasks count as 1 each; parent counts if no subtask checked)
    let regularDoneOnThisDay = 0;
    let fullDayRowIndex = -1;
    let goalRowIndex = -1;

    const subtaskParentsChecked = new Set();
    currentMatrixData.matrix.forEach(r => {
        if (r.task.parent_id && r.cells[dayIndex]) {
            subtaskParentsChecked.add(r.task.parent_id);
        }
    });

    currentMatrixData.matrix.forEach((r, idx) => {
        const t = r.task.title.trim().toLowerCase();
        if (t === "goal") {
            goalRowIndex = idx;
        } else if (t === "full day") {
            fullDayRowIndex = idx;
        } else if (r.task.parent_id) {
            if (r.cells[dayIndex]) regularDoneOnThisDay++;
        } else {
            if (r.cells[dayIndex] && !subtaskParentsChecked.has(r.task.id)) {
                regularDoneOnThisDay++;
            }
        }
    });

    // Guard: 'Full Day' cannot be checked if 0 regular tasks are checked
    if (taskTitle === "full day" && isChecked && regularDoneOnThisDay === 0) {
        checkbox.checked = false;
        checkbox.style.backgroundColor = "transparent";
        checkbox.style.borderColor = "rgba(148, 163, 184, 0.4)";
        checkbox.style.boxShadow = "none";
        currentMatrixData.matrix[rowIndex].cells[dayIndex] = false;
        showToast("At least 1 habit must be checked before marking Full Day", "error");
        return;
    }

    // Guard: Cannot untick a parent task while subtasks block it
    const isYearlyScope = Boolean(currentMatrixData && currentMatrixData.scope === "yearly");
    if (!task.parent_id && !isChecked && taskTitle !== "goal" && taskTitle !== "full day") {
        const activeSubs = currentMatrixData.matrix.filter(r =>
            r.task && r.task.parent_id === taskId &&
            (!isYearlyScope || isYearlyRowActiveInMonth(r, dayIndex, currentMatrixData))
        );
        const blockedBySubtasks = isYearlyScope
            ? (activeSubs.length > 0 && activeSubs.every(r => r.cells[dayIndex]))
            : activeSubs.some(r => r.cells[dayIndex]);
        if (blockedBySubtasks) {
            checkbox.checked = true;
            checkbox.style.backgroundColor = task.color || "#3b82f6";
            checkbox.style.borderColor = task.color || "#3b82f6";
            currentMatrixData.matrix[rowIndex].cells[dayIndex] = true;
            showToast(isYearlyScope ? "Cannot uncheck a task while all of its subtasks are checked" : "Cannot uncheck a task while any of its subtasks are checked", "error");
            return;
        }
    }

    if (taskTitle === "full day") {
        if (isChecked) {
            const fdColor = getDayDominantColor(currentMatrixData.matrix, dayIndex, currentMatrixData.archived_matrix || [], isYearlyScope) || "#f59e0b";
            checkbox.style.backgroundColor = fdColor;
            checkbox.style.borderColor = fdColor;
            checkbox.style.boxShadow = `0 0 8px ${hexToRgba(fdColor, 0.4)}`;
        } else {
            checkbox.style.backgroundColor = "transparent";
            checkbox.style.borderColor = "rgba(148, 163, 184, 0.4)";
            checkbox.style.boxShadow = "none";
        }
    } else if (task.parent_id) {
        // Subtask checkboxes remain uncolored (neutral slate styled in CSS)
        checkbox.style.backgroundColor = "";
        checkbox.style.borderColor = "";
    } else {
        if (isChecked) {
            checkbox.style.backgroundColor = task.color || "#3b82f6";
            checkbox.style.borderColor = task.color || "#3b82f6";
        } else {
            checkbox.style.backgroundColor = "transparent";
            checkbox.style.borderColor = "rgba(148, 163, 184, 0.4)";
        }
    }

    // Update memory representation for this task
    currentMatrixData.matrix[rowIndex].cells[dayIndex] = isChecked;

    // Recalculate row total count only
    let newRowTotal = 0;
    currentMatrixData.matrix[rowIndex].cells.forEach(c => {
        if (c) newRowTotal++;
    });
    currentMatrixData.matrix[rowIndex].total_completed = newRowTotal;

    const rowTotalCell = document.getElementById(`row-total-${rowIndex}`);
    if (rowTotalCell) {
        const isGoalTask = taskTitle === "goal";
        const totalColorClass = isGoalTask ? "text-amber-400" : (taskTitle === "full day" ? "text-amber-500" : "text-white");
        rowTotalCell.innerHTML = `<span class="font-bold ${totalColorClass} text-sm">${newRowTotal}</span><span class="text-slate-500 text-[11px] font-normal">/${numDays}</span>`;
    }

    // Automatic parent tick/untick:
    // - Monthly: ticking any subtask ticks the parent; unticking the last checked subtask unticks the parent
    // - Yearly: parent is ticked automatically iff ALL active subtasks in that month are ticked
    if (task.parent_id) {
        const parentRowIndex = currentMatrixData.matrix.findIndex(r => r.task.id === task.parent_id);
        if (parentRowIndex !== -1) {
            const parentRow = currentMatrixData.matrix[parentRowIndex];
            let targetParentState = true;
            if (isYearlyScope) {
                const siblingSubs = currentMatrixData.matrix.filter(r =>
                    r.task && r.task.parent_id === task.parent_id &&
                    isYearlyRowActiveInMonth(r, dayIndex, currentMatrixData)
                );
                targetParentState = siblingSubs.length > 0 && siblingSubs.every(r => r.cells[dayIndex]);
            } else {
                const siblingSubs = currentMatrixData.matrix.filter(r =>
                    r.task && r.task.parent_id === task.parent_id
                );
                targetParentState = isChecked ? true : siblingSubs.some(r => r.cells[dayIndex]);
            }
            if (Boolean(parentRow.cells[dayIndex]) !== targetParentState) {
                parentRow.cells[dayIndex] = targetParentState;
                const parentCb = document.querySelector(`input[data-task-id="${task.parent_id}"][data-day-index="${dayIndex}"]`);
                if (parentCb) {
                    parentCb.checked = targetParentState;
                    parentCb.style.backgroundColor = targetParentState ? (parentRow.task.color || "#3b82f6") : "transparent";
                    parentCb.style.borderColor = targetParentState ? (parentRow.task.color || "#3b82f6") : "rgba(148, 163, 184, 0.4)";
                }
                let pTotal = 0;
                parentRow.cells.forEach(c => { if (c) pTotal++; });
                parentRow.total_completed = pTotal;
                const pTotalEl = document.getElementById(`row-total-${parentRowIndex}`);
                if (pTotalEl) {
                    pTotalEl.innerHTML = `<span class="font-bold text-white text-sm">${pTotal}</span><span class="text-slate-500 text-[11px] font-normal">/${numDays}</span>`;
                }
            }
        }
    }

    // Recount regular habits after modification (subtasks count as 1 each in monthly; main tasks only in yearly)
    regularDoneOnThisDay = computeDayRegularDoneCount(currentMatrixData.matrix, dayIndex, currentMatrixData.archived_matrix || [], isYearlyScope);
    let isFullDayCheckedOnThisDay = false;
    currentMatrixData.matrix.forEach(r => {
        if (r.task.title.trim().toLowerCase() === "full day") {
            isFullDayCheckedOnThisDay = Boolean(r.cells[dayIndex]);
        }
    });

    // Dynamically update Full Day checkbox status and state on this day
    const fullDayCb = document.getElementById(`fullday-cell-${dayIndex}`);
    if (fullDayCb && fullDayRowIndex !== -1) {
        if (regularDoneOnThisDay === 0) {
            // Cannot be checked; disable and uncheck if previously checked
            fullDayCb.checked = false;
            fullDayCb.disabled = true;
            fullDayCb.classList.remove('cursor-pointer');
            fullDayCb.classList.add('cursor-not-allowed', 'opacity-30');
            fullDayCb.style.backgroundColor = "transparent";
            fullDayCb.style.borderColor = "rgba(148, 163, 184, 0.4)";
            fullDayCb.style.boxShadow = "none";
            fullDayCb.title = "Check at least 1 habit first before marking Full Day";

            if (isFullDayCheckedOnThisDay) {
                currentMatrixData.matrix[fullDayRowIndex].cells[dayIndex] = false;
                isFullDayCheckedOnThisDay = false;
                let fdTotal = 0;
                currentMatrixData.matrix[fullDayRowIndex].cells.forEach(c => { if (c) fdTotal++; });
                currentMatrixData.matrix[fullDayRowIndex].total_completed = fdTotal;
                const fdTotalCell = document.getElementById(`row-total-${fullDayRowIndex}`);
                if (fdTotalCell) {
                    fdTotalCell.innerHTML = `<span class="font-bold text-amber-500 text-sm">${fdTotal}</span><span class="text-slate-500 text-[11px] font-normal">/${numDays}</span>`;
                }
            }
        } else {
            // Can be clicked
            fullDayCb.disabled = false;
            fullDayCb.classList.remove('cursor-not-allowed', 'opacity-30');
            fullDayCb.classList.add('cursor-pointer');
            fullDayCb.title = `Full Day on ${dateStr}: ${fullDayCb.checked ? 'Marked' : 'Check if 1 major habit took the entire day'}`;
        }
    }

    // Evaluate Goal auto-tick on client side for instantaneous UI feedback
    const threshold = currentMatrixData._effectiveThreshold || currentMatrixData.goal_threshold || 3;
    const shouldGoalBeDone = (regularDoneOnThisDay >= threshold) || (isFullDayCheckedOnThisDay && regularDoneOnThisDay >= 1);

    if (goalRowIndex !== -1) {
        currentMatrixData.matrix[goalRowIndex].cells[dayIndex] = shouldGoalBeDone;
        
        const domColor = getDayDominantColor(currentMatrixData.matrix, dayIndex, currentMatrixData.archived_matrix || [], isYearlyScope) || "#eab308";

        const goalCell = document.getElementById(`goal-cell-${dayIndex}`);
        if (goalCell) {
            goalCell.textContent = String(regularDoneOnThisDay);
            goalCell.classList.toggle("achieved", shouldGoalBeDone);
            if (shouldGoalBeDone) {
                goalCell.style.backgroundColor = domColor;
                goalCell.style.borderColor = domColor;
                goalCell.style.boxShadow = `0 0 10px ${hexToRgba(domColor, 0.45)}`;
            } else {
                goalCell.style.backgroundColor = "";
                goalCell.style.borderColor = "";
                goalCell.style.boxShadow = "";
            }
            goalCell.title = `Target on ${dateStr}: ${regularDoneOnThisDay} completed (${shouldGoalBeDone ? 'Achieved!' : 'Not achieved yet'})`;
        }

        if (fullDayCb && fullDayCb.checked) {
            const fdColor = domColor || "#f59e0b";
            fullDayCb.style.backgroundColor = fdColor;
            fullDayCb.style.borderColor = fdColor;
            fullDayCb.style.boxShadow = `0 0 8px ${hexToRgba(fdColor, 0.4)}`;
        }

        let goalTotal = 0;
        currentMatrixData.matrix[goalRowIndex].cells.forEach(c => {
            if (c) goalTotal++;
        });
        currentMatrixData.matrix[goalRowIndex].total_completed = goalTotal;

        const goalRowTotalCell = document.getElementById(`row-total-${goalRowIndex}`);
        if (goalRowTotalCell) {
            goalRowTotalCell.innerHTML = `<span class="font-bold text-amber-400 text-sm">${goalTotal}</span><span class="text-slate-500 text-[11px] font-normal">/${numDays}</span>`;
        }
    }

    try {
        const res = await fetch("/api/toggle", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                task_id: taskId,
                date: dateStr,
                state: isChecked
            })
        });
        const json = await res.json();
        if (!json.success) {
            showToast(json.error || "Failed to save checkmark", "error");
            checkbox.checked = !isChecked;
        } else {
            // Silently update streak badge in background (monthly grid only)
            if (!currentMatrixData || currentMatrixData.scope !== "yearly") {
                if (window.refreshHeaderStreak) window.refreshHeaderStreak();
                else if (window.loadHeatmap) window.loadHeatmap(false);
            }
        }
    } catch (err) {
        showToast("Network error syncing task", "error");
        checkbox.checked = !isChecked;
    }
}

// ----------------- Drag & Drop Row Reordering ----------------- //
let draggedTaskId = null;
let draggedParentId = null;

function onTaskDragStart(e) {
    if (e.target.tagName === 'INPUT' || e.target.closest('button')) {
        e.preventDefault();
        return false;
    }
    const row = e.currentTarget;
    draggedTaskId = parseInt(row.dataset.taskId);
    draggedParentId = row.dataset.parentId ? parseInt(row.dataset.parentId) : null;
    if (!draggedTaskId) return;

    row.classList.add('dragging-row');
    if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(draggedTaskId));
    }
}

function onTaskDragOver(e) {
    const row = e.currentTarget;
    const targetTaskId = parseInt(row.dataset.taskId);
    const targetParentId = row.dataset.parentId ? parseInt(row.dataset.parentId) : null;
    if (!targetTaskId || targetTaskId === draggedTaskId || draggedParentId !== targetParentId) {
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
        return;
    }

    e.preventDefault(); // Required for drop event to fire
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';

    row.classList.remove('drag-over-top', 'drag-over-bottom');
    const rect = row.getBoundingClientRect();
    const isAfter = (e.clientY - rect.top) > (rect.height / 2);
    if (isAfter) {
        row.classList.add('drag-over-bottom');
    } else {
        row.classList.add('drag-over-top');
    }
}

function onTaskDragLeave(e) {
    const row = e.currentTarget;
    row.classList.remove('drag-over-top', 'drag-over-bottom');
}

function onTaskDragEnd(e) {
    draggedTaskId = null;
    draggedParentId = null;
    document.querySelectorAll('#matrix-tbody tr').forEach(r => {
        r.classList.remove('dragging-row', 'drag-over-top', 'drag-over-bottom');
    });
}

async function onTaskDrop(e) {
    e.preventDefault();
    const row = e.currentTarget;
    const targetTaskId = parseInt(row.dataset.taskId);
    const targetParentId = row.dataset.parentId ? parseInt(row.dataset.parentId) : null;
    const sourceTaskId = draggedTaskId || (e.dataTransfer ? parseInt(e.dataTransfer.getData('text/plain')) : null);
    const sourceParentId = draggedParentId;

    document.querySelectorAll('#matrix-tbody tr').forEach(r => {
        r.classList.remove('dragging-row', 'drag-over-top', 'drag-over-bottom');
    });

    if (!sourceTaskId || !targetTaskId || sourceTaskId === targetTaskId || sourceParentId !== targetParentId) return;

    const rect = row.getBoundingClientRect();
    const isAfter = (e.clientY - rect.top) > (rect.height / 2);

    if (!currentMatrixData || !currentMatrixData.matrix) return;

    let reorderList;
    if (sourceParentId !== null) {
        reorderList = currentMatrixData.matrix
            .filter(r => r.task && Number(r.task.parent_id) === Number(sourceParentId))
            .map(r => r.task);
    } else {
        reorderList = currentMatrixData.matrix
            .filter(r => {
                const title = r.task.title.trim().toLowerCase();
                return !r.task.parent_id && title !== 'goal' && title !== 'full day';
            })
            .map(r => r.task);
    }

    const fromIdx = reorderList.findIndex(t => t.id === sourceTaskId);
    const toIdx = reorderList.findIndex(t => t.id === targetTaskId);
    if (fromIdx === -1 || toIdx === -1) return;

    const [movedTask] = reorderList.splice(fromIdx, 1);
    let insertIdx = reorderList.findIndex(t => t.id === targetTaskId);
    if (isAfter) insertIdx += 1;
    reorderList.splice(insertIdx, 0, movedTask);

    const orderedIds = reorderList.map(t => t.id);
    if (sourceParentId === null) {
        const userId = (window.state && window.state.user && window.state.user.id) || 'default';
        try {
            localStorage.setItem('goalplanner_habit_order_' + userId, JSON.stringify(orderedIds));
        } catch (err) {
            console.warn("Failed to persist order in localStorage:", err);
        }
    }

    try {
        const res = await fetch('/api/tasks/reorder', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ task_ids: orderedIds })
        });
        const json = await res.json();
        if (json.success) {
            if (window.loadTasks) await window.loadTasks();
            await loadMatrix();
            showToast(sourceParentId !== null ? "Subtask reordered successfully" : "Task reordered successfully", "success");
        } else {
            showToast(json.error || "Failed to reorder task", "error");
        }
    } catch (err) {
        console.error("Reorder error:", err);
        showToast("Error updating task order", "error");
    }
}

function onFixedRowDragOver(e) {
    if (!draggedTaskId || draggedParentId !== null) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    const row = e.currentTarget;
    row.classList.add('drag-over-bottom');
}

function onFixedRowDragLeave(e) {
    e.currentTarget.classList.remove('drag-over-bottom');
}

async function onFixedRowDrop(e) {
    e.preventDefault();
    e.currentTarget.classList.remove('drag-over-bottom');
    const sourceTaskId = draggedTaskId || (e.dataTransfer ? parseInt(e.dataTransfer.getData('text/plain')) : null);
    if (!sourceTaskId) return;

    if (!currentMatrixData || !currentMatrixData.matrix) return;
    const regularTasks = currentMatrixData.matrix
        .filter(r => {
            const title = r.task.title.trim().toLowerCase();
            return !r.task.parent_id && title !== 'goal' && title !== 'full day';
        })
        .map(r => r.task);

    const fromIdx = regularTasks.findIndex(t => t.id === sourceTaskId);
    if (fromIdx === -1) return;

    // Move to top of regular tasks list (right below Full Day)
    const [movedTask] = regularTasks.splice(fromIdx, 1);
    regularTasks.unshift(movedTask);

    const orderedIds = regularTasks.map(t => t.id);
    const userId = (window.state && window.state.user && window.state.user.id) || 'default';
    try {
        localStorage.setItem('goalplanner_habit_order_' + userId, JSON.stringify(orderedIds));
    } catch (e) {
        console.warn("Failed to persist order in localStorage:", e);
    }

    try {
        const res = await fetch('/api/tasks/reorder', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ task_ids: orderedIds })
        });
        const json = await res.json();
        if (json.success) {
            if (window.loadTasks) await window.loadTasks();
            await loadMatrix();
            showToast("Task moved to top", "success");
        } else {
            showToast(json.error || "Failed to reorder task", "error");
        }
    } catch (err) {
        console.error("Reorder error:", err);
        showToast("Error updating task order", "error");
    }
}

window.loadMatrix = loadMatrix;
window.renderMatrix = renderMatrix;
window.onTaskDragStart = onTaskDragStart;
window.onTaskDragOver = onTaskDragOver;
window.onTaskDragLeave = onTaskDragLeave;
window.onTaskDragEnd = onTaskDragEnd;
window.onTaskDrop = onTaskDrop;
window.onFixedRowDragOver = onFixedRowDragOver;
window.onFixedRowDragLeave = onFixedRowDragLeave;
window.onFixedRowDrop = onFixedRowDrop;
