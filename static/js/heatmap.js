let heatmapTooltip = null;

async function loadHeatmap(renderDOM = true) {
    const yearSelect = document.getElementById("heatmap-year-select");
    const taskSelect = document.getElementById("heatmap-task-filter");
    if (!yearSelect) return;

    const year = parseInt(yearSelect.value);
    const taskId = taskSelect ? taskSelect.value : "all";

    try {
        const d = new Date();
        const localToday = window.getClientLocalTodayStr
            ? window.getClientLocalTodayStr()
            : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        const res = await fetch(`/api/heatmap?year=${year}&task_id=${taskId}&today=${encodeURIComponent(localToday)}`);
        const json = await res.json();
        if (!json.success) return;

        const data = json.data;

        // Update Stats & Badges
        document.getElementById("stat-current-streak").textContent = `${data.current_streak} Day${data.current_streak === 1 ? '' : 's'}`;
        document.getElementById("stat-longest-streak").textContent = `${data.longest_streak} Day${data.longest_streak === 1 ? '' : 's'}`;
        document.getElementById("stat-active-days").textContent = data.total_active_days;
        document.getElementById("stat-total-actions").textContent = data.total_completed_actions;

        // Update Header Streak Badge & Hover Popover
        const todayGoalMet = data.today_goal_met !== undefined
            ? Boolean(data.today_goal_met)
            : (data.current_streak_end === localToday);
        updateHeaderStreakBadge(data.current_streak, data.current_streak_start, data.current_streak_end, todayGoalMet);

        const summarySentence = document.getElementById("heatmap-summary-sentence");
        if (summarySentence) {
            const habitLabel = data.filter_task ? `for "${data.filter_task.title}"` : "across all habits";
            summarySentence.textContent = `${data.total_completed_actions} tasks checked off in ${data.year} ${habitLabel}`;
        }

        if (renderDOM) {
            renderHeatmapGrid(data);
        }

    } catch (err) {
        console.error("Failed to load heatmap:", err);
    }
}

