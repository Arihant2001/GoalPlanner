let heatmapTooltip = null;
let heatmapDaysByDate = {};
let selectedHeatmapDate = null;
let heatmapTodayStr = null;

async function loadHeatmap(renderDOM = true) {
    updateHeatmapNavButtons();
    const yearSelect = document.getElementById("heatmap-year-select");
    const taskSelect = document.getElementById("heatmap-task-filter");
    const yearVal = yearSelect ? (yearSelect.value || "current") : "current";
    const filterVal = taskSelect ? (taskSelect.value || "all") : "all";
    const filterMode = (window.state && window.state.heatmapFilterMode) ? window.state.heatmapFilterMode : "goal";

    try {
        const d = new Date();
        const localToday = window.getClientLocalTodayStr
            ? window.getClientLocalTodayStr()
            : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        let filterQuery = "task_id=all";
        if (filterVal !== "all") {
            filterQuery = filterMode === "category"
                ? `category=${encodeURIComponent(filterVal)}`
                : `task_id=${encodeURIComponent(filterVal)}`;
        }
        const res = await fetch(`/api/heatmap?year=${encodeURIComponent(yearVal)}&${filterQuery}&today=${encodeURIComponent(localToday)}`);
        const json = await res.json();
        if (!json.success) return;

        const data = json.data;

        // Update Stats & Badges
        const curStreakEl = document.getElementById("stat-current-streak");
        if (curStreakEl) curStreakEl.textContent = `${data.current_streak} Day${data.current_streak === 1 ? '' : 's'}`;
        const longestStreakEl = document.getElementById("stat-longest-streak");
        if (longestStreakEl) longestStreakEl.textContent = `${data.longest_streak} Day${data.longest_streak === 1 ? '' : 's'}`;
        const activeDaysEl = document.getElementById("stat-active-days");
        if (activeDaysEl) activeDaysEl.textContent = data.total_active_days;
        const totalActionsEl = document.getElementById("stat-total-actions");
        if (totalActionsEl) totalActionsEl.textContent = data.total_completed_actions;

        const allTimeStreak = Number(data.all_time_longest_streak ?? data.longest_streak ?? 0);
        const allTimeStreakEl = document.getElementById("stat-alltime-longest-streak");
        if (allTimeStreakEl) allTimeStreakEl.textContent = `${allTimeStreak} Day${allTimeStreak === 1 ? '' : 's'}`;
        const allTimeActiveEl = document.getElementById("stat-alltime-active-days");
        if (allTimeActiveEl) allTimeActiveEl.textContent = data.all_time_active_days ?? data.total_active_days ?? 0;
        const allTimeTotalEl = document.getElementById("stat-alltime-total-actions");
        if (allTimeTotalEl) allTimeTotalEl.textContent = data.all_time_completed_actions ?? data.total_completed_actions ?? 0;

        const formatRangeText = (s, e) => {
            if (!s && !e) return "—";
            const sl = formatStreakDateLabel(s);
            const el = formatStreakDateLabel(e);
            if (sl && el && sl !== el) return `${sl} – ${el}`;
            return sl || el || "—";
        };
        const longestStreakRangeEl = document.getElementById("stat-longest-streak-range");
        if (longestStreakRangeEl) {
            longestStreakRangeEl.textContent = (data.longest_streak > 0)
                ? formatRangeText(data.longest_streak_start, data.longest_streak_end)
                : "—";
        }
        const allTimeStreakRangeEl = document.getElementById("stat-alltime-longest-streak-range");
        if (allTimeStreakRangeEl) {
            allTimeStreakRangeEl.textContent = (allTimeStreak > 0)
                ? formatRangeText(data.all_time_longest_streak_start || data.longest_streak_start, data.all_time_longest_streak_end || data.longest_streak_end)
                : "—";
        }

        // Compute fallback from data.days if backend hasn't been restarted yet
        let fallbackMaxCount = 0;
        let fallbackMaxDate = null;
        if (Array.isArray(data.days)) {
            data.days.forEach(day => {
                if ((day.count || 0) >= fallbackMaxCount && (day.count || 0) > 0) {
                    fallbackMaxCount = day.count;
                    fallbackMaxDate = day.date;
                }
            });
        }

        const maxDayCount = Number(data.max_day_count ?? fallbackMaxCount);
        const maxDayDate = data.max_day_date || fallbackMaxDate;
        const maxDayCountEl = document.getElementById("stat-max-day-count");
        if (maxDayCountEl) maxDayCountEl.textContent = maxDayCount;
        const maxDayDateEl = document.getElementById("stat-max-day-date");
        if (maxDayDateEl) {
            maxDayDateEl.textContent = (maxDayCount > 0 && maxDayDate)
                ? (window.formatDateWithDay ? window.formatDateWithDay(maxDayDate) : maxDayDate)
                : "—";
        }
        const allTimeMaxCount = Number(data.all_time_max_day_count ?? maxDayCount ?? 0);
        const allTimeMaxCountEl = document.getElementById("stat-alltime-max-day-count");
        if (allTimeMaxCountEl) allTimeMaxCountEl.textContent = allTimeMaxCount;
        const allTimeMaxDateEl = document.getElementById("stat-alltime-max-day-date");
        if (allTimeMaxDateEl) {
            const dtStr = data.all_time_max_day_date || (maxDayCount > 0 ? maxDayDate : null);
            allTimeMaxDateEl.textContent = (allTimeMaxCount > 0 && dtStr)
                ? (window.formatDateWithDay ? window.formatDateWithDay(dtStr) : dtStr)
                : "—";
        }

        const periodLabelText = (yearVal === "current" || data.mode === "current") ? "This Year" : String(data.year);
        document.querySelectorAll("#view-heatmap .stat-period-label").forEach(el => {
            el.textContent = periodLabelText;
        });

        // Update Header Streak Badge & Hover Popover
        const todayGoalMet = data.today_goal_met !== undefined
            ? Boolean(data.today_goal_met)
            : (data.current_streak_end === localToday);
        updateHeaderStreakBadge(data.current_streak, data.current_streak_start, data.current_streak_end, todayGoalMet);

        if (renderDOM) {
            renderHeatmapGrid(data, localToday);
        }

    } catch (err) {
        console.error("Failed to load heatmap:", err);
    }
}

