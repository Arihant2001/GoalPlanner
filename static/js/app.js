// Global Application State
const state = {
    user: null,
    currentYear: new Date().getFullYear(),
    currentMonth: new Date().getMonth() + 1,
    todayDateStr: new Date().toISOString().split("T")[0],
    selectedDateStr: new Date().toISOString().split("T")[0],
    activeView: "matrix",
    gridMode: (() => { try { return localStorage.getItem("goalplanner_grid_mode") === "yearly" ? "yearly" : "monthly"; } catch (e) { return "monthly"; } })(),
    heatmapFilterMode: "goal",
    tasks: [],
    categories: [],
    goalThreshold: 3,
    streak: 0
};
window.state = state;

document.addEventListener("DOMContentLoaded", () => {
    initTheme();
    initRangeSelectors();
    initCustomSelects();
    applyAppearancePrefs();
    initStateFromUI();
    // Ensure Add button and modal labels stay in sync even if an older HTML shell was cached
    const addBtnSpan = document.querySelector("button[onclick='openAddTaskModal()'] span");
    if (addBtnSpan) addBtnSpan.textContent = "Add";
    const mainBtnSpan = document.querySelector("#type-btn-main span");
    if (mainBtnSpan) mainBtnSpan.textContent = "Task";
    const parentLabel = document.querySelector("#task-parent-select-group label");
    if (parentLabel) parentLabel.textContent = "Task Title *";
    checkAuth();
});

// ----------------- Authentication Management ----------------- //

async function checkAuth() {
    try {
        const res = await fetch("/api/auth/me");
        const json = await res.json();
        if (json.success && json.user) {
            onAuthSuccess(json.user);
        } else {
            showAuthModal();
        }
    } catch (err) {
        showAuthModal();
    }
}

function onAuthSuccess(user) {
    state.user = user;
    if (typeof syncAllYearDropdowns === "function") {
        syncAllYearDropdowns(user);
    }
    const userSection = document.getElementById("user-header-section");
    const nameDisplay = document.getElementById("current-username-display");
    if (userSection) {
        userSection.classList.remove("hidden");
        userSection.classList.add("flex");
    }
    if (nameDisplay) nameDisplay.textContent = user.username;
    
    hideAuthModal();
    loadCategories().then(() => {
        loadTasks();
    });
    loadThreshold();
    switchView("matrix");
}

function showAuthModal() {
    state.user = null;
    const userSection = document.getElementById("user-header-section");
    if (userSection) {
        userSection.classList.add("hidden");
        userSection.classList.remove("flex");
    }
    
    const authModal = document.getElementById("auth-modal");
    if (authModal) authModal.classList.remove("hidden");
    clearAuthErrors();
    lucide.createIcons();
}

function hideAuthModal() {
    const authModal = document.getElementById("auth-modal");
    if (authModal) authModal.classList.add("hidden");
    clearAuthErrors();
}

function switchAuthTab(tab) {
    const loginTab = document.getElementById("auth-tab-login");
    const regTab = document.getElementById("auth-tab-register");
    const loginForm = document.getElementById("login-form");
    const regForm = document.getElementById("register-form");
    clearAuthErrors();

    if (tab === "login") {
        loginTab.className = "flex-1 py-1.5 text-xs font-bold rounded-lg text-white bg-blue-600 shadow transition-all";
        regTab.className = "flex-1 py-1.5 text-xs font-semibold rounded-lg text-slate-400 hover:text-white transition-all";
        loginForm.classList.remove("hidden");
        regForm.classList.add("hidden");
    } else {
        loginTab.className = "flex-1 py-1.5 text-xs font-semibold rounded-lg text-slate-400 hover:text-white transition-all";
        regTab.className = "flex-1 py-1.5 text-xs font-bold rounded-lg text-white bg-emerald-600 shadow transition-all";
        loginForm.classList.add("hidden");
        regForm.classList.remove("hidden");
    }
}

function setAuthError(msg) {
    const box = document.getElementById("auth-error-box");
    const txt = document.getElementById("auth-error-text");
    if (box && txt) {
        txt.textContent = msg;
        box.classList.remove("hidden");
    }
}

function clearAuthErrors() {
    const box = document.getElementById("auth-error-box");
    if (box) box.classList.add("hidden");
}

async function handleAuthLogin(event) {
    event.preventDefault();
    clearAuthErrors();
    const btn = document.getElementById("login-submit-btn");
    const username = document.getElementById("login-username").value.trim();
    const password = document.getElementById("login-password").value.trim();
    const remember = document.getElementById("login-remember").checked;

    if (!username || !password) {
        setAuthError("Please enter both username and password.");
        return;
    }

    if (btn) btn.disabled = true;

    try {
        const res = await fetch("/api/auth/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username, password, remember })
        });
        const json = await res.json();
        if (json.success && json.user) {
            showToast(`Welcome back, ${json.user.username}!`, "success");
            onAuthSuccess(json.user);
        } else {
            setAuthError(json.error || "Invalid username or password.");
        }
    } catch (err) {
        setAuthError("Network error. Please try again.");
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function handleAuthRegister(event) {
    event.preventDefault();
    clearAuthErrors();
    const btn = document.getElementById("reg-submit-btn");
    const username = document.getElementById("reg-username").value.trim();
    const password = document.getElementById("reg-password").value.trim();
    const passwordConfirm = document.getElementById("reg-password-confirm").value.trim();
    const remember = document.getElementById("reg-remember").checked;

    if (password !== passwordConfirm) {
        setAuthError("Passwords do not match.");
        return;
    }

    if (password.length < 6) {
        setAuthError("Password must be at least 6 characters long.");
        return;
    }

    if (btn) btn.disabled = true;

    try {
        const res = await fetch("/api/auth/register", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username, password, remember })
        });
        const json = await res.json();
        if (json.success && json.user) {
            showToast(`Account created! Welcome, ${json.user.username}!`, "success");
            onAuthSuccess(json.user);
        } else {
            setAuthError(json.error || "Failed to create account.");
        }
    } catch (err) {
        setAuthError("Network error. Please try again.");
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function handleAuthLogout() {
    try {
        await fetch("/api/auth/logout", { method: "POST" });
        showToast("Signed out successfully", "info");
        state.tasks = [];
        state.categories = [];
        state.user = null;
        const table = document.getElementById("matrix-table");
        if (table) table.innerHTML = "";
        showAuthModal();
    } catch (err) {
        showToast("Error signing out", "error");
    }
}

function openChangePasswordModal() {
    const modal = document.getElementById("password-modal");
    if (!modal) return;
    
    // Clear inputs and alert boxes
    const currInput = document.getElementById("change-current-password");
    const newInput = document.getElementById("change-new-password");
    const confInput = document.getElementById("change-confirm-password");
    if (currInput) currInput.value = "";
    if (newInput) newInput.value = "";
    if (confInput) confInput.value = "";
    
    const errBox = document.getElementById("password-error-box");
    if (errBox) errBox.classList.add("hidden");
    const succBox = document.getElementById("password-success-box");
    if (succBox) succBox.classList.add("hidden");
    
    modal.classList.remove("hidden");
    setTimeout(() => {
        if (currInput) currInput.focus();
    }, 50);
}

function closeChangePasswordModal() {
    const modal = document.getElementById("password-modal");
    if (modal) modal.classList.add("hidden");
}

async function handleAuthChangePassword(event) {
    event.preventDefault();
    const currentPassword = (document.getElementById("change-current-password")?.value || "").trim();
    const newPassword = (document.getElementById("change-new-password")?.value || "").trim();
    const confirmPassword = (document.getElementById("change-confirm-password")?.value || "").trim();
    
    const errBox = document.getElementById("password-error-box");
    const errText = document.getElementById("password-error-text");
    const succBox = document.getElementById("password-success-box");
    const succText = document.getElementById("password-success-text");
    const btn = document.getElementById("change-password-submit-btn");
    
    if (errBox) errBox.classList.add("hidden");
    if (succBox) succBox.classList.add("hidden");
    
    if (!currentPassword) {
        if (errBox && errText) {
            errText.textContent = "Please enter your current password.";
            errBox.classList.remove("hidden");
        }
        return;
    }
    if (!newPassword || newPassword.length < 6) {
        if (errBox && errText) {
            errText.textContent = "New password must be at least 6 characters.";
            errBox.classList.remove("hidden");
        }
        return;
    }
    if (newPassword !== confirmPassword) {
        if (errBox && errText) {
            errText.textContent = "New passwords do not match.";
            errBox.classList.remove("hidden");
        }
        return;
    }
    if (currentPassword === newPassword) {
        if (errBox && errText) {
            errText.textContent = "New password must be different from current password.";
            errBox.classList.remove("hidden");
        }
        return;
    }
    
    if (btn) btn.disabled = true;
    try {
        const res = await fetch("/api/auth/change-password", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                current_password: currentPassword,
                new_password: newPassword,
                confirm_new_password: confirmPassword
            })
        });
        const json = await res.json();
        if (json.success) {
            if (succBox && succText) {
                succText.textContent = json.message || "Password updated successfully!";
                succBox.classList.remove("hidden");
            }
            showToast("Password updated successfully!", "success");
            setTimeout(() => {
                closeChangePasswordModal();
            }, 1200);
        } else {
            if (errBox && errText) {
                errText.textContent = json.error || "Failed to update password.";
                errBox.classList.remove("hidden");
            }
        }
    } catch (err) {
        if (errBox && errText) {
            errText.textContent = "Network error. Please try again.";
            errBox.classList.remove("hidden");
        }
    } finally {
        if (btn) btn.disabled = false;
    }
}

function initStateFromUI() {
    try {
        const savedMode = localStorage.getItem("goalplanner_grid_mode");
        if (savedMode === "yearly" || savedMode === "monthly") {
            state.gridMode = savedMode;
        }
    } catch (e) {}

    syncGridModeToggleUI();
    renderCategoryFilterMenu();
    const monthWrapper = document.querySelector('.custom-select-wrapper[data-for="matrix-month-select"]');
    if (monthWrapper) {
        monthWrapper.classList.toggle("hidden", state.gridMode === "yearly");
    }
    document.documentElement.classList.remove("yearly-mode-init");

    const monthSelect = document.getElementById("matrix-month-select");
    const yearSelect = document.getElementById("matrix-year-select");
    const yearlySelect = document.getElementById("yearly-view-year-select");

    if (monthSelect) {
        monthSelect.value = state.currentMonth;
        syncCustomSelectUI("matrix-month-select");
    }
    if (yearSelect) {
        yearSelect.value = state.currentYear;
        syncCustomSelectUI("matrix-year-select");
    }
    if (yearlySelect) yearlySelect.value = state.currentYear;
}

// ----------------- Categories Management ----------------- //

async function loadCategories() {
    try {
        const res = await fetch("/api/categories");
        const json = await res.json();
        if (json.success) {
            state.categories = json.categories;
            populateCategoryDropdowns();
            renderCategoriesManagerList();
            renderCategoryFilterMenu();
        }
    } catch (err) {
        console.error("Failed to load categories", err);
    }
}

function getCategoryColor(categoryName) {
    const found = state.categories.find(c => c.name.toLowerCase() === categoryName.toLowerCase());
    return found ? found.color : "#3b82f6";
}

function populateCategoryDropdowns(preserveValue = null) {
    const taskCatSelect = document.getElementById("task-category-select");
    if (!taskCatSelect) return;

    const currentVal = preserveValue !== null ? preserveValue : taskCatSelect.value;
    taskCatSelect.innerHTML = "";

    state.categories.forEach(cat => {
        const opt = document.createElement("option");
        opt.value = cat.name;
        opt.textContent = `${cat.name}`;
        opt.dataset.color = cat.color;
        taskCatSelect.appendChild(opt);
    });

    if (currentVal && state.categories.some(c => c.name.toLowerCase() === currentVal.toLowerCase())) {
        const matched = state.categories.find(c => c.name.toLowerCase() === currentVal.toLowerCase());
        taskCatSelect.value = matched.name;
    } else if (state.categories.length > 0) {
        taskCatSelect.value = state.categories[0].name;
    }

    onCategorySelectChange(taskCatSelect.value);
}

function renderCategoriesManagerList() {
    const container = document.getElementById("categories-list-container");
    if (!container) return;

    container.innerHTML = "";
    if (state.categories.length === 0) {
        container.innerHTML = `<div class="text-center py-4 text-xs text-slate-500">No categories found. Add one above!</div>`;
        return;
    }

    state.categories.forEach(cat => {
        const row = document.createElement("div");
        row.className = "flex items-center justify-between p-2.5 rounded-xl bg-slate-950/60 border border-slate-800 gap-2";
        row.innerHTML = `
            <div class="flex items-center gap-2.5 flex-1">
                <input type="color" value="${cat.color}" onchange="handleUpdateCategoryColor(${cat.id}, '${cat.name.replace(/'/g, "\\'")}', this.value)" class="w-7 h-7 rounded cursor-pointer bg-transparent border-0 p-0" title="Change color">
                <input type="text" value="${cat.name}" onblur="handleUpdateCategoryName(${cat.id}, this.value, '${cat.color}')" class="bg-transparent text-xs font-semibold text-white px-2 py-1 rounded focus:bg-slate-900 border border-transparent focus:border-slate-700 flex-1">
            </div>
            <button onclick="handleDeleteCategory(${cat.id}, '${cat.name.replace(/'/g, "\\'")}')" class="p-1.5 text-slate-400 hover:text-red-400 rounded-lg hover:bg-slate-900 transition-colors" title="Delete Category">
                <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
            </button>
        `;
        container.appendChild(row);
    });
    lucide.createIcons();
}

