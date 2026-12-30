// ----------------- Grid-Integrated Collaborations ----------------- //

const COLLAB_ACTIVE_KEY = "goalplanner_active_grid_collab";

const collabState = {
    list: [],
    invites: [],
    notifications: [],
    activeId: (() => {
        try {
            const saved = localStorage.getItem(COLLAB_ACTIVE_KEY) || "personal";
            if (saved !== "personal") {
                const parsed = parseInt(saved, 10);
                return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
            }
        } catch (e) {}
        return null;
    })(),
    matrix: null,
    pollTimer: null,
    notifPollTimer: null
};

function escapeCollabHtml(str) {
    return String(str ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function getSelectedGridScope() {
    return (window.state && window.state.gridMode === "yearly") ? "yearly" : "monthly";
}

function getSelectedGridYearMonth() {
    const mSel = document.getElementById("matrix-month-select");
    const ySel = document.getElementById("matrix-year-select");
    const now = new Date();
    return {
        year: ySel ? parseInt(ySel.value, 10) || now.getFullYear() : now.getFullYear(),
        month: mSel ? parseInt(mSel.value, 10) || (now.getMonth() + 1) : (now.getMonth() + 1),
        scope: getSelectedGridScope()
    };
}

function startCollabPolling() {
    stopCollabPolling();
    collabState.pollTimer = setInterval(() => {
        if (document.visibilityState === "hidden") return;
        if (!window.state || window.state.activeView !== "matrix" || !collabState.activeId) {
            stopCollabPolling();
            return;
        }
        loadCollabMatrix(collabState.activeId, true);
    }, 15000);
}

function stopCollabPolling() {
    if (collabState.pollTimer) {
        clearInterval(collabState.pollTimer);
        collabState.pollTimer = null;
    }
}

function isCollabGridActive() {
    return Boolean(collabState.activeId);
}

function getActiveCollabCategories() {
    if (!collabState.activeId || !collabState.matrix) return [];
    return Array.isArray(collabState.matrix.categories) ? collabState.matrix.categories : [];
}

function applyGridCollabModeUI() {
    const inCollab = Boolean(collabState.activeId);
    document.getElementById("collab-actions-menu-wrap")?.classList.toggle("hidden", !inCollab);
    if (!inCollab) closeCollabActionsMenu();
    // Always reuse the shared personal-grid-card + #matrix-table for 100% identical UI
    document.getElementById("collab-matrix-container")?.classList.add("hidden");
    document.getElementById("personal-grid-card")?.classList.remove("hidden");
    document.getElementById("archive-grid-container")?.classList.remove("hidden");
    document.getElementById("grid-mode-toggle")?.classList.remove("hidden");
    const isMatrixVisible = !document.getElementById("view-matrix")?.classList.contains("hidden");
    document.getElementById("matrix-scroll-corner-mask-wrap")?.classList.toggle("hidden", !isMatrixVisible);
}

function getActiveCollabId() {
    return collabState.activeId || null;
}

function getActiveCollabTasks() {
    if (!collabState.activeId || !collabState.matrix) return [];
    return collabState.matrix.tasks || [];
}

function reloadActiveCollabSilent() {
    if (collabState.activeId) {
        return loadCollabMatrix(collabState.activeId, true);
    }
    return Promise.resolve();
}

function openActiveGridAddTaskModal() {
    // Always use the exact same #task-modal for both My Grid and Collaboration grids
    if (window.openAddTaskModal) {
        window.openAddTaskModal();
    }
}

async function loadCollaborations(applySavedSelection = true) {
    try {
        const res = await fetch("/api/collab/list", { cache: "no-store" });
        const json = await res.json();
        if (!json.success) return;
        collabState.list = json.collaborations || [];
        collabState.invites = json.invites || [];
        collabState.notifications = json.notifications || [];

        if (applySavedSelection) {
            const saved = localStorage.getItem(COLLAB_ACTIVE_KEY) || "personal";
            if (saved !== "personal") {
                const parsedId = parseInt(saved, 10);
                if (parsedId && collabState.list.some(c => c.id === parsedId)) {
                    collabState.activeId = parsedId;
                } else {
                    collabState.activeId = null;
                    try { localStorage.setItem(COLLAB_ACTIVE_KEY, "personal"); } catch (e) {}
                    if (window.loadMatrix) window.loadMatrix();
                }
            } else {
                collabState.activeId = null;
            }
        } else if (collabState.activeId && !collabState.list.some(c => c.id === collabState.activeId)) {
            collabState.activeId = null;
            try { localStorage.setItem(COLLAB_ACTIVE_KEY, "personal"); } catch (e) {}
        }

        renderCollabInvites();
        syncGridCollabSelector();
        applyGridCollabModeUI();

        if (collabState.activeId) {
            await loadCollabMatrix(collabState.activeId, false);
            startCollabPolling();
        } else {
            stopCollabPolling();
        }
    } catch (err) {
        console.error("Failed to load collaborations:", err);
    }
}

async function refreshCollabInvitesOnly() {
    try {
        const res = await fetch("/api/collab/list", { cache: "no-store" });
        const json = await res.json();
        if (!json.success) return;
        collabState.invites = json.invites || [];
        collabState.notifications = json.notifications || [];
        renderCollabInvites();
        if (window.lucide) lucide.createIcons();
    } catch (e) {}
}

const READ_INVITES_KEY = "goalplanner_read_collab_invites";

function getReadInviteIds() {
    try {
        const uid = (window.state && window.state.user && window.state.user.id) || "default";
        const raw = localStorage.getItem(`${READ_INVITES_KEY}_${uid}`);
        const arr = raw ? JSON.parse(raw) : [];
        return new Set(Array.isArray(arr) ? arr.map(Number) : []);
    } catch (e) {
        return new Set();
    }
}

function saveReadInviteIds(set) {
    try {
        const uid = (window.state && window.state.user && window.state.user.id) || "default";
        localStorage.setItem(`${READ_INVITES_KEY}_${uid}`, JSON.stringify(Array.from(set)));
    } catch (e) {}
}

function markInviteRead(collabId, event) {
    if (event) {
        event.preventDefault();
        event.stopPropagation();
    }
    const readSet = getReadInviteIds();
    readSet.add(Number(collabId));
    saveReadInviteIds(readSet);
    renderCollabInvites();
    if (window.lucide) lucide.createIcons();
}

async function markOneNotificationRead(notifId, event) {
    if (event) {
        event.preventDefault();
        event.stopPropagation();
    }
    collabState.notifications = (collabState.notifications || [])
        .map(n => Number(n.id) === Number(notifId) ? { ...n, is_read: 1 } : n)
        .filter(n => !n.is_read || n.type === "system_update");
    renderCollabInvites();
    if (window.lucide) lucide.createIcons();
    try {
        await fetch(`/api/notifications/${notifId}/read`, { method: "POST" });
    } catch (e) {}
}

async function markAllNotificationsRead(event) {
    if (event) {
        event.preventDefault();
        event.stopPropagation();
    }
    const readSet = getReadInviteIds();
    (collabState.invites || []).forEach(inv => readSet.add(Number(inv.collaboration_id)));
    saveReadInviteIds(readSet);
    try {
        const res = await fetch("/api/notifications/read", { method: "POST" });
        const json = await res.json();
        if (json.success) {
            collabState.notifications = (collabState.notifications || [])
                .filter(n => n.type === "system_update")
                .map(n => ({ ...n, is_read: 1 }));
        }
    } catch (e) {}
    renderCollabInvites();
    if (window.lucide) lucide.createIcons();
}

function startNotificationsPolling() {
    if (collabState.notifPollTimer) return;
    collabState.notifPollTimer = setInterval(() => {
        if (document.visibilityState === "hidden") return;
        if (!document.getElementById("notifications-header-btn")) return;
        refreshCollabInvitesOnly();
    }, 15000);
}

function getFirstUnreadNotificationsTab() {
    const invites = collabState.invites || [];
    const notifs = collabState.notifications || [];
    const readInviteSet = getReadInviteIds();
    const counts = {
        collab: invites.filter(inv => !readInviteSet.has(Number(inv.collaboration_id))).length
            + notifs.filter(n => (n.type || "").startsWith("collab_") && !n.is_read).length,
        social: notifs.filter(n => !(n.type || "").startsWith("collab_") && n.type !== "system_update" && !n.is_read).length,
        updates: notifs.filter(n => n.type === "system_update" && !n.is_read).length
    };
    if (counts[activeNotificationsTab] > 0) return activeNotificationsTab;
    return ["collab", "social", "updates"].find(tab => counts[tab] > 0) || activeNotificationsTab;
}

function toggleNotificationsPopover(event) {
    if (event) {
        event.preventDefault();
        event.stopPropagation();
    }
    const pop = document.getElementById("notifications-popover");
    if (!pop) return;
    const willOpen = pop.classList.contains("hidden");
    if (window.closeAllHeaderPopovers) window.closeAllHeaderPopovers(willOpen ? "notifications-popover" : null);
    if (willOpen) {
        pop.classList.remove("hidden");
        setNotificationsTab(getFirstUnreadNotificationsTab());
        refreshCollabInvitesOnly();
        if (window.lucide) lucide.createIcons();
    } else {
        pop.classList.add("hidden");
    }
}

document.addEventListener("click", (e) => {
    const wrap = document.getElementById("notifications-header-wrap");
    const pop = document.getElementById("notifications-popover");
    if (pop && !pop.classList.contains("hidden") && wrap && !wrap.contains(e.target)) {
        pop.classList.add("hidden");
    }
});

let activeNotificationsTab = "collab";

function setNotificationsTab(tab, event) {
    if (event) {
        event.preventDefault();
        event.stopPropagation();
    }
    activeNotificationsTab = tab || "collab";
    document.querySelectorAll(".notif-tab-btn").forEach(btn => {
        const isActive = btn.dataset.notifTab === activeNotificationsTab;
        btn.classList.toggle("bg-blue-600", isActive);
        btn.classList.toggle("text-white", isActive);
        btn.classList.toggle("text-slate-400", !isActive);
    });
    renderCollabInvites();
    if (window.lucide) lucide.createIcons();
}

function linkifyMentions(escapedText) {
    return escapedText.replace(/@([a-zA-Z0-9._-]+)/g, (match, uname) =>
        `<a href="/${encodeURIComponent(uname)}" class="font-bold text-blue-400 hover:text-blue-300 hover:underline">@${uname}</a>`
    );
}

function renderCollabInvites() {
    const invites = collabState.invites || [];
    const notifs = collabState.notifications || [];
    const readInviteSet = getReadInviteIds();
    const unreadInvitesCount = invites.filter(inv => !readInviteSet.has(Number(inv.collaboration_id))).length;
    const collabNotifs = notifs.filter(n => (n.type || "").startsWith("collab_") && !n.is_read);
    const updatesUnreadTotal = notifs.filter(n => n.type === "system_update" && !n.is_read).length;
    const unreadNotifsCount = notifs.filter(n => !n.is_read).length;
    const collabUnreadTotal = unreadInvitesCount + collabNotifs.length;
    const totalUnread = unreadInvitesCount + unreadNotifsCount;

    const badge = document.getElementById("notifications-badge");
    const collabTabCount = document.getElementById("notif-tab-count-collab");
    const updatesTabCount = document.getElementById("notif-tab-count-updates");
    const markReadBtn = document.getElementById("notifications-mark-read-btn");
    const list = document.getElementById("notifications-list");

    if (badge) {
        if (totalUnread > 0) {
            badge.textContent = totalUnread > 9 ? "9+" : String(totalUnread);
            badge.classList.remove("hidden");
        } else {
            badge.textContent = "0";
            badge.classList.add("hidden");
        }
    }
    if (collabTabCount) {
        if (collabUnreadTotal > 0) {
            collabTabCount.textContent = collabUnreadTotal > 9 ? "9+" : String(collabUnreadTotal);
            collabTabCount.classList.remove("hidden");
        } else {
            collabTabCount.classList.add("hidden");
        }
    }
    if (updatesTabCount) {
        if (updatesUnreadTotal > 0) {
            updatesTabCount.textContent = updatesUnreadTotal > 9 ? "9+" : String(updatesUnreadTotal);
            updatesTabCount.classList.remove("hidden");
        } else {
            updatesTabCount.classList.add("hidden");
        }
    }
    if (markReadBtn) {
        const hasUnread = totalUnread > 0;
        markReadBtn.disabled = !hasUnread;
        markReadBtn.classList.toggle("opacity-35", !hasUnread);
        markReadBtn.classList.toggle("cursor-not-allowed", !hasUnread);
        markReadBtn.classList.toggle("cursor-pointer", hasUnread);
    }
    if (!list) return;

    if (activeNotificationsTab === "social") {
        list.innerHTML = `<div class="px-4 py-6 text-center text-xs text-slate-500">No social notifications yet</div>`;
        return;
    }
    if (activeNotificationsTab === "updates") {
        const updateNotifs = notifs.filter(n => n.type === "system_update");
        if (!updateNotifs.length) {
            list.innerHTML = `<div class="px-4 py-6 text-center text-xs text-slate-500">No updates yet</div>`;
            return;
        }
        list.innerHTML = updateNotifs.map(n => {
            const isUnread = !n.is_read;
            return `
                <div class="px-4 py-3 flex items-start justify-between gap-2 transition-colors ${isUnread ? "bg-blue-500/[0.07]" : ""}">
                    <div class="flex items-start gap-2 min-w-0">
                        <i data-lucide="megaphone" class="w-3.5 h-3.5 mt-0.5 flex-shrink-0 ${isUnread ? "text-blue-400" : "text-slate-500"}"></i>
                        <div class="text-xs ${isUnread ? "text-slate-200" : "text-slate-400"} leading-snug break-words">${escapeCollabHtml(n.message || "")}</div>
                    </div>
                    ${isUnread ? `<button type="button" onclick="markOneNotificationRead(${n.id}, event)" class="mt-0.5 p-1 -mr-1 rounded-full hover:bg-blue-500/20 flex-shrink-0 cursor-pointer" data-gp-tooltip="Mark as read" aria-label="Mark as read"><span class="block w-2 h-2 rounded-full bg-blue-500"></span></button>` : ""}
                </div>
            `;
        }).join("");
        if (window.lucide) lucide.createIcons();
        return;
    }

    if (!invites.length && !collabNotifs.length) {
        list.innerHTML = `<div class="px-4 py-6 text-center text-xs text-slate-500">No collaboration notifications</div>`;
        return;
    }

    const invitesHtml = invites.map(inv => {
        const isUnread = !readInviteSet.has(Number(inv.collaboration_id));
        const inviter = inv.inviter_username || "someone";
        const inviterLink = inv.inviter_username
            ? `<a href="/u/${encodeURIComponent(inv.inviter_username)}" class="font-bold text-blue-400 hover:text-blue-300 hover:underline">@${escapeCollabHtml(inv.inviter_username)}</a>`
            : `<span class="font-bold text-blue-400">@${escapeCollabHtml(inviter)}</span>`;
        return `
            <div class="px-4 py-3 space-y-2 transition-colors ${isUnread ? "bg-blue-500/[0.07] hover:bg-blue-500/[0.11]" : "hover:bg-slate-800/40"}">
                <div class="flex items-start justify-between gap-2">
                    <div class="text-xs text-slate-200 leading-snug min-w-0">
                        ${inviterLink}
                        invited you to collaborate on
                        <span class="font-bold text-white">${escapeCollabHtml(inv.name)}</span>
                    </div>
                    ${isUnread ? `<button type="button" onclick="markInviteRead(${inv.collaboration_id}, event)" class="mt-0.5 p-1 -mr-1 rounded-full hover:bg-blue-500/20 flex-shrink-0 cursor-pointer" title="Mark as read" aria-label="Mark as read"><span class="block w-2 h-2 rounded-full bg-blue-500"></span></button>` : ""}
                </div>
                <div class="flex items-center gap-2">
                    <button type="button" onclick="respondCollabInvite(${inv.collaboration_id}, true)" class="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white transition-all cursor-pointer">Accept</button>
                    <button type="button" onclick="respondCollabInvite(${inv.collaboration_id}, false)" class="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-300 border border-slate-700 transition-all cursor-pointer">Decline</button>
                </div>
            </div>
        `;
    }).join("");

    const notifsHtml = collabNotifs.map(n => {
        const iconName = n.type === "collab_accepted" ? "user-check" : (n.type === "collab_left" ? "log-out" : "user-x");
        const iconColor = n.type === "collab_accepted" ? "text-emerald-400" : (n.type === "collab_left" ? "text-amber-400" : "text-red-400");
        return `
            <div class="px-4 py-2.5 flex items-start justify-between gap-2 bg-blue-500/[0.07] hover:bg-blue-500/[0.11] transition-colors">
                <div class="flex items-start gap-2 min-w-0">
                    <i data-lucide="${iconName}" class="w-3.5 h-3.5 mt-0.5 flex-shrink-0 ${iconColor}"></i>
                    <div class="text-xs text-slate-200 leading-snug">${linkifyMentions(escapeCollabHtml(n.message))}</div>
                </div>
                <button type="button" onclick="markOneNotificationRead(${n.id}, event)" class="mt-0.5 p-1 -mr-1 rounded-full hover:bg-blue-500/20 flex-shrink-0 cursor-pointer" title="Mark as read" aria-label="Mark as read"><span class="block w-2 h-2 rounded-full bg-blue-500"></span></button>
            </div>
        `;
    }).join("");

    list.innerHTML = invitesHtml + notifsHtml;
}

function syncGridCollabSelector() {
    const sel = document.getElementById("grid-collab-select");
    if (!sel) return;
    let html = `<option value="personal">My Grid</option>`;
    collabState.list.forEach(c => {
        html += `<option value="${c.id}">${escapeCollabHtml(c.name)}</option>`;
    });
    sel.innerHTML = html;
    sel.value = collabState.activeId ? String(collabState.activeId) : "personal";
    if (typeof rebuildCustomSelectMenu === "function") {
        rebuildCustomSelectMenu("grid-collab-select");
    }
}

function onGridCollabSelectChange(val) {
    if (!val || val === "personal") {
        collabState.activeId = null;
        try { localStorage.setItem(COLLAB_ACTIVE_KEY, "personal"); } catch (e) {}
        stopCollabPolling();
        applyGridCollabModeUI();
        if (window.loadMatrix) window.loadMatrix();
        return;
    }
    const id = parseInt(val, 10);
    if (!id) return;
    collabState.activeId = id;
    try { localStorage.setItem(COLLAB_ACTIVE_KEY, String(id)); } catch (e) {}
    applyGridCollabModeUI();
    loadCollabMatrix(id, false);
    startCollabPolling();
}

function refreshActiveCollabIfNeeded() {
    if (collabState.activeId) {
        loadCollabMatrix(collabState.activeId, false);
        return true;
    }
    return false;
}

async function loadCollabMatrix(collabId, silent = false) {
    const table = document.getElementById("matrix-table");
    const { year, month, scope } = getSelectedGridYearMonth();
    if (!silent && table) {
        table.innerHTML = `
            <tbody>
                <tr>
                    <td class="text-center py-16 text-slate-500">
                        <div class="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-blue-500 mb-2"></div>
                        <div>Loading shared matrix...</div>
                    </td>
                </tr>
            </tbody>
        `;
    }
    try {
        const res = await fetch(`/api/collab/${collabId}/matrix?year=${year}&month=${month}&scope=${encodeURIComponent(scope)}`, { cache: "no-store" });
        const json = await res.json();
        if (!res.ok || !json.success) {
            if (!silent && table) table.innerHTML = `<tbody><tr><td class="text-center py-12 text-red-400">${escapeCollabHtml(json.error || "Failed to load collaboration.")}</td></tr></tbody>`;
            return;
        }
        collabState.matrix = json;
        renderCollabMembersPill(json.collaboration?.members || []);
        renderCollabMatrix(json);
    } catch (err) {
        if (!silent && table) table.innerHTML = `<tbody><tr><td class="text-center py-12 text-red-400">Network error loading shared grid.</td></tr></tbody>`;
    }
}

function renderCollabMembersPill(members) {
    const accepted = (members || []).filter(m => m.status === "accepted");
    const pending = (members || []).filter(m => m.status === "pending");
    const pendSuffix = pending.length ? ` <span class="text-amber-400 text-[11px] font-semibold">(${pending.length} pending)</span>` : "";

    const pill = document.getElementById("collab-members-pill");
    if (pill) {
        pill.innerHTML = `<i data-lucide="users" class="w-3.5 h-3.5 sm:w-4 sm:h-4 text-blue-400 flex-shrink-0"></i><span>Members (${accepted.length})${pendSuffix}</span>`;
    }
    const menuLabel = document.getElementById("collab-menu-members-label");
    if (menuLabel) {
        const pendingSub = pending.length
            ? `<div class="text-[10px] font-medium text-amber-400 leading-tight mt-0.5">${pending.length} Pending</div>`
            : "";
        menuLabel.innerHTML = `<div class="leading-tight">Members (${accepted.length})</div>${pendingSub}`;
    }
    if (window.lucide) lucide.createIcons();
}

function openCollabMembersModal() {
    const modal = document.getElementById("collab-members-modal");
    const list = document.getElementById("collab-members-modal-list");
    const titleEl = document.getElementById("collab-members-modal-title");
    if (!modal || !list) return;

    const collab = collabState.matrix && collabState.matrix.collaboration;
    const members = (collab && collab.members) || [];
    if (titleEl) {
        titleEl.textContent = collab && collab.name ? `${collab.name} Members` : "Members";
    }

    if (!members.length) {
        list.innerHTML = `<div class="py-6 text-center text-xs text-slate-500">No members found.</div>`;
    } else {
        list.innerHTML = members.map(m => {
            const safeU = escapeCollabHtml(m.username);
            const safeD = escapeCollabHtml(m.display_name || m.username);
            const isPending = m.status === "pending";
            const badge = isPending
                ? `<span class="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-400 text-[10px] font-semibold">Pending</span>`
                : (m.role === "owner"
                    ? `<span class="px-2 py-0.5 rounded-full bg-blue-500/15 border border-blue-500/30 text-blue-400 text-[10px] font-semibold">Admin</span>`
                    : `<span class="px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-slate-300 text-[10px] font-medium">Member</span>`);
            return `
                <div class="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-950/60 border border-slate-800">
                    <div class="min-w-0">
                        <div class="text-xs font-semibold text-white truncate">${safeD}</div>
                        <a href="/u/${encodeURIComponent(m.username)}" class="text-[11px] text-blue-400 hover:text-blue-300 truncate block">@${safeU}</a>
                    </div>
                    ${badge}
                </div>
            `;
        }).join("");
    }
    modal.classList.remove("hidden");
    if (window.lucide) lucide.createIcons();
}

function closeCollabMembersModal() {
    document.getElementById("collab-members-modal")?.classList.add("hidden");
}

async function updateCollabThreshold(val) {
    if (!collabState.activeId) return;
    const { year, month, scope } = getSelectedGridYearMonth();
    try {
        const res = await fetch(`/api/collab/${collabState.activeId}/threshold`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ year, month, threshold: parseInt(val, 10), scope })
        });
        const json = await res.json();
        if (json.success) {
            await loadCollabMatrix(collabState.activeId, true);
        }
    } catch (err) {
        if (window.showToast) showToast("Failed to update goal target.", "error");
    }
}

