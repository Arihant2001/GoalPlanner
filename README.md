# GoalPlanner - Daily Goal Matrix, Checklist & Habit Heatmap

A full-stack, multi-user productivity and habit-tracking web app built with **Flask, SQLite, Tailwind CSS, and Vanilla JavaScript**. GoalPlanner brings together daily/monthly habit grids, a fast 3-level nested checklist, and GitHub-style activity heatmaps with shareable `/<username>` public profiles.

---

## Key Engineering Highlights

- **Removed UI lag from checklist actions**, making every click and keystroke feel instant while saving in the background, by updating the screen immediately with temporary IDs and automatically rolling back if a server request fails.
- **Connected Checklist tasks directly to Daily Habit Grids**, keeping daily goals and parent habits automatically up to date, by letting users link 3-level checklist items (`parent → child → sub-child`) to Daily Grid tasks so completing them with a date ticks (or unticks) the Grid automatically.
- **Protected every user's data from unauthorized access**, verified across **15+ automated multi-user & regression test scenarios**, by tying every database query to the logged-in user's `user_id` session, using parameterized SQL queries, `scrypt` password hashing, and secure session cookies.
- **Improved keyboard and mobile usability**, cutting down multi-task cleanup to a single server call, by adding notepad-style keyboard shortcuts (`Enter` to split text, `Tab`/`Shift+Tab` to nest, `Ctrl/Cmd+Enter` to complete) and a one-tap bulk-delete mode.

---

## Core Features

### 1. Daily & Monthly Goal Matrices
- **Daily Grid & Monthly Grid:** Track habits across days of the month or across all 12 months of the year, with automatic `Goal` and `Full Day` tracking rules.
- **Subtasks & Automatic Parent Ticking:** Checking a subtask automatically checks its parent task and counts toward your monthly Goal target.
- **Active Date Ranges & Archiving:** Set start/end months for any habit, archive habits for specific periods, or restore deleted items anytime.
- **Duplicate Prevention:** Automatically blocks duplicate task names in the same category and duplicate subtask names under the same parent (ignoring uppercase/lowercase differences).

### 2. Zero-Lag 3-Level Checklist
- **3-Level Nesting:** Organize tasks into `Parent → Child → Sub-child` levels using `Tab` and `Shift+Tab`.
- **Keyboard-First Editing:** Split a task at your cursor with `Enter`, move between lines with `↑`/`↓`, mark done with `Ctrl/Cmd+Enter`, edit dates with `Ctrl/Cmd+D`, move months with `Ctrl/Cmd+M`, and view all shortcuts with `?`.
- **Daily Grid Linking:** Link checklist items (or their subtasks) to Daily Grid tasks—checking off an item and picking a completion date automatically ticks the Grid (while blocking future completion dates and keeping Grid ticks intact if you unlink later).
- **On-Demand Sorting & Bulk Delete:** Keep task order steady when checking items off, or click **Sort** anytime (`Due dates first → Undated tasks in the middle → Completed tasks by date`) and delete multiple tasks at once.

### 3. Analytics, Streaks & Public `/<username>` Profiles
- **Activity Heatmap:** View rolling 1-year and yearly heatmaps with day-by-day details, Goal/Category filters, and drag-and-drop stat cards that save your preferred order.
- **Live Streak Badges:** Header and profile streak counters that update as you hit your daily goals.
- **Public Profiles & User Search:** Search for other users and open `/<username>` profiles to view their streaks and heatmap without exposing private task names.
- **Account Backup & Restore:** Export and import your own account data as JSON.

---

## Architecture

```text
GoalPlanner/
├── app.py                          # App entry point
├── tests.py                        # Multi-user & regression test runner
├── goalplanner-service/            # Backend (Flask + SQLite)
│   ├── server.py                   # Flask app & route setup
│   ├── db/database.py              # Parameterized SQLite queries & app logic
│   ├── routes/                     # Modular API routes (auth, grid, checklist, profile)
│   └── tests/test_app.py           # Automated multi-user & regression tests
└── goalplanner-ui/                 # Frontend (Tailwind CSS + Vanilla JS)
    ├── templates/                  # HTML templates & partials
    └── static/
        ├── css/                    # Shared component & dark/light theme styles
        └── js/                     # Modular core, grid, checklist, and profile scripts
```

---

## Local Setup & Testing

```bash
# 1. Install dependencies
pip install flask werkzeug

# 2. Run the application
python app.py

# 3. Run the automated multi-user & regression test suite
python tests.py
```