function formatStreakDateLabel(isoDate) {
    if (!isoDate) return "";
    const [y, m, d] = isoDate.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    return dt.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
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

function renderHeatmapGrid(data) {
    const container = document.getElementById("github-heatmap-container");
    if (!container) return;

    // Remove any existing tooltip
    if (heatmapTooltip) {
        heatmapTooltip.remove();
        heatmapTooltip = null;
    }

    // Create Tooltip DOM
    heatmapTooltip = document.createElement("div");
    heatmapTooltip.className = "heatmap-tooltip opacity-0 pointer-events-none fixed z-50 bg-slate-900 border border-slate-700 text-white text-xs rounded-xl p-3 shadow-2xl backdrop-blur-md transition-opacity duration-150";
    document.body.appendChild(heatmapTooltip);

    const days = data.days; // 365 or 366 day objects
    
    // Group days into 7 rows (by day of week: 0=Mon ... 6=Sun) and ~53 week columns
    // First, align by week of year.
    // Sunday or Monday start: let's do Monday (0) to Sunday (6)
    const weeks = [];
    let currentWeek = [];

    // Pad first week with empty cells until day_of_week matches
    const firstDayOfWeek = days[0].day_of_week; // 0=Mon..6=Sun
    for (let i = 0; i < firstDayOfWeek; i++) {
        currentWeek.push(null);
    }

    days.forEach(day => {
        currentWeek.push(day);
        if (currentWeek.length === 7) {
            weeks.push(currentWeek);
            currentWeek = [];
        }
    });

    if (currentWeek.length > 0) {
        while (currentWeek.length < 7) {
            currentWeek.push(null);
        }
        weeks.push(currentWeek);
    }

    // Determine month label positions across week columns
    const monthLabels = [];
    let lastMonth = null;
    weeks.forEach((week, colIndex) => {
        // Find first non-null day in week
        const validDay = week.find(d => d !== null);
        if (validDay && validDay.month !== lastMonth) {
            lastMonth = validDay.month;
            const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
            monthLabels.push({
                colIndex,
                name: monthNames[lastMonth - 1]
            });
        }
    });

    // Color mapper for GitHub levels (Themed via CSS for light & dark mode)
    const colorClasses = [
        "heatmap-cell-0",
        "heatmap-cell-1",
        "heatmap-cell-2",
        "heatmap-cell-3",
        "heatmap-cell-4"
    ];

    let gridHtml = "";

    // Month Labels Row
    gridHtml += `<div class="flex items-center text-[10px] text-slate-400 font-semibold mb-1 pl-7 relative h-4">`;
    monthLabels.forEach(m => {
        const leftPx = m.colIndex * 15; // 12px cell + 3px gap
        gridHtml += `<span class="absolute" style="left: ${leftPx + 28}px">${m.name}</span>`;
    });
    gridHtml += `</div>`;

    // 7 Rows of Days: Mon, Tue, Wed, Thu, Fri, Sat, Sun
    const dayNames = ["Mon", "", "Wed", "", "Fri", "", "Sun"];

    gridHtml += `<div class="flex flex-col gap-[3px]">`;

    for (let rowIdx = 0; rowIdx < 7; rowIdx++) {
        gridHtml += `<div class="flex items-center gap-[3px]">`;
        
        // Day of week label
        gridHtml += `<span class="w-6 text-[10px] text-slate-500 font-medium select-none text-right pr-1">${dayNames[rowIdx]}</span>`;

        // Cells for each week
        weeks.forEach(week => {
            const day = week[rowIdx];
            if (!day) {
                gridHtml += `<div class="w-3 h-3 rounded-sm opacity-0 pointer-events-none"></div>`;
            } else {
                const colorClass = colorClasses[day.level] || colorClasses[0];
                const todayRing = day.is_today ? "ring-2 ring-blue-400 ring-offset-1 ring-offset-slate-900" : "";
                
                gridHtml += `
                    <div class="w-3 h-3 rounded-sm cursor-pointer transition-transform hover:scale-125 ${colorClass} ${todayRing}"
                        data-date="${day.date}"
                        data-count="${day.count}"
                        data-total="${day.total_tasks}"
                        data-pct="${day.percentage}"
                        data-tasks='${JSON.stringify(day.completed_tasks).replace(/'/g, "&apos;")}'
                        onmouseenter="onHeatmapCellEnter(event, this)"
                        onmouseleave="onHeatmapCellLeave()"
                    ></div>
                `;
            }
        });

        gridHtml += `</div>`;
    }

    gridHtml += `</div>`;

    container.innerHTML = gridHtml;
}

function onHeatmapCellEnter(event, cell) {
    if (!heatmapTooltip) return;

    const dateStr = cell.dataset.date;
    const count = parseInt(cell.dataset.count);
    const total = parseInt(cell.dataset.total);
    const pct = cell.dataset.pct;
    const tasks = JSON.parse(cell.dataset.tasks || "[]");

    const dateObj = new Date(dateStr);
    const dateFormatted = dateObj.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });

    let tasksHtml = "";
    if (tasks.length > 0) {
        tasksHtml = `
            <div class="mt-2 pt-2 border-t border-slate-800 flex flex-wrap gap-1 max-w-[200px]">
                ${tasks.map(t => `<span class="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px]">${t}</span>`).join("")}
            </div>
        `;
    }

    heatmapTooltip.innerHTML = `
        <div class="font-bold text-white">${dateFormatted}</div>
        <div class="text-emerald-400 font-semibold mt-0.5">${count} of ${total} habits completed (${pct}%)</div>
        ${tasksHtml}
    `;

    const rect = cell.getBoundingClientRect();
    heatmapTooltip.style.left = `${rect.left + rect.width / 2}px`;
    heatmapTooltip.style.top = `${rect.top - 8}px`;
    heatmapTooltip.classList.remove("opacity-0");
}

function onHeatmapCellLeave() {
    if (heatmapTooltip) {
        heatmapTooltip.classList.add("opacity-0");
    }
}

window.loadHeatmap = loadHeatmap;