function adaptCollabToMatrixData(data) {
    const scope = data.scope === "yearly" ? "yearly" : "monthly";
    const dates = data.dates || [];
    const tasks = data.tasks || [];
    const comps = data.completions || {};
    const attrs = data.attribution || {};
    const now = new Date();
    const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const currentYm = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

    const days = scope === "yearly"
        ? dates.map((d, idx) => ({
            date: d,
            day: idx + 1,
            month_name: monthNames[idx] || "",
            day_letter: (monthNames[idx] || "").slice(0, 3).toUpperCase(),
            day_of_week: monthNames[idx] || "",
            is_weekend: false,
            is_today: d.slice(0, 7) === currentYm
        }))
        : dates.map(d => {
            const [y, m, dd] = d.split("-").map(Number);
            const dow = new Date(y, m - 1, dd).getDay();
            const wk = dayNames[dow];
            return {
                date: d,
                day: dd,
                day_letter: wk.slice(0, 2).toUpperCase(),
                day_of_week: wk,
                is_weekend: dow === 0 || dow === 6,
                is_today: d === todayIso
            };
        });

    const matrix = tasks.map(t => {
        const low = (t.title || "").trim().toLowerCase();
        const isGoal = low === "goal";
        const isFullDay = low === "full day";
        const tComps = comps[String(t.id)] || {};
        const cells = dates.map(d => Boolean(tComps[d]));
        const total = cells.filter(Boolean).length;
        return {
            task: t,
            cells,
            total_completed: total,
            is_goal: isGoal,
            is_full_day: isFullDay,
            is_subtask: Boolean(t.parent_id),
            attribution: attrs[String(t.id)] || {}
        };
    });

    return {
        is_collab: true,
        collab_id: data.collaboration?.id,
        scope,
        year: data.year,
        month: data.month,
        num_days: days.length,
        days,
        matrix,
        archived_matrix: [],
        goal_threshold: data.goal_threshold || 3
    };
}

