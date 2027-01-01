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
    initCustomSelects();
    applyAppearancePrefs();
    if (document.getElementById("profile-page-root")) {
        if (typeof window.initProfilePage === "function") {
            window.initProfilePage();
        }
        return;
    }
    initRangeSelectors();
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
    const params = new URLSearchParams(window.location.search);
    const resetTok = params.get("reset_token");
    if (resetTok) {
        showAuthModal();
        showResetPasswordForm(resetTok);
        return;
    }
    const authError = params.get("auth_error");
    if (authError) {
        const url = new URL(window.location.href);
        url.searchParams.delete("auth_error");
        window.history.replaceState({}, "", url.pathname + url.search + url.hash);
        showAuthModal();
        setAuthError(authError);
        return;
    }
    let json = null;
    try {
        const res = await fetch("/api/auth/me", { cache: "no-store", credentials: "same-origin" });
        json = await res.json();
    } catch (err) {
        console.error("checkAuth fetch failed:", err);
        showAuthModal();
        return;
    }
    if (json && json.success && json.user) {
        onAuthSuccess(json.user);
    } else {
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
    const isAdmin = Boolean(user && user.is_admin);
    const adminAnalyticsTab = document.getElementById("view-tab-analytics");
    if (adminAnalyticsTab) {
        adminAnalyticsTab.classList.toggle("hidden", !isAdmin);
        adminAnalyticsTab.classList.toggle("flex", isAdmin);
    }
    syncAdminDummySwitchUI(user);
    
    hideAuthModal();
    const urlParams = new URLSearchParams(window.location.search);
    const reqView = urlParams.get("view");
    const reqOpenCollab = urlParams.get("open_collab") === "1";
    const reqGridMode = urlParams.get("grid_mode");
    const reqYear = parseInt(urlParams.get("year"), 10);
    const reqMonth = parseInt(urlParams.get("month"), 10);
    if (reqGridMode === "monthly" || reqGridMode === "yearly") {
        state.gridMode = reqGridMode;
        try { localStorage.setItem("goalplanner_grid_mode", reqGridMode); } catch (e) {}
        syncGridModeToggleUI();
    }
    if (!Number.isNaN(reqYear) && reqYear > 0) state.currentYear = reqYear;
    if (!Number.isNaN(reqMonth) && reqMonth >= 1 && reqMonth <= 12) state.currentMonth = reqMonth;
    if (reqGridMode || !Number.isNaN(reqYear) || !Number.isNaN(reqMonth)) {
        updateDateSelects();
    }
    const pathName = window.location.pathname;
    if (window.location.search && pathName !== "/tour" && window.history && window.history.replaceState) {
        window.history.replaceState({}, "", pathName);
    }
    const reqOpenModal = urlParams.get("open");
    let savedView = "matrix";
    const isAdminUser = Boolean(user && user.is_admin);
    if (pathName === "/checklist") {
        savedView = "today";
    } else if (pathName === "/analytics" && isAdminUser) {
        savedView = "analytics";
    } else if (pathName === "/grid" || pathName === "/tour") {
        savedView = "matrix";
    } else {
        try {
            const storedView = localStorage.getItem("goalplanner_active_view");
            if (storedView === "today" || (storedView === "analytics" && isAdminUser)) {
                savedView = storedView;
            }
        } catch (e) {}
    }
    const initialView = (reqView === "today" || reqView === "matrix" || (reqView === "analytics" && isAdminUser)) ? reqView : savedView;
    loadCategories().then(() => {
        loadTasks();
    });
    if (reqOpenCollab) {
        try {
            urlParams.delete("open_collab");
            const qs = urlParams.toString();
            window.history.replaceState({}, "", window.location.pathname + (qs ? `?${qs}` : ""));
        } catch (e) {}
        setTimeout(() => {
            if (typeof openCollabCreateModal === "function") openCollabCreateModal();
        }, 120);
    }
    loadThreshold();
    refreshHeaderStreak();
    switchView(initialView);
    if (reqOpenModal === "account" && typeof openAccountModal === "function") openAccountModal();
    else if (reqOpenModal === "categories" && typeof openCategoriesModal === "function") openCategoriesModal();
    else if (reqOpenModal === "appearance" && typeof openAppearanceModal === "function") openAppearanceModal();
    else if (reqOpenModal === "settings" && typeof openSettingsModal === "function") openSettingsModal();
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
    const forgotForm = document.getElementById("forgot-password-form");
    const resetForm = document.getElementById("reset-password-form");
    const forgotSuccess = document.getElementById("forgot-success-box");
    clearAuthErrors();
    if (forgotForm) forgotForm.classList.add("hidden");
    if (resetForm) resetForm.classList.add("hidden");
    if (forgotSuccess) forgotSuccess.classList.add("hidden");

    if (tab === "login") {
        if (loginTab) loginTab.className = "flex-1 py-1.5 text-xs font-bold rounded-lg text-white bg-blue-600 shadow transition-all";
        if (regTab) regTab.className = "flex-1 py-1.5 text-xs font-semibold rounded-lg text-slate-400 hover:text-white transition-all";
        if (loginForm) loginForm.classList.remove("hidden");
        if (regForm) regForm.classList.add("hidden");
    } else {
        if (loginTab) loginTab.className = "flex-1 py-1.5 text-xs font-semibold rounded-lg text-slate-400 hover:text-white transition-all";
        if (regTab) regTab.className = "flex-1 py-1.5 text-xs font-bold rounded-lg text-white bg-emerald-600 shadow transition-all";
        if (loginForm) loginForm.classList.add("hidden");
        if (regForm) regForm.classList.remove("hidden");
    }
}

function showForgotPasswordForm() {
    clearAuthErrors();
    document.getElementById("login-form")?.classList.add("hidden");
    document.getElementById("register-form")?.classList.add("hidden");
    document.getElementById("reset-password-form")?.classList.add("hidden");
    document.getElementById("forgot-success-box")?.classList.add("hidden");
    document.getElementById("forgot-password-form")?.classList.remove("hidden");
    document.getElementById("forgot-identifier")?.focus();
}

function showResetPasswordForm(token) {
    clearAuthErrors();
    document.getElementById("login-form")?.classList.add("hidden");
    document.getElementById("register-form")?.classList.add("hidden");
    document.getElementById("forgot-password-form")?.classList.add("hidden");
    const tokInp = document.getElementById("reset-token-input");
    if (tokInp) tokInp.value = token || "";
    document.getElementById("reset-password-form")?.classList.remove("hidden");
    document.getElementById("reset-new-password")?.focus();
}

async function handleForgotPassword(event) {
    event.preventDefault();
    clearAuthErrors();
    const identifier = (document.getElementById("forgot-identifier")?.value || "").trim();
    const btn = document.getElementById("forgot-submit-btn");
    const okBox = document.getElementById("forgot-success-box");
    if (okBox) okBox.classList.add("hidden");
    if (!identifier) {
        setAuthError("Please enter your email or username.");
        return;
    }
    if (btn) btn.disabled = true;
    try {
        const res = await fetch("/api/auth/forgot-password", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ identifier })
        });
        const rawText = await res.text();
        let json = null;
        try {
            json = rawText ? JSON.parse(rawText) : null;
        } catch (parseErr) {
            json = null;
        }
        if (json && json.success) {
            if (okBox) {
                okBox.textContent = json.message || "Reset link sent!";
                okBox.classList.remove("hidden");
            }
        } else if (json && json.error) {
            setAuthError(json.error);
        } else {
            setAuthError(`Server error (HTTP ${res.status}). Make sure the backend server is restarted.`);
        }
    } catch (err) {
        setAuthError("Network error. Please try again.");
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function handleResetPassword(event) {
    event.preventDefault();
    clearAuthErrors();
    const token = (document.getElementById("reset-token-input")?.value || "").trim();
    const newPassword = (document.getElementById("reset-new-password")?.value || "").trim();
    const confirmPassword = (document.getElementById("reset-confirm-password")?.value || "").trim();
    const btn = document.getElementById("reset-submit-btn");
    if (newPassword.length < 6) {
        setAuthError("New password must be at least 6 characters long.");
        return;
    }
    if (newPassword !== confirmPassword) {
        setAuthError("Passwords do not match.");
        return;
    }
    if (btn) btn.disabled = true;
    try {
        const res = await fetch("/api/auth/reset-password", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ token, new_password: newPassword, confirm_password: confirmPassword })
        });
        const json = await res.json();
        if (json.success) {
            showToast("Password reset! Please sign in.", "success");
            if (window.history && window.history.replaceState) {
                window.history.replaceState({}, "", "/");
            }
            switchAuthTab("login");
        } else {
            setAuthError(json.error || "Failed to reset password.");
        }
    } catch (err) {
        setAuthError("Network error. Please try again.");
    } finally {
        if (btn) btn.disabled = false;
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
    ["login-username-error", "login-password-error", "reg-username-error", "reg-email-error"].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.classList.add("hidden");
    });
    const hint = document.getElementById("reg-password-hint");
    if (hint) {
        hint.classList.remove("text-red-400");
        hint.classList.add("text-slate-400");
    }
}

function togglePasswordVisibility(inputId, btn) {
    const inp = document.getElementById(inputId);
    if (!inp) return;
    const show = inp.type === "password";
    inp.type = show ? "text" : "password";
    if (btn) {
        btn.setAttribute("aria-label", show ? "Hide password" : "Show password");
        btn.innerHTML = `<i data-lucide="${show ? "eye-off" : "eye"}" class="w-4 h-4"></i>`;
        if (window.lucide) lucide.createIcons();
    }
}

function validateLoginField(field, forceShow = false) {
    const inp = document.getElementById(`login-${field}`);
    const errEl = document.getElementById(`login-${field}-error`);
    if (!inp) return true;
    if (forceShow) inp.dataset.touched = "1";
    const val = inp.value.trim();
    const shouldShow = forceShow || inp.dataset.touched === "1";
    const ok = val.length > 0;
    if (errEl) {
        if (!ok && shouldShow) {
            errEl.textContent = field === "username" ? "Username or email is required." : "Password is required.";
            errEl.classList.remove("hidden");
        } else {
            errEl.classList.add("hidden");
        }
    }
    return ok;
}

async function handleAuthLogin(event) {
    event.preventDefault();
    clearAuthErrors();
    const btn = document.getElementById("login-submit-btn");
    const username = document.getElementById("login-username").value.trim();
    const password = document.getElementById("login-password").value.trim();
    const remember = document.getElementById("login-remember").checked;

    const uOk = validateLoginField("username", true);
    const pOk = validateLoginField("password", true);
    if (!uOk || !pOk) {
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

function validateRegField(field, forceShow = false) {
    const inp = document.getElementById(`reg-${field}`);
    if (!inp) return true;
    if (forceShow) inp.dataset.touched = "1";
    const val = inp.value.trim();
    const shouldShow = forceShow || inp.dataset.touched === "1" || val.length > 0;

    if (field === "username") {
        const errEl = document.getElementById("reg-username-error");
        const ok = /^[A-Za-z0-9_][A-Za-z0-9_-]{2,29}$/.test(val);
        if (errEl) {
            if (!ok && shouldShow) {
                errEl.textContent = "The username must be between 3 and 30 characters in length, may contain only letters, numbers, hyphens and underscores, and may not start with a hyphen.";
                errEl.classList.remove("hidden");
            } else {
                errEl.classList.add("hidden");
            }
        }
        return ok;
    }

    if (field === "email") {
        const errEl = document.getElementById("reg-email-error");
        const ok = val.length > 0 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val);
        if (errEl) {
            if (!ok && shouldShow) {
                errEl.textContent = "Please enter a valid email address.";
                errEl.classList.remove("hidden");
            } else {
                errEl.classList.add("hidden");
            }
        }
        return ok;
    }

    if (field === "password") {
        const hintEl = document.getElementById("reg-password-hint");
        const ok = val.length >= 8 && /[A-Za-z]/.test(val) && /[0-9]/.test(val);
        if (hintEl) {
            const isErr = !ok && shouldShow;
            hintEl.classList.toggle("text-red-400", isErr);
            hintEl.classList.toggle("text-slate-400", !isErr);
        }
        return ok;
    }

    return true;
}

async function handleAuthRegister(event) {
    event.preventDefault();
    clearAuthErrors();
    const btn = document.getElementById("reg-submit-btn");
    const username = document.getElementById("reg-username").value.trim();
    const displayName = (document.getElementById("reg-display-name")?.value || "").trim() || username;
    const email = (document.getElementById("reg-email")?.value || "").trim();
    const password = document.getElementById("reg-password").value.trim();
    const confirmEl = document.getElementById("reg-password-confirm");
    const passwordConfirm = confirmEl ? confirmEl.value.trim() : password;
    const remember = document.getElementById("reg-remember")?.checked ?? true;

    const uOk = validateRegField("username", true);
    const eOk = validateRegField("email", true);
    const pOk = validateRegField("password", true);
    if (!uOk || !eOk || !pOk) {
        return;
    }

    if (confirmEl && password !== passwordConfirm) {
        setAuthError("Passwords do not match.");
        return;
    }

    if (btn) btn.disabled = true;

    try {
        const res = await fetch("/api/auth/register", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ display_name: displayName, username, email, password, remember })
        });
        const json = await res.json();
        if (json.success && json.user) {
            showToast(`Account created! Welcome, ${json.user.display_name || json.user.username}!`, "success");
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
        state.tasks = [];
        state.categories = [];
        state.user = null;
        window.location.href = "/";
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

    if (monthSelect) {
        monthSelect.value = state.currentMonth;
        syncCustomSelectUI("matrix-month-select");
    }
    if (yearSelect) {
        yearSelect.value = state.currentYear;
        syncCustomSelectUI("matrix-year-select");
    }
    updateMatrixNavButtons();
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

    const inCollab = Boolean(window.isCollabGridActive && window.isCollabGridActive());
    const catSource = inCollab
        ? (() => {
            const existing = window.getActiveCollabCategories ? window.getActiveCollabCategories() : [];
            return existing.length > 0 ? existing : [{ name: "General", color: "#3b82f6" }];
        })()
        : state.categories;

    catSource.forEach(cat => {
        const opt = document.createElement("option");
        opt.value = cat.name;
        opt.textContent = `${cat.name}`;
        opt.dataset.color = cat.color;
        taskCatSelect.appendChild(opt);
    });

    if (currentVal && catSource.some(c => c.name.toLowerCase() === currentVal.toLowerCase())) {
        const matched = catSource.find(c => c.name.toLowerCase() === currentVal.toLowerCase());
        taskCatSelect.value = matched.name;
    } else if (catSource.length > 0) {
        taskCatSelect.value = catSource[0].name;
    }

    onCategorySelectChange(taskCatSelect.value);
    if (typeof rebuildCustomSelectMenu === "function") {
        rebuildCustomSelectMenu("task-category-select");
    }
}

function renderCategoriesManagerList() {
    const container = document.getElementById("categories-list-container");
    if (!container) return;

    const inCollab = Boolean(window.isCollabGridActive && window.isCollabGridActive());
    const catList = inCollab
        ? (window.getActiveCollabCategories ? window.getActiveCollabCategories() : [])
        : state.categories;

    container.innerHTML = "";
    if (catList.length === 0) {
        container.innerHTML = `<div class="text-center py-4 text-xs text-slate-500">No categories found. Add one above!</div>`;
        return;
    }

    catList.forEach(cat => {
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
    if (window.isCollabGridActive && window.isCollabGridActive()) {
        if (window.reloadActiveCollabSilent) window.reloadActiveCollabSilent();
    } else {
        loadTasks();
        if (window.loadMatrix) window.loadMatrix();
    }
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

    const inCollab = Boolean(window.isCollabGridActive && window.isCollabGridActive());
    const collabId = inCollab && window.getActiveCollabId ? window.getActiveCollabId() : null;
    const url = (inCollab && collabId) ? `/api/collab/${collabId}/categories` : "/api/categories";

    try {
        const res = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name, color })
        });
        const json = await res.json();
        if (json.success) {
            nameInput.value = "";
            showToast(`Category '${name}' added!`, "success");
            if (inCollab) {
                if (window.reloadActiveCollabSilent) await window.reloadActiveCollabSilent();
                populateCategoryDropdowns(name);
                renderCategoriesManagerList();
            } else {
                await loadCategories();
            }
        } else {
            showToast(json.error || "Failed to add category", "error");
        }
    } catch (err) {
        showToast("Network error creating category", "error");
    }
}

async function handleUpdateCategoryColor(id, name, color) {
    const inCollab = Boolean(window.isCollabGridActive && window.isCollabGridActive());
    const collabId = inCollab && window.getActiveCollabId ? window.getActiveCollabId() : null;
    const url = (inCollab && collabId) ? `/api/collab/${collabId}/categories/${id}` : `/api/categories/${id}`;
    try {
        const res = await fetch(url, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name, color })
        });
        const json = await res.json();
        if (json.success) {
            if (inCollab) {
                if (window.reloadActiveCollabSilent) await window.reloadActiveCollabSilent();
                populateCategoryDropdowns();
                renderCategoriesManagerList();
            } else {
                await loadCategories();
            }
            showToast("Category color updated!", "success");
        }
    } catch (err) {
        showToast("Failed to update color", "error");
    }
}

async function handleUpdateCategoryName(id, newName, color) {
    const trimmed = newName.trim();
    if (!trimmed) return;

    const inCollab = Boolean(window.isCollabGridActive && window.isCollabGridActive());
    const collabId = inCollab && window.getActiveCollabId ? window.getActiveCollabId() : null;
    const url = (inCollab && collabId) ? `/api/collab/${collabId}/categories/${id}` : `/api/categories/${id}`;
    try {
        const res = await fetch(url, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: trimmed, color })
        });
        const json = await res.json();
        if (json.success) {
            if (inCollab) {
                if (window.reloadActiveCollabSilent) await window.reloadActiveCollabSilent();
                populateCategoryDropdowns(trimmed);
                renderCategoriesManagerList();
            } else {
                await loadCategories();
            }
            showToast("Category name updated!", "success");
        }
    } catch (err) {
        showToast("Failed to update category name", "error");
    }
}