function formatStreakDateLabel(isoDate) {
    if (!isoDate) return "";
    if (window.formatDateShort) return window.formatDateShort(isoDate);
    const [y, m, d] = isoDate.split("-").map(Number);
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return `${d} ${months[m - 1]}, ${y}`;
}

function updateHeaderStreakBadge(streakCount, startDate, endDate, todayGoalMet = false) {
    const pill = document.getElementById("streak-pill");
    const flame = document.getElementById("streak-flame-icon");
    const counter = document.getElementById("streak-counter-text");
    const hoverTitle = document.getElementById("streak-hover-title");
    const hoverSub = document.getElementById("streak-hover-subtitle");
    const hoverIcon = document.getElementById("streak-hover-icon");
    const hoverIconWrap = document.getElementById("streak-hover-icon-wrap");

    if (counter) counter.textContent = String(streakCount || 0);

    const hasStreak = Number(streakCount) > 0;
    const isColored = Boolean(todayGoalMet) && hasStreak;
    if (pill) {
        pill.classList.toggle("streak-active", isColored);
        if (isColored) {
            pill.classList.remove("text-slate-400");
            pill.classList.add("text-amber-400");
        } else {
            pill.classList.add("text-slate-400");
            pill.classList.remove("text-amber-400");
        }
    }

    if (flame) {
        if (isColored) {
            flame.classList.remove("text-slate-400");
            flame.classList.add("text-amber-500", "fill-amber-500/30");
        } else {
            flame.classList.add("text-slate-400");
            flame.classList.remove("text-amber-500", "fill-amber-500/30");
        }
    }

    if (hoverTitle && hoverSub) {
        if (hasStreak) {
            hoverTitle.textContent = `${streakCount} Day${streakCount === 1 ? "" : "s"} Streak`;
            hoverTitle.className = isColored ? "text-sm font-bold text-amber-400" : "text-sm font-bold text-slate-300";
            const startLabel = formatStreakDateLabel(startDate);
            const endLabel = formatStreakDateLabel(endDate);
            const rangeText = (startLabel && endLabel && startLabel !== endLabel)
                ? `${startLabel} – ${endLabel}`
                : (startLabel || "Active streak");
            hoverSub.textContent = isColored ? rangeText : `${rangeText} • Complete today's goal to extend`;
        } else {
            hoverTitle.textContent = "0 Streaks";
            hoverTitle.className = "text-sm font-bold text-slate-400";
            hoverSub.textContent = "Now or Never! Complete your daily goal today.";
        }
    }

    if (hoverIcon && hoverIconWrap) {
        if (isColored) {
            hoverIcon.classList.remove("text-slate-500");
            hoverIcon.classList.add("text-amber-500", "fill-amber-500/30");
            hoverIconWrap.classList.remove("bg-slate-800");
            hoverIconWrap.classList.add("bg-amber-500/10");
        } else {
            hoverIcon.classList.add("text-slate-500");
            hoverIcon.classList.remove("text-amber-500", "fill-amber-500/30");
            hoverIconWrap.classList.add("bg-slate-800");
            hoverIconWrap.classList.remove("bg-amber-500/10");
        }
    }
}