function renderCollabMatrix(data) {
    if (window.renderMatrix) {
        window.renderMatrix(adaptCollabToMatrixData(data));
    }
}

async function toggleCollabCell(taskId, dateStr, checkbox) {
    if (!collabState.activeId) return;
    try {
        const res = await fetch(`/api/collab/${collabState.activeId}/toggle`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ task_id: taskId, date: dateStr })
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
            checkbox.checked = !checkbox.checked;
            if (window.showToast) showToast(json.error || "Cannot update task.", "error");
            return;
        }
        loadCollabMatrix(collabState.activeId, true);
        if (window.loadHeatmap) window.loadHeatmap(false);
    } catch (err) {
        checkbox.checked = !checkbox.checked;
        if (window.showToast) showToast("Network error updating shared task.", "error");
    }
}

async function respondCollabInvite(collabId, accept) {
    try {
        const res = await fetch(`/api/collab/${collabId}/respond`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ accept })
        });
        const json = await res.json();
        if (json.success) {
            if (accept) {
                collabState.activeId = collabId;
                try { localStorage.setItem(COLLAB_ACTIVE_KEY, String(collabId)); } catch (e) {}
                if (window.showToast) showToast("Joined collaboration!", "success");
            }
            await loadCollaborations(false);
        } else {
            if (window.showToast) showToast(json.error || "This collaboration was deleted before you joined.", "info");
            await refreshCollabInvitesOnly();
        }
    } catch (err) {
        if (window.showToast) showToast("Network error responding to invite.", "error");
    }
}