function handleDeleteCategory(id, name) {
    const inCollab = Boolean(window.isCollabGridActive && window.isCollabGridActive());
    const collabId = inCollab && window.getActiveCollabId ? window.getActiveCollabId() : null;
    const url = (inCollab && collabId) ? `/api/collab/${collabId}/categories/${id}` : `/api/categories/${id}`;
    showConfirmModal(
        "Delete Category",
        `Are you sure you want to delete category '${name}'?`,
        async () => {
            try {
                const res = await fetch(url, { method: "DELETE" });
                const json = await res.json();
                if (json.success) {
                    showToast("Category deleted", "info");
                    if (inCollab) {
                        if (window.reloadActiveCollabSilent) await window.reloadActiveCollabSilent();
                        populateCategoryDropdowns();
                        renderCategoriesManagerList();
                    } else {
                        await loadCategories();
                    }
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
    if (window.isCollabGridActive && window.isCollabGridActive()) {
        if (window.updateCollabThreshold) {
            await window.updateCollabThreshold(newThreshold);
        }
        return;
    }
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
            if (scope === "monthly" && state.activeView === "today" && window.loadMonthlyChecklist) loadMonthlyChecklist();
        } else {
            showToast(json.error || "Failed to update threshold", "error");
        }
    } catch (err) {
        showToast("Network error updating goal target", "error");
    }
}

// ----------------- View Navigation ----------------- //

function switchView(viewName, profileUsername = null, pushHistory = true) {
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

    const viewMatrix = document.getElementById("view-matrix");
    if (viewMatrix) viewMatrix.classList.toggle("hidden", viewName !== "matrix");
    const matrixCtrlWrap = document.getElementById("matrix-controls-sticky-wrap");
    if (matrixCtrlWrap) matrixCtrlWrap.classList.toggle("hidden", viewName !== "matrix");
    const matrixCornerMask = document.getElementById("matrix-scroll-corner-mask-wrap");
    if (matrixCornerMask) matrixCornerMask.classList.toggle("hidden", viewName !== "matrix");
    document.documentElement.classList.remove("checklist-view-init", "analytics-view-init");
    const todayCtrlWrap = document.getElementById("today-controls-sticky-wrap");
    if (todayCtrlWrap) todayCtrlWrap.classList.toggle("hidden", viewName !== "today");
    const viewToday = document.getElementById("view-today");
    if (viewToday) viewToday.classList.toggle("hidden", viewName !== "today");
    const viewProfile = document.getElementById("view-profile");
    if (viewProfile) viewProfile.classList.toggle("hidden", viewName !== "profile");
    const viewAnalytics = document.getElementById("view-analytics");
    if (viewAnalytics) viewAnalytics.classList.toggle("hidden", viewName !== "analytics");

    if (viewName === "profile") {
        const targetUname = profileUsername || (state.user && state.user.username);
        if (window.openProfileView && targetUname) {
            window.openProfileView(targetUname, pushHistory);
        }
        return;
    }
    document.getElementById("user-menu-btn")?.classList.remove("gp-own-profile-active");

    const titleMap = {
        matrix: "Grid - GoalPlanner",
        today: "Checklist - GoalPlanner",
        analytics: "Analytics - GoalPlanner"
    };
    document.title = titleMap[viewName] || "GoalPlanner";
    if (viewName === "matrix" || viewName === "today" || viewName === "analytics") {
        try { localStorage.setItem("goalplanner_active_view", viewName); } catch (e) {}
    }
    if (pushHistory && window.history && window.history.pushState) {
        const routeMap = { matrix: "/grid", today: "/checklist", analytics: "/analytics" };
        const targetPath = routeMap[viewName];
        if (targetPath && window.location.pathname !== targetPath && window.location.pathname !== "/tour") {
            window.history.pushState({ view: viewName }, "", targetPath);
        }
    }

    if (viewName === "matrix") {
        if (window.loadCollaborations) loadCollaborations(true);
        if (window.loadMatrix) window.loadMatrix();
    } else if (viewName === "today") {
        if (window.loadMonthlyChecklist) loadMonthlyChecklist();
    } else if (viewName === "analytics") {
        loadAdminAnalytics();
    }
}

window.addEventListener("popstate", () => {
    const rawPath = window.location.pathname.replace(/^\/+|\/+$/g, "");
    if (rawPath === "grid") {
        if (document.getElementById("view-matrix")) switchView("matrix", null, false);
        else window.location.reload();
    } else if (rawPath === "checklist") {
        if (document.getElementById("view-today")) switchView("today", null, false);
        else window.location.reload();
    } else if (rawPath === "analytics") {
        if (document.getElementById("view-analytics")) switchView("analytics", null, false);
        else window.location.reload();
    } else if (rawPath === "tour") {
        if (document.getElementById("view-matrix") && typeof window.startAppTour === "function") {
            const sp = parseInt(new URLSearchParams(window.location.search).get("step"), 10);
            window.startAppTour(Number.isFinite(sp) && sp >= 1 ? sp : 1);
        } else {
            window.location.reload();
        }
    } else if (rawPath.startsWith("u/")) {
        const uname = decodeURIComponent(rawPath.slice(2));
        if (uname && document.getElementById("view-profile")) {
            switchView("profile", uname, false);
        } else {
            window.location.reload();
        }
    } else {
        // Landing page (/), /privacy, or any standalone/unknown route
        window.location.reload();
    }
});

// ----------------- Month / Year / Mode Navigation ----------------- //

function syncGridModeToggleUI() {
    const isYearly = state.gridMode === "yearly";
    const mBtn = document.getElementById("grid-mode-btn-monthly");
    const yBtn = document.getElementById("grid-mode-btn-yearly");
    if (mBtn) {
        mBtn.classList.toggle("active", !isYearly);
        mBtn.className = !isYearly
            ? "grid-mode-btn active h-full px-1.5 md:px-2.5 rounded-md sm:rounded-lg flex items-center justify-center leading-none transition-all bg-blue-600 text-white shadow-sm"
            : "grid-mode-btn h-full px-1.5 md:px-2.5 rounded-md sm:rounded-lg flex items-center justify-center leading-none transition-all text-slate-400 hover:text-white";
    }
    if (yBtn) {
        yBtn.classList.toggle("active", isYearly);
        yBtn.className = isYearly
            ? "grid-mode-btn active h-full px-1.5 md:px-2.5 rounded-md sm:rounded-lg flex items-center justify-center leading-none transition-all bg-blue-600 text-white shadow-sm"
            : "grid-mode-btn h-full px-1.5 md:px-2.5 rounded-md sm:rounded-lg flex items-center justify-center leading-none transition-all text-slate-400 hover:text-white";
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
    updateMatrixNavButtons();
    loadTasks();
    if (window.loadMatrix) window.loadMatrix();
}

function changeMonth(delta) {
    const minY = state.startYear || new Date().getFullYear();
    const maxY = state.maxYear || (new Date().getFullYear() + 1);
    if (state.gridMode === "yearly") {
        state.currentYear = Math.min(maxY, Math.max(minY, state.currentYear + delta));
        updateDateSelects();
        if (window.refreshActiveCollabIfNeeded && window.refreshActiveCollabIfNeeded()) return;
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
    if (window.refreshActiveCollabIfNeeded && window.refreshActiveCollabIfNeeded()) return;
    if (window.loadMatrix) window.loadMatrix();
}

function jumpToCurrentMonth() {
    const now = new Date();
    state.currentYear = now.getFullYear();
    state.currentMonth = now.getMonth() + 1;
    updateDateSelects();
    if (window.refreshActiveCollabIfNeeded && window.refreshActiveCollabIfNeeded()) return;
    if (window.loadMatrix) window.loadMatrix();
}

function onDateSelectChange() {
    const monthSelect = document.getElementById("matrix-month-select");
    const yearSelect = document.getElementById("matrix-year-select");
    state.currentMonth = parseInt(monthSelect.value);
    state.currentYear = parseInt(yearSelect.value);
    updateMatrixNavButtons();
    if (window.refreshActiveCollabIfNeeded && window.refreshActiveCollabIfNeeded()) return;
    if (window.loadMatrix) window.loadMatrix();
}

function navigateToDailyGrid(year, month) {
    if (!document.getElementById("view-matrix")) {
        window.location.href = `/grid?grid_mode=monthly&year=${encodeURIComponent(year)}&month=${encodeURIComponent(month)}`;
        return;
    }
    state.gridMode = "monthly";
    try {
        localStorage.setItem("goalplanner_grid_mode", "monthly");
    } catch (e) {}
    syncGridModeToggleUI();
    renderCategoryFilterMenu();
    const monthWrapper = document.querySelector('.custom-select-wrapper[data-for="matrix-month-select"]');
    if (monthWrapper) monthWrapper.classList.remove("hidden");
    document.documentElement.classList.remove("yearly-mode-init");
    const monthNative = document.getElementById("matrix-month-select");
    if (monthNative && monthNative.dataset.customized !== "1") {
        monthNative.classList.remove("hidden");
    }
    const minY = state.startYear || state.createdYear || new Date().getFullYear();
    const maxY = state.maxYear || (new Date().getFullYear() + 1);
    state.currentYear = Math.min(maxY, Math.max(minY, Number(year) || state.currentYear));
    state.currentMonth = Math.min(12, Math.max(1, Number(month) || state.currentMonth));
    updateDateSelects();
    switchView("matrix");
}
window.navigateToDailyGrid = navigateToDailyGrid;

function navigateToMonthlyGrid(year) {
    if (!document.getElementById("view-matrix")) {
        window.location.href = `/grid?grid_mode=yearly&year=${encodeURIComponent(year)}`;
        return;
    }
    state.gridMode = "yearly";
    try {
        localStorage.setItem("goalplanner_grid_mode", "yearly");
    } catch (e) {}
    syncGridModeToggleUI();
    renderCategoryFilterMenu();
    const monthWrapper = document.querySelector('.custom-select-wrapper[data-for="matrix-month-select"]');
    if (monthWrapper) monthWrapper.classList.add("hidden");
    const monthNative = document.getElementById("matrix-month-select");
    if (monthNative && monthNative.dataset.customized !== "1") {
        monthNative.classList.add("hidden");
    }
    const minY = state.startYear || state.createdYear || new Date().getFullYear();
    const maxY = state.maxYear || (new Date().getFullYear() + 1);
    state.currentYear = Math.min(maxY, Math.max(minY, Number(year) || state.currentYear));
    updateDateSelects();
    switchView("matrix");
}
window.navigateToMonthlyGrid = navigateToMonthlyGrid;

function updateMatrixNavButtons() {
    const prevBtn = document.getElementById("matrix-prev-btn");
    const nextBtn = document.getElementById("matrix-next-btn");
    const todayBtn = document.getElementById("matrix-today-btn");
    const now = new Date();
    const minY = state.startYear || state.createdYear || now.getFullYear();
    const maxY = state.maxYear || (now.getFullYear() + 1);
    const isYearly = state.gridMode === "yearly";

    if (prevBtn) {
        prevBtn.disabled = isYearly
            ? (state.currentYear <= minY)
            : (state.currentYear <= minY && state.currentMonth <= 1);
    }
    if (nextBtn) {
        nextBtn.disabled = isYearly
            ? (state.currentYear >= maxY)
            : (state.currentYear >= maxY && state.currentMonth >= 12);
    }
    if (todayBtn) {
        const nowYear = now.getFullYear();
        const nowMonth = now.getMonth() + 1;
        todayBtn.disabled = isYearly
            ? (state.currentYear === nowYear)
            : (state.currentYear === nowYear && state.currentMonth === nowMonth);
    }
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
    updateMatrixNavButtons();
}

// ----------------- Tasks Management ----------------- //

async function loadTasks() {
    try {
        const scope = state.gridMode === "yearly" ? "yearly" : "monthly";
        const res = await fetch(`/api/tasks?scope=${scope}`);
        const data = await res.json();
        if (data.success) {
            state.tasks = data.tasks;
            if (scope === "monthly" && typeof window.populateHeatmapTaskFilter === "function") {
                window.populateHeatmapTaskFilter();
            }
        }
    } catch (err) {
        console.error("Failed to load tasks", err);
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
        opt.textContent = "No main tasks found - create a main task first";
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
    if (typeof rebuildCustomSelectMenu === "function") {
        rebuildCustomSelectMenu("task-parent-select");
    }
}

function updateTaskModalLabels(isSubtask) {
    const titleInput = document.getElementById("task-title-input");
    const titleLabel = document.getElementById("task-title-label") || (titleInput ? titleInput.previousElementSibling : null);
    const deleteBtn = document.getElementById("task-delete-btn");
    const submitBtn = document.getElementById("task-submit-btn") || document.querySelector("#task-form button[type='submit']");
    if (titleLabel) titleLabel.textContent = isSubtask ? "Subtask Title *" : "Task Title *";
    if (deleteBtn) deleteBtn.innerHTML = '<i data-lucide="trash-2" class="w-3.5 h-3.5 flex-shrink-0"></i><span class="task-action-label">Delete</span>';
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
            mainBtn.className = "h-9 px-3 rounded-xl text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer";
        }
        if (subtaskBtn) {
            subtaskBtn.className = "h-9 px-3 rounded-xl text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 bg-white/[0.08] text-white cursor-pointer";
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
                const parentTitle = parentSelect.options[parentSelect.selectedIndex] ? parentSelect.options[parentSelect.selectedIndex].text : "Parent task";
                infoText.innerHTML = `Subtask will be nested under <strong class="text-white">${parentTitle}</strong>. Checking it automatically ticks the parent task.`;
            }
        }
    } else {
        if (mainBtn) {
            mainBtn.className = "h-9 px-3 rounded-xl text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 bg-white/[0.08] text-white cursor-pointer";
        }
        if (subtaskBtn) {
            subtaskBtn.className = "h-9 px-3 rounded-xl text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer";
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
        const parentTitle = parentSelect.options[parentSelect.selectedIndex] ? parentSelect.options[parentSelect.selectedIndex].text : "Parent task";
        infoText.innerHTML = `Subtask will be nested under <strong class="text-white">${parentTitle}</strong>. Checking it automatically ticks the parent task.`;
    }
}

let _currentEditingTask = null;
let _returnToEditTaskOnCancel = null;

function _sanitizeSafeHttpUrl(rawUrl) {
    let url = (rawUrl || "").trim();
    if (!url) return null;
    if (!/^https?:\/\//i.test(url)) {
        if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)) return null; // block javascript:, data:, etc.
        url = "https://" + url;
    }
    try {
        const parsed = new URL(url);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
        return parsed.href;
    } catch (e) {
        return null;
    }
}

function _serializeTaskDescNode(node) {
    if (!node) return "";
    if (node.nodeType === Node.TEXT_NODE) {
        return node.nodeValue || "";
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return "";
    const tag = node.tagName.toLowerCase();
    if (tag === "br") return "\n";
    if (tag === "a") {
        const href = _sanitizeSafeHttpUrl(node.getAttribute("href") || "");
        const label = (node.textContent || "").trim();
        if (!href) return label;
        if (!label || label === href) return href;
        const cleanLabel = label.replace(/[\[\]()]/g, "");
        return `[${cleanLabel}](${href})`;
    }
    let out = "";
    node.childNodes.forEach(child => {
        out += _serializeTaskDescNode(child);
    });
    if (tag === "div" || tag === "p") {
        return "\n" + out;
    }
    return out;
}

function getTaskDescriptionValue() {
    const el = document.getElementById("task-description-input");
    if (!el) return "";
    let raw = "";
    el.childNodes.forEach(child => {
        raw += _serializeTaskDescNode(child);
    });
    return raw.replace(/\r/g, "").replace(/^\n/, "").trim().slice(0, 1000);
}

function setTaskDescriptionValue(rawText) {
    const el = document.getElementById("task-description-input");
    if (!el) return;
    const text = String(rawText || "");
    if (!text) {
        el.innerHTML = "";
        updateTaskDescriptionCounter();
        return;
    }
    // Safely escape plain text and convert only verified http/https markdown or bare URLs into inline clickable <a>
    const tokenRegex = /\[([^\]]{1,80})\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s)]+)/gi;
    let html = "";
    let lastIdx = 0;
    let m;
    while ((m = tokenRegex.exec(text)) !== null) {
        if (m.index > lastIdx) {
            html += escapeHtmlSafe(text.slice(lastIdx, m.index));
        }
        if (m[1] && m[2]) {
            const safeUrl = _sanitizeSafeHttpUrl(m[2]);
            html += safeUrl
                ? `<a href="${escapeHtmlSafe(safeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtmlSafe(m[1].trim())}</a>`
                : escapeHtmlSafe(m[0]);
        } else if (m[3]) {
            const safeUrl = _sanitizeSafeHttpUrl(m[3]);
            html += safeUrl
                ? `<a href="${escapeHtmlSafe(safeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtmlSafe(safeUrl)}</a>`
                : escapeHtmlSafe(m[0]);
        }
        lastIdx = tokenRegex.lastIndex;
    }
    if (lastIdx < text.length) {
        html += escapeHtmlSafe(text.slice(lastIdx));
    }
    el.innerHTML = html.replace(/\n/g, "<br>");
    updateTaskDescriptionCounter();
    if (typeof updateTaskSubmitButtonState === "function") updateTaskSubmitButtonState();
}

function onTaskDescriptionInput() {
    const el = document.getElementById("task-description-input");
    if (el) {
        const val = getTaskDescriptionValue();
        if (val.length > 1000) {
            setTaskDescriptionValue(val.slice(0, 1000));
            return;
        }
    }
    updateTaskDescriptionCounter();
    if (typeof updateTaskSubmitButtonState === "function") updateTaskSubmitButtonState();
}
window.onTaskDescriptionInput = onTaskDescriptionInput;

