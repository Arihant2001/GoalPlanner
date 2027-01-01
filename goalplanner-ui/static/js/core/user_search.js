// ----------------- Reusable UserSearch Component ----------------- //
// Single shared autocomplete/recommender class used across GoalPlanner:
// header profile search, New Collaboration modal, Invite modal, etc.

class UserSearch {
    constructor(options = {}) {
        this.endpoint = options.endpoint || "/api/users/search";
        this.limit = options.limit || 8;
        this.debounceMs = options.debounceMs ?? 150;
        this.timer = null;
        this.requestSeq = 0;
    }

    static escapeHtml(str) {
        return String(str ?? "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    async fetch(query) {
        const cleanQ = (query || "").trim().replace(/^@+/, "");
        const url = `${this.endpoint}?q=${encodeURIComponent(cleanQ)}&limit=${encodeURIComponent(this.limit)}`;
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) return [];
        const json = await res.json();
        return (json && json.users) ? json.users : [];
    }

    renderInto(container, users, { onSelect, actionLabel = "", emptyText = "No matching users found" } = {}) {
        if (!container) return;
        if (!users || !users.length) {
            container.innerHTML = `<div class="px-3.5 py-2.5 text-xs text-slate-500 text-center">${UserSearch.escapeHtml(emptyText)}</div>`;
            container.classList.remove("hidden");
            return;
        }

        container.innerHTML = "";
        let target = container;
        if (container.classList.contains("gp-dropdown-shell")) {
            const scroller = document.createElement("div");
            scroller.className = "custom-select-scroll custom-scrollbar";
            scroller.style.maxHeight = "11rem";
            container.appendChild(scroller);
            target = scroller;
        }
        users.forEach(u => {
            const uname = u.username || "";
            const dname = u.display_name || uname;
            const initial = (dname.trim()[0] || uname.trim()[0] || "?").toUpperCase();

            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "w-full px-3 py-2 text-left hover:bg-slate-800/80 flex items-center justify-between gap-2.5 transition-colors cursor-pointer";
            btn.innerHTML = `
                <div class="flex items-center gap-2.5 min-w-0">
                    <span class="w-7 h-7 rounded-lg bg-blue-500/15 border border-blue-500/25 text-blue-400 text-xs font-bold flex items-center justify-center flex-shrink-0">${UserSearch.escapeHtml(initial)}</span>
                    <div class="min-w-0">
                        <div class="text-xs font-semibold text-white truncate">${UserSearch.escapeHtml(dname)}</div>
                        <div class="text-[11px] text-slate-400 truncate">@${UserSearch.escapeHtml(uname)}</div>
                    </div>
                </div>
                ${actionLabel ? `<span class="text-[10px] font-semibold text-blue-400 flex-shrink-0">${UserSearch.escapeHtml(actionLabel)}</span>` : ""}
            `;
            btn.addEventListener("mousedown", (e) => {
                e.preventDefault();
                if (typeof onSelect === "function") onSelect(u);
            });
            target.appendChild(btn);
        });
        container.classList.remove("hidden");
    }

    searchAndRender({ query, container, excludeSet = null, onSelect, actionLabel = "", emptyText = "No matching users found", hideWhenEmptyQuery = true }) {
        clearTimeout(this.timer);
        if (!container) return;

        const cleanQ = (query || "").trim().replace(/^@+/, "");
        if (hideWhenEmptyQuery && !cleanQ) {
            container.classList.add("hidden");
            container.innerHTML = "";
            return;
        }

        const seq = ++this.requestSeq;
        this.timer = setTimeout(async () => {
            try {
                const rawUsers = await this.fetch(cleanQ);
                if (seq !== this.requestSeq) return; // Discard stale responses
                const users = excludeSet
                    ? rawUsers.filter(u => !excludeSet.has((u.username || "").toLowerCase()))
                    : rawUsers;
                this.renderInto(container, users, { onSelect, actionLabel, emptyText });
            } catch (e) {
                if (seq !== this.requestSeq) return;
                container.classList.add("hidden");
            }
        }, this.debounceMs);
    }
}

window.UserSearch = UserSearch;