let collabSelectedMembers = []; // [{ username, display_name }]
let collabMemberSearchTimer = null;

function renderCollabSelectedMemberBadges() {
    const tray = document.getElementById("collab-selected-members");
    if (!tray) return;
    if (!collabSelectedMembers.length) {
        tray.classList.add("hidden");
        tray.innerHTML = "";
        return;
    }
    tray.classList.remove("hidden");
    tray.innerHTML = collabSelectedMembers.map(m => `
        <span class="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-blue-500/15 border border-blue-500/30 text-blue-300 text-xs font-medium max-w-full">
            <span class="truncate max-w-[160px]">@${escapeCollabHtml(m.username)}</span>
            <button type="button" onclick="removeCollabSelectedMember('${escapeCollabHtml(m.username).replace(/'/g, "\\'")}')" class="text-blue-300/70 hover:text-white leading-none cursor-pointer flex-shrink-0" title="Remove">×</button>
        </span>
    `).join("");
}

function addCollabSelectedMember(username, displayName = "") {
    const clean = (username || "").trim().replace(/^@+/, "");
    if (!clean) return;
    if (collabSelectedMembers.some(m => m.username.toLowerCase() === clean.toLowerCase())) return;
    collabSelectedMembers.push({ username: clean, display_name: displayName || clean });
    renderCollabSelectedMemberBadges();
    const inp = document.getElementById("collab-create-members");
    if (inp) {
        inp.value = "";
        inp.focus();
    }
    const sug = document.getElementById("collab-member-suggestions");
    if (sug) {
        sug.classList.add("hidden");
        sug.innerHTML = "";
    }
}