function renderHeatmapGrid(data, localToday) {
    const container = document.getElementById("github-heatmap-container");
    if (!container) return;

    // Remove any existing tooltip
    if (heatmapTooltip) {
        heatmapTooltip.remove();
        heatmapTooltip = null;
    }

    // Create Tooltip DOM
    heatmapTooltip = document.createElement("div");
    heatmapTooltip.className = "heatmap-tooltip opacity-0 pointer-events-none fixed z-50 bg-slate-900 border border-slate-700 text-white text-xs rounded-xl p-3 shadow-2xl backdrop-blur-md transition-opacity duration-150 whitespace-nowrap";
    document.body.appendChild(heatmapTooltip);

    const days = (data.days || []).filter(day => !day.is_future && (!localToday || day.date <= localToday));
    if (days.length === 0) {
        container.innerHTML = `<div class="text-xs text-slate-400 py-6 text-center">No activity data available.</div>`;
        return;
    }

    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const colorClasses = [
        "heatmap-cell-0",
        "heatmap-cell-1",
        "heatmap-cell-2",
        "heatmap-cell-3",
        "heatmap-cell-4"
    ];

    // Group days into separate monthly blocks (LeetCode-style)
    const monthGroups = [];
    days.forEach(day => {
        const key = `${day.year}-${day.month}`;
        const lastGroup = monthGroups[monthGroups.length - 1];
        if (!lastGroup || lastGroup.key !== key) {
            monthGroups.push({
                key,
                name: monthNames[(day.month || 1) - 1],
                days: [day]
            });
        } else {
            lastGroup.days.push(day);
        }
    });

    // Split each month block into 7-row week columns (0=Sun ... 6=Sat)
    monthGroups.forEach(group => {
        const weeks = [];
        let currentWeek = Array(7).fill(null);
        group.days.forEach((day, idx) => {
            const sunRow = (day.day_of_week + 1) % 7;
            currentWeek[sunRow] = day;
            if (sunRow === 6 || idx === group.days.length - 1) {
                weeks.push(currentWeek);
                currentWeek = Array(7).fill(null);
            }
        });
        group.weeks = weeks;
    });

    const dayNames = ["Sun", "", "Tue", "", "Thu", "", "Sat"];
    const totalCols = monthGroups.reduce((acc, g) => acc + g.weeks.length, 0);
    const numMonths = monthGroups.length;
    container.dataset.totalCols = String(totalCols);
    container.dataset.numMonths = String(numMonths);

    // Render pinned day-of-week labels outside scroll container so they stay visible
    const dayLabelsEl = document.getElementById("heatmap-day-labels");
    if (dayLabelsEl) {
        let labelsHtml = "";
        for (let rowIdx = 0; rowIdx < 7; rowIdx++) {
            labelsHtml += `<span class="w-6 text-[10px] text-slate-500 font-medium select-none text-right pr-1" style="height: var(--hm-cell-size, 12px); line-height: var(--hm-cell-size, 12px);">${dayNames[rowIdx]}</span>`;
        }
        labelsHtml += `<span class="h-4 mt-1"></span>`;
        dayLabelsEl.innerHTML = labelsHtml;
    }

    let gridHtml = `<div id="heatmap-grid-inner" class="flex items-start" style="gap: var(--hm-month-gap, 10px);">`;

    // Separate block per month with centered month label below
    monthGroups.forEach(group => {
        gridHtml += `<div class="flex flex-col items-center gap-1.5 flex-shrink-0">`;
        gridHtml += `<div class="flex" style="gap: var(--hm-cell-gap, 3px);">`;

        group.weeks.forEach(week => {
            gridHtml += `<div class="flex flex-col" style="gap: var(--hm-cell-gap, 3px);">`;
            for (let rowIdx = 0; rowIdx < 7; rowIdx++) {
                const day = week[rowIdx];
                if (!day) {
                    gridHtml += `<div class="rounded-sm opacity-0 pointer-events-none" style="width: var(--hm-cell-size, 12px); height: var(--hm-cell-size, 12px);"></div>`;
                } else {
                    const colorClass = colorClasses[day.level] || colorClasses[0];
                    gridHtml += `
                        <div class="heatmap-day-cell rounded-sm cursor-pointer transition-transform hover:scale-125 ${colorClass}"
                            style="width: var(--hm-cell-size, 12px); height: var(--hm-cell-size, 12px);"
                            data-date="${day.date}"
                            data-count="${day.count}"
                            data-total="${day.total_tasks}"
                            data-pct="${day.percentage}"
                            onclick="onHeatmapCellClick(this)"
                            onmouseenter="onHeatmapCellEnter(event, this)"
                            onmouseleave="onHeatmapCellLeave()"
                        ></div>
                    `;
                }
            }
            gridHtml += `</div>`;
        });

        gridHtml += `</div>`;
        gridHtml += `<span class="text-[11px] text-slate-400 font-medium select-none leading-4">${group.name}</span>`;
        gridHtml += `</div>`;
    });

    gridHtml += `</div>`;
    container.innerHTML = gridHtml;

    heatmapDaysByDate = {};
    days.forEach(d => {
        heatmapDaysByDate[d.date] = d;
    });
    heatmapTodayStr = localToday || null;
    if (localToday && heatmapDaysByDate[localToday]) {
        selectedHeatmapDate = localToday;
    } else if (days.length > 0) {
        selectedHeatmapDate = days[days.length - 1].date;
    } else {
        selectedHeatmapDate = null;
    }
    renderHeatmapDayDetails(selectedHeatmapDate);

    updateHeatmapResponsiveSize();
    ensureHeatmapResizeObserver();
}