function openCategoriesModal() {
    document.getElementById("categories-modal").classList.remove("hidden");
    renderCategoriesManagerList();
    lucide.createIcons();
}

function closeCategoriesModal() {
    document.getElementById("categories-modal").classList.add("hidden");
    const currentSelectedCat = document.getElementById("task-category-select") ? document.getElementById("task-category-select").value : null;
    populateCategoryDropdowns(currentSelectedCat);
    loadTasks();
    if (window.loadMatrix) window.loadMatrix();
}

async function handleAddCategory() {
    const nameInput = document.getElementById("new-cat-name");
    const colorInput = document.getElementById("new-cat-color");
    const name = nameInput.value.trim();
    const color = colorInput.value;

    if (!name) {
        showToast("Category name is required", "error");
        return;
    }

    try {
        const res = await fetch("/api/categories", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name, color })
        });
        const json = await res.json();
        if (json.success) {
            nameInput.value = "";
            showToast(`Category '${name}' added!`, "success");
            await loadCategories();
        } else {
            showToast(json.error || "Failed to add category", "error");
        }
    } catch (err) {
        showToast("Network error creating category", "error");
    }
}

async function handleUpdateCategoryColor(id, name, color) {
    try {
        const res = await fetch(`/api/categories/${id}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name, color })
        });
        const json = await res.json();
        if (json.success) {
            await loadCategories();
            showToast("Category color updated!", "success");
        }
    } catch (err) {
        showToast("Failed to update color", "error");
    }
}

async function handleUpdateCategoryName(id, newName, color) {
    const trimmed = newName.trim();
    if (!trimmed) return;

    try {
        const res = await fetch(`/api/categories/${id}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: trimmed, color })
        });
        const json = await res.json();
        if (json.success) {
            await loadCategories();
            showToast("Category name updated!", "success");
        }
    } catch (err) {
        showToast("Failed to update category name", "error");
    }
}

function handleDeleteCategory(id, name) {
    showConfirmModal(
        "Delete Category",
        `Are you sure you want to delete category '${name}'?`,
        async () => {
            try {
                const res = await fetch(`/api/categories/${id}`, { method: "DELETE" });
                const json = await res.json();
                if (json.success) {
                    showToast("Category deleted", "info");
                    await loadCategories();
                } else {
                    showToast(json.error || "Cannot delete category", "error");
                }
            } catch (err) {
                showToast("Error deleting category", "error");
            }
        }
    );
}

// ----------------- Goal Threshold Management ----------------- //

async function loadThreshold() {
    try {
        const scope = state.gridMode === "yearly" ? "yearly" : "monthly";
        const res = await fetch(`/api/settings/threshold?year=${state.currentYear}&month=${state.currentMonth}&scope=${scope}`);
        const json = await res.json();
        if (json.success) {
            state.goalThreshold = json.threshold;
            const thresholdSelect = document.getElementById("goal-threshold-select");
            if (thresholdSelect) {
                thresholdSelect.value = json.threshold;
                syncCustomSelectUI("goal-threshold-select");
            }
            const hint = document.getElementById("threshold-hint-text");
            if (hint) hint.textContent = `${json.threshold} task${json.threshold > 1 ? 's' : ''}`;
        }
    } catch (err) {
        console.error("Failed to load threshold", err);
    }
}

async function updateGoalThreshold(newThreshold) {
    state.goalThreshold = parseInt(newThreshold);
    const scope = state.gridMode === "yearly" ? "yearly" : "monthly";
    try {
        const res = await fetch("/api/settings/threshold", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                threshold: state.goalThreshold,
                year: state.currentYear,
                month: state.currentMonth,
                scope
            })
        });
        const json = await res.json();
        if (json.success) {
            const monthName = new Date(state.currentYear, state.currentMonth - 1, 1).toLocaleString(undefined, { month: "short" });
            const periodLabel = scope === "yearly" ? `${state.currentYear}` : `${monthName} ${state.currentYear}`;
            showToast(`Goal target for ${periodLabel} updated to ${state.goalThreshold} task${state.goalThreshold > 1 ? 's' : ''}`, "success");
            if (state.goalThreshold === 7) {
                setTimeout(() => {
                    showToast("Maximum target can be 7. Take some rest!", "info");
                }, 150);
            }
            const hint = document.getElementById("threshold-hint-text");
            if (hint) hint.textContent = `${state.goalThreshold} task${state.goalThreshold > 1 ? 's' : ''}`;
            if (window.loadMatrix) window.loadMatrix();
            if (scope === "monthly" && state.activeView === "today") loadTodayChecklist();
        } else {
            showToast(json.error || "Failed to update threshold", "error");
        }
    } catch (err) {
        showToast("Network error updating goal target", "error");
    }
}

// ----------------- View Navigation ----------------- //

function switchView(viewName) {
    state.activeView = viewName;

    document.querySelectorAll(".view-tab").forEach(tab => {
        tab.classList.remove("text-white", "bg-blue-600", "shadow-sm", "active");
        tab.classList.add("text-slate-400");
    });

    const activeTab = document.getElementById(`view-tab-${viewName}`);
    if (activeTab) {
        activeTab.classList.remove("text-slate-400");
        activeTab.classList.add("text-white", "bg-blue-600", "shadow-sm", "active");
    }

    document.getElementById("view-matrix").classList.toggle("hidden", viewName !== "matrix");
    const matrixCtrlWrap = document.getElementById("matrix-controls-sticky-wrap");
    if (matrixCtrlWrap) matrixCtrlWrap.classList.toggle("hidden", viewName !== "matrix");
    const matrixCornerMask = document.getElementById("matrix-scroll-corner-mask-wrap");
    if (matrixCornerMask) matrixCornerMask.classList.toggle("hidden", viewName !== "matrix");
    const heatmapCtrlWrap = document.getElementById("heatmap-controls-sticky-wrap");
    if (heatmapCtrlWrap) heatmapCtrlWrap.classList.toggle("hidden", viewName !== "heatmap");
    const todayCtrlWrap = document.getElementById("today-controls-sticky-wrap");
    if (todayCtrlWrap) todayCtrlWrap.classList.toggle("hidden", viewName !== "today");
    const yearlyCtrlWrap = document.getElementById("yearly-controls-sticky-wrap");
    if (yearlyCtrlWrap) yearlyCtrlWrap.classList.toggle("hidden", viewName !== "yearly");
    document.getElementById("view-heatmap").classList.toggle("hidden", viewName !== "heatmap");
    document.getElementById("view-today").classList.toggle("hidden", viewName !== "today");
    document.getElementById("view-yearly").classList.toggle("hidden", viewName !== "yearly");

    if (viewName === "matrix") {
        if (window.loadMatrix) window.loadMatrix();
    } else if (viewName === "heatmap") {
        if (window.loadHeatmap) window.loadHeatmap();
    } else if (viewName === "today") {
        loadTodayChecklist();
    } else if (viewName === "yearly") {
        loadYearlyOverview();
    }
}

// ----------------- Month / Year / Mode Navigation ----------------- //

function syncGridModeToggleUI() {
    const isYearly = state.gridMode === "yearly";
    const mBtn = document.getElementById("grid-mode-btn-monthly");
    const yBtn = document.getElementById("grid-mode-btn-yearly");
    if (mBtn) {
        mBtn.classList.toggle("active", !isYearly);
        mBtn.className = !isYearly
            ? "grid-mode-btn active h-full px-1.5 sm:px-2.5 rounded-md sm:rounded-lg flex items-center justify-center leading-none transition-all bg-blue-600 text-white shadow-sm"
            : "grid-mode-btn h-full px-1.5 sm:px-2.5 rounded-md sm:rounded-lg flex items-center justify-center leading-none transition-all text-slate-400 hover:text-white";
    }
    if (yBtn) {
        yBtn.classList.toggle("active", isYearly);
        yBtn.className = isYearly
            ? "grid-mode-btn active h-full px-1.5 sm:px-2.5 rounded-md sm:rounded-lg flex items-center justify-center leading-none transition-all bg-blue-600 text-white shadow-sm"
            : "grid-mode-btn h-full px-1.5 sm:px-2.5 rounded-md sm:rounded-lg flex items-center justify-center leading-none transition-all text-slate-400 hover:text-white";
    }
}

function onGridModeChange(mode) {
    state.gridMode = mode === "yearly" ? "yearly" : "monthly";
    try {
        localStorage.setItem("goalplanner_grid_mode", state.gridMode);
    } catch (e) {}
    syncGridModeToggleUI();
    renderCategoryFilterMenu();
    const monthWrapper = document.querySelector('.custom-select-wrapper[data-for="matrix-month-select"]');
    if (monthWrapper) {
        monthWrapper.classList.toggle("hidden", state.gridMode === "yearly");
    }
    document.documentElement.classList.remove("yearly-mode-init");
    const monthNative = document.getElementById("matrix-month-select");
    if (monthNative && monthNative.dataset.customized !== "1") {
        monthNative.classList.toggle("hidden", state.gridMode === "yearly");
    }
    loadTasks();
    if (window.loadMatrix) window.loadMatrix();
}

function changeMonth(delta) {
    const minY = state.startYear || new Date().getFullYear();
    const maxY = state.maxYear || (new Date().getFullYear() + 1);
    if (state.gridMode === "yearly") {
        state.currentYear = Math.min(maxY, Math.max(minY, state.currentYear + delta));
        updateDateSelects();
        if (window.loadMatrix) window.loadMatrix();
        return;
    }
    state.currentMonth += delta;
    if (state.currentMonth > 12) {
        if (state.currentYear < maxY) {
            state.currentMonth = 1;
            state.currentYear += 1;
        } else {
            state.currentMonth = 12;
        }
    } else if (state.currentMonth < 1) {
        if (state.currentYear > minY) {
            state.currentMonth = 12;
            state.currentYear -= 1;
        } else {
            state.currentMonth = 1;
        }
    }
    updateDateSelects();
    if (window.loadMatrix) window.loadMatrix();
}

function jumpToCurrentMonth() {
    const now = new Date();
    state.currentYear = now.getFullYear();
    state.currentMonth = now.getMonth() + 1;
    updateDateSelects();
    if (window.loadMatrix) window.loadMatrix();
}

function onDateSelectChange() {
    const monthSelect = document.getElementById("matrix-month-select");
    const yearSelect = document.getElementById("matrix-year-select");
    state.currentMonth = parseInt(monthSelect.value);
    state.currentYear = parseInt(yearSelect.value);
    if (window.loadMatrix) window.loadMatrix();
}

function updateDateSelects() {
    const monthSelect = document.getElementById("matrix-month-select");
    const yearSelect = document.getElementById("matrix-year-select");
    if (monthSelect) {
        monthSelect.value = state.currentMonth;
        syncCustomSelectUI("matrix-month-select");
    }
    if (yearSelect) {
        yearSelect.value = state.currentYear;
        syncCustomSelectUI("matrix-year-select");
    }
}

// ----------------- Tasks Management ----------------- //

async function loadTasks() {
    try {
        const scope = state.gridMode === "yearly" ? "yearly" : "monthly";
        const res = await fetch(`/api/tasks?scope=${scope}`);
        const data = await res.json();
        if (data.success) {
            state.tasks = data.tasks;
            if (scope === "monthly") {
                populateHeatmapTaskFilter();
            }
        }
    } catch (err) {
        console.error("Failed to load tasks", err);
    }
}

function onHeatmapFilterModeChange(mode) {
    state.heatmapFilterMode = mode === "category" ? "category" : "goal";
    const goalBtn = document.getElementById("heatmap-mode-btn-goal");
    const catBtn = document.getElementById("heatmap-mode-btn-category");
    if (goalBtn && catBtn) {
        const isCat = state.heatmapFilterMode === "category";
        goalBtn.classList.toggle("active", !isCat);
        goalBtn.classList.toggle("bg-blue-600", !isCat);
        goalBtn.classList.toggle("text-white", !isCat);
        goalBtn.classList.toggle("shadow-sm", !isCat);
        goalBtn.classList.toggle("text-slate-400", isCat);

        catBtn.classList.toggle("active", isCat);
        catBtn.classList.toggle("bg-blue-600", isCat);
        catBtn.classList.toggle("text-white", isCat);
        catBtn.classList.toggle("shadow-sm", isCat);
        catBtn.classList.toggle("text-slate-400", !isCat);
    }

    const select = document.getElementById("heatmap-task-filter");
    if (select) select.value = "all";
    populateHeatmapTaskFilter();
    if (typeof loadHeatmap === "function") {
        loadHeatmap(state.activeView === "heatmap");
    }
}
window.onHeatmapFilterModeChange = onHeatmapFilterModeChange;