function onTaskDescriptionPaste(event) {
    event.preventDefault();
    const text = (event.clipboardData || window.clipboardData)?.getData("text/plain") || "";
    const el = document.getElementById("task-description-input");
    if (!el) return;
    const safeUrl = _sanitizeSafeHttpUrl(text.trim());
    if (safeUrl && /^https?:\/\/\S+$/i.test(text.trim())) {
        const a = document.createElement("a");
        a.href = safeUrl;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.textContent = safeUrl;
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0 && el.contains(sel.anchorNode)) {
            const range = sel.getRangeAt(0);
            range.deleteContents();
            range.insertNode(a);
            range.setStartAfter(a);
            range.collapse(true);
            sel.removeAllRanges();
            sel.addRange(range);
        } else {
            el.appendChild(a);
        }
    } else {
        document.execCommand("insertText", false, text);
    }
    updateTaskDescriptionCounter();
    if (typeof updateTaskSubmitButtonState === "function") updateTaskSubmitButtonState();
}
window.onTaskDescriptionPaste = onTaskDescriptionPaste;

function onTaskDescriptionClick(event) {
    const link = event.target.closest("a[href]");
    if (!link) return;
    const safeUrl = _sanitizeSafeHttpUrl(link.getAttribute("href"));
    if (safeUrl) {
        event.preventDefault();
        window.open(safeUrl, "_blank", "noopener,noreferrer");
    }
}
window.onTaskDescriptionClick = onTaskDescriptionClick;

let _savedTaskDescRange = null;

document.addEventListener("selectionchange", () => {
    const descEl = document.getElementById("task-description-input");
    if (!descEl) return;
    const sel = window.getSelection();
    if (sel && sel.rangeCount > 0 && descEl.contains(sel.anchorNode)) {
        _savedTaskDescRange = sel.getRangeAt(0).cloneRange();
    }
});

function toggleTaskDescLinkBar(forceState) {
    const bar = document.getElementById("task-desc-link-bar");
    const descEl = document.getElementById("task-description-input");
    if (!bar) return;
    const show = typeof forceState === "boolean" ? forceState : bar.classList.contains("hidden");
    if (show) {
        const sel = window.getSelection();
        if (descEl && sel && sel.rangeCount > 0 && descEl.contains(sel.anchorNode)) {
            _savedTaskDescRange = sel.getRangeAt(0).cloneRange();
        }
    } else {
        _savedTaskDescRange = null;
    }
    bar.classList.toggle("hidden", !show);
    if (show) {
        const lbl = document.getElementById("task-desc-link-label");
        const url = document.getElementById("task-desc-link-url");
        if (lbl) lbl.value = "";
        if (url) url.value = "";
        setTimeout(() => (url || lbl)?.focus(), 40);
    }
}
window.toggleTaskDescLinkBar = toggleTaskDescLinkBar;

function insertTaskDescLink() {
    const el = document.getElementById("task-description-input");
    const lblEl = document.getElementById("task-desc-link-label");
    const urlEl = document.getElementById("task-desc-link-url");
    if (!el || !urlEl) return;
    const safeUrl = _sanitizeSafeHttpUrl(urlEl.value);
    if (!safeUrl) {
        showToast("Please enter a valid http:// or https:// link.", "error");
        return;
    }
    const label = (lblEl?.value || "").trim().replace(/[\[\]()]/g, "");
    const a = document.createElement("a");
    a.href = safeUrl;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = label || safeUrl;

    const spaceAfter = document.createTextNode(" ");
    const saved = _savedTaskDescRange;
    _savedTaskDescRange = null;

    toggleTaskDescLinkBar(false);
    el.focus();

    let range = null;
    if (saved && el.contains(saved.startContainer)) {
        range = saved;
    } else {
        range = document.createRange();
        range.selectNodeContents(el);
        range.collapse(false); // default to end of text
    }

    const beforeText = (() => {
        try {
            const pre = document.createRange();
            pre.setStart(el, 0);
            pre.setEnd(range.startContainer, range.startOffset);
            return pre.toString();
        } catch (e) {
            return "";
        }
    })();

    const spaceBefore = beforeText && !/\s$/.test(beforeText) ? document.createTextNode(" ") : null;

    range.deleteContents();
    if (spaceBefore) {
        range.insertNode(spaceBefore);
        range.setStartAfter(spaceBefore);
        range.collapse(true);
    }
    range.insertNode(a);
    range.setStartAfter(a);
    range.collapse(true);
    range.insertNode(spaceAfter);
    range.setStartAfter(spaceAfter);
    range.collapse(true);

    const sel = window.getSelection();
    if (sel) {
        sel.removeAllRanges();
        sel.addRange(range);
    }

    updateTaskDescriptionCounter();
    if (typeof updateTaskSubmitButtonState === "function") updateTaskSubmitButtonState();
}
window.insertTaskDescLink = insertTaskDescLink;

function updateTaskDescriptionCounter() {
    const counter = document.getElementById("task-description-counter");
    if (!counter) return;
    const val = getTaskDescriptionValue();
    counter.textContent = `${val.length} / 1000`;
}
window.updateTaskDescriptionCounter = updateTaskDescriptionCounter;

let _taskModalInitialSnapshot = null;
let _taskModalDirtyListenersBound = false;

function getTaskModalFormSnapshot() {
    const startMode = document.getElementById("task-start-mode")?.value || "beginning";
    const endMode = document.getElementById("task-end-mode")?.value || "all_time";
    return JSON.stringify({
        title: (document.getElementById("task-title-input")?.value || "").trim(),
        description: typeof getTaskDescriptionValue === "function" ? getTaskDescriptionValue() : "",
        category: document.getElementById("task-category-select")?.value || "",
        startMode,
        startMonth: startMode === "month" ? (document.getElementById("task-start-month")?.value || "") : "",
        startYear: startMode === "month" ? (document.getElementById("task-start-year")?.value || "") : "",
        endMode,
        endMonth: endMode === "month" ? (document.getElementById("task-end-month")?.value || "") : "",
        endYear: endMode === "month" ? (document.getElementById("task-end-year")?.value || "") : ""
    });
}

function updateTaskSubmitButtonState() {
    const btn = document.getElementById("task-submit-btn");
    if (!btn) return;
    const isDirty = _taskModalInitialSnapshot === null
        ? true
        : getTaskModalFormSnapshot() !== _taskModalInitialSnapshot;
    btn.disabled = !isDirty;
    btn.classList.toggle("opacity-40", !isDirty);
    btn.classList.toggle("cursor-not-allowed", !isDirty);
    btn.classList.toggle("pointer-events-none", !isDirty);
}

function bindTaskModalDirtyListeners() {
    if (_taskModalDirtyListenersBound) return;
    const form = document.getElementById("task-form");
    if (!form) return;
    _taskModalDirtyListenersBound = true;
    form.addEventListener("input", updateTaskSubmitButtonState);
    form.addEventListener("change", updateTaskSubmitButtonState);
}

function openAddTaskModal() {
    _currentEditingTask = null;
    _returnToEditTaskOnCancel = null;
    _taskModalInitialSnapshot = null;
    bindTaskModalDirtyListeners();
    document.getElementById("task-modal-title").innerHTML = '<i data-lucide="plus-circle" class="w-5 h-5 text-blue-400"></i> Add New Task/Subtask';
    document.getElementById("task-id-input").value = "";
    document.getElementById("task-parent-id-input").value = "";
    document.getElementById("task-title-input").value = "";
    document.getElementById("task-title-input").disabled = false;
    setTaskDescriptionValue("");
    toggleTaskDescLinkBar(false);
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
    updateTaskSubmitButtonState();
    lucide.createIcons();
    setTimeout(() => document.getElementById("task-title-input").focus(), 100);
}

function openAddSubtaskModal(parentId, parentTitle) {
    _returnToEditTaskOnCancel = null;
    _taskModalInitialSnapshot = null;
    bindTaskModalDirtyListeners();
    updateTaskSubmitButtonState();
    document.getElementById("task-modal-title").innerHTML = '<i data-lucide="corner-down-right" class="w-5 h-5 text-emerald-400"></i> Add Subtask';
    document.getElementById("task-id-input").value = "";
    document.getElementById("task-parent-id-input").value = parentId;
    document.getElementById("task-title-input").value = "";
    document.getElementById("task-title-input").disabled = false;
    setTaskDescriptionValue("");
    toggleTaskDescLinkBar(false);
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
        const taskSource = (window.isCollabGridActive && window.isCollabGridActive() && window.getActiveCollabTasks)
            ? window.getActiveCollabTasks()
            : (state.tasks || []);
        const parentTaskObj = taskSource.find(t => Number(t.id) === Number(parentId));
        const displayParent = parentTitle || (parentTaskObj ? parentTaskObj.title : "Parent task");
        const catSuffix = parentTaskObj && parentTaskObj.category ? ` (${parentTaskObj.category})` : "";
        infoText.innerHTML = `Subtask will be nested under <strong class="text-white">${escapeHtmlSafe(displayParent + catSuffix)}</strong>. Checking it automatically ticks the parent task.`;
    }
    if (parentInfo) parentInfo.classList.remove("hidden");

    document.getElementById("task-modal").classList.remove("hidden");
    updateTaskSubmitButtonState();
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
    if (typeof closeAllHeaderPopovers === "function") closeAllHeaderPopovers(null);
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
    setTaskDescriptionValue(task.description || "");
    toggleTaskDescLinkBar(false);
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
    bindTaskModalDirtyListeners();
    _taskModalInitialSnapshot = getTaskModalFormSnapshot();
    updateTaskSubmitButtonState();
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

    ["matrix-year-select", "checklist-year-select", "checklist-add-year", "checklist-move-year"].forEach(id => {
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
        if (typeof updateHeatmapNavButtons === "function") {
            updateHeatmapNavButtons();
        }
        if (typeof updateChecklistNavButtons === "function") {
            updateChecklistNavButtons();
        }
        updateMatrixNavButtons();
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
            if (typeof rebuildCustomSelectMenu === "function") rebuildCustomSelectMenu(`${prefix}-month`);
        }
        if (ySel && ySel.options.length === 0) {
            for (let y = RANGE_MIN_YEAR; y <= RANGE_MAX_YEAR; y++) {
                const opt = document.createElement("option");
                opt.value = String(y);
                opt.textContent = String(y);
                ySel.appendChild(opt);
            }
            if (typeof rebuildCustomSelectMenu === "function") rebuildCustomSelectMenu(`${prefix}-year`);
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

    const description = getTaskDescriptionValue();
    const payload = {
        title,
        description,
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

    const inCollab = Boolean(window.isCollabGridActive && window.isCollabGridActive());
    const collabId = inCollab && window.getActiveCollabId ? window.getActiveCollabId() : null;
    const taskList = inCollab && window.getActiveCollabTasks ? window.getActiveCollabTasks() : (state.tasks || []);

    const normTitle = title.toLowerCase();
    const editingId = taskId ? Number(taskId) : null;
    const duplicateTask = taskList.find(t => {
        if (editingId && Number(t.id) === editingId) return false;
        if ((t.title || "").trim().toLowerCase() !== normTitle) return false;
        if (payload.parent_id) {
            return Number(t.parent_id) === payload.parent_id;
        }
        return !t.parent_id && (t.category || "").trim().toLowerCase() === (payload.category || "").trim().toLowerCase();
    });
    if (duplicateTask) {
        if (payload.parent_id) {
            const parentTask = taskList.find(t => Number(t.id) === payload.parent_id);
            const parentName = parentTask && parentTask.title ? parentTask.title.trim() : "parent task";
            showToast(`A subtask named '${duplicateTask.title}' already exists under '${parentName}'.`, "error");
        } else {
            const catName = duplicateTask.category || payload.category;
            showToast(`A task named '${duplicateTask.title}' already exists in '${catName}'.`, "error");
        }
        return;
    }

    try {
        let res;
        if (inCollab && collabId) {
            const url = taskId ? `/api/collab/${collabId}/tasks/${taskId}` : `/api/collab/${collabId}/tasks`;
            res = await fetch(url, {
                method: taskId ? "PUT" : "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload)
            });
        } else if (taskId) {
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
            if (inCollab) {
                if (window.reloadActiveCollabSilent) await window.reloadActiveCollabSilent();
            } else {
                await loadTasks();
                if (window.loadMatrix) window.loadMatrix();
                if (state.activeView === "today" && window.loadMonthlyChecklist) loadMonthlyChecklist();
            }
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

    const inCollab = Boolean(window.isCollabGridActive && window.isCollabGridActive());
    const collabId = inCollab && window.getActiveCollabId ? window.getActiveCollabId() : null;
    const taskList = inCollab && window.getActiveCollabTasks ? window.getActiveCollabTasks() : (state.tasks || []);

    const isSubtask = Boolean(document.getElementById("task-parent-id-input")?.value);
    const subtaskCount = !isSubtask
        ? taskList.filter(t => Number(t.parent_id) === Number(taskId)).length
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
                const delUrl = (inCollab && collabId) ? `/api/collab/${collabId}/tasks/${taskId}` : `/api/tasks/${taskId}`;
                const res = await fetch(delUrl, { method: "DELETE" });
                const data = await res.json();
                if (data.success) {
                    showToast(isSubtask ? "Subtask removed" : "Task removed", "info");
                    closeTaskModal(true);
                    if (inCollab) {
                        if (window.reloadActiveCollabSilent) await window.reloadActiveCollabSilent();
                    } else {
                        await loadTasks();
                        if (window.loadMatrix) window.loadMatrix();
                        if (state.activeView === "today" && window.loadMonthlyChecklist) loadMonthlyChecklist();
                    }
                } else {
                    showToast(data.error || "Could not delete task", "error");
                }
            } catch (err) {
                showToast("Error deleting task", "error");
            }
        }
    );
}

// ----------------- Shared Date Formatters ----------------- //

function parseLocalDateInput(dateInput) {
    if (dateInput instanceof Date) return dateInput;
    if (typeof dateInput === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dateInput)) {
        const [y, m, d] = dateInput.split("-").map(Number);
        return new Date(y, m - 1, d);
    }
    return new Date(dateInput);
}

function formatDateShort(dateInput) {
    const dt = parseLocalDateInput(dateInput);
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return `${dt.getDate()} ${months[dt.getMonth()]}, ${dt.getFullYear()}`;
}
window.formatDateShort = formatDateShort;

function formatDateWithDay(dateInput) {
    const dt = parseLocalDateInput(dateInput);
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    return `${dt.getDate()} ${months[dt.getMonth()]}, ${dt.getFullYear()} | ${days[dt.getDay()]}`;
}
window.formatDateWithDay = formatDateWithDay;

// ----------------- Header Streak Badge ----------------- //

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

async function refreshHeaderStreak() {
    try {
        const localToday = getClientLocalTodayStr();
        const res = await fetch(`/api/heatmap?year=current&task_id=all&today=${encodeURIComponent(localToday)}`, { cache: "no-store" });
        const json = await res.json();
        if (!json.success || !json.data) return;
        const data = json.data;
        const todayGoalMet = data.today_goal_met !== undefined
            ? Boolean(data.today_goal_met)
            : (data.current_streak_end === localToday);
        updateHeaderStreakBadge(data.current_streak, data.current_streak_start, data.current_streak_end, todayGoalMet);
    } catch (err) {}
}

window.updateHeaderStreakBadge = updateHeaderStreakBadge;
window.refreshHeaderStreak = refreshHeaderStreak;

// ----------------- Custom Themed Date Picker Popover ----------------- //

let gpDatePickerState = null;

function closeCustomDatePicker() {
    const existing = document.getElementById("gp-date-picker-popover");
    if (existing) existing.remove();
    gpDatePickerState = null;
}

function positionCustomDatePicker(popover, anchorEl) {
    if (!popover || !anchorEl) return;
    const rect = anchorEl.getBoundingClientRect();
    const popRect = popover.getBoundingClientRect();
    const popW = popRect.width || 276;
    const popH = popRect.height || 300;
    const vw = Math.min(
        window.innerWidth || Infinity,
        document.documentElement.clientWidth || Infinity,
        window.visualViewport ? window.visualViewport.width : Infinity
    );
    const vh = Math.min(
        window.innerHeight || Infinity,
        document.documentElement.clientHeight || Infinity,
        window.visualViewport ? window.visualViewport.height : Infinity
    );
    const margin = 8;

    let left = rect.left;
    if (left + popW > vw - margin) {
        left = vw - popW - margin;
    }
    if (left < margin) left = margin;

    let top = rect.bottom + 6;
    if (top + popH > vh - margin) {
        const aboveTop = rect.top - popH - 6;
        top = aboveTop >= margin ? aboveTop : Math.max(margin, vh - popH - margin);
    }
    if (top < margin) top = margin;

    popover.style.left = `${Math.round(left)}px`;
    popover.style.top = `${Math.round(top)}px`;
}

