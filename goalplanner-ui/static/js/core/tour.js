// GoalPlanner Interactive Spotlight Tour
(function () {
    const ALL_TOUR_STEPS = [
        // 1. Header & Global Navigation
        {
            view: "matrix",
            selector: "#view-tab-matrix",
            fallback: "header nav",
            title: "Grid Tab",
            text: "Track your daily and monthly tasks in a visual grid, set daily Targets, monitor consistency, and view archived history."
        },
        {
            view: "matrix",
            selector: "#profile-search-wrap",
            fallback: "header",
            title: "Search Profile",
            text: "Find other GoalPlanner users by name or username."
        },
        {
            view: "matrix",
            selector: "#notifications-header-wrap, #notifications-btn, button[aria-label='Notifications']",
            fallback: "header",
            title: "Notifications",
            text: "Check collaboration invites, social activity, and app updates here."
        },
        {
            view: "matrix",
            selector: "#streak-header-badge",
            fallback: "header",
            title: "Daily Streak",
            text: "Tracks consecutive days you hit your daily Target. Hover over the badge to see your streak status."
        },
        {
            view: "matrix",
            selector: "#user-menu-btn",
            fallback: "#user-header-section",
            title: "Account Menu",
            text: "Open your Profile, Collaborate, edit Account & Data, customize Appearance or adjust Settings."
        },

        // 2. Grid Tab (everything except Grid / Collab Switcher)
        {
            view: "matrix",
            selector: "#grid-mode-toggle",
            fallback: "#matrix-controls-bar",
            title: "Daily / Monthly Toggle",
            text: "Switch between tracking daily tasks within a month or monthly goals across the entire year."
        },
        {
            view: "matrix",
            selectorRange: ["#matrix-prev-btn", "#matrix-today-btn"],
            fallback: "#matrix-today-btn",
            title: "Date Controls & Today",
            text: "Use the month/year dropdowns and arrows to browse any period, or click Today to jump right back."
        },
        {
            view: "matrix",
            selector: "#matrix-fab-add-btn",
            fallback: "#personal-grid-card",
            title: "Add Task or Subtask",
            text: "Click this button to create a new goal or subtask, assign a category color, set its Active Period, and add notes or links."
        },
        {
            view: "matrix",
            selector: "#category-filter-btn",
            fallback: "#personal-grid-card",
            title: "Category Filter",
            text: "Filter the grid by category so you can focus on specific areas."
        },
        {
            view: "matrix",
            selector: "#matrix-table tbody tr:not(.goal-row):not(.fullday-row) td:nth-child(2)",
            fallback: "#personal-grid-card",
            title: "Daily Checkboxes",
            text: "Click any box to mark a task done. Ticking a subtask auto-ticks its parent; unticking the last subtask unticks the parent."
        },
        {
            view: "matrix",
            selector: "#matrix-table tr.goal-row",
            fallback: "#personal-grid-card",
            title: "Target & Threshold",
            text: "Set your daily completion Target. When met, the cell lights up with the dominant color of your completed tasks that day."
        },
        {
            view: "matrix",
            selector: "#matrix-table tr.fullday-row",
            fallback: "#personal-grid-card",
            title: "Full Day",
            text: "Check Full Day when one task took your entire day (requires at least 1 task checked first)."
        },
        {
            view: "matrix",
            selector: "#matrix-table tbody tr:not(.goal-row):not(.fullday-row) td:first-child",
            condition: () => Boolean(document.querySelector("#matrix-table tbody tr:not(.goal-row):not(.fullday-row) td:first-child")),
            title: "Edit & Manage Tasks",
            text: "Click any task name to edit details, add or link subtasks, archive with period history, or delete it to the Bin."
        },
        {
            view: "matrix",
            selector: "#archive-grid-container",
            fallback: "#personal-grid-card",
            title: "Archive Section",
            text: "Paused or archived tasks move here with their full completion history."
        },

        // 3. Checklist Tab
        {
            view: "today",
            selector: "#view-tab-today",
            fallback: "header nav",
            title: "Checklist Tab",
            text: "Plan monthly or yearly to-do lists with nested subtasks, due dates, drag-and-drop reordering, and links to your Grid tasks."
        },
        {
            view: "today",
            selector: ".checklist-bottom-row",
            fallback: "#monthly-checklist-container",
            title: "Adding a Task",
            text: "Click to add a task or subtask. Blank rows auto-remove."
        },
        {
            view: "today",
            selector: ".checklist-bottom-preview-link, #gp-tour-preview-link",
            fallback: ".checklist-bottom-row",
            showChecklistPreviews: false,
            title: "Link to Grid",
            text: "Link a checklist task directly to an existing Grid task so your progress stays connected."
        },
        {
            view: "today",
            selector: ".checklist-bottom-preview-due, #gp-tour-preview-due",
            fallback: ".checklist-bottom-row",
            showChecklistPreviews: false,
            title: "Due Date",
            text: "Assign a due date to any checklist task to track deadlines and sort upcoming work automatically."
        },
        {
            view: "today",
            selector: "#checklist-sort-btn",
            fallback: "#checklist-controls-bar",
            title: "Sort",
            text: "Sort your checklist automatically by due date and completion status."
        },
        {
            view: "today",
            selector: "#checklist-edit-btn",
            fallback: "#checklist-mobile-edit-fab",
            title: "Edit",
            text: "Move all uncompleted tasks to next month or bulk-delete multiple tasks at once."
        },

        // 4. Profile & Heatmap
        {
            view: "profile",
            selector: "#profile-header-card",
            fallback: "#view-profile",
            title: "Profile Card & Public Link",
            text: "This is your public profile which shows your Name, @Username, Joined Date, Country, and Profile Views. You can copy your profile's link to share, or click Edit Profile to customize visibility."
        },
        {
            view: "profile",
            selector: "#heatmap-box-card",
            fallback: "#view-profile",
            title: "Activity Heatmap",
            text: "Visualize your consistency across the past year. Filter by goal or category, and click any day to inspect completed tasks."
        },
        {
            view: "profile",
            selector: "#heatmap-stats-grid",
            fallback: "#view-profile",
            title: "Streak & Stats Cards",
            text: "Track your longest streak, active days, and total completed actions. Drag these cards to reorder them however you like."
        }
    ];

    let activeSteps = [];
    let tourActive = false;
    let tourIndex = 0;
    let overlayEl = null;
    let spotlightEl = null;
    let cardEl = null;
    let arrowEl = null;
    let currentStep = null;
    let currentTargetEl = null;
    let repositionRaf = null;

    function ensureTourDOM() {
        if (overlayEl) return;

        if (!document.getElementById("gp-tour-styles")) {
            const style = document.createElement("style");
            style.id = "gp-tour-styles";
            style.textContent = `
                #gp-tour-overlay {
                    position: fixed;
                    inset: 0;
                    z-index: 99990;
                    pointer-events: auto;
                    background: transparent;
                }
                #gp-tour-spotlight {
                    position: fixed;
                    z-index: 99991;
                    border-radius: 12px;
                    box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.72), 0 0 0 2px rgba(96, 165, 250, 0.9), 0 0 24px rgba(59, 130, 246, 0.35);
                    pointer-events: none;
                    transition: top 0.28s cubic-bezier(0.22, 1, 0.36, 1),
                                left 0.28s cubic-bezier(0.22, 1, 0.36, 1),
                                width 0.28s cubic-bezier(0.22, 1, 0.36, 1),
                                height 0.28s cubic-bezier(0.22, 1, 0.36, 1);
                }
                #gp-tour-card {
                    position: fixed;
                    z-index: 99995;
                    width: min(330px, calc(100vw - 24px));
                    border-radius: 16px;
                    background: #101216;
                    border: 1px solid rgba(255, 255, 255, 0.14);
                    color: #f7f8f8;
                    box-shadow: 0 24px 60px rgba(0, 0, 0, 0.65);
                    padding: 16px;
                    transition: top 0.25s cubic-bezier(0.22, 1, 0.36, 1),
                                left 0.25s cubic-bezier(0.22, 1, 0.36, 1),
                                opacity 0.2s ease;
                }
                html:not(.dark) #gp-tour-card {
                    background: #ffffff;
                    border-color: #cbd5e1;
                    color: #0f172a;
                    box-shadow: 0 20px 50px rgba(15, 23, 42, 0.22);
                }
                #gp-tour-arrow {
                    position: fixed;
                    z-index: 99996;
                    width: 12px;
                    height: 12px;
                    background: #101216;
                    border-top: 1px solid rgba(255, 255, 255, 0.14);
                    border-left: 1px solid rgba(255, 255, 255, 0.14);
                    transform: rotate(45deg);
                    pointer-events: none;
                    transition: top 0.25s cubic-bezier(0.22, 1, 0.36, 1),
                                left 0.25s cubic-bezier(0.22, 1, 0.36, 1);
                }
                html:not(.dark) #gp-tour-arrow {
                    background: #ffffff;
                    border-color: #cbd5e1;
                }
                html:not(.dark) #gp-tour-card .gp-tour-muted {
                    color: #475569;
                }
                html:not(.dark) #gp-tour-card .gp-tour-secondary-btn {
                    background: #f1f5f9;
                    border-color: #cbd5e1;
                    color: #0f172a;
                }
                html:not(.dark) #gp-tour-card .gp-tour-secondary-btn:hover {
                    background: #e2e8f0;
                }
                html:not(.dark) #gp-tour-card .gp-tour-primary-btn {
                    background: #0f172a;
                    color: #ffffff;
                }
                html:not(.dark) #gp-tour-card .gp-tour-primary-btn:hover {
                    background: #1e293b;
                }
            `;
            document.head.appendChild(style);
        }

        overlayEl = document.createElement("div");
        overlayEl.id = "gp-tour-overlay";
        overlayEl.addEventListener("click", (e) => e.stopPropagation());

        spotlightEl = document.createElement("div");
        spotlightEl.id = "gp-tour-spotlight";

        arrowEl = document.createElement("div");
        arrowEl.id = "gp-tour-arrow";

        cardEl = document.createElement("div");
        cardEl.id = "gp-tour-card";

        document.body.appendChild(overlayEl);
        document.body.appendChild(spotlightEl);
        document.body.appendChild(arrowEl);
        document.body.appendChild(cardEl);
    }

    function removeChecklistPreviews() {
        document.querySelectorAll("#gp-tour-checklist-preview").forEach(el => el.remove());
    }

    function injectChecklistPreviews() {
        removeChecklistPreviews();
        const bottomRow = document.querySelector(".checklist-bottom-row");
        if (!bottomRow) return;
        const wrap = document.createElement("div");
        wrap.id = "gp-tour-checklist-preview";
        wrap.className = "ml-auto flex items-center gap-1.5 flex-shrink-0 pointer-events-none select-none";
        wrap.innerHTML = `
            <span id="gp-tour-preview-link" class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-dashed border-slate-700/80 text-[11px] text-slate-400 flex-shrink-0">
                <i data-lucide="link-2" class="w-3 h-3"></i>
                <span>Link to Grid</span>
            </span>
            <span id="gp-tour-preview-due" class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-dashed border-slate-700/80 text-[11px] text-slate-400 flex-shrink-0">
                <i data-lucide="calendar-plus" class="w-3 h-3"></i>
                <span>Due</span>
            </span>
        `;
        bottomRow.appendChild(wrap);
        if (window.lucide && typeof window.lucide.createIcons === "function") {
            window.lucide.createIcons({ nodes: [wrap] });
        }
    }

    function isVisible(el) {
        if (!el) return false;
        const r = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);
        return r.width > 0 && r.height > 0 && style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0";
    }

    function getTargetRect(step) {
        if (step.selectorRange && step.selectorRange.length === 2) {
            const elA = document.querySelector(step.selectorRange[0]);
            const elB = document.querySelector(step.selectorRange[1]);
            if (isVisible(elA) && isVisible(elB)) {
                const rA = elA.getBoundingClientRect();
                const rB = elB.getBoundingClientRect();
                const left = Math.min(rA.left, rB.left);
                const top = Math.min(rA.top, rB.top);
                const right = Math.max(rA.right, rB.right);
                const bottom = Math.max(rA.bottom, rB.bottom);
                return { top, left, width: right - left, height: bottom - top, scrollEl: elA };
            }
        }
        const el = findTarget(step);
        const r = el.getBoundingClientRect();
        return { top: r.top, left: r.left, width: r.width, height: r.height, scrollEl: el };
    }

    function findTarget(step) {
        const selectors = (step.selector || "").split(",").map(s => s.trim()).filter(Boolean);
        for (const sel of selectors) {
            const el = document.querySelector(sel);
            if (isVisible(el)) return el;
        }
        const fbSelectors = (step.fallback || "").split(",").map(s => s.trim()).filter(Boolean);
        for (const sel of fbSelectors) {
            const el = document.querySelector(sel);
            if (isVisible(el)) return el;
        }
        return document.querySelector("header") || document.body;
    }

    async function ensureView(viewName) {
        if (viewName === "matrix") {
            const sec = document.getElementById("view-matrix");
            if (sec && sec.classList.contains("hidden") && typeof window.switchView === "function") {
                window.switchView("matrix");
                await new Promise(r => setTimeout(r, 260));
            }
        } else if (viewName === "today") {
            const sec = document.getElementById("view-today");
            if (sec && sec.classList.contains("hidden") && typeof window.switchView === "function") {
                window.switchView("today");
                await new Promise(r => setTimeout(r, 320));
            }
        } else if (viewName === "profile") {
            const sec = document.getElementById("view-profile");
            const uname = (window.state && window.state.user && window.state.user.username)
                || (document.getElementById("current-username-display")?.textContent || "").trim();
            if (sec && sec.classList.contains("hidden")) {
                if (typeof window.switchView === "function") {
                    window.switchView("profile");
                }
                if (typeof window.openProfileView === "function" && uname) {
                    await window.openProfileView(uname, false);
                }
                await new Promise(r => setTimeout(r, 320));
            }
        }
    }

    function positionElements() {
        if (!tourActive || !currentStep || !spotlightEl || !cardEl || !arrowEl) return;
        const pad = 6;
        const rect = getTargetRect(currentStep);
        const sTop = Math.max(4, rect.top - pad);
        const sLeft = Math.max(4, rect.left - pad);
        const sW = Math.min(window.innerWidth - 8, rect.width + pad * 2);
        const sH = Math.min(window.innerHeight - 8, rect.height + pad * 2);

        spotlightEl.style.top = `${Math.round(sTop)}px`;
        spotlightEl.style.left = `${Math.round(sLeft)}px`;
        spotlightEl.style.width = `${Math.round(Math.max(24, sW))}px`;
        spotlightEl.style.height = `${Math.round(Math.max(24, sH))}px`;

        const cRect = cardEl.getBoundingClientRect();
        const cW = cRect.width || 320;
        const cH = cRect.height || 170;
        const gap = 16;
        const vw = window.innerWidth;
        const vh = window.innerHeight;

        const spaceBelow = vh - (sTop + sH) - gap;
        const spaceAbove = sTop - gap;
        const spaceRight = vw - (sLeft + sW) - gap;
        const spaceLeft = sLeft - gap;

        let placement = "bottom";
        if (spaceBelow >= cH + 12) placement = "bottom";
        else if (spaceAbove >= cH + 12) placement = "top";
        else if (spaceRight >= cW + 12) placement = "right";
        else if (spaceLeft >= cW + 12) placement = "left";
        else placement = spaceBelow >= spaceAbove ? "bottom" : "top";

        const centerX = sLeft + sW / 2;
        const centerY = sTop + sH / 2;
        let top = 12, left = 12, aTop = 0, aLeft = 0, aRot = "45deg";

        if (placement === "bottom") {
            top = Math.min(vh - cH - 12, sTop + sH + gap);
            left = Math.max(12, Math.min(vw - cW - 12, centerX - cW / 2));
            aTop = top - 6;
            aLeft = Math.max(left + 16, Math.min(left + cW - 28, centerX - 6));
            aRot = "45deg";
        } else if (placement === "top") {
            top = Math.max(12, sTop - cH - gap);
            left = Math.max(12, Math.min(vw - cW - 12, centerX - cW / 2));
            aTop = top + cH - 6;
            aLeft = Math.max(left + 16, Math.min(left + cW - 28, centerX - 6));
            aRot = "225deg";
        } else if (placement === "right") {
            left = Math.min(vw - cW - 12, sLeft + sW + gap);
            top = Math.max(12, Math.min(vh - cH - 12, centerY - cH / 2));
            aLeft = left - 6;
            aTop = Math.max(top + 16, Math.min(top + cH - 28, centerY - 6));
            aRot = "-45deg";
        } else {
            left = Math.max(12, sLeft - cW - gap);
            top = Math.max(12, Math.min(vh - cH - 12, centerY - cH / 2));
            aLeft = left + cW - 6;
            aTop = Math.max(top + 16, Math.min(top + cH - 28, centerY - 6));
            aRot = "135deg";
        }

        cardEl.style.top = `${Math.round(top)}px`;
        cardEl.style.left = `${Math.round(left)}px`;
        arrowEl.style.top = `${Math.round(aTop)}px`;
        arrowEl.style.left = `${Math.round(aLeft)}px`;
        arrowEl.style.transform = `rotate(${aRot})`;
    }

    function renderStepCard(step) {
        const isFirst = tourIndex === 0;
        const isLast = tourIndex === activeSteps.length - 1;
        cardEl.innerHTML = `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">
                <div style="font-size:14px;font-weight:700;line-height:1.3;">${step.title}</div>
                <div style="display:flex;align-items:center;gap:5px;flex-shrink:0;">
                    <button type="button" onclick="window.restartAppTour()" class="gp-tour-secondary-btn" style="height:24px;padding:0 8px;border-radius:7px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12);color:#cbd5e1;font-size:11px;font-weight:500;cursor:pointer;">Restart</button>
                    <button type="button" onclick="window.endAppTour()" class="gp-tour-secondary-btn" style="height:24px;padding:0 8px;border-radius:7px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12);color:#cbd5e1;font-size:11px;font-weight:500;cursor:pointer;">End</button>
                </div>
            </div>
            <p class="gp-tour-muted" style="font-size:12.5px;color:#9ca3af;line-height:1.5;margin:0 0 14px 0;">${step.text}</p>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
                <button type="button" ${isFirst ? "disabled" : ""} onclick="window.prevAppTourStep()" class="gp-tour-secondary-btn" style="height:32px;padding:0 12px;border-radius:9px;background:rgba(255,255,255,0.07);border:1px solid rgba(255,255,255,0.14);color:#e2e8f0;font-size:12px;font-weight:600;cursor:${isFirst ? "not-allowed" : "pointer"};opacity:${isFirst ? "0.4" : "1"};">Previous</button>
                <button type="button" onclick="${isLast ? "window.endAppTour()" : "window.nextAppTourStep()"}" class="gp-tour-primary-btn" style="height:32px;padding:0 14px;border-radius:9px;background:#ffffff;border:none;color:#08090a;font-size:12px;font-weight:700;cursor:pointer;">${isLast ? "Finish" : "Next"}</button>
            </div>
        `;
    }

    async function showStep(idx) {
        if (!tourActive || activeSteps.length === 0) return;
        tourIndex = Math.max(0, Math.min(activeSteps.length - 1, idx));
        const step = activeSteps[tourIndex];
        currentStep = step;
        try {
            window.history.replaceState({}, "", `/tour?step=${tourIndex + 1}`);
        } catch (e) {}
        await ensureView(step.view);

        // Toggle unclickable Link to Grid / Due preview chips on the checklist bottom row
        if (step.showChecklistPreviews) {
            injectChecklistPreviews();
        } else {
            removeChecklistPreviews();
        }

        const rectInfo = getTargetRect(step);
        currentTargetEl = rectInfo.scrollEl;
        if (currentTargetEl && currentTargetEl.scrollIntoView) {
            currentTargetEl.scrollIntoView({ behavior: "smooth", block: "center", inline: "center" });
        }
        renderStepCard(step);
        requestAnimationFrame(() => {
            positionElements();
            setTimeout(positionElements, 220);
        });
    }

    function onViewportChange() {
        if (!tourActive) return;
        if (repositionRaf) cancelAnimationFrame(repositionRaf);
        repositionRaf = requestAnimationFrame(positionElements);
    }

    window.startAppTour = function (startStepNum = 1) {
        ensureTourDOM();
        activeSteps = ALL_TOUR_STEPS.filter(s => typeof s.condition !== "function" || s.condition());
        tourActive = true;
        const parsed = parseInt(startStepNum, 10);
        const startIdx = Number.isFinite(parsed) && parsed >= 1 ? parsed - 1 : 0;
        tourIndex = Math.max(0, Math.min(activeSteps.length - 1, startIdx));
        overlayEl.style.display = "block";
        spotlightEl.style.display = "block";
        arrowEl.style.display = "block";
        cardEl.style.display = "block";
        window.addEventListener("resize", onViewportChange);
        window.addEventListener("scroll", onViewportChange, true);
        document.title = "Tour - GoalPlanner";
        showStep(tourIndex);
    };

    window.nextAppTourStep = function () {
        if (tourIndex < activeSteps.length - 1) showStep(tourIndex + 1);
        else window.endAppTour();
    };

    window.prevAppTourStep = function () {
        if (tourIndex > 0) showStep(tourIndex - 1);
    };

    window.restartAppTour = function () {
        showStep(0);
    };

    window.endAppTour = function () {
        tourActive = false;
        removeChecklistPreviews();
        if (overlayEl) overlayEl.style.display = "none";
        if (spotlightEl) spotlightEl.style.display = "none";
        if (arrowEl) arrowEl.style.display = "none";
        if (cardEl) cardEl.style.display = "none";
        window.removeEventListener("resize", onViewportChange);
        window.removeEventListener("scroll", onViewportChange, true);
        try {
            const onChecklist = !document.getElementById("view-today")?.classList.contains("hidden");
            document.title = onChecklist ? "Checklist - GoalPlanner" : "Grid - GoalPlanner";
            if (window.location.pathname === "/tour") {
                const targetUrl = onChecklist ? "/checklist" : "/grid";
                window.history.replaceState({}, "", targetUrl);
            }
        } catch (e) {}
    };

    document.addEventListener("DOMContentLoaded", () => {
        try {
            const url = new URL(window.location.href);
            const isTourRoute = url.pathname === "/tour";
            const hasTourParam = url.searchParams.get("tour") === "1";
            if (isTourRoute || hasTourParam) {
                const stepParam = parseInt(url.searchParams.get("step"), 10);
                const startStep = Number.isFinite(stepParam) && stepParam >= 1 ? stepParam : 1;
                setTimeout(() => {
                    if (document.getElementById("view-matrix")) {
                        window.startAppTour(startStep);
                    }
                }, 700);
            }
        } catch (e) {}
    });
})();