function populateHeatmapTaskFilter() {
    const select = document.getElementById("heatmap-task-filter");
    if (!select) return;

    const currentVal = select.value;
    select.innerHTML = '<option value="all">All</option>';

    if (state.heatmapFilterMode === "category") {
        const seen = new Set();
        (state.categories || []).forEach(c => {
            if (c && c.name && !seen.has(c.name)) {
                seen.add(c.name);
            }
        });
        (state.tasks || []).forEach(task => {
            const tTitle = task.title.trim().toLowerCase();
            if (tTitle === "goal" || tTitle === "full day" || task.parent_id) return;
            if (task.category && !seen.has(task.category)) {
                seen.add(task.category);
            }
        });
        seen.forEach(catName => {
            const opt = document.createElement("option");
            opt.value = catName;
            opt.textContent = catName;
            select.appendChild(opt);
        });
    } else {
        state.tasks.forEach(task => {
            const tTitle = task.title.trim().toLowerCase();
            if (tTitle === "goal" || tTitle === "full day" || task.parent_id) return;
            const opt = document.createElement("option");
            opt.value = task.id;
            opt.textContent = `${task.title} (${task.category})`;
            select.appendChild(opt);
        });
    }

    const validValues = new Set(Array.from(select.options).map(o => o.value));
    select.value = validValues.has(currentVal) ? currentVal : "all";
    if (typeof rebuildCustomSelectMenu === "function") {
        rebuildCustomSelectMenu("heatmap-task-filter");
    }
}

function onCategorySelectChange(category) {
    const color = getCategoryColor(category);
    const dot = document.getElementById("category-preview-dot");
    if (dot) dot.style.backgroundColor = color;
}

function populateParentHabitDropdown(selectedId = null) {
    const parentSelect = document.getElementById("task-parent-select");
    if (!parentSelect) return;
    parentSelect.innerHTML = "";

    const regularHabits = (currentMatrixData && currentMatrixData.matrix 
        ? currentMatrixData.matrix.map(r => r.task) 
        : (state.tasks || [])
    ).filter(t => {
        const titleLower = t.title.trim().toLowerCase();
        return titleLower !== "goal" && titleLower !== "full day" && !t.parent_id;
    });

    if (regularHabits.length === 0) {
        const opt = document.createElement("option");
        opt.value = "";
        opt.textContent = "No main habits found - create a main habit first";
        parentSelect.appendChild(opt);
        return;
    }

    regularHabits.forEach(h => {
        const opt = document.createElement("option");
        opt.value = h.id;
        opt.textContent = `${h.title} (${h.category || 'General'})`;
        parentSelect.appendChild(opt);
    });

    if (selectedId) {
        parentSelect.value = selectedId;
    } else if (regularHabits.length > 0) {
        parentSelect.value = regularHabits[0].id;
    }
}

function updateTaskModalLabels(isSubtask) {
    const titleInput = document.getElementById("task-title-input");
    const titleLabel = document.getElementById("task-title-label") || (titleInput ? titleInput.previousElementSibling : null);
    const deleteBtn = document.getElementById("task-delete-btn");
    const submitBtn = document.getElementById("task-submit-btn") || document.querySelector("#task-form button[type='submit']");
    if (titleLabel) titleLabel.textContent = isSubtask ? "Subtask Title *" : "Task Title *";
    if (deleteBtn) deleteBtn.innerHTML = '<i data-lucide="trash-2" class="w-3.5 h-3.5"></i><span>Delete</span>';
    if (submitBtn) submitBtn.textContent = "Save";
}

function setTaskTypeSelection(type) {
    const mainBtn = document.getElementById("type-btn-main");
    const subtaskBtn = document.getElementById("type-btn-subtask");
    const parentSelectGroup = document.getElementById("task-parent-select-group");
    const parentInfo = document.getElementById("task-parent-info");
    const categoryGroup = document.getElementById("task-category-group");
    const parentIdInput = document.getElementById("task-parent-id-input");
    const parentSelect = document.getElementById("task-parent-select");

    updateTaskModalLabels(type === "subtask");

    if (type === "subtask") {
        if (mainBtn) {
            mainBtn.className = "py-1.5 px-3 rounded-lg text-xs font-semibold transition-all flex items-center justify-center gap-1.5 text-slate-400 hover:text-white";
        }
        if (subtaskBtn) {
            subtaskBtn.className = "py-1.5 px-3 rounded-lg text-xs font-semibold transition-all flex items-center justify-center gap-1.5 bg-blue-600 text-white shadow-sm";
        }
        if (parentSelectGroup) parentSelectGroup.classList.remove("hidden");
        if (categoryGroup) categoryGroup.classList.add("hidden");
        
        populateParentHabitDropdown(parentIdInput ? parentIdInput.value : null);
        if (parentIdInput && parentSelect) {
            parentIdInput.value = parentSelect.value || "";
        }
        if (parentInfo) {
            parentInfo.classList.remove("hidden");
            const infoText = document.getElementById("task-parent-info-text");
            if (infoText && parentSelect) {
                const parentTitle = parentSelect.options[parentSelect.selectedIndex] ? parentSelect.options[parentSelect.selectedIndex].text : "Parent habit";
                infoText.innerHTML = `Subtask will be nested under <strong class="text-white">${parentTitle}</strong>. Checking it automatically ticks the parent habit.`;
            }
        }
    } else {
        if (mainBtn) {
            mainBtn.className = "py-1.5 px-3 rounded-lg text-xs font-semibold transition-all flex items-center justify-center gap-1.5 bg-blue-600 text-white shadow-sm";
        }
        if (subtaskBtn) {
            subtaskBtn.className = "py-1.5 px-3 rounded-lg text-xs font-semibold transition-all flex items-center justify-center gap-1.5 text-slate-400 hover:text-white";
        }
        if (parentSelectGroup) parentSelectGroup.classList.add("hidden");
        if (parentInfo) parentInfo.classList.add("hidden");
        if (categoryGroup) categoryGroup.classList.remove("hidden");
        if (parentIdInput) parentIdInput.value = "";
    }
}

function onParentSelectChange(selectedId) {
    const parentIdInput = document.getElementById("task-parent-id-input");
    if (parentIdInput) parentIdInput.value = selectedId;
    const infoText = document.getElementById("task-parent-info-text");
    const parentSelect = document.getElementById("task-parent-select");
    if (infoText && parentSelect) {
        const parentTitle = parentSelect.options[parentSelect.selectedIndex] ? parentSelect.options[parentSelect.selectedIndex].text : "Parent habit";
        infoText.innerHTML = `Subtask will be nested under <strong class="text-white">${parentTitle}</strong>. Checking it automatically ticks the parent habit.`;
    }
}

let _currentEditingTask = null;
let _returnToEditTaskOnCancel = null;

function openAddTaskModal() {
    _currentEditingTask = null;
    _returnToEditTaskOnCancel = null;
    document.getElementById("task-modal-title").innerHTML = '<i data-lucide="plus-circle" class="w-5 h-5 text-blue-400"></i> Add New Task/Subtask';
    document.getElementById("task-id-input").value = "";
    document.getElementById("task-parent-id-input").value = "";
    document.getElementById("task-title-input").value = "";
    document.getElementById("task-title-input").disabled = false;
    document.getElementById("task-delete-btn").classList.add("hidden");
    document.getElementById("task-add-subtask-modal-btn").classList.add("hidden");
    const archBtn = document.getElementById("task-archive-period-btn");
    if (archBtn) archBtn.classList.add("hidden");
    const archPanel = document.getElementById("task-archive-period-panel");
    if (archPanel) archPanel.classList.add("hidden");
    setRangeMonthValue("task-start", null);
    setRangeMonthValue("task-end", null);
    
    // Show Task Type selector for creating new tasks
    const typeGroup = document.getElementById("task-type-selector-group");
    if (typeGroup) typeGroup.classList.remove("hidden");
    setTaskTypeSelection("main");

    populateCategoryDropdowns();
    document.getElementById("task-modal").classList.remove("hidden");
    lucide.createIcons();
    setTimeout(() => document.getElementById("task-title-input").focus(), 100);
}

function openAddSubtaskModal(parentId, parentTitle) {
    _returnToEditTaskOnCancel = null;
    document.getElementById("task-modal-title").innerHTML = '<i data-lucide="corner-down-right" class="w-5 h-5 text-emerald-400"></i> Add Subtask';
    document.getElementById("task-id-input").value = "";
    document.getElementById("task-parent-id-input").value = parentId;
    document.getElementById("task-title-input").value = "";
    document.getElementById("task-title-input").disabled = false;
    document.getElementById("task-delete-btn").classList.add("hidden");
    document.getElementById("task-add-subtask-modal-btn").classList.add("hidden");
    const archBtn = document.getElementById("task-archive-period-btn");
    if (archBtn) archBtn.classList.add("hidden");
    const archPanel = document.getElementById("task-archive-period-panel");
    if (archPanel) archPanel.classList.add("hidden");
    setRangeMonthValue("task-start", null);
    setRangeMonthValue("task-end", null);

    // Hide Task Type selector, Parent Habit dropdown, and Category group (locked to this parent task)
    const typeGroup = document.getElementById("task-type-selector-group");
    if (typeGroup) typeGroup.classList.add("hidden");
    const parentSelectGroup = document.getElementById("task-parent-select-group");
    if (parentSelectGroup) parentSelectGroup.classList.add("hidden");
    const categoryGroup = document.getElementById("task-category-group");
    if (categoryGroup) categoryGroup.classList.add("hidden");

    updateTaskModalLabels(true);

    const parentInfo = document.getElementById("task-parent-info");
    const infoText = document.getElementById("task-parent-info-text");
    if (infoText) {
        const parentTaskObj = (state.tasks || []).find(t => Number(t.id) === Number(parentId));
        const displayParent = parentTitle || (parentTaskObj ? parentTaskObj.title : "Parent task");
        const catSuffix = parentTaskObj && parentTaskObj.category ? ` (${parentTaskObj.category})` : "";
        infoText.innerHTML = `Subtask will be nested under <strong class="text-white">${escapeHtmlSafe(displayParent + catSuffix)}</strong>. Checking it automatically ticks the parent habit.`;
    }
    if (parentInfo) parentInfo.classList.remove("hidden");

    document.getElementById("task-modal").classList.remove("hidden");
    lucide.createIcons();
    setTimeout(() => document.getElementById("task-title-input").focus(), 100);
}

function openAddSubtaskFromEditModal() {
    const parentId = document.getElementById("task-id-input").value;
    const parentTitle = document.getElementById("task-title-input").value;
    if (!parentId) return;
    const taskToReturn = _currentEditingTask;
    openAddSubtaskModal(parentId, parentTitle);
    _returnToEditTaskOnCancel = taskToReturn;
}

function openEditTaskModal(task) {
    _currentEditingTask = task;
    _currentEditingTask = task;
    _returnToEditTaskOnCancel = null;
    const tClean = task.title.trim().toLowerCase();
    if (tClean === "goal" || tClean === "full day") {
        showToast(`The '${task.title}' task is a system task and cannot be edited.`, "info");
        return;
    }

    const isSubtask = Boolean(task.parent_id);
    document.getElementById("task-id-input").value = task.id;
    document.getElementById("task-title-input").value = task.title;
    document.getElementById("task-title-input").disabled = false;
    document.getElementById("task-delete-btn").classList.remove("hidden");

    // Hide Task Type selector while editing existing task
    const typeGroup = document.getElementById("task-type-selector-group");
    if (typeGroup) typeGroup.classList.add("hidden");
    const parentSelectGroup = document.getElementById("task-parent-select-group");
    if (parentSelectGroup) parentSelectGroup.classList.add("hidden");

    if (isSubtask) {
        updateTaskModalLabels(true);
        document.getElementById("task-modal-title").innerHTML = '<i data-lucide="corner-down-right" class="w-5 h-5 text-blue-400"></i> Edit Subtask';
        document.getElementById("task-parent-id-input").value = task.parent_id;
        document.getElementById("task-category-group").classList.add("hidden");
        document.getElementById("task-add-subtask-modal-btn").classList.add("hidden"); // Cannot nest subtasks inside subtask!

        const infoText = document.getElementById("task-parent-info-text");
        if (infoText) {
            infoText.innerHTML = `Ticking this subtask automatically ticks the parent task.`;
        }
        document.getElementById("task-parent-info").classList.remove("hidden");
    } else {
        updateTaskModalLabels(false);
        document.getElementById("task-modal-title").innerHTML = '<i data-lucide="edit-3" class="w-5 h-5 text-blue-400"></i> Edit Task';
        document.getElementById("task-parent-id-input").value = "";
        document.getElementById("task-category-group").classList.remove("hidden");
        document.getElementById("task-add-subtask-modal-btn").classList.remove("hidden"); // Can add subtask to parent!
        document.getElementById("task-parent-info").classList.add("hidden");

        populateCategoryDropdowns();
        const catSelect = document.getElementById("task-category-select");
        if (catSelect && task.category) {
            catSelect.value = task.category;
        }
        onCategorySelectChange(catSelect ? catSelect.value : "");
    }

    document.getElementById("task-modal").classList.remove("hidden");
    const archBtn = document.getElementById("task-archive-period-btn");
    if (archBtn) archBtn.classList.remove("hidden");
    const archPanel = document.getElementById("task-archive-period-panel");
    if (archPanel) archPanel.classList.add("hidden");
    setRangeMonthValue("task-start", task.start_month || null);
    setRangeMonthValue("task-end", task.end_month || null);
    const curYm = `${state.currentYear}-${String(state.currentMonth).padStart(2, "0")}`;
    setRangeMonthValue("archive-start", curYm);
    setRangeMonthValue("archive-end", curYm);
    lucide.createIcons();
}

const RANGE_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
let RANGE_MIN_YEAR = new Date().getFullYear();
let RANGE_MAX_YEAR = new Date().getFullYear() + 1;