function renderCustomDatePickerBody() {
    const popover = document.getElementById("gp-date-picker-popover");
    if (!popover || !gpDatePickerState) return;

    const { viewYear, viewMonth, selectedVal, todayStr, maxDate } = gpDatePickerState;
    const monthNames = [
        "January", "February", "March", "April", "May", "June",
        "July", "August", "September", "October", "November", "December"
    ];

    const firstDay = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const prevMonthDays = new Date(viewYear, viewMonth, 0).getDate();

    const toIso = (y, m, d) => `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

    const cells = [];
    for (let i = firstDay - 1; i >= 0; i--) {
        const d = prevMonthDays - i;
        const pm = viewMonth === 0 ? 11 : viewMonth - 1;
        const py = viewMonth === 0 ? viewYear - 1 : viewYear;
        cells.push({ day: d, iso: toIso(py, pm, d), muted: true });
    }
    for (let d = 1; d <= daysInMonth; d++) {
        cells.push({ day: d, iso: toIso(viewYear, viewMonth, d), muted: false });
    }
    const rem = cells.length % 7;
    if (rem !== 0) {
        const needed = 7 - rem;
        for (let d = 1; d <= needed; d++) {
            const nm = viewMonth === 11 ? 0 : viewMonth + 1;
            const ny = viewMonth === 11 ? viewYear + 1 : viewYear;
            cells.push({ day: d, iso: toIso(ny, nm, d), muted: true });
        }
    }

    const daysHtml = cells.map(c => {
        const isSelected = c.iso === selectedVal;
        const isToday = c.iso === todayStr;
        const isDisabled = Boolean(maxDate && c.iso > maxDate);
        const cls = [
            "gp-date-picker-day w-8 h-8 rounded-lg text-xs flex items-center justify-center transition-colors",
            isDisabled ? "opacity-30 cursor-not-allowed pointer-events-none" : "cursor-pointer",
            c.muted ? "gp-date-day-muted" : "",
            isToday ? "gp-date-day-today" : "",
            isSelected ? "gp-date-day-selected" : ""
        ].filter(Boolean).join(" ");
        return `<button type="button" ${isDisabled ? "disabled" : ""} data-gp-date="${c.iso}" class="${cls}">${c.day}</button>`;
    }).join("");

    let disableNextNav = false;
    if (maxDate && /^\d{4}-\d{2}-\d{2}$/.test(maxDate)) {
        const [my, mm] = maxDate.split("-").map(Number);
        if (viewYear > my || (viewYear === my && viewMonth >= mm - 1)) {
            disableNextNav = true;
        }
    }

    popover.innerHTML = `
        <div class="flex items-center justify-between px-1 pb-2.5">
            <span class="gp-date-picker-title text-xs font-bold text-white">${monthNames[viewMonth]} ${viewYear}</span>
            <div class="flex items-center gap-1">
                <button type="button" data-gp-nav="-1" class="gp-date-picker-nav w-7 h-7 rounded-lg flex items-center justify-center transition-colors" title="Previous month">
                    <i data-lucide="chevron-left" class="w-4 h-4"></i>
                </button>
                <button type="button" ${disableNextNav ? "disabled" : ""} data-gp-nav="1" class="gp-date-picker-nav w-7 h-7 rounded-lg flex items-center justify-center transition-colors ${disableNextNav ? "opacity-30 cursor-not-allowed pointer-events-none" : ""}" title="Next month">
                    <i data-lucide="chevron-right" class="w-4 h-4"></i>
                </button>
            </div>
        </div>
        <div class="grid grid-cols-7 gap-1 text-center mb-1">
            ${["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map(w => `<span class="gp-date-picker-weekday text-[10px] font-semibold text-slate-400 py-1">${w}</span>`).join("")}
        </div>
        <div class="grid grid-cols-7 gap-1">
            ${daysHtml}
        </div>
        <div class="gp-date-picker-footer flex items-center justify-between pt-2.5 mt-2.5">
            <button type="button" data-gp-action="clear" class="gp-date-picker-action px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors">Clear</button>
            <button type="button" data-gp-action="today" class="gp-date-picker-action-today px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors">Today</button>
        </div>
    `;

    if (window.lucide) lucide.createIcons();

    popover.querySelectorAll("[data-gp-nav]").forEach(btn => {
        btn.addEventListener("click", (e) => {
            e.stopPropagation();
            if (!gpDatePickerState) return;
            const delta = parseInt(btn.dataset.gpNav, 10);
            gpDatePickerState.viewMonth += delta;
            if (gpDatePickerState.viewMonth < 0) {
                gpDatePickerState.viewMonth = 11;
                gpDatePickerState.viewYear -= 1;
            } else if (gpDatePickerState.viewMonth > 11) {
                gpDatePickerState.viewMonth = 0;
                gpDatePickerState.viewYear += 1;
            }
            renderCustomDatePickerBody();
        });
    });

    popover.querySelectorAll("[data-gp-date]").forEach(btn => {
        btn.addEventListener("click", (e) => {
            e.stopPropagation();
            if (!gpDatePickerState) return;
            const chosen = btn.dataset.gpDate;
            const cb = gpDatePickerState.onSelect;
            closeCustomDatePicker();
            if (typeof cb === "function") cb(chosen);
        });
    });

    const clearBtn = popover.querySelector('[data-gp-action="clear"]');
    if (clearBtn) {
        clearBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            if (!gpDatePickerState) return;
            const onClear = gpDatePickerState.onClear;
            const onSelect = gpDatePickerState.onSelect;
            closeCustomDatePicker();
            if (typeof onClear === "function") onClear();
            else if (typeof onSelect === "function") onSelect("");
        });
    }

    const todayBtn = popover.querySelector('[data-gp-action="today"]');
    if (todayBtn) {
        todayBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            if (!gpDatePickerState) return;
            const chosen = gpDatePickerState.todayStr;
            const cb = gpDatePickerState.onSelect;
            closeCustomDatePicker();
            if (typeof cb === "function") cb(chosen);
        });
    }
}

function openCustomDatePicker({ anchorEl, value, maxDate = null, onSelect, onClear }) {
    if (!anchorEl) return;
    if (gpDatePickerState && gpDatePickerState.anchorEl === anchorEl) {
        closeCustomDatePicker();
        return;
    }
    closeCustomDatePicker();

    const now = new Date();
    const todayStr = getClientLocalTodayStr ? getClientLocalTodayStr() : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    let viewYear = now.getFullYear();
    let viewMonth = now.getMonth();
    if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
        const [y, m] = value.split("-").map(Number);
        viewYear = y;
        viewMonth = m - 1;
    }

    gpDatePickerState = {
        anchorEl,
        selectedVal: value || "",
        todayStr,
        maxDate,
        viewYear,
        viewMonth,
        onSelect,
        onClear
    };

    const popover = document.createElement("div");
    popover.id = "gp-date-picker-popover";
    popover.className = "gp-date-picker rounded-2xl p-3 select-none";
    popover.addEventListener("click", (e) => e.stopPropagation());
    document.body.appendChild(popover);

    renderCustomDatePickerBody();
    positionCustomDatePicker(popover, anchorEl);
    requestAnimationFrame(() => positionCustomDatePicker(popover, anchorEl));
}

if (!window._gpDatePickerListenersAdded) {
    document.addEventListener("click", () => closeCustomDatePicker());
    document.addEventListener("keydown", (e) => {
        if (e.key === "Escape") closeCustomDatePicker();
    });
    window.addEventListener("resize", () => {
        if (gpDatePickerState) {
            const pop = document.getElementById("gp-date-picker-popover");
            positionCustomDatePicker(pop, gpDatePickerState.anchorEl);
        }
    });
    window._gpDatePickerListenersAdded = true;
}

window.openCustomDatePicker = openCustomDatePicker;
window.closeCustomDatePicker = closeCustomDatePicker;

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
            btn.classList.add("bg-white/[0.10]", "text-white");
            btn.classList.remove("bg-blue-600", "shadow-sm", "text-slate-400", "hover:text-white");
        } else {
            btn.classList.remove("bg-white/[0.10]", "bg-blue-600", "shadow-sm", "text-white");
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
    "checklist-month-select",
    "checklist-year-select",
    "checklist-add-grid-task",
    "checklist-add-month",
    "checklist-add-year",
    "checklist-move-month",
    "checklist-move-year",
    "settings-start-year-select",
    "public-edit-nationality",
    "grid-collab-select",
    "collab-task-parent",
    "task-category-select",
    "task-parent-select",
    ...RANGE_SELECT_IDS
];

const WORLD_COUNTRIES = [
    "Afghanistan", "Albania", "Algeria", "Andorra", "Angola", "Antigua and Barbuda", "Argentina", "Armenia",
    "Australia", "Austria", "Azerbaijan", "Bahamas", "Bahrain", "Bangladesh", "Barbados", "Belarus", "Belgium",
    "Belize", "Benin", "Bhutan", "Bolivia", "Bosnia and Herzegovina", "Botswana", "Brazil", "Brunei", "Bulgaria",
    "Burkina Faso", "Burundi", "Cabo Verde", "Cambodia", "Cameroon", "Canada", "Central African Republic", "Chad",
    "Chile", "China", "Colombia", "Comoros", "Congo", "Costa Rica", "Croatia", "Cuba", "Cyprus", "Czechia",
    "Democratic Republic of the Congo", "Denmark", "Djibouti", "Dominica", "Dominican Republic", "Ecuador", "Egypt",
    "El Salvador", "Equatorial Guinea", "Eritrea", "Estonia", "Eswatini", "Ethiopia", "Fiji", "Finland", "France",
    "Gabon", "Gambia", "Georgia", "Germany", "Ghana", "Greece", "Grenada", "Guatemala", "Guinea", "Guinea-Bissau",
    "Guyana", "Haiti", "Honduras", "Hungary", "Iceland", "India", "Indonesia", "Iran", "Iraq", "Ireland", "Israel",
    "Italy", "Ivory Coast", "Jamaica", "Japan", "Jordan", "Kazakhstan", "Kenya", "Kiribati", "Kosovo", "Kuwait",
    "Kyrgyzstan", "Laos", "Latvia", "Lebanon", "Lesotho", "Liberia", "Libya", "Liechtenstein", "Lithuania",
    "Luxembourg", "Madagascar", "Malawi", "Malaysia", "Maldives", "Mali", "Malta", "Marshall Islands", "Mauritania",
    "Mauritius", "Mexico", "Micronesia", "Moldova", "Monaco", "Mongolia", "Montenegro", "Morocco", "Mozambique",
    "Myanmar", "Namibia", "Nauru", "Nepal", "Netherlands", "New Zealand", "Nicaragua", "Niger", "Nigeria",
    "North Korea", "North Macedonia", "Norway", "Oman", "Pakistan", "Palau", "Palestine", "Panama",
    "Papua New Guinea", "Paraguay", "Peru", "Philippines", "Poland", "Portugal", "Qatar", "Romania", "Russia",
    "Rwanda", "Saint Kitts and Nevis", "Saint Lucia", "Saint Vincent and the Grenadines", "Samoa", "San Marino",
    "Sao Tome and Principe", "Saudi Arabia", "Senegal", "Serbia", "Seychelles", "Sierra Leone", "Singapore",
    "Slovakia", "Slovenia", "Solomon Islands", "Somalia", "South Africa", "South Korea", "South Sudan", "Spain",
    "Sri Lanka", "Sudan", "Suriname", "Sweden", "Switzerland", "Syria", "Taiwan", "Tajikistan", "Tanzania",
    "Thailand", "Timor-Leste", "Togo", "Tonga", "Trinidad and Tobago", "Tunisia", "Turkey", "Turkmenistan",
    "Tuvalu", "UAE", "Uganda", "Ukraine", "United Kingdom", "United States", "Uruguay", "Uzbekistan", "Vanuatu",
    "Vatican City", "Venezuela", "Vietnam", "Yemen", "Zambia", "Zimbabwe"
];

function populateCountrySelect(select) {
    if (!select || select.dataset.countriesLoaded === "1") return;
    const prev = select.value || "";
    select.innerHTML = `<option value="">Not specified</option>` +
        WORLD_COUNTRIES.map(c => `<option value="${c}">${c}</option>`).join("");
    select.value = prev;
    select.dataset.countriesLoaded = "1";
}
window.populateCountrySelect = populateCountrySelect;

function rebuildCustomSelectMenu(selectId) {
    const select = document.getElementById(selectId);
    const menu = document.getElementById(`${selectId}-menu`);
    if (!select || !menu) return;
    if (selectId === "public-edit-nationality") {
        populateCountrySelect(select);
    }
    const isCompact = selectId === "goal-threshold-select";
    const isRangeSelect = RANGE_SELECT_IDS.includes(selectId);
    const isSearchable = selectId === "public-edit-nationality";
    menu.innerHTML = "";

    let searchInput = null;
    if (isSearchable) {
        const searchWrap = document.createElement("div");
        searchWrap.className = "custom-select-search-wrap p-2 border-b border-white/[0.08] bg-slate-900 flex-shrink-0";
        searchInput = document.createElement("input");
        searchInput.type = "text";
        searchInput.placeholder = "Search country...";
        searchInput.autocomplete = "off";
        searchInput.className = "w-full h-8 bg-slate-950 border border-white/[0.12] rounded-lg px-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-slate-500";
        searchInput.addEventListener("click", (e) => e.stopPropagation());
        searchInput.addEventListener("keydown", (e) => e.stopPropagation());
        searchWrap.appendChild(searchInput);
        menu.appendChild(searchWrap);
    }

    const scrollBox = document.createElement("div");
    scrollBox.className = "custom-select-scroll custom-scrollbar";
    const emptyMsg = document.createElement("div");
    emptyMsg.className = "hidden px-3 py-2.5 text-xs text-slate-500 text-center";
    emptyMsg.textContent = "No country found";

    Array.from(select.options).forEach(opt => {
        const item = document.createElement("button");
        item.type = "button";
        item.dataset.value = opt.value;
        item.dataset.label = (opt.textContent || "").toLowerCase();
        item.className = (isCompact || isRangeSelect)
            ? "custom-select-option w-full px-2.5 py-1.5 text-left text-xs font-medium text-slate-200 hover:bg-slate-800 flex items-center justify-between gap-2 transition-colors"
            : "custom-select-option w-full px-3.5 py-2 text-left text-xs font-medium text-slate-200 hover:bg-slate-800 flex items-center justify-between gap-4 transition-colors";
        item.innerHTML = `<span class="truncate">${escapeHtmlSafe(opt.textContent)}</span><span class="custom-select-check hidden text-blue-400 font-bold flex-shrink-0">✓</span>`;
        item.addEventListener("click", (e) => {
            e.stopPropagation();
            select.value = opt.value;
            menu.classList.add("hidden");
            syncCustomSelectUI(selectId);
            select.dispatchEvent(new Event("change", { bubbles: true }));
        });
        scrollBox.appendChild(item);
    });
    scrollBox.appendChild(emptyMsg);

    if (searchInput) {
        const allItems = Array.from(scrollBox.querySelectorAll(".custom-select-option"));
        searchInput.addEventListener("input", () => {
            const q = searchInput.value.trim().toLowerCase();
            if (!q) {
                allItems.forEach(btn => {
                    btn.classList.remove("hidden");
                    scrollBox.appendChild(btn);
                });
                scrollBox.appendChild(emptyMsg);
                emptyMsg.classList.add("hidden");
                scrollBox.scrollTop = 0;
                return;
            }
            const matched = [];
            allItems.forEach(btn => {
                const label = btn.dataset.label || "";
                const idx = label.indexOf(q);
                if (idx >= 0) {
                    matched.push({ btn, label, idx });
                } else {
                    btn.classList.add("hidden");
                }
            });
            // Same ranking as profile search: earliest match position first, then alphabetical
            matched.sort((a, b) => (a.idx - b.idx) || a.label.localeCompare(b.label));
            matched.forEach(({ btn }) => {
                btn.classList.remove("hidden");
                scrollBox.appendChild(btn);
            });
            scrollBox.appendChild(emptyMsg);
            emptyMsg.classList.toggle("hidden", matched.length > 0);
            scrollBox.scrollTop = 0;
        });
    }

    menu.appendChild(scrollBox);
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
        const isRangeSelect = RANGE_SELECT_IDS.includes(selectId) || selectId === "settings-start-year-select" || selectId === "public-edit-nationality" || ["checklist-add-month", "checklist-add-year", "checklist-move-month", "checklist-move-year", "task-category-select", "task-parent-select"].includes(selectId);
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
        } else if (selectId === "task-category-select") {
            trigger.className = "custom-select-trigger custom-range-trigger w-full h-10 pl-8 pr-3 rounded-xl bg-slate-950 hover:bg-slate-900 border border-slate-800 text-white text-sm leading-normal font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer";
        } else if (selectId === "task-parent-select") {
            trigger.className = "custom-select-trigger custom-range-trigger w-full h-10 px-3 rounded-xl bg-slate-950 hover:bg-slate-900 border border-slate-800 text-white text-sm leading-normal font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer";
        } else if (selectId === "public-edit-nationality" || selectId === "settings-start-year-select") {
            trigger.className = "custom-select-trigger custom-range-trigger w-full h-9 px-3 rounded-lg bg-slate-950 hover:bg-slate-900 border border-white/[0.12] text-white text-xs leading-normal font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer";
        } else if (isRangeSelect) {
            trigger.className = "custom-select-trigger custom-range-trigger w-full h-7 px-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-white text-xs leading-normal font-medium flex items-center justify-between gap-1.5 transition-colors cursor-pointer";
        } else if (selectId === "matrix-month-select" || selectId === "checklist-month-select") {
            trigger.className = "custom-select-trigger w-full sm:w-[86px] md:w-[128px] h-7 sm:h-9 px-2 sm:px-2.5 md:px-3 rounded-lg sm:rounded-xl bg-slate-800 hover:bg-slate-700/80 border border-slate-700/60 text-white text-[11px] sm:text-sm leading-normal font-semibold flex items-center justify-between gap-0.5 sm:gap-1 md:gap-2 transition-colors cursor-pointer";
        } else if (selectId === "heatmap-task-filter") {
            trigger.className = "custom-select-trigger w-full sm:w-[205px] h-7 sm:h-9 px-2 sm:px-3 rounded-lg sm:rounded-xl bg-slate-800 hover:bg-slate-700/80 border border-slate-700/60 text-white text-[11px] sm:text-sm leading-normal font-semibold flex items-center justify-between gap-1 sm:gap-2 transition-colors cursor-pointer";
        } else if (selectId === "heatmap-year-select") {
            trigger.className = "custom-select-trigger w-[78px] sm:w-[104px] h-7 sm:h-9 px-1.5 sm:px-3 rounded-lg sm:rounded-xl bg-slate-800 hover:bg-slate-700/80 border border-slate-700/60 text-white text-[11px] sm:text-sm leading-normal font-semibold flex items-center justify-between gap-0.5 sm:gap-2 transition-colors cursor-pointer";
        } else if (selectId === "grid-collab-select") {
            trigger.className = "custom-select-trigger w-full sm:w-[220px] h-7 sm:h-9 px-2 sm:px-3 rounded-lg sm:rounded-xl bg-slate-800 hover:bg-slate-700/80 border border-slate-700/60 text-white text-[11px] sm:text-sm leading-normal font-semibold flex items-center justify-between gap-1 sm:gap-2 transition-colors cursor-pointer";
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
            ? "custom-select-menu hidden fixed min-w-[50px] rounded-xl bg-slate-900 border border-slate-800 shadow-2xl z-[9999]"
            : "custom-select-menu hidden absolute left-0 top-full mt-1.5 min-w-full w-max rounded-2xl bg-slate-900 border border-slate-800 shadow-2xl z-50";

        trigger.addEventListener("click", (e) => {
            e.stopPropagation();
            const wasMenuHidden = menu.classList.contains("hidden");
            closeAllCustomSelectMenus();
            if (wasMenuHidden) {
                if (isFixedMenu && isRangeSelect) {
                    const rect = trigger.getBoundingClientRect();
                    menu.style.minWidth = `${rect.width}px`;
                    if (selectId === "public-edit-nationality") {
                        menu.style.width = `${rect.width}px`;
                    }
                }
                const searchInp = menu.querySelector(".custom-select-search-wrap input");
                if (searchInp) {
                    searchInp.value = "";
                    searchInp.dispatchEvent(new Event("input"));
                }
                menu.classList.remove("hidden");
                clampDropdownMenuToViewport(trigger, menu, isFixedMenu);
                if (searchInp) setTimeout(() => searchInp.focus(), 10);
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

function clampDropdownMenuToViewport(trigger, menu, isFixedMenu) {
    const pad = 12;
    const gap = 6;
    const rect = trigger.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom - gap - pad;
    const spaceAbove = rect.top - gap - pad;
    const scrollBox = menu.querySelector(".custom-select-scroll") || menu;

    // Reset previous positioning constraints before measuring
    menu.style.top = "";
    menu.style.bottom = "";
    menu.style.left = "";
    menu.style.right = "";
    menu.style.marginTop = "";
    menu.style.marginBottom = "";
    menu.style.maxHeight = "";
    menu.style.transformOrigin = "";
    scrollBox.style.maxHeight = "";

    const searchWrap = menu.querySelector(".custom-select-search-wrap");
    const headerH = searchWrap ? searchWrap.offsetHeight : 0;
    const naturalH = headerH + scrollBox.scrollHeight + 2; // account for search bar & outer 1px borders
    const capH = Math.max(120, Math.min(searchWrap ? 280 : window.innerHeight - pad * 2, window.innerHeight - pad * 2));
    const openBelow = spaceBelow >= Math.min(naturalH, capH) || spaceBelow >= 180 || spaceBelow >= spaceAbove;

    if (openBelow) {
        const maxH = Math.max(88, Math.min(capH, Math.floor(spaceBelow)));
        scrollBox.style.maxHeight = `${Math.max(80, maxH - headerH - 2)}px`;
        menu.style.transformOrigin = "top center";
        if (isFixedMenu) {
            menu.style.top = `${Math.round(rect.bottom + gap)}px`;
        } else {
            menu.style.top = "100%";
            menu.style.bottom = "auto";
            menu.style.marginTop = `${gap}px`;
            menu.style.marginBottom = "0";
        }
    } else {
        const maxH = Math.max(88, Math.min(capH, Math.floor(spaceAbove)));
        scrollBox.style.maxHeight = `${Math.max(80, maxH - headerH - 2)}px`;
        menu.style.transformOrigin = "bottom center";
        if (isFixedMenu) {
            menu.style.top = "auto";
            menu.style.bottom = `${Math.round(window.innerHeight - rect.top + gap)}px`;
        } else {
            menu.style.top = "auto";
            menu.style.bottom = "100%";
            menu.style.marginTop = "0";
            menu.style.marginBottom = `${gap}px`;
        }
    }

    // Clamp horizontally so menus never clip past left/right screen edges
    if (isFixedMenu) {
        const menuW = menu.offsetWidth || rect.width;
        let left = rect.left;
        if (left + menuW > window.innerWidth - pad) {
            left = Math.max(pad, window.innerWidth - pad - menuW);
        }
        if (left < pad) left = pad;
        menu.style.left = `${Math.round(left)}px`;
    } else {
        const mRect = menu.getBoundingClientRect();
        if (mRect.right > window.innerWidth - pad) {
            menu.style.left = "auto";
            menu.style.right = "0";
        } else if (mRect.left < pad) {
            menu.style.left = "0";
            menu.style.right = "auto";
        }
    }
}

function closeAllCustomSelectMenus() {
    document.querySelectorAll(".custom-select-menu").forEach(m => m.classList.add("hidden"));
    document.getElementById("collab-actions-menu")?.classList.add("hidden");
    const catMenu = document.getElementById("category-filter-menu");
    if (catMenu && !catMenu.classList.contains("hidden")) {
        catMenu.classList.add("hidden");
        renderCategoryFilterMenu();
    }
}

// ----------------- Category Multi-Filter ----------------- //

let activeCategoryFilterTarget = "goals"; // "goals" or "archive"

function getCategoryFilterStorageKey(target = "goals") {
    const uid = (state.user && state.user.id) || (state.currentUser && state.currentUser.id) || "anon";
    const scope = state.gridMode === "yearly" ? "yearly" : "monthly";
    const prefix = target === "archive" ? "goalplanner_hidden_archive_categories" : "goalplanner_hidden_categories";
    return `${prefix}_${uid}_${scope}`;
}

function getHiddenCategorySet(target = "goals") {
    try {
        const raw = localStorage.getItem(getCategoryFilterStorageKey(target));
        return new Set((raw ? JSON.parse(raw) : []).map(c => String(c).trim().toLowerCase()));
    } catch (e) {
        return new Set();
    }
}
window.getHiddenCategorySet = getHiddenCategorySet;

function setHiddenCategorySet(set, target = "goals") {
    try {
        localStorage.setItem(getCategoryFilterStorageKey(target), JSON.stringify([...set]));
    } catch (e) {}
}

function getActiveFilterCategoriesList() {
    const inCollab = Boolean(window.isCollabGridActive && window.isCollabGridActive());
    return inCollab
        ? (window.getActiveCollabCategories ? window.getActiveCollabCategories() : [])
        : (state.categories.length > 0 ? state.categories : [{ name: "General", color: "#3b82f6" }]);
}

function syncFilterButtonBadge(btnEl, cats, hiddenSet, forceShow = false) {
    if (!btnEl) return;
    const badgeEl = btnEl.querySelector(".category-filter-badge");
    const allSelected = cats.every(cat => !hiddenSet.has(cat.name.trim().toLowerCase()));
    const hiddenActiveCount = cats.filter(cat => hiddenSet.has(cat.name.trim().toLowerCase())).length;
    const selectedCount = cats.length - hiddenActiveCount;
    const showBadge = forceShow || !allSelected;

    if (badgeEl) {
        if (cats.length > 0 && showBadge) {
            badgeEl.textContent = String(selectedCount);
            badgeEl.classList.remove("hidden");
        } else {
            badgeEl.classList.add("hidden");
        }
    }
    btnEl.classList.toggle("category-filter-active", !allSelected && cats.length > 0);
    if (!allSelected && cats.length > 0) {
        btnEl.classList.add("border-blue-500/40", "bg-blue-500/10", "text-blue-400");
        btnEl.classList.remove("bg-slate-800", "border-slate-700/60", "text-slate-300");
    } else {
        btnEl.classList.remove("border-blue-500/40", "bg-blue-500/10", "text-blue-400");
        btnEl.classList.add("bg-slate-800", "border-slate-700/60", "text-slate-300");
    }
}

function renderCategoryFilterMenu() {
    const list = document.getElementById("category-filter-list");
    if (!list) return;

    const inCollab = Boolean(window.isCollabGridActive && window.isCollabGridActive());
    const cats = getActiveFilterCategoriesList();
    const target = activeCategoryFilterTarget === "archive" ? "archive" : "goals";
    const hiddenSet = getHiddenCategorySet(target);

    const menu = document.getElementById("category-filter-menu");
    const isMenuOpen = menu && !menu.classList.contains("hidden");

    // Sync GOALS and ARCHIVE filter buttons independently
    const goalsBtn = document.getElementById("category-filter-btn");
    const archiveBtn = document.getElementById("archive-category-filter-btn");
    syncFilterButtonBadge(goalsBtn, cats, getHiddenCategorySet("goals"), isMenuOpen && target === "goals");
    syncFilterButtonBadge(archiveBtn, cats, getHiddenCategorySet("archive"), isMenuOpen && target === "archive");

    list.innerHTML = "";
    if (inCollab && cats.length === 0) {
        const empty = document.createElement("div");
        empty.className = "px-3.5 py-2.5 text-xs text-slate-500 text-center whitespace-nowrap";
        empty.textContent = "No categories yet";
        list.appendChild(empty);
        return;
    }

    const allSelected = cats.every(cat => !hiddenSet.has(cat.name.trim().toLowerCase()));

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
}
async function toggleAdminDummyProfile() {
    try {
        const res = await fetch("/api/admin/switch-dummy", { method: "POST" });
        const json = await res.json();
        if (res.ok && json.success) {
            try { localStorage.setItem("goalplanner_active_grid_collab", "personal"); } catch (e) {}
            window.location.href = "/";
        } else if (window.showToast) {
            showToast(json.error || "Could not switch profile.", "error");
        }
    } catch (err) {
        if (window.showToast) showToast("Network error switching profile.", "error");
    }
}

function syncAdminDummySwitchUI(user) {
    const btn = document.getElementById("admin-dummy-switch-btn");
    const label = document.getElementById("admin-dummy-switch-label");
    if (!btn) return;
    const canShow = Boolean(user && (user.is_admin || user.is_dummy_session));
    btn.classList.toggle("hidden", !canShow);
    if (label && canShow) {
        label.textContent = user.is_dummy_session ? "Back to Admin" : "Dummy Profile";
    }
    if (window.lucide && canShow) lucide.createIcons();
}

window.toggleAdminDummyProfile = toggleAdminDummyProfile;
window.syncAdminDummySwitchUI = syncAdminDummySwitchUI;

window.renderCategoryFilterMenu = renderCategoryFilterMenu;

function toggleCategoryFilterMenu(event, triggerEl, target = "goals") {
    if (event) event.stopPropagation();
    activeCategoryFilterTarget = target === "archive" ? "archive" : "goals";
    const menu = document.getElementById("category-filter-menu");
    const btn = triggerEl || document.getElementById(activeCategoryFilterTarget === "archive" ? "archive-category-filter-btn" : "category-filter-btn");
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
    const target = activeCategoryFilterTarget === "archive" ? "archive" : "goals";
    const cats = getActiveFilterCategoriesList();
    const hiddenSet = getHiddenCategorySet(target);
    const allSelected = cats.every(cat => !hiddenSet.has(cat.name.trim().toLowerCase()));

    if (allSelected) {
        const nextSet = new Set(cats.map(cat => cat.name.trim().toLowerCase()));
        setHiddenCategorySet(nextSet, target);
    } else {
        setHiddenCategorySet(new Set(), target);
    }
    renderCategoryFilterMenu();
    if (window.rerenderMatrix) window.rerenderMatrix();
}

function toggleCategoryFilter(categoryName, event) {
    if (event) event.stopPropagation();
    const target = activeCategoryFilterTarget === "archive" ? "archive" : "goals";
    const key = String(categoryName || "").trim().toLowerCase();
    if (!key) return;
    const hiddenSet = getHiddenCategorySet(target);
    if (hiddenSet.has(key)) {
        hiddenSet.delete(key);
    } else {
        hiddenSet.add(key);
    }
    setHiddenCategorySet(hiddenSet, target);
    renderCategoryFilterMenu();
    if (window.rerenderMatrix) window.rerenderMatrix();
}

function resetCategoryFilter(event) {
    if (event) event.stopPropagation();
    setHiddenCategorySet(new Set(), activeCategoryFilterTarget === "archive" ? "archive" : "goals");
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
        if (selectId === "matrix-month-select" || selectId === "checklist-month-select") {
            labelSpan.innerHTML = `<span class="md:hidden">${escapeHtmlSafe(fullText.slice(0, 3))}</span><span class="hidden md:inline">${escapeHtmlSafe(fullText)}</span>`;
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

window.openPostUpdateModal = function() {
    const modal = document.getElementById("post-update-modal");
    const inp = document.getElementById("post-update-message");
    if (inp) inp.value = "";
    updatePostUpdateCounter();
    if (modal) modal.classList.remove("hidden");
    if (window.lucide) lucide.createIcons();
    setTimeout(() => inp?.focus(), 60);
};

window.closePostUpdateModal = function() {
    const modal = document.getElementById("post-update-modal");
    if (modal) modal.classList.add("hidden");
};

window.updatePostUpdateCounter = function() {
    const inp = document.getElementById("post-update-message");
    const counter = document.getElementById("post-update-counter");
    const btn = document.getElementById("post-update-submit-btn");
    const val = inp ? inp.value : "";
    if (counter) counter.textContent = `${val.length} / 500`;
    if (btn) {
        const hasText = val.trim().length > 0;
        btn.disabled = !hasText;
        btn.classList.toggle("opacity-40", !hasText);
        btn.classList.toggle("cursor-not-allowed", !hasText);
        btn.classList.toggle("pointer-events-none", !hasText);
        btn.classList.toggle("cursor-pointer", hasText);
    }
};

window.submitPostUpdate = async function(event) {
    event.preventDefault();
    const inp = document.getElementById("post-update-message");
    const btn = document.getElementById("post-update-submit-btn");
    const message = (inp?.value || "").trim().slice(0, 500);
    if (!message) {
        showToast("Please enter an update message.", "error");
        return;
    }
    if (btn) btn.disabled = true;
    try {
        const res = await fetch("/api/notifications/broadcast", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ message })
        });
        const data = await res.json();
        if (res.ok && data.success) {
            showToast(`Update sent to ${data.sent_count || 0} user${data.sent_count === 1 ? "" : "s"}!`, "success");
            closePostUpdateModal();
            if (window.refreshCollabInvites) window.refreshCollabInvites();
        } else {
            showToast(data.error || "Could not post update.", "error");
        }
    } catch (e) {
        showToast("Network error. Please try again.", "error");
    } finally {
        updatePostUpdateCounter();
    }
};

document.addEventListener("click", (e) => {
    closeAllCustomSelectMenus();
    // Global click-outside-to-close for all modal popups (skip mandatory auth modal)
    const el = e.target;
    if (el && el.nodeType === 1 && el.matches("div.fixed.inset-0.z-50:not(.hidden)") && el.id !== "auth-modal") {
        const closeBtn = el.querySelector('button[aria-label="Close"], button[onclick*="close"]');
        if (closeBtn && !closeBtn.hasAttribute("disabled")) {
            closeBtn.click();
        } else {
            el.classList.add("hidden");
        }
    }
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeAllCustomSelectMenus(); });

// App-themed floating tooltip controller for [data-gp-tooltip] elements
(function initAppTooltip() {
    let tipEl = null;
    let showTimer = null;
    let activeTarget = null;

    function ensureEl() {
        if (!tipEl) {
            tipEl = document.createElement("div");
            tipEl.id = "gp-app-tooltip";
            document.body.appendChild(tipEl);
        }
        return tipEl;
    }

    function positionTip(target) {
        if (!tipEl || !target) return;
        const rect = target.getBoundingClientRect();
        const tipRect = tipEl.getBoundingClientRect();
        let left = rect.left + Math.min(rect.width / 2, 80) - tipRect.width / 2;
        left = Math.max(8, Math.min(left, window.innerWidth - tipRect.width - 8));
        let top = rect.bottom + 8;
        if (top + tipRect.height > window.innerHeight - 8) {
            top = Math.max(8, rect.top - tipRect.height - 8);
        }
        tipEl.style.left = `${left}px`;
        tipEl.style.top = `${top}px`;
    }

    function hideTip() {
        clearTimeout(showTimer);
        activeTarget = null;
        if (tipEl) tipEl.classList.remove("visible");
    }

    document.addEventListener("mouseover", (e) => {
        const target = e.target.closest("[data-gp-tooltip], [title]");
        if (!target) return;
        if (target.hasAttribute("title")) {
            const nativeTitle = (target.getAttribute("title") || "").trim();
            target.removeAttribute("title");
            if (nativeTitle) {
                target.setAttribute("data-gp-tooltip", nativeTitle);
            }
        }
        const text = (target.getAttribute("data-gp-tooltip") || "").trim();
        if (!text) return;
        if (activeTarget === target) return;
        hideTip();
        activeTarget = target;
        showTimer = setTimeout(() => {
            if (activeTarget !== target) return;
            const el = ensureEl();
            el.textContent = text;
            el.classList.add("visible");
            positionTip(target);
        }, 220);
    }, true);

    document.addEventListener("mouseout", (e) => {
        if (!activeTarget) return;
        const next = e.relatedTarget;
        if (next && activeTarget.contains(next)) return;
        hideTip();
    });

    document.addEventListener("scroll", hideTip, true);
    document.addEventListener("mousedown", hideTip, true);
})();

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

function closeAllHeaderPopovers(exceptId = null) {
    ["profile-search-popover", "notifications-popover", "user-dropdown-menu"].forEach(id => {
        if (id === exceptId) return;
        const el = document.getElementById(id);
        if (el) el.classList.add("hidden");
    });
}
window.closeAllHeaderPopovers = closeAllHeaderPopovers;

function toggleUserMenu(event) {
    if (event) event.stopPropagation();
    const menu = document.getElementById("user-dropdown-menu");
    if (!menu) return;
    const isHidden = menu.classList.contains("hidden");
    closeAllHeaderPopovers(isHidden ? "user-dropdown-menu" : null);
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

// 1. Profile Page Navigation & Modal (Name & Username)
let profileSearchTimer = null;

function closeProfileSearchMenu() {
    const pop = document.getElementById("profile-search-popover");
    if (pop) pop.classList.add("hidden");
}

function getActiveProfileSearchInput() {
    if (window.innerWidth < 640) {
        return document.getElementById("profile-search-input-mobile") || document.getElementById("profile-search-input");
    }
    return document.getElementById("profile-search-input") || document.getElementById("profile-search-input-mobile");
}

function openProfileSearchSuggestions() {
    const pop = document.getElementById("profile-search-popover");
    if (!pop) return;
    closeAllHeaderPopovers("profile-search-popover");
    const inp = getActiveProfileSearchInput();
    const val = (inp ? inp.value : "").trim();
    const list = document.getElementById("profile-search-suggestions");
    if (!val) {
        if (list) list.innerHTML = "";
        if (window.innerWidth >= 640) {
            pop.classList.add("hidden");
        } else {
            pop.classList.remove("hidden");
        }
        return;
    }
    pop.classList.remove("hidden");
    fetchAndRenderProfileSearch(val);
}

function toggleProfileSearchMenu(event) {
    if (event) event.stopPropagation();
    const pop = document.getElementById("profile-search-popover");
    if (!pop) return;
    if (pop.classList.contains("hidden")) {
        openProfileSearchSuggestions();
        const inp = getActiveProfileSearchInput();
        if (inp) setTimeout(() => inp.focus(), 30);
    } else {
        pop.classList.add("hidden");
    }
}

function onProfileSearchInput(val) {
    const dInp = document.getElementById("profile-search-input");
    const mInp = document.getElementById("profile-search-input-mobile");
    if (dInp && dInp.value !== val) dInp.value = val;
    if (mInp && mInp.value !== val) mInp.value = val;
    clearTimeout(profileSearchTimer);
    const trimmed = (val || "").trim();
    const pop = document.getElementById("profile-search-popover");
    const list = document.getElementById("profile-search-suggestions");
    if (!trimmed) {
        if (list) list.innerHTML = "";
        if (pop && window.innerWidth >= 640) {
            pop.classList.add("hidden");
        }
        return;
    }
    profileSearchTimer = setTimeout(() => {
        fetchAndRenderProfileSearch(trimmed);
    }, 150);
}

function navigateToProfileByUsername(username) {
    if (!username) return;
    closeProfileSearchMenu();
    if (document.getElementById("view-profile")) {
        switchView("profile", username, true);
    } else {
        window.location.href = `/u/${encodeURIComponent(username)}`;
    }
}

function onProfileSearchKeydown(event) {
    if (event.key === "Escape") {
        closeProfileSearchMenu();
        return;
    }
    if (event.key === "Enter") {
        event.preventDefault();
        const firstBtn = document.querySelector("#profile-search-suggestions .profile-search-item");
        const activeInp = getActiveProfileSearchInput();
        const inpVal = (activeInp?.value || "").trim();
        if (firstBtn && firstBtn.dataset.username) {
            navigateToProfileByUsername(firstBtn.dataset.username);
        } else if (inpVal) {
            navigateToProfileByUsername(inpVal);
        }
    }
}

async function fetchAndRenderProfileSearch(query) {
    const pop = document.getElementById("profile-search-popover");
    const listEl = document.getElementById("profile-search-suggestions");
    if (!listEl) return;
    const cleanQuery = (query || "").trim();
    if (!cleanQuery) return;
    try {
        const res = await fetch(`/api/users/search?q=${encodeURIComponent(cleanQuery)}&limit=5`, { cache: "no-store" });
        const json = await res.json();
        const activeInp = getActiveProfileSearchInput();
        const currentVal = (activeInp ? activeInp.value : "").trim();
        if (currentVal !== cleanQuery) return;
        const users = (json && json.success && Array.isArray(json.users)) ? json.users : [];
        if (users.length === 0) {
            listEl.innerHTML = `<div class="px-2.5 py-2 text-xs text-slate-400 text-center">No matching profiles found.</div>`;
        } else {
            listEl.innerHTML = users.map(u => {
                const safeName = escapeHtmlSafe(u.display_name || u.username);
                const safeUname = escapeHtmlSafe(u.username);
                const initial = escapeHtmlSafe((u.display_name || u.username || "?")[0].toUpperCase());
                return `
                    <button type="button" data-username="${safeUname}" onclick="navigateToProfileByUsername(this.dataset.username)"
                        class="profile-search-item w-full px-2.5 py-2 rounded-xl hover:bg-slate-800 flex items-center gap-2.5 text-left transition-colors">
                        <div class="w-7 h-7 rounded-lg bg-blue-600/20 text-blue-400 border border-blue-500/30 flex items-center justify-center text-xs font-bold flex-shrink-0">${initial}</div>
                        <div class="min-w-0 flex-1">
                            <div class="text-xs font-semibold text-white truncate">${safeName}</div>
                            <div class="text-[11px] text-slate-400 truncate">@${safeUname}</div>
                        </div>
                    </button>
                `;
            }).join("");
        }
        if (pop) pop.classList.remove("hidden");
    } catch (e) {
        listEl.innerHTML = `<div class="px-2.5 py-2 text-xs text-red-400 text-center">Search failed.</div>`;
    }
}

if (!window._profileSearchDocListenerAdded) {
    document.addEventListener("click", () => closeProfileSearchMenu());
    window._profileSearchDocListenerAdded = true;
}

window.openProfileSearchSuggestions = openProfileSearchSuggestions;
window.toggleProfileSearchMenu = toggleProfileSearchMenu;
window.closeProfileSearchMenu = closeProfileSearchMenu;
window.onProfileSearchInput = onProfileSearchInput;
window.onProfileSearchKeydown = onProfileSearchKeydown;
window.navigateToProfileByUsername = navigateToProfileByUsername;

function openUserProfilePage() {
    if (state.user && state.user.username) {
        if (document.getElementById("view-profile")) {
            switchView("profile", state.user.username, true);
        } else {
            window.location.href = `/u/${encodeURIComponent(state.user.username)}`;
        }
    } else {
        openProfileModal();
    }
}

function updateProfileUrlPreview() {
    const unameInp = document.getElementById("profile-username-input");
    const linkEl = document.getElementById("profile-public-url-link");
    if (!linkEl) return;
    const val = (unameInp?.value || "").trim() || (state.user ? state.user.username : "username");
    linkEl.textContent = `/${val}`;
    linkEl.href = `/u/${encodeURIComponent(val)}`;
}

function openProfileModal() {
    const modal = document.getElementById("profile-modal");
    if (!modal) return;
    const nameInput = document.getElementById("profile-name-input");
    const input = document.getElementById("profile-username-input");
    if (nameInput) nameInput.value = state.user ? (state.user.display_name || state.user.username) : "";
    if (input) input.value = state.user ? state.user.username : "";
    updateProfileUrlPreview();

    const errBox = document.getElementById("profile-error-box");
    const succBox = document.getElementById("profile-success-box");
    if (errBox) errBox.classList.add("hidden");
    if (succBox) succBox.classList.add("hidden");

    modal.classList.remove("hidden");
    if (window.lucide) lucide.createIcons();
    setTimeout(() => {
        if (nameInput) nameInput.focus();
        else if (input) input.focus();
    }, 50);
}

function closeProfileModal() {
    const modal = document.getElementById("profile-modal");
    if (modal) modal.classList.add("hidden");
}

async function handleAuthChangeUsername(event) {
    event.preventDefault();
    const nameInput = document.getElementById("profile-name-input");
    const input = document.getElementById("profile-username-input");
    const newDisplayName = (nameInput?.value || "").trim();
    const newUsername = (input?.value || "").trim();
    const errBox = document.getElementById("profile-error-box");
    const errText = document.getElementById("profile-error-text");
    const succBox = document.getElementById("profile-success-box");
    const succText = document.getElementById("profile-success-text");
    const btn = document.getElementById("change-username-submit-btn");

    if (errBox) errBox.classList.add("hidden");
    if (succBox) succBox.classList.add("hidden");

    if (!newDisplayName) {
        if (errBox && errText) {
            errText.textContent = "Name cannot be empty.";
            errBox.classList.remove("hidden");
        }
        return;
    }
    if (!newUsername || !/^[A-Za-z0-9._]{3,50}$/.test(newUsername)) {
        if (errBox && errText) {
            errText.textContent = "Username must be 3-50 characters and contain only letters, numbers, periods (.), and underscores (_).";
            errBox.classList.remove("hidden");
        }
        return;
    }

    if (btn) btn.disabled = true;
    try {
        const res = await fetch("/api/auth/profile", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ display_name: newDisplayName, username: newUsername })
        });
        const json = await res.json();
        if (json.success && json.user) {
            state.user = json.user;
            const nameDisplay = document.getElementById("current-username-display");
            if (nameDisplay) nameDisplay.textContent = json.user.username;
            updateProfileUrlPreview();
            if (succBox && succText) {
                succText.textContent = json.message || "Profile updated!";
                succBox.classList.remove("hidden");
            }
            showToast("Profile updated successfully!", "success");
            setTimeout(() => closeProfileModal(), 1000);
        } else {
            if (errBox && errText) {
                errText.textContent = json.error || "Failed to update profile.";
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

function updateAccountDetailsSaveBtn() {
    const unameInp = document.getElementById("account-username-input");
    const btn = document.getElementById("account-details-save-btn");
    if (!btn) return;
    const savedUname = ((state.user && state.user.username) || "").trim();
    const curUname = (unameInp ? unameInp.value : "").trim();
    const isDirty = curUname !== savedUname;
    btn.disabled = !isDirty;
    btn.classList.toggle("opacity-40", !isDirty);
    btn.classList.toggle("cursor-not-allowed", !isDirty);
    btn.classList.toggle("pointer-events-none", !isDirty);
    btn.classList.toggle("cursor-pointer", isDirty);
}
window.updateAccountDetailsSaveBtn = updateAccountDetailsSaveBtn;

async function handleSaveAccountDetails(event) {
    event.preventDefault();
    const unameInp = document.getElementById("account-username-input");
    const errBox = document.getElementById("account-details-error");
    const btn = document.getElementById("account-details-save-btn");
    const username = (unameInp ? unameInp.value : "").trim();
    if (errBox) errBox.classList.add("hidden");

    if (!/^[A-Za-z0-9._]{3,50}$/.test(username)) {
        if (errBox) {
            errBox.textContent = "Username must be 3-50 characters (letters, numbers, . or _ only).";
            errBox.classList.remove("hidden");
        }
        return;
    }

    const prevUsername = (state.user && state.user.username) || "";
    if (btn) btn.disabled = true;
    try {
        const res = await fetch("/api/auth/profile", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username })
        });
        const json = await res.json();
        if (json.success && json.user) {
            state.user = json.user;
            const nameDisplay = document.getElementById("current-username-display");
            if (nameDisplay) nameDisplay.textContent = json.user.username;
            updateAccountDetailsSaveBtn();
            showToast("Username saved!", "success");
            if (document.getElementById("view-profile") && typeof window.openProfileView === "function" && window.PROFILE_PAGE_CONFIG && window.PROFILE_PAGE_CONFIG.isOwner) {
                const isUsernameChanged = prevUsername && prevUsername.toLowerCase() !== json.user.username.toLowerCase();
                await window.openProfileView(json.user.username, isUsernameChanged);
            }
        } else if (errBox) {
            errBox.textContent = json.error || "Failed to save username.";
            errBox.classList.remove("hidden");
        }
    } catch (err) {
        if (errBox) {
            errBox.textContent = "Network error. Please try again.";
            errBox.classList.remove("hidden");
        }
    } finally {
        updateAccountDetailsSaveBtn();
    }
}
window.handleSaveAccountDetails = handleSaveAccountDetails;

function updateAccountEmailSaveBtn() {
    const inp = document.getElementById("account-email-input");
    const btn = document.getElementById("account-email-save-btn");
    if (!btn) return;
    const saved = ((state.user && state.user.email) || "").trim();
    const cur = (inp ? inp.value : "").trim();
    const isDirty = cur !== saved;
    btn.disabled = !isDirty;
    btn.classList.toggle("opacity-40", !isDirty);
    btn.classList.toggle("cursor-not-allowed", !isDirty);
    btn.classList.toggle("pointer-events-none", !isDirty);
    btn.classList.toggle("cursor-pointer", isDirty);
}
window.updateAccountEmailSaveBtn = updateAccountEmailSaveBtn;

async function openAccountModal() {
    const modal = document.getElementById("account-modal");
    if (!modal) return;
    const createdLabel = document.getElementById("account-created-at-label");
    if (createdLabel) {
        createdLabel.textContent = formatCreatedDateLabel(state.user && state.user.created_at, state.createdYear);
    }
    const detailsErr = document.getElementById("account-details-error");
    if (detailsErr) detailsErr.classList.add("hidden");
    const unameInp = document.getElementById("account-username-input");
    const emailInp = document.getElementById("account-email-input");
    if (unameInp) unameInp.value = (state.user && state.user.username) ? state.user.username : "";
    if (emailInp) emailInp.value = (state.user && state.user.email) ? state.user.email : "";
    updateAccountDetailsSaveBtn();
    updateAccountEmailSaveBtn();
    modal.classList.remove("hidden");
    if (window.lucide) lucide.createIcons();
    loadDeletedTasks();

    try {
        const res = await fetch("/api/auth/me");
        const json = await res.json();
        if (json && json.success && json.user) {
            state.user = json.user;
            if (createdLabel) {
                createdLabel.textContent = formatCreatedDateLabel(json.user.created_at, state.createdYear);
            }
            if (unameInp && document.activeElement !== unameInp) {
                unameInp.value = json.user.username || "";
            }
            if (emailInp && document.activeElement !== emailInp) {
                emailInp.value = json.user.email || "";
            }
            updateAccountDetailsSaveBtn();
            updateAccountEmailSaveBtn();
        }
    } catch (e) {}
}

function openDeleteAccountModal() {
    const modal = document.getElementById("delete-account-modal");
    if (!modal) return;
    const errBox = document.getElementById("delete-account-error");
    if (errBox) errBox.classList.add("hidden");
    const pwInp = document.getElementById("delete-account-password");
    const cfInp = document.getElementById("delete-account-confirm");
    if (pwInp) pwInp.value = "";
    if (cfInp) cfInp.value = "";
    const pwWrap = document.getElementById("delete-account-password-wrap");
    const hasPw = !(state.user && state.user.has_password === false);
    if (pwWrap) pwWrap.classList.toggle("hidden", !hasPw);
    if (pwInp) pwInp.required = hasPw;
    modal.classList.remove("hidden");
    if (window.lucide) lucide.createIcons();
}

function closeDeleteAccountModal() {
    document.getElementById("delete-account-modal")?.classList.add("hidden");
}

async function handleDeleteAccount(event) {
    event.preventDefault();
    const errBox = document.getElementById("delete-account-error");
    const btn = document.getElementById("delete-account-submit-btn");
    const confirmText = (document.getElementById("delete-account-confirm")?.value || "").trim();
    const password = (document.getElementById("delete-account-password")?.value || "").trim();
    if (errBox) errBox.classList.add("hidden");

    if (confirmText !== "DELETE") {
        if (errBox) {
            errBox.textContent = "Please type DELETE to confirm.";
            errBox.classList.remove("hidden");
        }
        return;
    }

    if (btn) btn.disabled = true;
    try {
        const res = await fetch("/api/auth/delete-account", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ confirm_text: confirmText, password })
        });
        const json = await res.json();
        if (json.success) {
            closeDeleteAccountModal();
            closeAccountModal();
            showToast("Account deleted permanently.", "info");
            window.location.href = "/";
        } else if (errBox) {
            errBox.textContent = json.error || "Failed to delete account.";
            errBox.classList.remove("hidden");
        }
    } catch (e) {
        if (errBox) {
            errBox.textContent = "Network error. Please try again.";
            errBox.classList.remove("hidden");
        }
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function handleSaveAccountEmail(event) {
    event.preventDefault();
    const email = (document.getElementById("account-email-input")?.value || "").trim();
    const btn = document.getElementById("account-email-save-btn");
    if (!email) {
        showToast("Email is required.", "error");
        return;
    }
    if (btn) btn.disabled = true;
    try {
        const res = await fetch("/api/auth/email", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email })
        });
        const json = await res.json();
        if (json.success && json.user) {
            state.user = json.user;
            showToast("Email saved!", "success");
        } else {
            showToast(json.error || "Failed to save email", "error");
        }
    } catch (err) {
        showToast("Network error saving email", "error");
    } finally {
        updateAccountEmailSaveBtn();
    }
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

const _binSelectedIds = new Set();

function openBinModal() {
    _binSelectedIds.clear();
    const modal = document.getElementById("bin-modal");
    if (!modal) return;
    modal.classList.remove("hidden");
    updateBinSelectionUI();
    if (window.lucide) lucide.createIcons();
    loadDeletedTasks();
}
window.openBinModal = openBinModal;

function closeBinModal() {
    _binSelectedIds.clear();
    document.getElementById("bin-modal")?.classList.add("hidden");
}
window.closeBinModal = closeBinModal;

function updateBinSelectionUI() {
    const items = state.deletedTasks || [];
    const validIds = new Set(items.map(t => Number(t.id)));
    Array.from(_binSelectedIds).forEach(id => {
        if (!validIds.has(id)) _binSelectedIds.delete(id);
    });
    const selCount = _binSelectedIds.size;
    const allChecked = items.length > 0 && selCount === items.length;

    const selectBar = document.getElementById("bin-select-bar");
    const selectAllCb = document.getElementById("bin-select-all");
    const selectedLabel = document.getElementById("bin-selected-label");
    const delBtn = document.getElementById("bin-delete-selected-btn");
    const resBtn = document.getElementById("bin-restore-selected-btn");
    const binTotalBadge = document.getElementById("bin-total-count");

    if (binTotalBadge) binTotalBadge.textContent = String(items.length);
    if (selectBar) selectBar.classList.toggle("hidden", items.length === 0);
    if (selectAllCb) {
        selectAllCb.checked = allChecked;
        selectAllCb.indeterminate = selCount > 0 && !allChecked;
    }
    if (selectedLabel) selectedLabel.textContent = `${selCount} selected`;

    [delBtn, resBtn].forEach(btn => {
        if (!btn) return;
        const disabled = selCount === 0;
        btn.disabled = disabled;
        btn.classList.toggle("opacity-40", disabled);
        btn.classList.toggle("cursor-not-allowed", disabled);
        btn.classList.toggle("pointer-events-none", disabled);
        btn.classList.toggle("cursor-pointer", !disabled);
    });
}

function toggleBinItemSelection(taskId, checked) {
    const id = Number(taskId);
    if (checked) _binSelectedIds.add(id);
    else _binSelectedIds.delete(id);
    updateBinSelectionUI();
}
window.toggleBinItemSelection = toggleBinItemSelection;

function toggleBinSelectAll(checked) {
    const items = state.deletedTasks || [];
    _binSelectedIds.clear();
    if (checked) {
        items.forEach(t => _binSelectedIds.add(Number(t.id)));
    }
    document.querySelectorAll(".bin-item-checkbox").forEach(cb => {
        cb.checked = Boolean(checked);
    });
    updateBinSelectionUI();
}
window.toggleBinSelectAll = toggleBinSelectAll;

async function restoreSelectedBinTasks() {
    const ids = Array.from(_binSelectedIds);
    if (!ids.length) return;
    const resBtn = document.getElementById("bin-restore-selected-btn");
    const delBtn = document.getElementById("bin-delete-selected-btn");
    if (resBtn) resBtn.disabled = true;
    if (delBtn) delBtn.disabled = true;

    let restored = 0;
    for (const id of ids) {
        try {
            const res = await fetch(`/api/tasks/${id}/restore`, { method: "POST" });
            const json = await res.json();
            if (json.success) restored++;
        } catch (e) {}
    }
    _binSelectedIds.clear();
    if (restored > 0) {
        showToast(`Restored ${restored} item${restored === 1 ? "" : "s"}!`, "success");
        loadTasks();
        if (window.loadMatrix) window.loadMatrix();
        if (window.loadHeatmap) window.loadHeatmap(false);
    } else {
        showToast("Failed to restore selected items", "error");
    }
    await loadDeletedTasks();
}
window.restoreSelectedBinTasks = restoreSelectedBinTasks;

function deleteSelectedBinTasks() {
    const ids = Array.from(_binSelectedIds);
    if (!ids.length) return;
    const count = ids.length;
    const msg = count === 1
        ? "Permanently delete the selected item and all its check-in history? This cannot be undone."
        : `Permanently delete ${count} selected items and all their check-in history? This cannot be undone.`;

    showConfirmModal(
        "Delete Forever",
        msg,
        async () => {
            let deleted = 0;
            for (const id of ids) {
                try {
                    const res = await fetch(`/api/tasks/${id}?hard=true`, { method: "DELETE" });
                    const json = await res.json();
                    if (json.success) deleted++;
                } catch (e) {}
            }
            _binSelectedIds.clear();
            if (deleted > 0) {
                showToast(`Permanently deleted ${deleted} item${deleted === 1 ? "" : "s"}`, "info");
            } else {
                showToast("Failed to delete selected items", "error");
            }
            await loadDeletedTasks();
        }
    );
}
window.deleteSelectedBinTasks = deleteSelectedBinTasks;

async function loadDeletedTasks() {
    const container = document.getElementById("deleted-tasks-list");
    const countBadge = document.getElementById("deleted-tasks-count");
    const binTotalBadge = document.getElementById("bin-total-count");
    if (!container && !countBadge) return;

    if (container) container.innerHTML = `<div class="text-center py-8 text-xs text-slate-500">Loading...</div>`;
    try {
        const res = await fetch("/api/tasks/deleted");
        const json = await res.json();
        if (!json.success) {
            if (container) container.innerHTML = `<div class="text-center py-4 text-xs text-red-400">Failed to load items</div>`;
            return;
        }
        const items = json.tasks || [];
        state.deletedTasks = items;
        if (countBadge) countBadge.textContent = String(items.length);
        if (binTotalBadge) binTotalBadge.textContent = String(items.length);

        if (!container) return;
        if (items.length === 0) {
            container.innerHTML = `<div class="text-center py-8 text-xs text-slate-500">Bin is empty.</div>`;
            updateBinSelectionUI();
            return;
        }

        container.innerHTML = "";
        items.forEach(item => {
            const isSub = Boolean(item.parent_id);
            const isSelected = _binSelectedIds.has(Number(item.id));
            const row = document.createElement("label");
            row.className = "flex items-center gap-3 p-2.5 rounded-xl bg-white/[0.03] hover:bg-white/[0.06] border border-white/[0.10] cursor-pointer select-none transition-colors";
            const subLabel = isSub
                ? `<span class="text-[11px] text-blue-400 font-medium">Subtask${item.parent_title ? ` of ${escapeHtmlSafe(item.parent_title)}` : ""}</span>`
                : `<span class="text-[11px] text-slate-400">${escapeHtmlSafe(item.category || "General")}</span>`;

            row.innerHTML = `
                <input type="checkbox" class="matrix-checkbox bin-item-checkbox flex-shrink-0 cursor-pointer" data-task-id="${item.id}" ${isSelected ? "checked" : ""} onchange="toggleBinItemSelection(${item.id}, this.checked)">
                <span class="w-2.5 h-2.5 rounded-full flex-shrink-0" style="background-color: ${isSub ? "#3b82f6" : (item.color || "#64748b")}"></span>
                <div class="min-w-0 flex-1">
                    <div class="text-xs font-semibold text-white truncate">${escapeHtmlSafe(item.title)}</div>
                    <div class="truncate">${subLabel}</div>
                </div>
            `;
            container.appendChild(row);
        });
        updateBinSelectionUI();
        if (window.lucide) lucide.createIcons();
    } catch (err) {
        if (container) container.innerHTML = `<div class="text-center py-4 text-xs text-red-400">Error loading items</div>`;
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
    return { showToday: true, showStreak: true };
}

function applyAppearancePrefs() {
    const prefs = getAppearancePrefs();
    const todayTab = document.getElementById("view-tab-today");
    const streakBadge = document.getElementById("streak-header-badge");

    if (todayTab) {
        todayTab.classList.toggle("hidden", !prefs.showToday);
        todayTab.classList.toggle("flex", prefs.showToday);
    }
    if (streakBadge) {
        streakBadge.classList.toggle("hidden", !prefs.showStreak);
        streakBadge.classList.toggle("flex", prefs.showStreak);
    }

    // If active view's tab was hidden, fall back to Monthly Grid
    if (!prefs.showToday && state.activeView === "today") {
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
    const tStreak = document.getElementById("toggle-header-streak");
    if (tToday) tToday.checked = prefs.showToday;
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
window.openUserProfilePage = openUserProfilePage;
window.updateProfileUrlPreview = updateProfileUrlPreview;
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

function sendVisitorHeartbeat() {
    const isProfilePage = Boolean(window.PROFILE_PAGE_CONFIG && (state.activeView === "profile" || !document.getElementById("view-matrix")));
    const payload = isProfilePage ? { watching_username: window.PROFILE_PAGE_CONFIG.username } : {};
    fetch("/api/heartbeat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        keepalive: true
    }).catch(() => {});
}

if (!window._gpHeartbeatStarted) {
    window._gpHeartbeatStarted = true;
    setTimeout(sendVisitorHeartbeat, 400);
    setInterval(() => {
        if (document.visibilityState !== "hidden") sendVisitorHeartbeat();
    }, 60000);
}

let _cachedAdminAnalytics = null;
let _analyticsChartRanges = {
    views: "1M",
    active: "1M",
    newUsers: "1M"
};

function buildAnalyticsDailySeries(dailyList, rangeKey, valField = "value") {
    const map = {};
    (dailyList || []).forEach(d => {
        if (d && d.date) map[d.date] = Number(d[valField] ?? d.views ?? d.value ?? 0);
    });
    const now = new Date();
    const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const todayLocal = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
    const endDt = todayLocal > todayUtc ? todayLocal : todayUtc;
    const launchDt = new Date(Date.UTC(2026, 10, 24)); // 24/11/2026 app launch date
    const fmtIso = (dt) => dt.toISOString().slice(0, 10);

    let startDt = new Date(endDt);
    if (rangeKey === "1D") {
        startDt = new Date(endDt);
    } else if (rangeKey === "5D") {
        startDt.setUTCDate(startDt.getUTCDate() - 4);
    } else if (rangeKey === "1M") {
        startDt.setUTCDate(startDt.getUTCDate() - 29);
    } else if (rangeKey === "6M") {
        startDt.setUTCDate(startDt.getUTCDate() - 179);
    } else if (rangeKey === "YTD") {
        startDt = new Date(Date.UTC(endDt.getUTCFullYear(), 0, 1));
    } else if (rangeKey === "1Y") {
        startDt.setUTCDate(startDt.getUTCDate() - 364);
    } else {
        startDt = new Date(launchDt);
    }

    if (startDt < launchDt) {
        startDt = new Date(launchDt);
    }

    const out = [];
    const cur = new Date(startDt);
    while (cur <= endDt) {
        const iso = fmtIso(cur);
        out.push({ date: iso, value: map[iso] || 0 });
        cur.setUTCDate(cur.getUTCDate() + 1);
    }
    if (out.length === 1) {
        const prev = new Date(startDt);
        prev.setUTCDate(prev.getUTCDate() - 1);
        out.unshift({ date: fmtIso(prev), value: map[fmtIso(prev)] || 0 });
    }
    return out;
}

function formatChartDateLabel(iso) {
    const parts = (iso || "").split("-").map(Number);
    if (parts.length !== 3) return iso;
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return `${String(parts[2]).padStart(2, "0")} ${months[parts[1] - 1]} '${String(parts[0]).slice(-2)}`;
}

function setAnalyticsChartRange(chartKey, rangeKey) {
    _analyticsChartRanges[chartKey] = rangeKey;
    renderAllAnalyticsCharts();
}

function setAnalyticsViewsRange(rangeKey) {
    setAnalyticsChartRange("views", rangeKey);
}

function renderAnalyticsLineChart({ chartKey, cardId, title, readoutLabel, headlineValue, headlineClass, subTextFn, lineColor, dotClass, gradId, dailyList, valField }) {
    const wrap = document.getElementById(cardId);
    if (!wrap) return;

    const rangeKey = _analyticsChartRanges[chartKey] || "1M";
    const series = buildAnalyticsDailySeries(dailyList || [], rangeKey, valField);
    const rangeTotal = series.reduce((acc, p) => acc + p.value, 0);
    const rangePeak = Math.max(0, ...series.map(p => p.value));
    const maxVal = Math.max(4, rangePeak);
    const yTop = Math.ceil(maxVal / 4) * 4;

    const pts = series.map((p, idx) => {
        const xPct = series.length === 1 ? 50 : (idx / (series.length - 1)) * 100;
        const yPct = 100 - (p.value / yTop) * 100;
        return { x: xPct, y: yPct, date: p.date, value: p.value };
    });

    const linePath = pts.map((pt, i) => `${i === 0 ? "M" : "L"}${pt.x.toFixed(2)},${pt.y.toFixed(2)}`).join(" ");
    const areaPath = `${linePath} L${pts[pts.length - 1].x.toFixed(2)},100 L${pts[0].x.toFixed(2)},100 Z`;

    const yTickValues = [1, 0.75, 0.5, 0.25, 0].map(frac => Math.round(yTop * frac));
    const yTickLabelsHtml = yTickValues.map(val => `<span class="leading-none">${val}</span>`).join("");
    const gridLinesSvg = [0, 25, 50, 75, 100].map(y =>
        `<line x1="0" y1="${y}" x2="100" y2="${y}" stroke="currentColor" class="text-slate-800/80" stroke-width="1" vector-effect="non-scaling-stroke" />`
    ).join("");

    const xTickCount = Math.min(4, pts.length);
    const xTicksHtml = Array.from({ length: xTickCount }, (_, i) => {
        const idx = xTickCount === 1 ? 0 : Math.round((i / (xTickCount - 1)) * (pts.length - 1));
        return `<span class="whitespace-nowrap">${formatChartDateLabel(pts[idx].date)}</span>`;
    }).join("");

    const ranges = ["5D", "1M", "6M", "YTD", "1Y", "MAX"];
    const rangePills = ranges.map(r => {
        const active = r === rangeKey;
        return `<button type="button" onclick="setAnalyticsChartRange('${chartKey}', '${r}')" class="px-2.5 py-1 rounded-lg text-xs font-bold leading-4 transition-all ${active ? "bg-slate-800 text-white border border-slate-700 shadow-sm" : "text-slate-400 hover:text-white hover:bg-slate-800/50"}">${r}</button>`;
    }).join("");

    const subText = subTextFn ? subTextFn(rangeTotal, rangeKey, rangePeak) : `+${rangeTotal} in ${rangeKey}`;
    const pfx = `${chartKey}-chart`;

    wrap.innerHTML = `
        <div class="flex flex-wrap items-center justify-between gap-2 mb-2.5">
            <div>
                <div class="text-xs font-bold text-slate-300">${title}</div>
                <div class="flex items-baseline gap-2 mt-0.5">
                    <span class="text-2xl font-extrabold ${headlineClass}">${headlineValue}</span>
                    <span class="text-xs text-slate-400">${subText}</span>
                </div>
            </div>
            <div id="${pfx}-readout" class="hidden px-2.5 py-1 rounded-xl bg-slate-950/80 border border-slate-800 text-xs text-slate-300 font-medium"></div>
        </div>
        <div class="flex h-[145px] gap-2 select-none">
            <div class="flex flex-col justify-between text-right text-xs text-slate-400 font-medium pr-1 py-0 flex-shrink-0">
                ${yTickLabelsHtml}
            </div>
            <div id="${pfx}-plot" class="relative flex-1 h-full cursor-crosshair">
                <svg viewBox="0 0 100 100" preserveAspectRatio="none" class="absolute inset-0 w-full h-full block overflow-visible">
                    <defs>
                        <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stop-color="${lineColor}" stop-opacity="0.32" />
                            <stop offset="100%" stop-color="${lineColor}" stop-opacity="0.0" />
                        </linearGradient>
                    </defs>
                    ${gridLinesSvg}
                    <path d="${areaPath}" fill="url(#${gradId})" />
                    <path d="${linePath}" fill="none" stroke="${lineColor}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke" />
                </svg>
                <div id="${pfx}-crosshair" class="hidden pointer-events-none absolute top-0 bottom-0 border-l border-dashed border-slate-400"></div>
                <div id="${pfx}-dot" class="hidden pointer-events-none absolute w-2.5 h-2.5 rounded-full ${dotClass} border-2 border-slate-900 -translate-x-1/2 -translate-y-1/2 shadow"></div>
                <div id="${pfx}-pill" class="hidden pointer-events-none absolute -bottom-1 -translate-x-1/2 translate-y-full px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-[11px] font-semibold text-white shadow-md whitespace-nowrap z-10"></div>
            </div>
        </div>
        <div class="flex items-center justify-between text-xs text-slate-400 pl-8 pt-2">
            ${xTicksHtml}
        </div>
        <div class="flex flex-wrap items-center gap-1 pt-2 mt-2 border-t border-slate-800/80">
            ${rangePills}
        </div>
    `;

    const plotArea = document.getElementById(`${pfx}-plot`);
    const crosshair = document.getElementById(`${pfx}-crosshair`);
    const dot = document.getElementById(`${pfx}-dot`);
    const readout = document.getElementById(`${pfx}-readout`);
    const datePill = document.getElementById(`${pfx}-pill`);
    if (!plotArea) return;

    const updateHover = (clientX) => {
        const rect = plotArea.getBoundingClientRect();
        if (!rect.width) return;
        const pctX = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100));
        let nearest = pts[0];
        let minDist = Infinity;
        for (const pt of pts) {
            const d = Math.abs(pt.x - pctX);
            if (d < minDist) {
                minDist = d;
                nearest = pt;
            }
        }
        if (crosshair) {
            crosshair.style.left = `${nearest.x}%`;
            crosshair.classList.remove("hidden");
        }
        if (dot) {
            dot.style.left = `${nearest.x}%`;
            dot.style.top = `${nearest.y}%`;
            dot.classList.remove("hidden");
        }
        if (readout) {
            readout.innerHTML = `<span class="text-slate-400">${readoutLabel}:</span> <span class="font-bold text-white">${nearest.value}</span> <span class="text-slate-500">•</span> <span class="text-slate-200">${formatChartDateLabel(nearest.date)}</span>`;
            readout.classList.remove("hidden");
        }
        if (datePill) {
            const clampedLeft = Math.max(10, Math.min(90, nearest.x));
            datePill.style.left = `${clampedLeft}%`;
            datePill.textContent = formatChartDateLabel(nearest.date);
            datePill.classList.remove("hidden");
        }
    };

    const clearHover = () => {
        crosshair?.classList.add("hidden");
        dot?.classList.add("hidden");
        datePill?.classList.add("hidden");
        readout?.classList.add("hidden");
    };

    plotArea.addEventListener("mousemove", (e) => updateHover(e.clientX));
    plotArea.addEventListener("touchmove", (e) => {
        if (e.touches && e.touches[0]) updateHover(e.touches[0].clientX);
    }, { passive: true });
    plotArea.addEventListener("mouseleave", clearHover);
}