function removeCollabSelectedMember(username) {
    const low = (username || "").toLowerCase();
    collabSelectedMembers = collabSelectedMembers.filter(m => m.username.toLowerCase() !== low);
    renderCollabSelectedMemberBadges();
}

const collabUserSearch = window.UserSearch ? new window.UserSearch({ endpoint: "/api/users/search", limit: 8 }) : null;

function onCollabMemberSearchInput(val) {
    const sug = document.getElementById("collab-member-suggestions");
    const excluded = new Set(collabSelectedMembers.map(m => m.username.toLowerCase()));
    if (window.state && window.state.user && window.state.user.username) {
        excluded.add(window.state.user.username.toLowerCase());
    }
    if (!collabUserSearch) return;
    collabUserSearch.searchAndRender({
        query: val,
        container: sug,
        excludeSet: excluded,
        actionLabel: "+ Add",
        onSelect: (u) => addCollabSelectedMember(u.username, u.display_name || u.username)
    });
}

function onCollabMemberSearchKeydown(event) {
    if (event.key === "Enter") {
        const val = (event.target.value || "").trim().replace(/^@+/, "");
        if (val) {
            event.preventDefault();
            addCollabSelectedMember(val);
        }
    } else if (event.key === "Escape") {
        const sug = document.getElementById("collab-member-suggestions");
        if (sug) sug.classList.add("hidden");
    }
}

document.addEventListener("click", (e) => {
    const inp = document.getElementById("collab-create-members");
    const sug = document.getElementById("collab-member-suggestions");
    if (sug && !sug.classList.contains("hidden") && e.target !== inp && !sug.contains(e.target)) {
        sug.classList.add("hidden");
    }
});

function openCollabCreateModal() {
    document.getElementById("collab-create-error")?.classList.add("hidden");
    const inp = document.getElementById("collab-create-name");
    if (inp) inp.value = "";
    const membersInp = document.getElementById("collab-create-members");
    if (membersInp) membersInp.value = "";
    const sug = document.getElementById("collab-member-suggestions");
    if (sug) {
        sug.classList.add("hidden");
        sug.innerHTML = "";
    }
    collabSelectedMembers = [];
    renderCollabSelectedMemberBadges();
    updateCollabCreateBtnState();
    document.getElementById("collab-create-modal")?.classList.remove("hidden");
    if (window.lucide) lucide.createIcons();
}

let _isSubmittingCollabCreate = false;

function updateCollabCreateBtnState() {
    const btn = document.getElementById("collab-create-btn");
    if (!btn || _isSubmittingCollabCreate) return;
    const hasName = Boolean((document.getElementById("collab-create-name")?.value || "").trim());
    btn.disabled = !hasName;
    btn.classList.toggle("opacity-40", !hasName);
    btn.classList.toggle("cursor-not-allowed", !hasName);
    btn.classList.toggle("pointer-events-none", !hasName);
    btn.classList.toggle("cursor-pointer", hasName);
}
window.updateCollabCreateBtnState = updateCollabCreateBtnState;

function resetCollabCreateButton() {
    const btn = document.getElementById("collab-create-btn");
    if (!btn) return;
    btn.textContent = "Create";
    btn.classList.remove("opacity-60");
    updateCollabCreateBtnState();
}

function closeCollabCreateModal() {
    document.getElementById("collab-create-modal")?.classList.add("hidden");
    resetCollabCreateButton();
}

async function submitCollabCreate(event) {
    event.preventDefault();
    if (_isSubmittingCollabCreate) return;
    const name = (document.getElementById("collab-create-name")?.value || "").trim();
    const rawMembers = (document.getElementById("collab-create-members")?.value || "").trim();
    const errBox = document.getElementById("collab-create-error");
    const btn = document.getElementById("collab-create-btn");
    if (errBox) errBox.classList.add("hidden");
    if (!name) return;

    _isSubmittingCollabCreate = true;
    if (btn) {
        btn.disabled = true;
        btn.textContent = "Creating...";
        btn.classList.add("opacity-60", "cursor-not-allowed", "pointer-events-none");
    }

    const usernames = [];
    const seen = new Set();
    collabSelectedMembers.forEach(m => {
        const low = m.username.toLowerCase();
        if (!seen.has(low)) {
            seen.add(low);
            usernames.push(m.username);
        }
    });
    if (rawMembers) {
        rawMembers.split(/[\s,]+/).forEach(tok => {
            const clean = tok.trim().replace(/^@+/, "");
            if (!clean) return;
            const low = clean.toLowerCase();
            if (!seen.has(low)) {
                seen.add(low);
                usernames.push(clean);
            }
        });
    }

    try {
        const res = await fetch("/api/collab/create", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name })
        });
        const json = await res.json();
        if (json.success && json.collaboration) {
            const newId = json.collaboration.id;
            let invitedCount = 0;
            const failed = [];
            for (const uname of usernames) {
                try {
                    const invRes = await fetch(`/api/collab/${newId}/invite`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ username: uname })
                    });
                    const invJson = await invRes.json();
                    if (invRes.ok && invJson.success) {
                        invitedCount++;
                    } else {
                        failed.push(`@${uname}`);
                    }
                } catch (e) {
                    failed.push(`@${uname}`);
                }
            }

            closeCollabCreateModal();
            collabState.activeId = newId;
            try { localStorage.setItem(COLLAB_ACTIVE_KEY, String(collabState.activeId)); } catch (e) {}
            if (window.showToast) {
                if (invitedCount > 0 && failed.length === 0) {
                    showToast(`Created "${json.collaboration.name}" and invited ${invitedCount} member${invitedCount > 1 ? "s" : ""}!`, "success");
                } else if (failed.length > 0) {
                    showToast(`Created "${json.collaboration.name}". Invited ${invitedCount}; could not invite: ${failed.join(", ")}`, "info");
                } else {
                    showToast(`Created "${json.collaboration.name}"!`, "success");
                }
            }
            await loadCollaborations(false);
        } else if (errBox) {
            errBox.textContent = json.error || "Failed to create collaboration.";
            errBox.classList.remove("hidden");
        }
    } catch (err) {
        if (errBox) {
            errBox.textContent = "Network error.";
            errBox.classList.remove("hidden");
        }
    } finally {
        _isSubmittingCollabCreate = false;
        resetCollabCreateButton();
    }
}

let collabInviteSelectedMembers = []; // [{ username, display_name }]
let collabInviteSearchTimer = null;

function renderCollabInviteSelectedBadges() {
    const tray = document.getElementById("collab-invite-selected-members");
    if (!tray) return;
    if (!collabInviteSelectedMembers.length) {
        tray.classList.add("hidden");
        tray.innerHTML = "";
        return;
    }
    tray.classList.remove("hidden");
    tray.innerHTML = collabInviteSelectedMembers.map(m => `
        <span class="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-medium max-w-full">
            <span class="truncate max-w-[160px]">@${escapeCollabHtml(m.username)}</span>
            <button type="button" onclick="removeCollabInviteMember('${escapeCollabHtml(m.username).replace(/'/g, "\\'")}')" class="text-emerald-300/70 hover:text-white leading-none cursor-pointer flex-shrink-0" title="Remove">×</button>
        </span>
    `).join("");
}