function populateYearSelectOptions(sel, minYear, maxYear, fallbackVal) {
    if (!sel) return;
    const prevVal = sel.value;
    sel.innerHTML = "";
    for (let y = minYear; y <= maxYear; y++) {
        const opt = document.createElement("option");
        opt.value = String(y);
        opt.textContent = String(y);
        sel.appendChild(opt);
    }
    const prevNum = parseInt(prevVal, 10);
    if (!Number.isNaN(prevNum) && prevNum >= minYear && prevNum <= maxYear) {
        sel.value = String(prevNum);
    } else if (fallbackVal !== undefined) {
        const fbNum = Math.min(maxYear, Math.max(minYear, parseInt(fallbackVal, 10) || minYear));
        sel.value = String(fbNum);
    }
}

function syncAllYearDropdowns(bounds) {
    const curYear = new Date().getFullYear();
    if (bounds) {
        if (bounds.created_year) state.createdYear = Number(bounds.created_year);
        if (bounds.start_year) state.startYear = Number(bounds.start_year);
        if (bounds.max_year) state.maxYear = Number(bounds.max_year);
    }
    const minYear = state.startYear || state.createdYear || curYear;
    const maxYear = state.maxYear || (curYear + 1);
    state.startYear = minYear;
    state.maxYear = maxYear;
    RANGE_MIN_YEAR = minYear;
    RANGE_MAX_YEAR = maxYear;

    if (state.currentYear < minYear) state.currentYear = minYear;
    if (state.currentYear > maxYear) state.currentYear = maxYear;

    ["matrix-year-select", "yearly-view-year-select"].forEach(id => {
        const sel = document.getElementById(id);
        populateYearSelectOptions(sel, minYear, maxYear, state.currentYear);
        if (typeof rebuildCustomSelectMenu === "function") {
            rebuildCustomSelectMenu(id);
        }
    });

    // Heatmap dropdown: "Current" (rolling 1 year) + descending past years from (curYear - 1) down to minYear
    const hmYearSel = document.getElementById("heatmap-year-select");
    if (hmYearSel) {
        const prevVal = hmYearSel.value || "current";
        hmYearSel.innerHTML = `<option value="current">Current</option>`;
        const hmMaxYear = curYear - 1;
        for (let y = hmMaxYear; y >= minYear; y--) {
            const opt = document.createElement("option");
            opt.value = String(y);
            opt.textContent = String(y);
            hmYearSel.appendChild(opt);
        }
        const validValues = new Set(Array.from(hmYearSel.options).map(o => o.value));
        hmYearSel.value = validValues.has(prevVal) ? prevVal : "current";
        if (typeof rebuildCustomSelectMenu === "function") {
            rebuildCustomSelectMenu("heatmap-year-select");
        }
    }

    ["task-start", "task-end", "archive-start", "archive-end", "edit-archive-start", "edit-archive-end"].forEach(prefix => {
        const ySel = document.getElementById(`${prefix}-year`);
        populateYearSelectOptions(ySel, minYear, maxYear, state.currentYear);
        if (typeof rebuildCustomSelectMenu === "function") {
            rebuildCustomSelectMenu(`${prefix}-year`);
        }
    });
    ["task", "archive", "edit-archive"].forEach(group => syncRangeConstraints(group));
}

function initRangeSelectors() {
    const prefixes = ["task-start", "task-end", "archive-start", "archive-end", "edit-archive-start", "edit-archive-end"];
    prefixes.forEach(prefix => {
        const mSel = document.getElementById(`${prefix}-month`);
        const ySel = document.getElementById(`${prefix}-year`);
        if (mSel && mSel.options.length === 0) {
            RANGE_MONTHS.forEach((mName, idx) => {
                const opt = document.createElement("option");
                opt.value = String(idx + 1).padStart(2, "0");
                opt.textContent = mName;
                mSel.appendChild(opt);
            });
        }
        if (ySel && ySel.options.length === 0) {
            for (let y = RANGE_MIN_YEAR; y <= RANGE_MAX_YEAR; y++) {
                const opt = document.createElement("option");
                opt.value = String(y);
                opt.textContent = String(y);
                ySel.appendChild(opt);
            }
        }
    });

    ["task", "archive", "edit-archive"].forEach(group => {
        ["start-mode", "start-month", "start-year", "end-mode", "end-month", "end-year"].forEach(suffix => {
            const el = document.getElementById(`${group}-${suffix}`);
            if (el && el.dataset.rangeBound !== "1") {
                el.dataset.rangeBound = "1";
                el.addEventListener("change", () => {
                    syncRangeConstraints(group);
                    if (group === "edit-archive") updateEditArchiveConfirmState();
                });
            }
        });
    });
    if (typeof initCustomSelects === "function") initCustomSelects();
}

function syncRangeConstraints(group) {
    const startVal = getRangeMonthValue(`${group}-start`);
    const endMSel = document.getElementById(`${group}-end-month`);
    const endYSel = document.getElementById(`${group}-end-year`);
    if (!endMSel || !endYSel) return;

    const prevEndYear = endYSel.value;
    const prevEndMonth = endMSel.value;
    const [sYearStr, sMonthStr] = startVal ? startVal.split("-") : [null, null];
    const minYear = sYearStr ? Number(sYearStr) : RANGE_MIN_YEAR;

    endYSel.innerHTML = "";
    for (let y = minYear; y <= RANGE_MAX_YEAR; y++) {
        const opt = document.createElement("option");
        opt.value = String(y);
        opt.textContent = String(y);
        endYSel.appendChild(opt);
    }
    const clampedYear = (prevEndYear && Number(prevEndYear) >= minYear && Number(prevEndYear) <= RANGE_MAX_YEAR)
        ? prevEndYear
        : String(minYear);
    endYSel.value = clampedYear;

    const minMonth = (sYearStr && clampedYear === sYearStr) ? Number(sMonthStr) : 1;
    endMSel.innerHTML = "";
    for (let m = minMonth; m <= 12; m++) {
        const opt = document.createElement("option");
        opt.value = String(m).padStart(2, "0");
        opt.textContent = RANGE_MONTHS[m - 1];
        endMSel.appendChild(opt);
    }
    endMSel.value = (prevEndMonth && Number(prevEndMonth) >= minMonth)
        ? prevEndMonth
        : String(minMonth).padStart(2, "0");

    if (typeof rebuildCustomSelectMenu === "function") {
        rebuildCustomSelectMenu(`${group}-end-year`);
        rebuildCustomSelectMenu(`${group}-end-month`);
    }
}

function onRangeModeChange(prefix) {
    const modeSel = document.getElementById(`${prefix}-mode`);
    const mSel = document.getElementById(`${prefix}-month`);
    const ySel = document.getElementById(`${prefix}-year`);
    if (!modeSel) return;
    const isMonth = modeSel.value === "month";
    const mWrap = document.querySelector(`.custom-select-wrapper[data-for="${prefix}-month"]`);
    const yWrap = document.querySelector(`.custom-select-wrapper[data-for="${prefix}-year"]`);
    if (mWrap) {
        mWrap.classList.toggle("hidden", !isMonth);
        if (mSel) mSel.classList.add("hidden");
    } else if (mSel) {
        mSel.classList.toggle("hidden", !isMonth);
    }
    if (yWrap) {
        yWrap.classList.toggle("hidden", !isMonth);
        if (ySel) ySel.classList.add("hidden");
    } else if (ySel) {
        ySel.classList.toggle("hidden", !isMonth);
    }
    const group = prefix.replace(/-(start|end)$/, "");
    syncRangeConstraints(group);
    if (typeof syncCustomSelectUI === "function") {
        syncCustomSelectUI(`${prefix}-mode`);
        syncCustomSelectUI(`${prefix}-month`);
        syncCustomSelectUI(`${prefix}-year`);
    }
}

function setRangeMonthValue(prefix, ymVal) {
    const modeSel = document.getElementById(`${prefix}-mode`);
    const mSel = document.getElementById(`${prefix}-month`);
    const ySel = document.getElementById(`${prefix}-year`);
    if (!modeSel) return;
    if (ymVal && /^\d{4}-\d{2}$/.test(ymVal)) {
        const [y, m] = ymVal.split("-");
        modeSel.value = "month";
        if (ySel) ySel.value = y;
        if (mSel) mSel.value = m;
    } else {
        modeSel.value = prefix.endsWith("-start") ? "beginning" : "all_time";
        if (ySel) ySel.value = String(state.currentYear);
        if (mSel) mSel.value = String(state.currentMonth).padStart(2, "0");
    }
    onRangeModeChange(prefix);
}

function getRangeMonthValue(prefix) {
    const modeSel = document.getElementById(`${prefix}-mode`);
    const mSel = document.getElementById(`${prefix}-month`);
    const ySel = document.getElementById(`${prefix}-year`);
    if (!modeSel || modeSel.value !== "month") return null;
    if (!mSel || !ySel) return null;
    return `${ySel.value}-${mSel.value}`;
}

function openArchivePeriodModal() {
    initRangeSelectors();
    const modal = document.getElementById("archive-period-modal");
    if (!modal) return;
    const isSubtask = Boolean(document.getElementById("task-parent-id-input")?.value);
    const modalTitleEl = document.getElementById("archive-period-modal-title");
    if (modalTitleEl) {
        modalTitleEl.innerHTML = `<i data-lucide="archive" class="w-5 h-5 text-amber-400"></i> ${isSubtask ? "Archive Subtask" : "Archive Task"}`;
    }
    const titleInput = document.getElementById("task-title-input");
    const titleEl = document.getElementById("archive-period-task-title");
    if (titleEl) titleEl.textContent = titleInput ? titleInput.value.trim() : "";
    const curYm = `${state.currentYear}-${String(state.currentMonth).padStart(2, "0")}`;
    setRangeMonthValue("archive-start", curYm);
    setRangeMonthValue("archive-end", curYm);
    modal.classList.remove("hidden");
    lucide.createIcons();
}

function closeArchivePeriodModal() {
    const modal = document.getElementById("archive-period-modal");
    if (modal) modal.classList.add("hidden");
}

function toggleArchivePeriodPanel() {
    openArchivePeriodModal();
}

async function submitArchiveTaskPeriod() {
    const taskId = document.getElementById("task-id-input").value;
    if (!taskId) return;
    const start_month = getRangeMonthValue("archive-start");
    const end_month = getRangeMonthValue("archive-end");
    if (start_month && end_month && start_month > end_month) {
        showToast("Archive start month cannot be after end month.", "error");
        return;
    }
    try {
        const res = await fetch(`/api/tasks/${taskId}/archive-period`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ start_month, end_month })
        });
        const json = await res.json();
        if (json.success) {
            showToast(`Archived for ${json.archive.label}`, "success");
            closeArchivePeriodModal();
            closeTaskModal(true);
            await loadTasks();
            if (window.loadMatrix) window.loadMatrix();
        } else {
            showToast(json.error || "Failed to archive task", "error");
        }
    } catch (err) {
        showToast("Network error archiving task", "error");
    }
}

async function unarchiveTaskPeriod(archiveId) {
    try {
        const res = await fetch(`/api/task-archives/${archiveId}`, { method: "DELETE" });
        const json = await res.json();
        if (json.success) {
            showToast("Task unarchived for period!", "success");
            await loadTasks();
            if (window.loadMatrix) window.loadMatrix();
        } else {
            showToast(json.error || "Failed to unarchive", "error");
        }
    } catch (err) {
        showToast("Network error unarchiving task", "error");
    }
}

let editArchivePeriodState = { archiveId: null, initialStart: null, initialEnd: null };

function openEditArchivePeriodModal(entry) {
    if (!entry || !entry.id) return;
    initRangeSelectors();
    editArchivePeriodState = {
        archiveId: entry.id,
        initialStart: entry.start_month || null,
        initialEnd: entry.end_month || null
    };
    const titleEl = document.getElementById("edit-archive-task-title");
    if (titleEl) titleEl.textContent = entry.title || "";
    setRangeMonthValue("edit-archive-start", editArchivePeriodState.initialStart);
    setRangeMonthValue("edit-archive-end", editArchivePeriodState.initialEnd);
    document.getElementById("edit-archive-period-modal").classList.remove("hidden");
    updateEditArchiveConfirmState();
    lucide.createIcons();
}

function closeEditArchivePeriodModal() {
    document.getElementById("edit-archive-period-modal").classList.add("hidden");
}

function onEditArchivePeriodInputChange(prefix, isModeChange) {
    if (isModeChange) onRangeModeChange(prefix);
    updateEditArchiveConfirmState();
}

function updateEditArchiveConfirmState() {
    const btn = document.getElementById("edit-archive-confirm-btn");
    if (!btn) return;
    const curStart = getRangeMonthValue("edit-archive-start");
    const curEnd = getRangeMonthValue("edit-archive-end");
    const changed = (curStart || null) !== (editArchivePeriodState.initialStart || null)
        || (curEnd || null) !== (editArchivePeriodState.initialEnd || null);
    btn.disabled = !changed;
    btn.classList.toggle("opacity-40", !changed);
    btn.classList.toggle("cursor-not-allowed", !changed);
    btn.classList.toggle("hover:bg-amber-500", changed);
    btn.classList.toggle("cursor-pointer", changed);
}