function renderAllAnalyticsCharts() {
    const a = _cachedAdminAnalytics;
    if (!a) return;
    renderAnalyticsLineChart({
        chartKey: "views",
        cardId: "profile-views-chart-card",
        title: "Profile Views",
        readoutLabel: "Views",
        headlineValue: a.total_profile_views ?? 0,
        headlineClass: "text-indigo-400",
        subTextFn: (total, rk) => `+${total} in ${rk}`,
        lineColor: "#10b981",
        dotClass: "bg-emerald-500",
        gradId: "pvAreaGrad",
        dailyList: a.profile_views_daily || [],
        valField: "views"
    });
    renderAnalyticsLineChart({
        chartKey: "active",
        cardId: "active-users-chart-card",
        title: "Active Users",
        readoutLabel: "Active",
        headlineValue: a.dau ?? 0,
        headlineClass: "text-blue-400",
        subTextFn: (_total, rk, peak) => `Peak ${peak}/day in ${rk}`,
        lineColor: "#3b82f6",
        dotClass: "bg-blue-500",
        gradId: "auAreaGrad",
        dailyList: a.active_users_daily || [],
        valField: "value"
    });
    renderAnalyticsLineChart({
        chartKey: "newUsers",
        cardId: "new-users-chart-card",
        title: "New Users",
        readoutLabel: "New",
        headlineValue: a.total_users ?? 0,
        headlineClass: "text-violet-400",
        subTextFn: (total, rk) => `+${total} in ${rk}`,
        lineColor: "#8b5cf6",
        dotClass: "bg-violet-500",
        gradId: "nuAreaGrad",
        dailyList: a.new_users_daily || [],
        valField: "value"
    });
}