function addCollabInviteMember(username, displayName = "") {
    const clean = (username || "").trim().replace(/^@+/, "");
    if (!clean) return;
    if (collabInviteSelectedMembers.some(m => m.username.toLowerCase() === clean.toLowerCase())) return;
    collabInviteSelectedMembers.push({ username: clean, display_name: displayName || clean });
    renderCollabInviteSelectedBadges();
    const inp = document.getElementById("collab-invite-username");
    if (inp) {
        inp.value = "";
        inp.focus();
    }
    const sug = document.getElementById("collab-invite-suggestions");
    if (sug) {
        sug.classList.add("hidden");
        sug.innerHTML = "";
    }
}

function removeCollabInviteMember(username) {
    const low = (username || "").toLowerCase();
    collabInviteSelectedMembers = collabInviteSelectedMembers.filter(m => m.username.toLowerCase() !== low);
    renderCollabInviteSelectedBadges();
}

function onCollabInviteSearchInput(val) {
    const sug = document.getElementById("collab-invite-suggestions");
    const excluded = new Set(collabInviteSelectedMembers.map(m => m.username.toLowerCase()));
    if (window.state && window.state.user && window.state.user.username) {
        excluded.add(window.state.user.username.toLowerCase());
    }
    const existingMembers = (collabState.matrix && collabState.matrix.collaboration && collabState.matrix.collaboration.members) || [];
    existingMembers.forEach(m => excluded.add((m.username || "").toLowerCase()));
    if (!collabUserSearch) return;
    collabUserSearch.searchAndRender({
        query: val,
        container: sug,
        excludeSet: excluded,
        actionLabel: "+ Add",
        onSelect: (u) => addCollabInviteMember(u.username, u.display_name || u.username)
    });
}

function onCollabInviteSearchKeydown(event) {
    if (event.key === "Enter") {
        const val = (event.target.value || "").trim().replace(/^@+/, "");
        if (val) {
            event.preventDefault();
            addCollabInviteMember(val);
        }
    } else if (event.key === "Escape") {
        const sug = document.getElementById("collab-invite-suggestions");
        if (sug) sug.classList.add("hidden");
    }
}

document.addEventListener("click", (e) => {
    const inp = document.getElementById("collab-invite-username");
    const sug = document.getElementById("collab-invite-suggestions");
    if (sug && !sug.classList.contains("hidden") && e.target !== inp && !sug.contains(e.target)) {
        sug.classList.add("hidden");
    }
});

function openCollabInviteModal() {
    document.getElementById("collab-invite-error")?.classList.add("hidden");
    const collabName = (collabState.matrix && collabState.matrix.collaboration && collabState.matrix.collaboration.name) || "";
    const titleEl = document.getElementById("collab-invite-modal-title");
    if (titleEl) {
        titleEl.textContent = collabName ? `Invite to ${collabName}` : "Invite Collaborators";
    }
    const inp = document.getElementById("collab-invite-username");
    if (inp) inp.value = "";
    const sug = document.getElementById("collab-invite-suggestions");
    if (sug) {
        sug.classList.add("hidden");
        sug.innerHTML = "";
    }
    collabInviteSelectedMembers = [];
    renderCollabInviteSelectedBadges();
    document.getElementById("collab-invite-modal")?.classList.remove("hidden");
    if (window.lucide) lucide.createIcons();
}

function closeCollabInviteModal() {
    document.getElementById("collab-invite-modal")?.classList.add("hidden");
}

async function submitCollabInvite(event) {
    event.preventDefault();
    if (!collabState.activeId) return;
    const rawTyped = (document.getElementById("collab-invite-username")?.value || "").trim();
    const errBox = document.getElementById("collab-invite-error");
    if (errBox) errBox.classList.add("hidden");

    const usernames = [];
    const seen = new Set();
    collabInviteSelectedMembers.forEach(m => {
        const low = m.username.toLowerCase();
        if (!seen.has(low)) {
            seen.add(low);
            usernames.push(m.username);
        }
    });
    if (rawTyped) {
        rawTyped.split(/[\s,]+/).forEach(tok => {
            const clean = tok.trim().replace(/^@+/, "");
            if (!clean) return;
            const low = clean.toLowerCase();
            if (!seen.has(low)) {
                seen.add(low);
                usernames.push(clean);
            }
        });
    }

    if (!usernames.length) {
        if (errBox) {
            errBox.textContent = "Please select or enter at least one username.";
            errBox.classList.remove("hidden");
        }
        return;
    }

    let invitedCount = 0;
    const failed = [];
    let lastError = "";
    for (const uname of usernames) {
        try {
            const res = await fetch(`/api/collab/${collabState.activeId}/invite`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ username: uname })
            });
            const json = await res.json();
            if (res.ok && json.success) {
                invitedCount++;
            } else {
                failed.push(`@${uname}`);
                lastError = json.error || lastError;
            }
        } catch (err) {
            failed.push(`@${uname}`);
            lastError = "Network error.";
        }
    }

    if (invitedCount > 0) {
        closeCollabInviteModal();
        if (window.showToast) {
            if (failed.length === 0) {
                showToast(`Invite${invitedCount > 1 ? "s" : ""} sent to ${invitedCount} member${invitedCount > 1 ? "s" : ""}!`, "success");
            } else {
                showToast(`Invited ${invitedCount}; could not invite: ${failed.join(", ")}`, "info");
            }
        }
        await loadCollabMatrix(collabState.activeId, true);
    } else if (errBox) {
        errBox.textContent = lastError || "Failed to send invite.";
        errBox.classList.remove("hidden");
    }
}

function openCollabTaskModal() {
    document.getElementById("collab-task-error")?.classList.add("hidden");
    const editIdEl = document.getElementById("collab-task-edit-id");
    if (editIdEl) editIdEl.value = "";
    const heading = document.getElementById("collab-task-modal-heading");
    if (heading) heading.textContent = "Add Shared Task";
    const submitBtn = document.getElementById("collab-task-submit-btn");
    if (submitBtn) submitBtn.textContent = "Add Task";
    document.getElementById("collab-task-delete-btn")?.classList.add("hidden");
    document.getElementById("collab-task-parent-group")?.classList.remove("hidden");

    const inp = document.getElementById("collab-task-title");
    if (inp) inp.value = "";
    const parentSel = document.getElementById("collab-task-parent");
    if (parentSel) {
        const parents = ((collabState.matrix && collabState.matrix.tasks) || []).filter(t => {
            const low = (t.title || "").trim().toLowerCase();
            return !t.parent_id && low !== "goal" && low !== "full day";
        });
        parentSel.innerHTML = `<option value="">None (Main Task)</option>` + parents.map(p =>
            `<option value="${p.id}">${escapeCollabHtml(p.title)}</option>`
        ).join("");
        if (typeof rebuildCustomSelectMenu === "function") rebuildCustomSelectMenu("collab-task-parent");
    }
    document.getElementById("collab-task-modal")?.classList.remove("hidden");
    if (window.lucide) lucide.createIcons();
}