let heatmapResizeObserver = null;

function updateHeatmapResponsiveSize() {
    const layoutRow = document.getElementById("heatmap-layout-row");
    const container = document.getElementById("github-heatmap-container");
    const scrollWrap = document.getElementById("heatmap-scroll-wrap");
    if (!container || !scrollWrap) return;

    const totalCols = parseInt(container.dataset.totalCols || "0", 10);
    const numMonths = parseInt(container.dataset.numMonths || "0", 10);
    if (!totalCols || !numMonths) return;

    const avail = Math.max(0, scrollWrap.clientWidth - 8);
    if (avail <= 0) return;

    let cellGap = 3;
    let monthGap = 10;
    let rawSize = Math.floor((avail - (totalCols - numMonths) * cellGap - Math.max(0, numMonths - 1) * monthGap) / totalCols);

    if (rawSize < 10) {
        cellGap = 2;
        monthGap = 6;
        rawSize = Math.floor((avail - (totalCols - numMonths) * cellGap - Math.max(0, numMonths - 1) * monthGap) / totalCols);
    }

    const cellSize = Math.max(8, Math.min(16, rawSize));
    const targetEl = layoutRow || container;
    targetEl.style.setProperty("--hm-cell-size", `${cellSize}px`);
    targetEl.style.setProperty("--hm-cell-gap", `${cellGap}px`);
    targetEl.style.setProperty("--hm-month-gap", `${monthGap}px`);

    const gridInner = document.getElementById("heatmap-grid-inner");
    const minNeededWidth = totalCols * cellSize + (totalCols - numMonths) * cellGap + Math.max(0, numMonths - 1) * monthGap;
    if (gridInner) {
        if (avail > minNeededWidth) {
            gridInner.classList.add("w-full", "justify-between");
        } else {
            gridInner.classList.remove("w-full", "justify-between");
        }
    }

    // If still overflowing at minimum cell size, keep the end (present day) visible
    requestAnimationFrame(() => {
        if (scrollWrap.scrollWidth > scrollWrap.clientWidth) {
            scrollWrap.scrollLeft = scrollWrap.scrollWidth;
        } else {
            scrollWrap.scrollLeft = 0;
        }
    });
}

function ensureHeatmapResizeObserver() {
    const scrollWrap = document.getElementById("heatmap-scroll-wrap");
    if (!scrollWrap) return;
    if (!heatmapResizeObserver && typeof ResizeObserver !== "undefined") {
        heatmapResizeObserver = new ResizeObserver(() => {
            updateHeatmapResponsiveSize();
        });
        heatmapResizeObserver.observe(scrollWrap);
    }
}