async function submitEditArchivePeriod() {
    const archiveId = editArchivePeriodState.archiveId;
    if (!archiveId) return;
    const start_month = getRangeMonthValue("edit-archive-start");
    const end_month = getRangeMonthValue("edit-archive-end");
    if (start_month && end_month && start_month > end_month) {
        showToast("Archive start month cannot be after end month.", "error");
        return;
    }
    try {
        const res = await fetch(`/api/task-archives/${archiveId}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ start_month, end_month })
        });
        const json = await res.json();
        if (json.success) {
            showToast(`Archive period updated to ${json.archive.label}`, "success");
            closeEditArchivePeriodModal();
            await loadTasks();
            if (window.loadMatrix) window.loadMatrix();
        } else {
            showToast(json.error || "Failed to update archive period", "error");
        }
    } catch (err) {
        showToast("Network error updating archive period", "error");
    }
}

function closeTaskModal(forceClose = false) {
    if (!forceClose && _returnToEditTaskOnCancel) {
        const taskToRestore = _returnToEditTaskOnCancel;
        _returnToEditTaskOnCancel = null;
        openEditTaskModal(taskToRestore);
        return;
    }
    _returnToEditTaskOnCancel = null;
    document.getElementById("task-modal").classList.add("hidden");
}

async function handleTaskSubmit(event) {
    event.preventDefault();
    const taskId = document.getElementById("task-id-input").value;
    let parentId = document.getElementById("task-parent-id-input").value;
    const parentSelectGroup = document.getElementById("task-parent-select-group");
    const parentSelect = document.getElementById("task-parent-select");
    if (!parentId && parentSelectGroup && !parentSelectGroup.classList.contains("hidden") && parentSelect) {
        parentId = parentSelect.value;
    }
    const title = document.getElementById("task-title-input").value.trim();

    if (title.toLowerCase() === "goal" || title.toLowerCase() === "full day") {
        showToast("Cannot create or rename task to reserved names.", "error");
        return;
    }

    const start_month = getRangeMonthValue("task-start");
    const end_month = getRangeMonthValue("task-end");
    if (start_month && end_month && start_month > end_month) {
        showToast("Start month cannot be after end month.", "error");
        return;
    }

    const payload = {
        title,
        scope: state.gridMode === "yearly" ? "yearly" : "monthly",
        start_month,
        end_month
    };
    if (parentId) {
        payload.parent_id = parseInt(parentId);
        payload.category = "";
    } else {
        payload.category = document.getElementById("task-category-select").value;
    }

    try {
        let res;
        if (taskId) {
            res = await fetch(`/api/tasks/${taskId}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload)
            });
        } else {
            res = await fetch("/api/tasks", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload)
            });
        }

        const data = await res.json();
        if (data.success) {
            showToast(taskId ? (parentId ? "Subtask updated!" : "Task updated!") : (parentId ? "Subtask created!" : "Task created!"), "success");
            closeTaskModal(true);
            await loadTasks();
            if (window.loadMatrix) window.loadMatrix();
            if (state.activeView === "today") loadTodayChecklist();
        } else {
            showToast(data.error || "Failed to save task", "error");
        }
    } catch (err) {
        showToast("Network error saving task", "error");
    }
}

function handleTaskDelete() {
    const taskId = document.getElementById("task-id-input").value;
    if (!taskId) return;

    const isSubtask = Boolean(document.getElementById("task-parent-id-input")?.value);
    const subtaskCount = !isSubtask
        ? (state.tasks || []).filter(t => Number(t.parent_id) === Number(taskId)).length
        : 0;

    let message = isSubtask
        ? "Are you sure you want to remove this subtask?"
        : "Are you sure you want to remove this task?";
    if (subtaskCount > 0) {
        message += ` Its ${subtaskCount} subtask${subtaskCount === 1 ? "" : "s"} will also be deleted.`;
    }

    showConfirmModal(
        isSubtask ? "Delete Subtask" : "Delete Task",
        message,
        async () => {
            try {
                const res = await fetch(`/api/tasks/${taskId}`, { method: "DELETE" });
                const data = await res.json();
                if (data.success) {
                    showToast(isSubtask ? "Subtask removed" : "Task removed", "info");
                    closeTaskModal(true);
                    await loadTasks();
                    if (window.loadMatrix) window.loadMatrix();
                    if (state.activeView === "today") loadTodayChecklist();
                } else {
                    showToast(data.error || "Could not delete task", "error");
                }
            } catch (err) {
                showToast("Error deleting task", "error");
            }
        }
    );
}

// ----------------- Today's Checklist View ----------------- //

function changeTodayDate(deltaDays) {
    const d = new Date(state.selectedDateStr);
    d.setDate(d.getDate() + deltaDays);
    state.selectedDateStr = d.toISOString().split("T")[0];
    loadTodayChecklist();
}

function formatDateWithDay(dateInput) {
    let dt;
    if (dateInput instanceof Date) {
        dt = dateInput;
    } else if (typeof dateInput === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dateInput)) {
        const [y, m, d] = dateInput.split("-").map(Number);
        dt = new Date(y, m - 1, d);
    } else {
        dt = new Date(dateInput);
    }
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    return `${dt.getDate()} ${months[dt.getMonth()]}, ${dt.getFullYear()} | ${days[dt.getDay()]}`;
}
window.formatDateWithDay = formatDateWithDay;

async function loadTodayChecklist() {
    const container = document.getElementById("today-checklist-container");
    const d = new Date(state.selectedDateStr);
    const isToday = state.selectedDateStr === state.todayDateStr;

    document.getElementById("today-header-date").textContent = isToday ? "Today" : d.toLocaleDateString(undefined, { weekday: "long" });
    document.getElementById("today-sub-date").textContent = formatDateWithDay(state.selectedDateStr);

    container.innerHTML = '<div class="text-center py-6 text-slate-500">Loading tasks...</div>';

    try {
        const year = d.getFullYear();
        const month = d.getMonth() + 1;
        const res = await fetch(`/api/matrix?year=${year}&month=${month}`);
        const json = await res.json();

        if (!json.success) return;

        const matrixData = json.data;
        const dayIdx = d.getDate() - 1;
        const threshold = matrixData.goal_threshold || 3;

        let regularCompleted = 0;
        let regularTotal = 0;
        let goalIsCompleted = false;
        let fullDayIsCompleted = false;

        matrixData.matrix.forEach(row => {
            const tTitle = row.task.title.trim().toLowerCase();
            const isDone = Boolean(row.cells[dayIdx]);
            if (tTitle === "goal") {
                goalIsCompleted = isDone;
            } else if (tTitle === "full day") {
                fullDayIsCompleted = isDone;
            } else if (!row.task.parent_id) {
                regularTotal++;
                if (isDone) regularCompleted++;
            }
        });

        const pct = regularTotal > 0 ? Math.round((regularCompleted / regularTotal) * 100) : 0;
        updateProgressRing(regularCompleted, regularTotal, pct);

        container.innerHTML = "";

        // Render Goal Card at top (Non-clickable, automatic)
        const goalCard = document.createElement("div");
        goalCard.className = `p-4 rounded-2xl border transition-all ${
            goalIsCompleted 
            ? "bg-amber-500/10 border-amber-500/40 shadow-lg shadow-amber-500/10" 
            : "bg-slate-900/60 border-slate-800"
        }`;
        
        const goalStatusSubtext = goalIsCompleted 
            ? (fullDayIsCompleted ? '🎉 Goal achieved via Full Day focus!' : '🎉 Target reached! Main goal achieved.')
            : (fullDayIsCompleted 
                ? 'Check 1 task to complete your Full Day goal.' 
                : `Complete any ${threshold} tasks (or check Full Day with 1 task) to achieve.`);

        goalCard.innerHTML = `
            <div class="flex items-center justify-between">
                <div class="flex items-center gap-3">
                    <div class="w-9 h-9 rounded-xl ${goalIsCompleted ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-amber-400'} flex items-center justify-center font-bold">
                        <i data-lucide="target" class="w-5 h-5"></i>
                    </div>
                    <div>
                        <div class="font-bold text-sm text-white flex items-center gap-1.5">
                            Daily Goal
                            <span class="text-[10px] px-1.5 py-0.5 rounded-full ${goalIsCompleted ? 'bg-amber-400 text-slate-950 font-bold' : 'bg-slate-800 text-slate-400'}">
                                ${goalIsCompleted ? 'ACHIEVED' : `${regularCompleted}/${threshold} tasks`}
                            </span>
                        </div>
                        <div class="text-[11px] text-slate-400">
                            ${goalStatusSubtext}
                        </div>
                    </div>
                </div>
                <input type="checkbox" ${goalIsCompleted ? 'checked' : ''} disabled class="matrix-checkbox pointer-events-none opacity-90" style="${goalIsCompleted ? 'background-color: #eab308; border-color: #eab308;' : ''}">
            </div>
        `;
        container.appendChild(goalCard);

        const collapsedSet = (() => {
            try {
                return new Set(JSON.parse(localStorage.getItem("goalplanner_collapsed_subtasks") || "[]"));
            } catch (e) {
                return new Set();
            }
        })();

        matrixData.matrix.forEach(row => {
            const task = row.task;
            if (row.is_goal || task.title.trim().toLowerCase() === "goal") return;

            const isSubtask = Boolean(task.parent_id);
            const isCompleted = row.cells[dayIdx] || false;
            const isParentCollapsed = isSubtask && task.parent_id && collapsedSet.has(task.parent_id);

            const subtasks = !isSubtask ? matrixData.matrix.filter(r => r.task.parent_id === task.id) : [];
            const hasSubtasks = subtasks.length > 0;
            const isCollapsed = hasSubtasks && collapsedSet.has(task.id);

            const card = document.createElement("div");
            const taskColor = task.color || (isSubtask ? '#60a5fa' : '#3b82f6');
            card.className = `flex items-center justify-between p-3.5 rounded-xl border transition-all cursor-pointer select-none ${
                isParentCollapsed ? "hidden " : ""
            }${
                isSubtask ? "ml-6 pl-4 " : ""
            }${
                isCompleted 
                ? "bg-slate-900/90 border-emerald-500/30 text-white shadow-sm" 
                : "bg-slate-900/40 border-slate-800 text-slate-300 hover:border-slate-700"
            }`;
            card.style.borderLeft = `3.5px solid ${taskColor}`;

            card.innerHTML = `
                <div class="flex items-center gap-2">
                    ${isSubtask ? '<i data-lucide="corner-down-right" class="w-3.5 h-3.5 text-blue-400 flex-shrink-0"></i>' : ''}
                    <div>
                        <div class="font-semibold text-sm flex items-center gap-1.5 ${isCompleted ? 'line-through text-slate-400' : 'text-white'}">
                            <span>${task.title}</span>
                            ${hasSubtasks ? `
                            <button type="button" onclick="event.stopPropagation(); window.toggleParentSubtasks(${task.id}, event);" class="p-0.5 rounded hover:bg-slate-800 text-slate-400 hover:text-white transition-colors flex items-center justify-center flex-shrink-0" title="${isCollapsed ? `Expand ${subtasks.length} subtasks` : `Collapse ${subtasks.length} subtasks`}">
                                <i data-lucide="${isCollapsed ? 'chevron-right' : 'chevron-down'}" class="w-3.5 h-3.5"></i>
                            </button>
                            ` : ''}
                            ${hasSubtasks && isCollapsed ? `
                            <span onclick="event.stopPropagation(); window.toggleParentSubtasks(${task.id}, event);" class="cursor-pointer text-[10px] px-1.5 py-0.2 rounded-full bg-blue-500/10 text-blue-400 font-medium select-none">
                                ${subtasks.length} sub
                            </span>
                            ` : ''}
                        </div>
                        ${!isSubtask ? `<div class="text-[11px] text-slate-400">${task.category || 'General'}</div>` : ''}
                    </div>
                </div>
                <input type="checkbox" ${isCompleted ? 'checked' : ''} class="matrix-checkbox pointer-events-none" style="${isCompleted ? `background-color: ${task.color || '#3b82f6'}; border-color: ${task.color || '#3b82f6'};` : ''}">
            `;

            card.onclick = () => toggleTodayItem(task.id, isCompleted);
            container.appendChild(card);
        });

        lucide.createIcons();

    } catch (err) {
        console.error(err);
        container.innerHTML = '<div class="text-center py-6 text-red-400">Failed to load day tasks</div>';
    }
}

async function toggleTodayItem(taskId, currentState) {
    try {
        const res = await fetch("/api/toggle", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                task_id: taskId,
                date: state.selectedDateStr,
                state: !currentState
            })
        });
        const data = await res.json();
        if (data.success) {
            loadTodayChecklist();
            if (window.loadHeatmap) window.loadHeatmap(false);
        } else {
            showToast(data.error || "Failed to update task status", "error");
        }
    } catch (err) {
        showToast("Error updating task status", "error");
    }
}

function updateProgressRing(completed, total, percentage) {
    document.getElementById("today-progress-stats").textContent = `${completed} / ${total} Tasks`;
    document.getElementById("today-percentage-text").textContent = `${Math.round(percentage)}%`;

    const ring = document.getElementById("today-progress-ring");
    const circumference = 163.36;
    const offset = circumference - (percentage / 100) * circumference;
    ring.style.strokeDashoffset = offset;
}

async function saveCurrentDayNote() {
    const note = document.getElementById("today-note-input").value.trim();
    try {
        const res = await fetch("/api/daily-note", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                date: state.selectedDateStr,
                note: note
            })
        });
        const data = await res.json();
        if (data.success) {
            showToast("Daily note saved!", "success");
        }
    } catch (err) {
        showToast("Failed to save note", "error");
    }
}

// ----------------- Yearly Stats Overview ----------------- //