function openEditCollabTaskModal(task) {
    if (!task) return;
    document.getElementById("collab-task-error")?.classList.add("hidden");
    const editIdEl = document.getElementById("collab-task-edit-id");
    if (editIdEl) editIdEl.value = String(task.id);
    const heading = document.getElementById("collab-task-modal-heading");
    if (heading) heading.textContent = task.parent_id ? "Edit Shared Subtask" : "Edit Shared Task";
    const submitBtn = document.getElementById("collab-task-submit-btn");
    if (submitBtn) submitBtn.textContent = "Save Changes";
    const delBtn = document.getElementById("collab-task-delete-btn");
    if (delBtn) {
        delBtn.classList.remove("hidden");
        delBtn.onclick = () => {
            closeCollabTaskModal();
            deleteCollabTask(task.id, task.title);
        };
    }
    document.getElementById("collab-task-parent-group")?.classList.add("hidden");

    const inp = document.getElementById("collab-task-title");
    if (inp) inp.value = task.title || "";
    document.getElementById("collab-task-modal")?.classList.remove("hidden");
    if (window.lucide) lucide.createIcons();
}

function closeCollabTaskModal() {
    document.getElementById("collab-task-modal")?.classList.add("hidden");
}

async function submitCollabTask(event) {
    event.preventDefault();
    if (!collabState.activeId) return;
    const editId = (document.getElementById("collab-task-edit-id")?.value || "").trim();
    const title = (document.getElementById("collab-task-title")?.value || "").trim();
    const parentId = document.getElementById("collab-task-parent")?.value || null;
    const errBox = document.getElementById("collab-task-error");
    if (errBox) errBox.classList.add("hidden");
    try {
        const url = editId
            ? `/api/collab/${collabState.activeId}/tasks/${editId}`
            : `/api/collab/${collabState.activeId}/tasks`;
        const method = editId ? "PUT" : "POST";
        const body = editId ? { title } : { title, parent_id: parentId || null };
        const res = await fetch(url, {
            method,
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body)
        });
        const json = await res.json();
        if (json.success) {
            closeCollabTaskModal();
            if (window.showToast) showToast(editId ? "Task updated!" : "Shared task added!", "success");
            await loadCollabMatrix(collabState.activeId, true);
        } else if (errBox) {
            errBox.textContent = json.error || "Failed to save task.";
            errBox.classList.remove("hidden");
        }
    } catch (err) {
        if (errBox) {
            errBox.textContent = "Network error.";
            errBox.classList.remove("hidden");
        }
    }
}

function deleteCollabTask(taskId, title) {
    if (!collabState.activeId) return;
    const doDelete = async () => {
        try {
            const res = await fetch(`/api/collab/${collabState.activeId}/tasks/${taskId}`, { method: "DELETE" });
            const json = await res.json();
            if (json.success) {
                if (window.showToast) showToast("Task deleted.", "info");
                await loadCollabMatrix(collabState.activeId, true);
            } else if (window.showToast) {
                showToast(json.error || "Failed to delete task.", "error");
            }
        } catch (err) {
            if (window.showToast) showToast("Network error.", "error");
        }
    };
    if (typeof showConfirmModal === "function") {
        showConfirmModal(
            "Delete Shared Task",
            `Delete "${title}" from this collaboration? This will remove it for all members.`,
            doDelete
        );
    } else if (confirm(`Delete shared task "${title}"?`)) {
        doDelete();
    }
}

let collabLeaveSelectedAdmin = null; // { username, display_name }

function getCollabOtherAcceptedMembers() {
    const collab = collabState.matrix && collabState.matrix.collaboration;
    const members = (collab && collab.members) || [];
    const currentUname = (window.state && window.state.user && window.state.user.username) ? String(window.state.user.username).toLowerCase() : "";
    return members.filter(m => m.status === "accepted" && (m.username || "").toLowerCase() !== currentUname);
}

function renderCollabLeaveSelectedAdmin() {
    const tray = document.getElementById("collab-leave-selected-admin");
    if (!tray) return;
    if (!collabLeaveSelectedAdmin) {
        tray.classList.add("hidden");
        tray.innerHTML = "";
        return;
    }
    tray.classList.remove("hidden");
    tray.innerHTML = `
        <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-500/15 border border-blue-500/30 text-blue-300 text-xs font-medium">
            <span>@${escapeCollabHtml(collabLeaveSelectedAdmin.username)}</span>
            <button type="button" onclick="clearCollabLeaveSelectedAdmin()" class="text-blue-300/70 hover:text-white leading-none cursor-pointer" title="Remove">×</button>
        </span>
    `;
}

function clearCollabLeaveSelectedAdmin() {
    collabLeaveSelectedAdmin = null;
    renderCollabLeaveSelectedAdmin();
}

function selectCollabLeaveAdmin(username, displayName) {
    collabLeaveSelectedAdmin = { username, display_name: displayName || username };
    renderCollabLeaveSelectedAdmin();
    const inp = document.getElementById("collab-leave-admin-input");
    if (inp) inp.value = "";
    const sug = document.getElementById("collab-leave-admin-suggestions");
    if (sug) {
        sug.classList.add("hidden");
        sug.innerHTML = "";
    }
    document.getElementById("collab-leave-error")?.classList.add("hidden");
}

function onCollabLeaveAdminSearch(val) {
    const sug = document.getElementById("collab-leave-admin-suggestions");
    if (!sug) return;
    const q = (val || "").trim().replace(/^@+/, "").toLowerCase();
    const candidates = getCollabOtherAcceptedMembers().filter(m => {
        if (!q) return true;
        return (m.username || "").toLowerCase().includes(q) || (m.display_name || "").toLowerCase().includes(q);
    });
    if (!candidates.length) {
        sug.innerHTML = `<div class="px-3.5 py-2.5 text-xs text-slate-500 text-center">No matching members</div>`;
        sug.classList.remove("hidden");
        return;
    }
    sug.innerHTML = candidates.map(m => {
        const safeU = escapeCollabHtml(m.username);
        const safeD = escapeCollabHtml(m.display_name || m.username);
        const initial = (String(m.display_name || m.username)[0] || "?").toUpperCase();
        return `
            <button type="button" onmousedown="event.preventDefault(); selectCollabLeaveAdmin('${safeU.replace(/'/g, "\\'")}', '${safeD.replace(/'/g, "\\'")}')" class="w-full px-3 py-2 text-left hover:bg-slate-800/80 flex items-center gap-2.5 transition-colors cursor-pointer">
                <span class="w-7 h-7 rounded-lg bg-blue-500/15 border border-blue-500/25 text-blue-400 text-xs font-bold flex items-center justify-center flex-shrink-0">${escapeCollabHtml(initial)}</span>
                <div class="min-w-0">
                    <div class="text-xs font-semibold text-white truncate">${safeD}</div>
                    <div class="text-[11px] text-slate-400 truncate">@${safeU}</div>
                </div>
            </button>
        `;
    }).join("");
    sug.classList.remove("hidden");
}

function closeCollabLeaveModal() {
    document.getElementById("collab-leave-modal")?.classList.add("hidden");
    const sug = document.getElementById("collab-leave-admin-suggestions");
    if (sug) sug.classList.add("hidden");
}