function renderProfileViewsChart() {
    renderAllAnalyticsCharts();
}

function formatUtcToIst(utcStr) {
    if (!utcStr) return "—";
    const s = String(utcStr).trim().replace(" ", "T");
    const dt = new Date(s.endsWith("Z") ? s : `${s}Z`);
    if (isNaN(dt.getTime())) return String(utcStr).slice(0, 16);
    const ist = new Date(dt.getTime() + 5.5 * 60 * 60 * 1000);
    const dd = String(ist.getUTCDate()).padStart(2, "0");
    const mm = String(ist.getUTCMonth() + 1).padStart(2, "0");
    const yy = String(ist.getUTCFullYear()).slice(-2);
    const hh = String(ist.getUTCHours()).padStart(2, "0");
    const mi = String(ist.getUTCMinutes()).padStart(2, "0");
    return `${dd}-${mm}-${yy} ${hh}:${mi}`;
}

function formatDateDmy(dateStr) {
    if (!dateStr) return "—";
    const raw = String(dateStr).slice(0, 10);
    const parts = raw.split("-");
    if (parts.length !== 3) return raw;
    return `${parts[2]}-${parts[1]}-${parts[0].slice(-2)}`;
}

function renderTopProfilesRows(query = "") {
    const tbody = document.getElementById("top-profiles-tbody");
    const a = _cachedAdminAnalytics;
    if (!tbody || !a) return;
    const q = (query || "").trim().toLowerCase();
    const list = (a.top_profiles || []).filter(u => {
        if (!q) return true;
        return (u.username || "").toLowerCase().includes(q) || (u.display_name || "").toLowerCase().includes(q);
    }).slice(0, 5);
    tbody.innerHTML = list.map(u => {
        const uname = String(u.username || "");
        const safeHref = `/u/${encodeURIComponent(uname)}`;
        const safeAttr = escapeHtmlSafe(uname).replace(/'/g, "\\'");
        return `
        <tr class="border-t border-slate-800/80">
            <td class="py-2 pr-3 font-medium text-white truncate">${escapeHtmlSafe(u.display_name || uname)}</td>
            <td class="py-2 pr-3 text-slate-400 truncate"><a href="${safeHref}" onclick="if (!event.metaKey && !event.ctrlKey && !event.shiftKey) { event.preventDefault(); switchView('profile', '${safeAttr}', true); }" class="hover:text-blue-400 hover:underline transition-colors">@${escapeHtmlSafe(uname)}</a></td>
            <td class="py-2 text-right font-bold text-blue-400">${u.profile_views || 0}</td>
        </tr>
    `;
    }).join("") || `<tr><td colspan="3" class="py-3 text-center text-slate-500">No matching profiles</td></tr>`;
}

function renderRecentUsersRows(query = "") {
    const tbody = document.getElementById("recent-users-tbody");
    const a = _cachedAdminAnalytics;
    if (!tbody || !a) return;
    const q = (query || "").trim().toLowerCase();
    const list = (a.recent_users || []).filter(u => {
        if (!q) return true;
        return (u.username || "").toLowerCase().includes(q) || (u.display_name || "").toLowerCase().includes(q);
    }).slice(0, 5);
    tbody.innerHTML = list.map(u => {
        const uname = String(u.username || "");
        const safeHref = `/u/${encodeURIComponent(uname)}`;
        const safeAttr = escapeHtmlSafe(uname).replace(/'/g, "\\'");
        return `
        <tr class="border-t border-slate-800/80">
            <td class="py-2 pr-2 font-medium text-white truncate">${escapeHtmlSafe(u.display_name || uname)}</td>
            <td class="py-2 pr-2 text-slate-400 truncate"><a href="${safeHref}" onclick="if (!event.metaKey && !event.ctrlKey && !event.shiftKey) { event.preventDefault(); switchView('profile', '${safeAttr}', true); }" class="hover:text-blue-400 hover:underline transition-colors">@${escapeHtmlSafe(uname)}</a></td>
            <td class="py-2 pr-2 text-slate-400 whitespace-nowrap">${escapeHtmlSafe(formatUtcToIst(u.last_seen_at))}</td>
            <td class="py-2 text-right text-slate-400 whitespace-nowrap">${escapeHtmlSafe(formatDateDmy(u.created_at))}</td>
        </tr>
    `;
    }).join("") || `<tr><td colspan="4" class="py-3 text-center text-slate-500">No matching users</td></tr>`;
}

function filterTopProfiles(q) {
    renderTopProfilesRows(q);
}

function filterRecentUsers(q) {
    renderRecentUsersRows(q);
}

const ANALYTICS_CARD_ORDER_KEY = "goalplanner_analytics_card_order";
let draggedAnalyticsCardId = null;

function applySavedAnalyticsCardOrder() {
    const grid = document.getElementById("analytics-charts-grid");
    if (!grid) return;
    try {
        const saved = JSON.parse(localStorage.getItem(ANALYTICS_CARD_ORDER_KEY) || "[]");
        if (!Array.isArray(saved) || saved.length === 0) return;
        const cardsById = {};
        Array.from(grid.children).forEach(card => {
            const cid = card.dataset.cardId;
            if (cid) cardsById[cid] = card;
        });
        saved.forEach(cid => {
            if (cardsById[cid]) {
                grid.appendChild(cardsById[cid]);
                delete cardsById[cid];
            }
        });
        Object.values(cardsById).forEach(card => grid.appendChild(card));
    } catch (e) {}
}

function saveAnalyticsCardOrder() {
    const grid = document.getElementById("analytics-charts-grid");
    if (!grid) return;
    const order = Array.from(grid.children).map(el => el.dataset.cardId).filter(Boolean);
    try {
        localStorage.setItem(ANALYTICS_CARD_ORDER_KEY, JSON.stringify(order));
    } catch (e) {}
}

function onAnalyticsCardDragStart(event) {
    const card = event.currentTarget;
    draggedAnalyticsCardId = card.dataset.cardId;
    setTimeout(() => card.classList.add("dragging"), 0);
    if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", draggedAnalyticsCardId || "");
        const rect = card.getBoundingClientRect();
        event.dataTransfer.setDragImage(card, rect.width / 2, rect.height / 2);
    }
}

function onAnalyticsCardDragOver(event) {
    event.preventDefault();
    const targetCard = event.currentTarget;
    const grid = document.getElementById("analytics-charts-grid");
    if (!grid || !draggedAnalyticsCardId || targetCard.dataset.cardId === draggedAnalyticsCardId) return;
    const draggedCard = grid.querySelector(`[data-card-id="${draggedAnalyticsCardId}"]`);
    if (!draggedCard) return;
    const children = Array.from(grid.children);
    const draggedIdx = children.indexOf(draggedCard);
    const targetIdx = children.indexOf(targetCard);
    if (draggedIdx < targetIdx) {
        grid.insertBefore(draggedCard, targetCard.nextSibling);
    } else {
        grid.insertBefore(draggedCard, targetCard);
    }
}

function onAnalyticsCardDragLeave(event) {
    event.currentTarget.classList.remove("drag-over");
}

function onAnalyticsCardDrop(event) {
    event.preventDefault();
    event.currentTarget.classList.remove("drag-over");
    saveAnalyticsCardOrder();
}

function onAnalyticsCardDragEnd(event) {
    event.currentTarget.classList.remove("dragging");
    document.querySelectorAll("#analytics-charts-grid .analytics-chart-card.drag-over").forEach(el => {
        el.classList.remove("drag-over");
    });
    saveAnalyticsCardOrder();
    draggedAnalyticsCardId = null;
}

function renderAdminAnalytics() {
    const body = document.getElementById("admin-analytics-body");
    const a = _cachedAdminAnalytics;
    if (!body || !a) return;

    const newByRange = a.new_users_by_range || {};
    const activeByRange = a.active_users_by_range || {};
    const periods = [
        { key: "1d", label: "1d", newVal: newByRange["1d"] ?? 0, activeVal: activeByRange["1d"] ?? a.dau ?? 0 },
        { key: "7d", label: "1w", newVal: newByRange["7d"] ?? a.new_users_7d ?? 0, activeVal: activeByRange["7d"] ?? a.wau ?? 0 },
        { key: "1m", label: "1m", newVal: newByRange["1m"] ?? 0, activeVal: activeByRange["1m"] ?? a.mau ?? 0 },
        { key: "3m", label: "3m", newVal: newByRange["3m"] ?? 0, activeVal: activeByRange["3m"] ?? 0 },
        { key: "6m", label: "6m", newVal: newByRange["6m"] ?? 0, activeVal: activeByRange["6m"] ?? 0 },
        { key: "1y", label: "1y", newVal: newByRange["1y"] ?? 0, activeVal: activeByRange["1y"] ?? 0 },
        { key: "all", label: "All Time", newVal: newByRange["all"] ?? a.total_users ?? 0, activeVal: activeByRange["all"] ?? a.total_users ?? 0 }
    ];

    const statCard = (label, val, sub = "", accent = "text-white") => `
        <div class="bg-slate-900 border border-slate-800 rounded-2xl p-4 shadow-lg">
            <div class="text-xs font-medium text-slate-400">${label}</div>
            <div class="text-2xl font-extrabold mt-1 ${accent}">${val}</div>
            ${sub ? `<div class="text-xs text-slate-500 mt-1">${sub}</div>` : ""}
        </div>
    `;
    const periodRows = periods.map(p => `
        <tr class="border-t border-slate-800/80">
            <td class="py-2 pr-3 font-medium text-white">${p.label}</td>
            <td class="py-2 pr-3 text-right font-bold text-emerald-400">${p.newVal}</td>
            <td class="py-2 text-right font-bold text-blue-400">${p.activeVal}</td>
        </tr>
    `).join("");

    const topRows = (a.top_profiles || []).map(u => `
        <tr class="border-t border-slate-800/80">
            <td class="py-2 pr-3 font-medium text-white">@${escapeHtmlSafe(u.username)}</td>
            <td class="py-2 pr-3 text-slate-400">${escapeHtmlSafe(u.display_name || "")}</td>
            <td class="py-2 text-right font-bold text-blue-400">${u.profile_views || 0}</td>
        </tr>
    `).join("") || `<tr><td colspan="3" class="py-3 text-center text-slate-500">No profiles yet</td></tr>`;

    const recentRows = (a.recent_users || []).map(u => `
        <tr class="border-t border-slate-800/80">
            <td class="py-2 pr-3 font-medium text-white">@${escapeHtmlSafe(u.username)}</td>
            <td class="py-2 pr-3 text-slate-400">${escapeHtmlSafe((u.last_seen_at || "—").slice(0, 16))}</td>
            <td class="py-2 text-right text-slate-400">${escapeHtmlSafe((u.created_at || "—").slice(0, 10))}</td>
        </tr>
    `).join("") || `<tr><td colspan="3" class="py-3 text-center text-slate-500">No users yet</td></tr>`;

    const onlinePill = document.getElementById("analytics-online-pill");
    const onlineVisEl = document.getElementById("analytics-online-visitors");
    const onlineUsrEl = document.getElementById("analytics-online-users");
    if (onlineVisEl) onlineVisEl.textContent = String(a.online_visitors ?? 0);
    if (onlineUsrEl) onlineUsrEl.textContent = `${a.online_users ?? 0} signed in`;
    if (onlinePill) onlinePill.classList.remove("hidden");

    body.innerHTML = `
        <div id="analytics-charts-grid" class="grid grid-cols-1 lg:grid-cols-3 gap-2.5 items-start">
            <div id="profile-views-chart-card" data-card-id="profile-views" draggable="true" ondragstart="onAnalyticsCardDragStart(event)" ondragover="onAnalyticsCardDragOver(event)" ondragleave="onAnalyticsCardDragLeave(event)" ondrop="onAnalyticsCardDrop(event)" ondragend="onAnalyticsCardDragEnd(event)" class="analytics-chart-card bg-slate-900 border border-slate-800 rounded-2xl p-4 shadow-lg flex flex-col cursor-grab active:cursor-grabbing"></div>
            <div id="active-users-chart-card" data-card-id="active-users" draggable="true" ondragstart="onAnalyticsCardDragStart(event)" ondragover="onAnalyticsCardDragOver(event)" ondragleave="onAnalyticsCardDragLeave(event)" ondrop="onAnalyticsCardDrop(event)" ondragend="onAnalyticsCardDragEnd(event)" class="analytics-chart-card bg-slate-900 border border-slate-800 rounded-2xl p-4 shadow-lg flex flex-col cursor-grab active:cursor-grabbing"></div>
            <div id="new-users-chart-card" data-card-id="new-users" draggable="true" ondragstart="onAnalyticsCardDragStart(event)" ondragover="onAnalyticsCardDragOver(event)" ondragleave="onAnalyticsCardDragLeave(event)" ondrop="onAnalyticsCardDrop(event)" ondragend="onAnalyticsCardDragEnd(event)" class="analytics-chart-card bg-slate-900 border border-slate-800 rounded-2xl p-4 shadow-lg flex flex-col cursor-grab active:cursor-grabbing"></div>
        </div>
        <div class="grid grid-cols-1 lg:grid-cols-2 gap-2.5 items-start">
            <div class="bg-slate-900 border border-slate-800 rounded-2xl p-4 shadow-lg space-y-2.5">
                <div class="flex flex-wrap items-center justify-between gap-2">
                    <h4 class="text-xs font-bold text-slate-300">Top Viewed Profiles</h4>
                    <div class="relative w-44 sm:w-52">
                        <i data-lucide="search" class="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"></i>
                        <input id="top-profiles-search" type="text" oninput="filterTopProfiles(this.value)" placeholder="Search user" class="w-full h-8 bg-slate-950 border border-slate-800 rounded-xl pl-8 pr-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500">
                    </div>
                </div>
                <table class="w-full table-fixed text-xs">
                    <thead><tr class="text-[11px] text-slate-500 text-left"><th class="pb-1.5 w-[42%]">Name</th><th class="pb-1.5 w-[42%]">Username</th><th class="pb-1.5 w-[16%] text-right">Views</th></tr></thead>
                    <tbody id="top-profiles-tbody"></tbody>
                </table>
            </div>
            <div class="bg-slate-900 border border-slate-800 rounded-2xl p-4 shadow-lg space-y-2.5">
                <div class="flex flex-wrap items-center justify-between gap-2">
                    <h4 class="text-xs font-bold text-slate-300">Recently Active Users</h4>
                    <div class="relative w-44 sm:w-52">
                        <i data-lucide="search" class="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"></i>
                        <input id="recent-users-search" type="text" oninput="filterRecentUsers(this.value)" placeholder="Search user" class="w-full h-8 bg-slate-950 border border-slate-800 rounded-xl pl-8 pr-2.5 text-xs text-white placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-blue-500">
                    </div>
                </div>
                <table class="w-full table-fixed text-xs">
                    <thead><tr class="text-[11px] text-slate-500 text-left"><th class="pb-1.5 w-[26%]">Name</th><th class="pb-1.5 w-[26%]">Username</th><th class="pb-1.5 w-[28%]">Last Seen (IST)</th><th class="pb-1.5 w-[20%] text-right">Joined</th></tr></thead>
                    <tbody id="recent-users-tbody"></tbody>
                </table>
            </div>
        </div>
    `;
    renderTopProfilesRows("");
    renderRecentUsersRows("");
    applySavedAnalyticsCardOrder();
    if (window.lucide) lucide.createIcons();
    renderProfileViewsChart();
}

async function loadAdminAnalytics() {
    const body = document.getElementById("admin-analytics-body");
    if (!body) return;
    body.innerHTML = `<div class="py-10 text-center text-xs text-slate-400">Loading analytics...</div>`;
    try {
        const res = await fetch("/api/admin/analytics");
        const json = await res.json();
        if (!res.ok || !json.success) {
            body.innerHTML = `<div class="py-8 text-center text-xs text-red-400">${escapeHtmlSafe(json.error || "Access denied")}</div>`;
            return;
        }
        _cachedAdminAnalytics = json.analytics;
        renderAdminAnalytics();
    } catch (err) {
        body.innerHTML = `<div class="py-8 text-center text-xs text-red-400">Failed to load analytics</div>`;
    }
}

window.loadAdminAnalytics = loadAdminAnalytics;
window.renderAdminAnalytics = renderAdminAnalytics;
window.setAnalyticsViewsRange = setAnalyticsViewsRange;
window.setAnalyticsChartRange = setAnalyticsChartRange;
window.filterTopProfiles = filterTopProfiles;
window.filterRecentUsers = filterRecentUsers;
window.onAnalyticsCardDragStart = onAnalyticsCardDragStart;
window.onAnalyticsCardDragOver = onAnalyticsCardDragOver;
window.onAnalyticsCardDragLeave = onAnalyticsCardDragLeave;
window.onAnalyticsCardDrop = onAnalyticsCardDrop;
window.onAnalyticsCardDragEnd = onAnalyticsCardDragEnd;
window.showForgotPasswordForm = showForgotPasswordForm;
window.showResetPasswordForm = showResetPasswordForm;
window.handleForgotPassword = handleForgotPassword;
window.handleResetPassword = handleResetPassword;
window.handleSaveAccountEmail = handleSaveAccountEmail;


// Disable browser history autofill popups on all non-auth modal inputs
document.addEventListener("DOMContentLoaded", () => {
    document.querySelectorAll('div.fixed.inset-0.z-50:not(#auth-modal) input[type="text"], div.fixed.inset-0.z-50:not(#auth-modal) textarea').forEach(el => {
        if (!el.getAttribute("autocomplete")) el.setAttribute("autocomplete", "off");
    });
});