async function loadYearlyOverview() {
    const yearSelect = document.getElementById("yearly-view-year-select");
    const year = parseInt(yearSelect.value);
    const container = document.getElementById("yearly-months-grid");

    container.innerHTML = '<div class="col-span-full text-center py-10 text-slate-500">Loading yearly breakdown...</div>';

    try {
        const res = await fetch(`/api/yearly-stats?year=${year}`);
        const json = await res.json();
        if (!json.success) return;

        const data = json.data;
        container.innerHTML = "";

        data.months.forEach(m => {
            const isBest = m.month_name === data.best_month && data.best_month_rate > 0;
            const card = document.createElement("div");
            card.className = `p-4 rounded-2xl border transition-all cursor-pointer ${
                isBest ? 'bg-gradient-to-br from-amber-900/20 to-slate-900 border-amber-500/40 shadow-lg' : 'bg-slate-900 border-slate-800 hover:border-slate-700'
            }`;

            card.onclick = () => {
                state.currentYear = year;
                state.currentMonth = m.month;
                updateDateSelects();
                switchView("matrix");
            };

            card.innerHTML = `
                <div class="flex items-center justify-between mb-2">
                    <span class="font-bold text-sm text-white">${m.month_name}</span>
                    ${isBest ? '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-400 border border-amber-500/30">🏆 Best Month</span>' : ''}
                </div>
                <div class="text-2xl font-black text-white mt-1">${m.completion_rate}%</div>
                <div class="text-xs text-slate-400 mt-0.5">${m.completions} of ${m.max_possible} tasks</div>
                <div class="w-full bg-slate-800 h-2 rounded-full mt-3 overflow-hidden">
                    <div class="bg-amber-400 h-full rounded-full transition-all duration-500" style="width: ${m.completion_rate}%"></div>
                </div>
            `;
            container.appendChild(card);
        });

    } catch (err) {
        container.innerHTML = '<div class="col-span-full text-center py-10 text-red-400">Failed to load yearly stats</div>';
    }
}

// ----------------- Backup & Restore ----------------- //

function openBackupModal() {
    document.getElementById("backup-modal").classList.remove("hidden");
    lucide.createIcons();
}

function closeBackupModal() {
    document.getElementById("backup-modal").classList.add("hidden");
}

async function handleBackupImport() {
    const fileInput = document.getElementById("backup-file-input");
    if (!fileInput.files.length) {
        showToast("Please choose a JSON backup file first", "error");
        return;
    }

    const formData = new FormData();
    formData.append("file", fileInput.files[0]);

    try {
        const res = await fetch("/api/import", {
            method: "POST",
            body: formData
        });
        const data = await res.json().catch(() => null);
        if (!data) {
            showToast(`Server returned error (${res.status})`, "error");
            return;
        }
        if (data.success) {
            showToast("Backup restored successfully!", "success");
            closeBackupModal();
            await loadCategories();
            loadTasks();
            loadThreshold();
            if (window.loadMatrix) window.loadMatrix();
        } else {
            showToast(data.error || "Failed to restore backup", "error");
        }
    } catch (err) {
        showToast("Network error importing backup", "error");
    }
}

// ----------------- Theme & Toast Utilities ----------------- //

function getThemeMode() {
    const saved = localStorage.getItem("goalplanner_theme");
    if (saved === "light" || saved === "dark" || saved === "system") return saved;
    return "system";
}

function applyThemeFromMode(mode) {
    const isDark = mode === "system"
        ? window.matchMedia("(prefers-color-scheme: dark)").matches
        : mode === "dark";
    document.documentElement.classList.toggle("dark", isDark);
    updateThemeOptionsUI(mode);
}

function initTheme() {
    const mode = getThemeMode();
    applyThemeFromMode(mode);
    if (window.matchMedia) {
        window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => {
            if (getThemeMode() === "system") applyThemeFromMode("system");
        });
    }
}

function setThemeMode(mode) {
    localStorage.setItem("goalplanner_theme", mode);
    applyThemeFromMode(mode);
}

function updateThemeOptionsUI(activeMode = getThemeMode()) {
    ["system", "light", "dark"].forEach(m => {
        const btn = document.getElementById(`theme-opt-${m}`);
        if (!btn) return;
        const isActive = m === activeMode;
        btn.classList.toggle("active", isActive);
        if (isActive) {
            btn.classList.add("bg-blue-600", "text-white", "shadow-sm");
            btn.classList.remove("text-slate-400", "hover:text-white");
        } else {
            btn.classList.remove("bg-blue-600", "text-white", "shadow-sm");
            btn.classList.add("text-slate-400", "hover:text-white");
        }
    });
}

// ----------------- Custom Themed Dropdowns ----------------- //

const RANGE_SELECT_IDS = [
    "task-start-mode", "task-start-month", "task-start-year",
    "task-end-mode", "task-end-month", "task-end-year",
    "archive-start-mode", "archive-start-month", "archive-start-year",
    "archive-end-mode", "archive-end-month", "archive-end-year",
    "edit-archive-start-mode", "edit-archive-start-month", "edit-archive-start-year",
    "edit-archive-end-mode", "edit-archive-end-month", "edit-archive-end-year"
];
const CUSTOM_SELECT_IDS = [
    "matrix-month-select",
    "matrix-year-select",
    "goal-threshold-select",
    "heatmap-task-filter",
    "heatmap-year-select",
    "yearly-view-year-select",
    "settings-start-year-select",
    ...RANGE_SELECT_IDS
];

function rebuildCustomSelectMenu(selectId) {
    const select = document.getElementById(selectId);
    const menu = document.getElementById(`${selectId}-menu`);
    if (!select || !menu) return;
    const isCompact = selectId === "goal-threshold-select";
    const isRangeSelect = RANGE_SELECT_IDS.includes(selectId);
    menu.innerHTML = "";
    Array.from(select.options).forEach(opt => {
        const item = document.createElement("button");
        item.type = "button";
        item.dataset.value = opt.value;
        item.className = (isCompact || isRangeSelect)
            ? "custom-select-option w-full px-2.5 py-1.5 text-left text-xs font-medium text-slate-200 hover:bg-slate-800 flex items-center justify-between gap-2 transition-colors"
            : "custom-select-option w-full px-3.5 py-2 text-left text-xs font-medium text-slate-200 hover:bg-slate-800 flex items-center justify-between gap-4 transition-colors";
        item.innerHTML = `<span>${escapeHtmlSafe(opt.textContent)}</span><span class="custom-select-check hidden text-blue-400 font-bold">✓</span>`;
        item.addEventListener("click", (e) => {
            e.stopPropagation();
            select.value = opt.value;
            menu.classList.add("hidden");
            syncCustomSelectUI(selectId);
            select.dispatchEvent(new Event("change", { bubbles: true }));
        });
        menu.appendChild(item);
    });
    syncCustomSelectUI(selectId);
}

function initCustomSelects() {
    CUSTOM_SELECT_IDS.forEach(selectId => {
        const select = document.getElementById(selectId);
        if (!select || select.dataset.customized === "1") return;
        const wasHidden = select.classList.contains("hidden");
        select.dataset.customized = "1";
        select.classList.add("hidden");

        const isCompact = selectId === "goal-threshold-select";
        const isRangeSelect = RANGE_SELECT_IDS.includes(selectId) || selectId === "settings-start-year-select";
        const isFixedMenu = isCompact || isRangeSelect;
        const oldMenu = document.getElementById(`${selectId}-menu`);
        if (oldMenu) oldMenu.remove();

        const wrapper = document.createElement("div");
        wrapper.className = isRangeSelect
            ? `relative w-full min-w-0 custom-select-wrapper${wasHidden ? " hidden" : ""}`
            : (isFixedMenu
                ? `relative inline-block flex-shrink-0 custom-select-wrapper${wasHidden ? " hidden" : ""}`
                : `relative w-auto flex-shrink-0 custom-select-wrapper${wasHidden ? " hidden" : ""}`);
        wrapper.dataset.for = selectId;

        const trigger = document.createElement("button");
        trigger.type = "button";
        trigger.id = `${selectId}-trigger`;
        if (isCompact) {
            trigger.className = "custom-select-trigger gp-compact-trigger bg-amber-500/10 text-amber-300 text-[11px] font-bold rounded-md px-1.5 py-0.5 border border-amber-500/30 flex items-center gap-1 hover:bg-amber-500/20 transition-colors cursor-pointer";
        } else if (isRangeSelect) {
            trigger.className = "custom-select-trigger custom-range-trigger w-full h-7 px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-white text-xs leading-normal font-medium flex items-center justify-between gap-1.5 transition-colors cursor-pointer";
        } else if (selectId === "matrix-month-select") {
            trigger.className = "custom-select-trigger w-[68px] sm:w-[128px] h-7 sm:h-9 px-1.5 sm:px-3 rounded-lg sm:rounded-xl bg-slate-800 hover:bg-slate-700/80 border border-slate-700/60 text-white text-[11px] sm:text-sm leading-normal font-semibold flex items-center justify-between gap-0.5 sm:gap-2 transition-colors cursor-pointer";
        } else if (selectId === "heatmap-task-filter") {
            trigger.className = "custom-select-trigger w-[140px] sm:w-[205px] h-7 sm:h-9 px-1.5 sm:px-3 rounded-lg sm:rounded-xl bg-slate-800 hover:bg-slate-700/80 border border-slate-700/60 text-white text-[11px] sm:text-sm leading-normal font-semibold flex items-center justify-between gap-0.5 sm:gap-2 transition-colors cursor-pointer";
        } else {
            trigger.className = "custom-select-trigger w-auto h-7 sm:h-9 px-1.5 sm:px-3 rounded-lg sm:rounded-xl bg-slate-800 hover:bg-slate-700/80 border border-slate-700/60 text-white text-[11px] sm:text-sm leading-normal font-semibold flex items-center justify-between gap-0.5 sm:gap-2 transition-colors cursor-pointer";
        }

        const labelSpan = document.createElement("span");
        labelSpan.className = "custom-select-label truncate leading-normal";

        const arrow = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        arrow.setAttribute("viewBox", "0 0 24 24");
        arrow.setAttribute("fill", "none");
        arrow.setAttribute("stroke", "currentColor");
        arrow.setAttribute("stroke-width", "2.2");
        arrow.setAttribute("class", isFixedMenu ? "w-3.5 h-3.5 text-slate-400 flex-shrink-0" : "w-4 h-4 text-slate-400 flex-shrink-0");
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("stroke-linecap", "round");
        path.setAttribute("stroke-linejoin", "round");
        path.setAttribute("d", "M19 9l-7 7-7-7");
        arrow.appendChild(path);

        trigger.appendChild(labelSpan);
        trigger.appendChild(arrow);

        const menu = document.createElement("div");
        menu.id = `${selectId}-menu`;
        menu.className = isFixedMenu
            ? "custom-select-menu hidden fixed min-w-[50px] max-h-52 overflow-y-auto custom-scrollbar rounded-xl bg-slate-900 border border-slate-800 shadow-2xl py-1 z-[9999]"
            : "custom-select-menu hidden absolute left-0 top-full mt-1.5 min-w-full w-max rounded-2xl bg-slate-900 border border-slate-800 shadow-2xl py-1.5 z-50";

        trigger.addEventListener("click", (e) => {
            e.stopPropagation();
            const wasMenuHidden = menu.classList.contains("hidden");
            closeAllCustomSelectMenus();
            if (wasMenuHidden) {
                if (isFixedMenu) {
                    const rect = trigger.getBoundingClientRect();
                    menu.style.left = `${rect.left}px`;
                    menu.style.top = `${rect.bottom + 6}px`;
                    if (isRangeSelect) {
                        menu.style.minWidth = `${rect.width}px`;
                    }
                }
                menu.classList.remove("hidden");
            }
        });

        wrapper.appendChild(trigger);
        if (isFixedMenu) {
            document.body.appendChild(menu);
        } else {
            wrapper.appendChild(menu);
        }
        select.parentNode.insertBefore(wrapper, select.nextSibling);
        rebuildCustomSelectMenu(selectId);
    });
}

function closeAllCustomSelectMenus() {
    document.querySelectorAll(".custom-select-menu").forEach(m => m.classList.add("hidden"));
    const catMenu = document.getElementById("category-filter-menu");
    if (catMenu && !catMenu.classList.contains("hidden")) {
        catMenu.classList.add("hidden");
        renderCategoryFilterMenu();
    }
}

// ----------------- Category Multi-Filter ----------------- //

function getCategoryFilterStorageKey() {
    const uid = (state.user && state.user.id) || (state.currentUser && state.currentUser.id) || "anon";
    const scope = state.gridMode === "yearly" ? "yearly" : "monthly";
    return `goalplanner_hidden_categories_${uid}_${scope}`;
}

function getHiddenCategorySet() {
    try {
        const raw = localStorage.getItem(getCategoryFilterStorageKey());
        return new Set((raw ? JSON.parse(raw) : []).map(c => String(c).trim().toLowerCase()));
    } catch (e) {
        return new Set();
    }
}
window.getHiddenCategorySet = getHiddenCategorySet;

function setHiddenCategorySet(set) {
    try {
        localStorage.setItem(getCategoryFilterStorageKey(), JSON.stringify([...set]));
    } catch (e) {}
}