function leaveCurrentCollab() {
    if (!collabState.activeId) return;
    const modal = document.getElementById("collab-leave-modal");
    const msgEl = document.getElementById("collab-leave-message");
    const picker = document.getElementById("collab-leave-admin-picker");
    const errBox = document.getElementById("collab-leave-error");
    if (errBox) errBox.classList.add("hidden");

    const inp = document.getElementById("collab-leave-admin-input");
    if (inp) inp.value = "";
    const sug = document.getElementById("collab-leave-admin-suggestions");
    if (sug) {
        sug.classList.add("hidden");
        sug.innerHTML = "";
    }
    collabLeaveSelectedAdmin = null;
    renderCollabLeaveSelectedAdmin();

    const collab = collabState.matrix && collabState.matrix.collaboration;
    const isAdmin = Boolean(collab && collab.role === "owner");
    const others = getCollabOtherAcceptedMembers();

    if (others.length === 0) {
        if (msgEl) msgEl.textContent = "As you are the only member, it will be permanently deleted.";
        if (picker) picker.classList.add("hidden");
    } else if (others.length === 1) {
        if (msgEl) msgEl.textContent = `@${others[0].username} will be made the Admin`;
        if (picker) picker.classList.add("hidden");
    } else if (isAdmin) {
        if (msgEl) msgEl.textContent = "Choose a member below to become the new Admin before you leave.";
        if (picker) picker.classList.remove("hidden");
    } else {
        if (msgEl) msgEl.textContent = "Are you sure you want to leave this collaboration?";
        if (picker) picker.classList.add("hidden");
    }

    if (modal) {
        modal.classList.remove("hidden");
        if (window.lucide) lucide.createIcons();
    }
}

async function confirmLeaveCollab() {
    if (!collabState.activeId) return;
    const collab = collabState.matrix && collabState.matrix.collaboration;
    const isAdmin = Boolean(collab && collab.role === "owner");
    const others = getCollabOtherAcceptedMembers();
    const errBox = document.getElementById("collab-leave-error");
    if (errBox) errBox.classList.add("hidden");

    if (isAdmin && others.length > 1 && !collabLeaveSelectedAdmin) {
        if (errBox) {
            errBox.textContent = "Please select a New Admin before leaving.";
            errBox.classList.remove("hidden");
        }
        return;
    }

    const payload = collabLeaveSelectedAdmin ? { new_admin_username: collabLeaveSelectedAdmin.username } : {};
    try {
        const res = await fetch(`/api/collab/${collabState.activeId}/leave`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
            if (errBox) {
                errBox.textContent = json.error || "Failed to leave collaboration.";
                errBox.classList.remove("hidden");
            }
            return;
        }
        closeCollabLeaveModal();
        collabState.activeId = null;
        try { localStorage.setItem(COLLAB_ACTIVE_KEY, "personal"); } catch (e) {}
        stopCollabPolling();
        if (window.showToast) showToast(json.deleted_collab ? "Collaboration deleted." : "Left collaboration.", "info");
        await loadCollaborations(false);
        if (window.loadMatrix) window.loadMatrix();
    } catch (err) {
        if (errBox) {
            errBox.textContent = "Network error.";
            errBox.classList.remove("hidden");
        }
    }
}

function toggleCollabActionsMenu(event) {
    if (event) {
        event.preventDefault();
        event.stopPropagation();
    }
    const menu = document.getElementById("collab-actions-menu");
    if (!menu) return;
    if (window.closeAllHeaderPopovers) window.closeAllHeaderPopovers(null);
    if (window.closeAllCustomSelectMenus) window.closeAllCustomSelectMenus();
    const willOpen = menu.classList.contains("hidden");
    menu.classList.toggle("hidden", !willOpen);
    if (willOpen && window.lucide) lucide.createIcons();
}

function closeCollabActionsMenu() {
    document.getElementById("collab-actions-menu")?.classList.add("hidden");
}

document.addEventListener("click", (e) => {
    const wrap = document.getElementById("collab-actions-menu-wrap");
    const menu = document.getElementById("collab-actions-menu");
    if (menu && !menu.classList.contains("hidden") && wrap && !wrap.contains(e.target)) {
        menu.classList.add("hidden");
    }
});

window.toggleCollabActionsMenu = toggleCollabActionsMenu;
window.closeCollabActionsMenu = closeCollabActionsMenu;
window.loadCollaborations = loadCollaborations;
window.onGridCollabSelectChange = onGridCollabSelectChange;
window.isCollabGridActive = isCollabGridActive;
window.getActiveCollabId = getActiveCollabId;
window.getActiveCollabTasks = getActiveCollabTasks;
window.reloadActiveCollabSilent = reloadActiveCollabSilent;
window.getActiveCollabCategories = getActiveCollabCategories;
window.refreshActiveCollabIfNeeded = refreshActiveCollabIfNeeded;
window.updateCollabThreshold = updateCollabThreshold;
window.toggleCollabCell = toggleCollabCell;
window.respondCollabInvite = respondCollabInvite;
window.toggleNotificationsPopover = toggleNotificationsPopover;
window.markAllNotificationsRead = markAllNotificationsRead;
window.markInviteRead = markInviteRead;
window.markOneNotificationRead = markOneNotificationRead;
window.setNotificationsTab = setNotificationsTab;
window.openCollabCreateModal = openCollabCreateModal;
window.closeCollabCreateModal = closeCollabCreateModal;
window.submitCollabCreate = submitCollabCreate;
window.onCollabMemberSearchInput = onCollabMemberSearchInput;
window.onCollabMemberSearchKeydown = onCollabMemberSearchKeydown;
window.addCollabSelectedMember = addCollabSelectedMember;
window.removeCollabSelectedMember = removeCollabSelectedMember;
window.openCollabInviteModal = openCollabInviteModal;
window.onCollabInviteSearchInput = onCollabInviteSearchInput;
window.onCollabInviteSearchKeydown = onCollabInviteSearchKeydown;
window.addCollabInviteMember = addCollabInviteMember;
window.removeCollabInviteMember = removeCollabInviteMember;
window.openCollabMembersModal = openCollabMembersModal;
window.closeCollabMembersModal = closeCollabMembersModal;
window.closeCollabInviteModal = closeCollabInviteModal;
window.submitCollabInvite = submitCollabInvite;
window.openCollabTaskModal = openCollabTaskModal;
window.openEditCollabTaskModal = openEditCollabTaskModal;
window.openActiveGridAddTaskModal = openActiveGridAddTaskModal;
window.closeCollabTaskModal = closeCollabTaskModal;
window.submitCollabTask = submitCollabTask;
window.deleteCollabTask = deleteCollabTask;
window.leaveCurrentCollab = leaveCurrentCollab;
window.closeCollabLeaveModal = closeCollabLeaveModal;
window.confirmLeaveCollab = confirmLeaveCollab;
window.onCollabLeaveAdminSearch = onCollabLeaveAdminSearch;
window.selectCollabLeaveAdmin = selectCollabLeaveAdmin;
window.clearCollabLeaveSelectedAdmin = clearCollabLeaveSelectedAdmin;

// Apply collab UI chrome immediately on load to prevent flash of personal grid
if (collabState.activeId) {
    applyGridCollabModeUI();
}

document.addEventListener("DOMContentLoaded", () => {
    if (document.getElementById("notifications-header-btn")) {
        loadCollaborations(false);
        startNotificationsPolling();
    }
});