function escapeHeatmapHtml(str) {
    return String(str || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function onHeatmapCellClick(cell) {
    const dateStr = cell.dataset.date;
    if (!dateStr) return;

    selectedHeatmapDate = dateStr;
    document.querySelectorAll("#github-heatmap-container .heatmap-day-cell.ring-1").forEach(el => {
        el.classList.remove("ring-1", "ring-slate-300");
    });
    cell.classList.add("ring-1", "ring-slate-300");
    renderHeatmapDayDetails(dateStr);
}

function selectHeatmapToday() {
    if (!heatmapTodayStr || !heatmapDaysByDate[heatmapTodayStr]) return;
    selectedHeatmapDate = heatmapTodayStr;
    document.querySelectorAll("#github-heatmap-container .heatmap-day-cell.ring-1").forEach(el => {
        el.classList.remove("ring-1", "ring-slate-300");
    });
    renderHeatmapDayDetails(heatmapTodayStr);
}

function renderHeatmapDayDetails(dateStr) {
    const titleEl = document.getElementById("heatmap-details-title");
    const todayBadge = document.getElementById("heatmap-details-today-badge");
    const countEl = document.getElementById("heatmap-details-count");
    const todayBtn = document.getElementById("heatmap-details-today-btn");
    const gridEl = document.getElementById("heatmap-details-grid");
    if (!titleEl || !countEl || !gridEl) return;

    const day = dateStr ? heatmapDaysByDate[dateStr] : null;
    if (!day) {
        titleEl.textContent = "Completed Tasks";
        countEl.textContent = "0/0 Tasks";
        if (todayBadge) todayBadge.classList.add("hidden");
        if (todayBtn) todayBtn.classList.add("hidden");
        gridEl.innerHTML = `<div class="col-span-full text-xs text-slate-400 py-2">No activity data for this period.</div>`;
        return;
    }

    const dateFormatted = window.formatDateWithDay
        ? window.formatDateWithDay(day.date)
        : day.date;
    titleEl.textContent = dateFormatted;
    countEl.textContent = `${day.count}/${day.total_tasks} Tasks`;

    const isToday = Boolean(day.is_today || (heatmapTodayStr && day.date === heatmapTodayStr));
    if (todayBadge) {
        todayBadge.classList.toggle("hidden", !isToday);
    }
    if (todayBtn) {
        const canJumpToday = !isToday && Boolean(heatmapTodayStr && heatmapDaysByDate[heatmapTodayStr]);
        todayBtn.classList.toggle("hidden", !canJumpToday);
    }

    const items = (day.completed_items && day.completed_items.length > 0)
        ? day.completed_items
        : (day.completed_tasks || []).map(t => ({ task_id: null, parent_id: null, title: t, parent_title: null, is_subtask: false }));

    if (items.length === 0) {
        gridEl.innerHTML = `<div class="col-span-full text-xs text-slate-400 py-2">No tasks or subtasks completed on this day.</div>`;
        return;
    }

    // Group completed tasks & subtasks hierarchically under their parent task
    const groups = [];
    const groupByParentId = {};

    items.forEach(item => {
        if (!item.is_subtask) {
            const grp = {
                id: item.task_id,
                title: item.title,
                subtasks: []
            };
            groups.push(grp);
            if (item.task_id != null) {
                groupByParentId[item.task_id] = grp;
            }
        }
    });

    items.forEach(item => {
        if (item.is_subtask) {
            let parentGrp = item.parent_id != null ? groupByParentId[item.parent_id] : null;
            if (!parentGrp) {
                parentGrp = {
                    id: item.parent_id,
                    title: item.parent_title || "Parent Task",
                    subtasks: []
                };
                groups.push(parentGrp);
                if (item.parent_id != null) {
                    groupByParentId[item.parent_id] = parentGrp;
                }
            }
            parentGrp.subtasks.push(item.title);
        }
    });

    gridEl.innerHTML = groups.map(grp => {
        const safeParentTitle = escapeHeatmapHtml(grp.title);
        const subtasksHtml = grp.subtasks.length > 0
            ? `<div class="mt-1.5 pt-1.5 pl-3.5 border-t border-slate-700/50 space-y-1">
                ${grp.subtasks.map(st => `
                    <div class="flex items-center gap-1.5 text-[11px] text-slate-300 min-w-0">
                        <span class="text-emerald-400/80 flex-shrink-0">↳</span>
                        <span class="truncate">${escapeHeatmapHtml(st)}</span>
                    </div>
                `).join("")}
               </div>`
            : `<div class="mt-1.5 pt-1.5 pl-3.5 border-t border-slate-700/50">
                <div class="text-[11px] text-slate-500 italic">No subtasks</div>
               </div>`;

        return `
            <div class="heatmap-detail-item flex flex-col px-3 py-2 rounded-xl bg-slate-800/70 border border-slate-700/70 text-xs text-slate-100 min-w-0">
                <div class="flex items-center gap-2 min-w-0">
                    <span class="w-2 h-2 rounded-full bg-emerald-400 flex-shrink-0"></span>
                    <span class="font-semibold truncate">${safeParentTitle}</span>
                </div>
                ${subtasksHtml}
            </div>
        `;
    }).join("");
}

function onHeatmapCellEnter(event, cell) {
    if (!heatmapTooltip) return;

    const dateStr = cell.dataset.date;
    const count = parseInt(cell.dataset.count);
    const total = parseInt(cell.dataset.total);

    const dateFormatted = window.formatDateWithDay
        ? window.formatDateWithDay(dateStr)
        : dateStr;

    heatmapTooltip.innerHTML = `
        <div class="font-bold text-white">${dateFormatted}</div>
        <div class="text-emerald-400 font-semibold mt-0.5">${count}/${total} Tasks</div>
    `;

    const rect = cell.getBoundingClientRect();
    const tipWidth = heatmapTooltip.offsetWidth || 140;
    const minLeft = tipWidth / 2 + 8;
    const maxLeft = window.innerWidth - tipWidth / 2 - 8;
    const clampedLeft = Math.min(maxLeft, Math.max(minLeft, rect.left + rect.width / 2));
    heatmapTooltip.style.left = `${clampedLeft}px`;
    heatmapTooltip.style.top = `${rect.top - 8}px`;
    heatmapTooltip.classList.remove("opacity-0");
}

function onHeatmapCellLeave() {
    if (heatmapTooltip) {
        heatmapTooltip.classList.add("opacity-0");
    }
}

function updateHeatmapNavButtons() {
    const yearSelect = document.getElementById("heatmap-year-select");
    const prevBtn = document.getElementById("heatmap-prev-year-btn");
    const nextBtn = document.getElementById("heatmap-next-year-btn");
    const todayBtn = document.getElementById("heatmap-today-btn");
    if (!yearSelect) return;

    const idx = yearSelect.selectedIndex;
    const isCurrent = yearSelect.value === "current" || idx <= 0;
    const isOldest = idx < 0 || idx >= yearSelect.options.length - 1;

    if (prevBtn) prevBtn.disabled = isOldest;
    if (nextBtn) nextBtn.disabled = isCurrent;
    if (todayBtn) todayBtn.disabled = isCurrent;
}

function changeHeatmapYear(delta) {
    const yearSelect = document.getElementById("heatmap-year-select");
    if (!yearSelect) return;

    // Options are ordered newest -> oldest: ["current", "2025", "2024", ...]
    // delta = -1 (past) moves to idx + 1; delta = +1 (future) moves to idx - 1
    const targetIdx = yearSelect.selectedIndex - delta;
    if (targetIdx < 0 || targetIdx >= yearSelect.options.length) return;

    yearSelect.selectedIndex = targetIdx;
    if (typeof syncCustomSelectUI === "function") {
        syncCustomSelectUI("heatmap-year-select");
    }
    updateHeatmapNavButtons();
    loadHeatmap();
}

function jumpToHeatmapCurrent() {
    const yearSelect = document.getElementById("heatmap-year-select");
    if (!yearSelect || yearSelect.value === "current") return;

    yearSelect.value = "current";
    if (typeof syncCustomSelectUI === "function") {
        syncCustomSelectUI("heatmap-year-select");
    }
    updateHeatmapNavButtons();
    loadHeatmap();
}

function goToHeatmapSelectedGrid() {
    const targetDate = selectedHeatmapDate || heatmapTodayStr;
    if (!targetDate) return;
    const [y, m] = targetDate.split("-").map(Number);
    if (window.navigateToDailyGrid) {
        window.navigateToDailyGrid(y, m);
    }
}
window.goToHeatmapSelectedGrid = goToHeatmapSelectedGrid;

window.loadHeatmap = loadHeatmap;
window.changeHeatmapYear = changeHeatmapYear;
window.jumpToHeatmapCurrent = jumpToHeatmapCurrent;
window.updateHeatmapNavButtons = updateHeatmapNavButtons;