function renderCategoryFilterMenu() {
    const list = document.getElementById("category-filter-list");
    const badge = document.getElementById("category-filter-badge");
    const btn = document.getElementById("category-filter-btn");
    if (!list) return;

    const hiddenSet = getHiddenCategorySet();
    const cats = state.categories.length > 0
        ? state.categories
        : [{ name: "General", color: "#3b82f6" }];

    const allSelected = cats.every(cat => !hiddenSet.has(cat.name.trim().toLowerCase()));
    const hiddenActiveCount = cats.filter(cat => hiddenSet.has(cat.name.trim().toLowerCase())).length;
    const selectedCount = cats.length - hiddenActiveCount;

    list.innerHTML = "";

    // 'All' option at top
    const allItem = document.createElement("button");
    allItem.type = "button";
    allItem.className = "category-filter-option w-full px-3.5 py-2 text-left text-xs font-semibold text-slate-100 hover:bg-slate-800 flex items-center justify-between gap-2.5 border-b border-slate-800/70 mb-0.5 transition-colors";
    allItem.onclick = (e) => toggleAllCategories(e);
    allItem.innerHTML = `
        <span class="flex items-center gap-2.5 min-w-0 truncate">
            <span class="w-4 h-4 rounded border flex items-center justify-center flex-shrink-0 text-[10px] font-bold transition-colors ${allSelected ? 'bg-blue-600 border-blue-500 text-white' : 'border-slate-600 text-transparent'}">✓</span>
            <span class="truncate">All</span>
        </span>
    `;
    list.appendChild(allItem);

    cats.forEach(cat => {
        const key = cat.name.trim().toLowerCase();
        const isVisible = !hiddenSet.has(key);
        const item = document.createElement("button");
        item.type = "button";
        item.className = "category-filter-option w-full px-3.5 py-2 text-left text-xs font-medium text-slate-200 hover:bg-slate-800 flex items-center justify-between gap-2.5 transition-colors";
        item.onclick = (e) => toggleCategoryFilter(cat.name, e);
        item.innerHTML = `
            <span class="flex items-center gap-2.5 min-w-0 truncate">
                <span class="w-4 h-4 rounded border flex items-center justify-center flex-shrink-0 text-[10px] font-bold transition-colors ${isVisible ? 'bg-blue-600 border-blue-500 text-white' : 'border-slate-600 text-transparent'}">✓</span>
                <span class="truncate ${isVisible ? '' : 'opacity-60'}">${escapeHtmlSafe(cat.name)}</span>
            </span>
            <span class="w-2.5 h-2.5 rounded-full flex-shrink-0" style="background-color: ${escapeHtmlSafe(cat.color || '#3b82f6')};"></span>
        `;
        list.appendChild(item);
    });

    const menu = document.getElementById("category-filter-menu");
    const isMenuOpen = menu && !menu.classList.contains("hidden");
    const showBadge = isMenuOpen || !allSelected;

    document.querySelectorAll(".category-filter-badge").forEach(badgeEl => {
        if (showBadge) {
            badgeEl.textContent = String(selectedCount);
            badgeEl.classList.remove("hidden");
        } else {
            badgeEl.classList.add("hidden");
        }
    });
    document.querySelectorAll(".category-filter-btn").forEach(btnEl => {
        btnEl.classList.toggle("category-filter-active", !allSelected);
        if (!allSelected) {
            btnEl.classList.add("border-blue-500/40", "bg-blue-500/10", "text-blue-400");
            btnEl.classList.remove("bg-slate-800", "border-slate-700/60", "text-slate-300");
        } else {
            btnEl.classList.remove("border-blue-500/40", "bg-blue-500/10", "text-blue-400");
            btnEl.classList.add("bg-slate-800", "border-slate-700/60", "text-slate-300");
        }
    });
}
window.renderCategoryFilterMenu = renderCategoryFilterMenu;

function toggleCategoryFilterMenu(event, triggerEl) {
    if (event) event.stopPropagation();
    const menu = document.getElementById("category-filter-menu");
    const btn = triggerEl || document.getElementById("category-filter-btn");
    if (!menu || !btn) return;
    const wasHidden = menu.classList.contains("hidden");
    closeAllCustomSelectMenus();
    if (wasHidden) {
        const btnRect = btn.getBoundingClientRect();
        menu.style.left = `${Math.max(8, Math.round(btnRect.left))}px`;
        menu.style.top = `${Math.round(btnRect.bottom + 6)}px`;
        menu.classList.remove("hidden");
        renderCategoryFilterMenu();
        const rect = menu.getBoundingClientRect();
        const overflowRight = rect.right - (window.innerWidth - 8);
        if (overflowRight > 0) {
            menu.style.left = `${Math.max(8, Math.round(btnRect.left - overflowRight))}px`;
        }
    }
}

function toggleAllCategories(event) {
    if (event) event.stopPropagation();
    const cats = state.categories.length > 0
        ? state.categories
        : [{ name: "General", color: "#3b82f6" }];
    const hiddenSet = getHiddenCategorySet();
    const allSelected = cats.every(cat => !hiddenSet.has(cat.name.trim().toLowerCase()));

    if (allSelected) {
        const nextSet = new Set(cats.map(cat => cat.name.trim().toLowerCase()));
        setHiddenCategorySet(nextSet);
    } else {
        setHiddenCategorySet(new Set());
    }
    renderCategoryFilterMenu();
    if (window.rerenderMatrix) window.rerenderMatrix();
}

function toggleCategoryFilter(categoryName, event) {
    if (event) event.stopPropagation();
    const key = String(categoryName || "").trim().toLowerCase();
    if (!key) return;
    const hiddenSet = getHiddenCategorySet();
    if (hiddenSet.has(key)) {
        hiddenSet.delete(key);
    } else {
        hiddenSet.add(key);
    }
    setHiddenCategorySet(hiddenSet);
    renderCategoryFilterMenu();
    if (window.rerenderMatrix) window.rerenderMatrix();
}

function resetCategoryFilter(event) {
    if (event) event.stopPropagation();
    setHiddenCategorySet(new Set());
    renderCategoryFilterMenu();
    if (window.rerenderMatrix) window.rerenderMatrix();
}

function syncCustomSelectUI(selectId) {
    const select = document.getElementById(selectId);
    const wrapper = document.querySelector(`.custom-select-wrapper[data-for="${selectId}"]`);
    if (!select || !wrapper) return;

    const selectedOpt = select.options[select.selectedIndex];
    const labelSpan = wrapper.querySelector(".custom-select-label");
    if (labelSpan && selectedOpt) {
        const fullText = selectedOpt.textContent;
        if (selectId === "matrix-month-select") {
            labelSpan.innerHTML = `<span class="sm:hidden">${escapeHtmlSafe(fullText.slice(0, 3))}</span><span class="hidden sm:inline">${escapeHtmlSafe(fullText)}</span>`;
        } else {
            labelSpan.textContent = fullText;
        }
    }

    const menu = document.getElementById(`${selectId}-menu`) || wrapper;
    menu.querySelectorAll(".custom-select-option").forEach(btn => {
        const isSel = btn.dataset.value === select.value;
        const check = btn.querySelector(".custom-select-check");
        btn.classList.toggle("selected", isSel);
        if (isSel) {
            btn.classList.add("text-blue-400", "font-bold", "bg-blue-600/10");
            btn.classList.remove("text-slate-200");
            if (check) check.classList.remove("hidden");
        } else {
            btn.classList.remove("text-blue-400", "font-bold", "bg-blue-600/10");
            btn.classList.add("text-slate-200");
            if (check) check.classList.add("hidden");
        }
    });
}

document.addEventListener("click", () => closeAllCustomSelectMenus());
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeAllCustomSelectMenus(); });

function showToast(message, type = "info") {
    const container = document.getElementById("toast-container");
    const toast = document.createElement("div");

    let borderClass = "border-blue-500/30 text-blue-300";
    let icon = "info";
    if (type === "success") {
        borderClass = "border-emerald-500/30 text-emerald-300";
        icon = "check-circle";
    } else if (type === "error") {
        borderClass = "border-red-500/30 text-red-300";
        icon = "alert-circle";
    }

    toast.className = `flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-slate-900 border ${borderClass} shadow-xl text-xs font-medium backdrop-blur-md pointer-events-auto transform translate-y-2 opacity-0 transition-all duration-300`;
    toast.innerHTML = `<i data-lucide="${icon}" class="w-4 h-4"></i><span>${message}</span>`;
    container.appendChild(toast);
    lucide.createIcons();

    setTimeout(() => {
        toast.classList.remove("translate-y-2", "opacity-0");
    }, 10);

    setTimeout(() => {
        toast.classList.add("opacity-0", "translate-y-2");
        setTimeout(() => toast.remove(), 300);
    }, 5000);
}

// ----------------- User Menu, Profile, Account & Appearance ----------------- //

function toggleUserMenu(event) {
    if (event) event.stopPropagation();
    const menu = document.getElementById("user-dropdown-menu");
    if (!menu) return;
    const isHidden = menu.classList.contains("hidden");
    if (isHidden) {
        menu.classList.remove("hidden");
        if (window.lucide) lucide.createIcons();
    } else {
        menu.classList.add("hidden");
    }
}

function closeUserMenu() {
    const menu = document.getElementById("user-dropdown-menu");
    if (menu) menu.classList.add("hidden");
}

document.addEventListener("click", (e) => {
    const menu = document.getElementById("user-dropdown-menu");
    const btn = document.getElementById("user-menu-btn");
    if (menu && !menu.classList.contains("hidden")) {
        if (!menu.contains(e.target) && (!btn || !btn.contains(e.target))) {
            menu.classList.add("hidden");
        }
    }
});

document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeUserMenu();
});

// 1. Profile Modal (Change Username)
function openProfileModal() {
    const modal = document.getElementById("profile-modal");
    if (!modal) return;
    const input = document.getElementById("profile-username-input");
    if (input) input.value = state.user ? state.user.username : "";

    const errBox = document.getElementById("profile-error-box");
    const succBox = document.getElementById("profile-success-box");
    if (errBox) errBox.classList.add("hidden");
    if (succBox) succBox.classList.add("hidden");

    modal.classList.remove("hidden");
    if (window.lucide) lucide.createIcons();
    setTimeout(() => {
        if (input) input.focus();
    }, 50);
}

function closeProfileModal() {
    const modal = document.getElementById("profile-modal");
    if (modal) modal.classList.add("hidden");
}

async function handleAuthChangeUsername(event) {
    event.preventDefault();
    const input = document.getElementById("profile-username-input");
    const newUsername = (input?.value || "").trim();
    const errBox = document.getElementById("profile-error-box");
    const errText = document.getElementById("profile-error-text");
    const succBox = document.getElementById("profile-success-box");
    const succText = document.getElementById("profile-success-text");
    const btn = document.getElementById("change-username-submit-btn");

    if (errBox) errBox.classList.add("hidden");
    if (succBox) succBox.classList.add("hidden");

    if (!newUsername || newUsername.length < 3) {
        if (errBox && errText) {
            errText.textContent = "Username must be at least 3 characters.";
            errBox.classList.remove("hidden");
        }
        return;
    }

    if (btn) btn.disabled = true;
    try {
        const res = await fetch("/api/auth/change-username", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username: newUsername })
        });
        const json = await res.json();
        if (json.success && json.user) {
            state.user = json.user;
            const nameDisplay = document.getElementById("current-username-display");
            if (nameDisplay) nameDisplay.textContent = json.user.username;
            if (succBox && succText) {
                succText.textContent = json.message || "Username updated!";
                succBox.classList.remove("hidden");
            }
            showToast("Username updated successfully!", "success");
            setTimeout(() => closeProfileModal(), 1000);
        } else {
            if (errBox && errText) {
                errText.textContent = json.error || "Failed to update username.";
                errBox.classList.remove("hidden");
            }
        }
    } catch (err) {
        if (errBox && errText) {
            errText.textContent = "Network error. Please try again.";
            errBox.classList.remove("hidden");
        }
    } finally {
        if (btn) btn.disabled = false;
    }
}

// 2. Account Modal (Deleted Tasks & Subtasks, Change Password, Backup & Export)
function formatCreatedDateLabel(createdAtStr, fallbackYear) {
    if (createdAtStr && /^\d{4}-\d{2}-\d{2}/.test(createdAtStr)) {
        const [y, m, d] = createdAtStr.slice(0, 10).split("-").map(Number);
        const dt = new Date(y, m - 1, d);
        if (!Number.isNaN(dt.getTime())) {
            return dt.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
        }
    }
    return String(fallbackYear || new Date().getFullYear());
}

function openAccountModal() {
    const modal = document.getElementById("account-modal");
    if (!modal) return;
    const createdLabel = document.getElementById("account-created-at-label");
    if (createdLabel) {
        createdLabel.textContent = formatCreatedDateLabel(state.user && state.user.created_at, state.createdYear);
    }
    modal.classList.remove("hidden");
    if (window.lucide) lucide.createIcons();
    loadDeletedTasks();
}

function closeAccountModal() {
    const modal = document.getElementById("account-modal");
    if (modal) modal.classList.add("hidden");
}

function escapeHtmlSafe(str) {
    const div = document.createElement("div");
    div.textContent = str || "";
    return div.innerHTML;
}

async function loadDeletedTasks() {
    const container = document.getElementById("deleted-tasks-list");
    const countBadge = document.getElementById("deleted-tasks-count");
    if (!container) return;

    container.innerHTML = `<div class="text-center py-6 text-xs text-slate-500">Loading deleted items...</div>`;
    try {
        const res = await fetch("/api/tasks/deleted");
        const json = await res.json();
        if (!json.success) {
            container.innerHTML = `<div class="text-center py-4 text-xs text-red-400">Failed to load deleted items</div>`;
            return;
        }
        const items = json.tasks || [];
        state.deletedTasks = items;
        if (countBadge) countBadge.textContent = String(items.length);

        if (items.length === 0) {
            container.innerHTML = `<div class="text-center py-6 text-xs text-slate-500">No deleted tasks or subtasks.</div>`;
            return;
        }

        container.innerHTML = "";
        items.forEach(item => {
            const isSub = Boolean(item.parent_id);
            const row = document.createElement("div");
            row.className = "flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-950/60 border border-slate-800";
            const subLabel = isSub
                ? `<span class="text-[10px] text-blue-400 font-medium">Subtask${item.parent_title ? ` of ${escapeHtmlSafe(item.parent_title)}` : ""}</span>`
                : `<span class="text-[10px] text-slate-400">${escapeHtmlSafe(item.category || "General")}</span>`;

            row.innerHTML = `
                <div class="flex items-center gap-2 min-w-0 flex-1">
                    <span class="w-2.5 h-2.5 rounded-full flex-shrink-0" style="background-color: ${isSub ? "#3b82f6" : (item.color || "#64748b")}"></span>
                    <div class="min-w-0 flex-1">
                        <div class="text-xs font-semibold text-white truncate">${escapeHtmlSafe(item.title)}</div>
                        <div>${subLabel}</div>
                    </div>
                </div>
                <div class="flex items-center gap-1 flex-shrink-0">
                    <button type="button" onclick="restoreDeletedTask(${item.id})" class="px-2 py-1 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 text-[11px] font-semibold flex items-center gap-1 transition-colors" title="Restore">
                        <i data-lucide="rotate-ccw" class="w-3 h-3"></i>
                        <span>Restore</span>
                    </button>
                    <button type="button" onclick="permanentDeleteTask(${item.id})" class="p-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 transition-colors" title="Delete Forever">
                        <i data-lucide="trash-2" class="w-3.5 h-3.5"></i>
                    </button>
                </div>
            `;
            container.appendChild(row);
        });
        if (window.lucide) lucide.createIcons();
    } catch (err) {
        container.innerHTML = `<div class="text-center py-4 text-xs text-red-400">Error loading deleted items</div>`;
    }
}

async function restoreDeletedTask(taskId) {
    try {
        const res = await fetch(`/api/tasks/${taskId}/restore`, { method: "POST" });
        const json = await res.json();
        if (json.success) {
            showToast("Task restored!", "success");
            loadDeletedTasks();
            loadTasks();
            if (window.loadMatrix) window.loadMatrix();
            if (window.loadHeatmap) window.loadHeatmap(false);
        } else {
            showToast(json.error || "Failed to restore task", "error");
        }
    } catch (err) {
        showToast("Network error restoring task", "error");
    }
}

let pendingConfirmAction = null;

function ensureConfirmDeleteModal() {
    let modal = document.getElementById("confirm-delete-modal");
    if (!modal) {
        modal = document.createElement("div");
        modal.id = "confirm-delete-modal";
        modal.className = "fixed inset-0 bg-black/70 backdrop-blur-sm hidden flex items-center justify-center p-4";
        modal.style.zIndex = "90";
        modal.innerHTML = `
            <div class="bg-slate-900 border border-slate-800 rounded-3xl max-w-sm w-full p-6 shadow-2xl space-y-4">
                <div class="flex items-start gap-3">
                    <div class="p-2.5 rounded-xl bg-red-500/10 text-red-400 border border-red-500/20 flex-shrink-0">
                        <i data-lucide="alert-triangle" class="w-5 h-5"></i>
                    </div>
                    <div class="space-y-1">
                        <h3 id="confirm-delete-title" class="text-sm font-bold text-white">Delete Forever</h3>
                        <p id="confirm-delete-message" class="text-xs text-slate-300 leading-relaxed">Permanently delete this item and all its check-in history? This cannot be undone.</p>
                    </div>
                </div>
                <div class="flex items-center justify-end gap-2 pt-2">
                    <button type="button" onclick="closeConfirmDeleteModal()" class="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 transition-colors">
                        Cancel
                    </button>
                    <button type="button" id="confirm-delete-ok-btn" onclick="executeConfirmAction()" class="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-xs font-bold text-white shadow-md shadow-red-600/25 transition-all active:scale-95">
                        OK
                    </button>
                </div>
            </div>
        `;
        document.body.appendChild(modal);
    }
    return modal;
}

function showConfirmModal(title, message, onConfirm) {
    pendingConfirmAction = onConfirm;
    const modal = ensureConfirmDeleteModal();
    const titleEl = modal.querySelector("#confirm-delete-title") || modal.querySelector("h3");
    const msgEl = modal.querySelector("#confirm-delete-message") || modal.querySelector("p");
    if (titleEl) titleEl.textContent = title;
    if (msgEl) msgEl.textContent = message;

    modal.classList.remove("hidden");
    modal.style.display = "flex";
    if (window.lucide) lucide.createIcons();
}

function closeConfirmDeleteModal() {
    pendingConfirmAction = null;
    const modal = document.getElementById("confirm-delete-modal");
    if (modal) {
        modal.classList.add("hidden");
        modal.style.display = "none";
    }
}

async function executeConfirmAction() {
    const action = pendingConfirmAction;
    if (!action) return;
    const okBtn = document.getElementById("confirm-delete-ok-btn");
    if (okBtn) okBtn.disabled = true;
    try {
        await action();
    } finally {
        closeConfirmDeleteModal();
        if (okBtn) okBtn.disabled = false;
    }
}

function permanentDeleteTask(taskId) {
    const deletedSubCount = (state.deletedTasks || []).filter(t => Number(t.parent_id) === Number(taskId)).length;
    let message = "Permanently delete this item and all its check-in history? This cannot be undone.";
    if (deletedSubCount > 0) {
        message = `Permanently delete this item and all its check-in history? Its ${deletedSubCount} subtask${deletedSubCount === 1 ? "" : "s"} will also be permanently deleted. This cannot be undone.`;
    }

    showConfirmModal(
        "Delete Forever",
        message,
        async () => {
            try {
                const res = await fetch(`/api/tasks/${taskId}?hard=true`, { method: "DELETE" });
                const json = await res.json();
                if (json.success) {
                    showToast("Permanently deleted", "info");
                    loadDeletedTasks();
                } else {
                    showToast(json.error || "Failed to delete permanently", "error");
                }
            } catch (err) {
                showToast("Network error deleting task", "error");
            }
        }
    );
}

// 4. Appearance Modal (Show / Hide Header Items)
function getAppearancePrefs() {
    try {
        const raw = localStorage.getItem("goalplanner_header_prefs");
        if (raw) {
            const parsed = JSON.parse(raw);
            return {
                showToday: parsed.showToday !== false,
                showYearly: parsed.showYearly !== false,
                showStreak: parsed.showStreak !== false
            };
        }
    } catch (e) {}
    return { showToday: true, showYearly: true, showStreak: true };
}

function applyAppearancePrefs() {
    const prefs = getAppearancePrefs();
    const todayTab = document.getElementById("view-tab-today");
    const yearlyTab = document.getElementById("view-tab-yearly");
    const streakBadge = document.getElementById("streak-header-badge");

    if (todayTab) todayTab.classList.toggle("hidden", !prefs.showToday);
    if (yearlyTab) yearlyTab.classList.toggle("hidden", !prefs.showYearly);
    if (streakBadge) {
        streakBadge.classList.toggle("hidden", !prefs.showStreak);
        streakBadge.classList.toggle("flex", prefs.showStreak);
    }

    // If active view's tab was hidden, fall back to Monthly Grid
    if ((!prefs.showToday && state.activeView === "today") || (!prefs.showYearly && state.activeView === "yearly")) {
        switchView("matrix");
    }
}

function openSettingsModal() {
    const modal = document.getElementById("settings-modal");
    if (!modal) return;
    const curYear = new Date().getFullYear();
    const createdYear = state.createdYear || curYear;
    const startYear = state.startYear || createdYear;
    const minPickerYear = createdYear - 5;

    const createdLabel = document.getElementById("settings-created-year-label");
    if (createdLabel) {
        createdLabel.textContent = String(createdYear);
    }

    const sel = document.getElementById("settings-start-year-select");
    populateYearSelectOptions(sel, minPickerYear, curYear, startYear);
    if (typeof initCustomSelects === "function") initCustomSelects();
    if (typeof rebuildCustomSelectMenu === "function") rebuildCustomSelectMenu("settings-start-year-select");

    modal.classList.remove("hidden");
    if (window.lucide) lucide.createIcons();
}

function closeSettingsModal() {
    const modal = document.getElementById("settings-modal");
    if (modal) modal.classList.add("hidden");
}

function resetSettingsStartYear() {
    const sel = document.getElementById("settings-start-year-select");
    const createdYear = state.createdYear || new Date().getFullYear();
    if (sel) {
        sel.value = String(createdYear);
        if (typeof syncCustomSelectUI === "function") syncCustomSelectUI("settings-start-year-select");
    }
}

async function saveSettingsModal() {
    const sel = document.getElementById("settings-start-year-select");
    if (!sel) return;
    const chosenYear = parseInt(sel.value, 10);
    try {
        const res = await fetch("/api/settings/start-year", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ start_year: chosenYear })
        });
        const json = await res.json().catch(() => null);
        if (!json) {
            showToast(res.status === 404 ? "Server needs restart to enable this setting" : `Server error (${res.status})`, "error");
            return;
        }
        if (json.success) {
            syncAllYearDropdowns(json);
            closeSettingsModal();
            showToast(`Planner start year set to ${json.start_year}`, "success");
            if (window.loadMatrix && state.activeView === "matrix") window.loadMatrix();
            if (window.loadHeatmap && state.activeView === "heatmap") window.loadHeatmap();
            if (state.activeView === "yearly") loadYearlyOverview();
        } else {
            showToast(json.error || "Failed to update settings", "error");
        }
    } catch (err) {
        showToast("Network error saving settings", "error");
    }
}

function openAppearanceModal() {
    const modal = document.getElementById("appearance-modal");
    if (!modal) return;
    // Upgrade any legacy <div> toggle siblings to .appearance-switch in case old HTML was cached
    modal.querySelectorAll(".appearance-toggle-input").forEach(input => {
        const next = input.nextElementSibling;
        if (next && !next.classList.contains("appearance-switch")) {
            const span = document.createElement("span");
            span.className = "appearance-switch";
            next.replaceWith(span);
        }
    });
    updateThemeOptionsUI();
    const prefs = getAppearancePrefs();
    const tToday = document.getElementById("toggle-header-today");
    const tYearly = document.getElementById("toggle-header-yearly");
    const tStreak = document.getElementById("toggle-header-streak");
    if (tToday) tToday.checked = prefs.showToday;
    if (tYearly) tYearly.checked = prefs.showYearly;
    if (tStreak) tStreak.checked = prefs.showStreak;

    modal.classList.remove("hidden");
    if (window.lucide) lucide.createIcons();
}

function closeAppearanceModal() {
    const modal = document.getElementById("appearance-modal");
    if (modal) modal.classList.add("hidden");
}

function onAppearanceToggleChange() {
    const prefs = {
        showToday: Boolean(document.getElementById("toggle-header-today")?.checked),
        showYearly: Boolean(document.getElementById("toggle-header-yearly")?.checked),
        showStreak: Boolean(document.getElementById("toggle-header-streak")?.checked)
    };
    localStorage.setItem("goalplanner_header_prefs", JSON.stringify(prefs));
    applyAppearancePrefs();
}

window.openAddTaskModal = openAddTaskModal;
window.openAddSubtaskModal = openAddSubtaskModal;
window.openAddSubtaskFromEditModal = openAddSubtaskFromEditModal;
window.openEditTaskModal = openEditTaskModal;
window.closeTaskModal = closeTaskModal;
window.handleTaskSubmit = handleTaskSubmit;
window.handleTaskDelete = handleTaskDelete;
window.switchAuthTab = switchAuthTab;
window.handleAuthLogin = handleAuthLogin;
window.handleAuthRegister = handleAuthRegister;
window.handleAuthLogout = handleAuthLogout;
window.showAuthModal = showAuthModal;
window.openChangePasswordModal = openChangePasswordModal;
window.closeChangePasswordModal = closeChangePasswordModal;
window.handleAuthChangePassword = handleAuthChangePassword;
window.toggleUserMenu = toggleUserMenu;
window.closeUserMenu = closeUserMenu;
window.openProfileModal = openProfileModal;
window.closeProfileModal = closeProfileModal;
window.handleAuthChangeUsername = handleAuthChangeUsername;
window.openAccountModal = openAccountModal;
window.closeAccountModal = closeAccountModal;
window.restoreDeletedTask = restoreDeletedTask;
window.permanentDeleteTask = permanentDeleteTask;
window.closeConfirmDeleteModal = closeConfirmDeleteModal;
window.executeConfirmAction = executeConfirmAction;
window.executePermanentDeleteTask = executeConfirmAction;
window.openSettingsModal = openSettingsModal;
window.closeSettingsModal = closeSettingsModal;
window.resetSettingsStartYear = resetSettingsStartYear;
window.saveSettingsModal = saveSettingsModal;
window.openAppearanceModal = openAppearanceModal;
window.closeAppearanceModal = closeAppearanceModal;
window.onAppearanceToggleChange = onAppearanceToggleChange;
window.setThemeMode = setThemeMode;
window.syncCustomSelectUI = syncCustomSelectUI;
