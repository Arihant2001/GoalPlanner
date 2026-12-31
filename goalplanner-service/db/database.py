import sqlite3
import os
import re
import calendar
import hashlib
import secrets
from datetime import datetime, date, timedelta

USERNAME_REGEX = re.compile(r"^[A-Za-z0-9._][A-Za-z0-9._-]{2,49}$")
EMAIL_REGEX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
RESERVED_USERNAMES = {"api", "static", "favicon.ico", "manifest.json", "robots.txt", "sitemap.xml", "privacy", "tour", "grid", "checklist", "analytics", "u"}


def validate_email(email: str) -> str:
    clean = (email or "").strip().lower()
    if not clean:
        return ""
    if len(clean) > 120 or not EMAIL_REGEX.match(clean):
        raise ValueError("Please enter a valid email address.")
    return clean

def validate_username(username: str) -> str:
    clean = (username or "").strip()
    if len(clean) < 3:
        raise ValueError("Username must be at least 3 characters long.")
    if len(clean) > 50:
        raise ValueError("Username must be 50 characters or fewer.")
    if not USERNAME_REGEX.match(clean):
        raise ValueError("Username can only contain letters, numbers, periods (.), hyphens (-), and underscores (_), and may not start with a hyphen.")
    if clean.lower() in RESERVED_USERNAMES:
        raise ValueError("This username is reserved. Please choose another.")
    return clean

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DB_DIR = os.path.join(ROOT_DIR, "data")
DB_PATH = os.path.join(DB_DIR, "goalplanner.db")

# Default preset categories
DEFAULT_CATEGORIES = [
    {"name": "Mind", "color": "#eab308"},
    {"name": "Power", "color": "#a855f7"},
    {"name": "Reality", "color": "#ef4444"},
    {"name": "Soul", "color": "#f97316"},
    {"name": "Space", "color": "#3b82f6"},
    {"name": "Time", "color": "#22c55e"}
]

def get_connection():
    os.makedirs(DB_DIR, exist_ok=True)
    conn = sqlite3.connect(DB_PATH, timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn

def init_db():
    conn = get_connection()
    cursor = conn.cursor()
    
    # 1. Users table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL COLLATE NOCASE,
        display_name TEXT DEFAULT NULL,
        password_hash TEXT NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
    """)

    cursor.execute("PRAGMA table_info(users)")
    user_cols = [col["name"] for col in cursor.fetchall()]
    if "display_name" not in user_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN display_name TEXT DEFAULT NULL")
    if "is_admin" not in user_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0")
    if "profile_views" not in user_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN profile_views INTEGER NOT NULL DEFAULT 0")
    if "last_seen_at" not in user_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN last_seen_at TEXT DEFAULT NULL")
    if "nationality" not in user_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN nationality TEXT DEFAULT ''")
    if "timezone" not in user_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN timezone TEXT DEFAULT ''")
    if "show_joined" not in user_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN show_joined INTEGER NOT NULL DEFAULT 1")
    if "show_views" not in user_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN show_views INTEGER NOT NULL DEFAULT 1")
    if "show_watching" not in user_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN show_watching INTEGER NOT NULL DEFAULT 1")
    if "show_nationality" not in user_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN show_nationality INTEGER NOT NULL DEFAULT 1")
    if "email" not in user_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN email TEXT DEFAULT NULL")
    if "google_sub" not in user_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN google_sub TEXT DEFAULT NULL")
    if "has_password" not in user_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN has_password INTEGER NOT NULL DEFAULT 1")

    cursor.execute("""
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique
    ON users(LOWER(email))
    WHERE email IS NOT NULL AND email != ''
    """)
    cursor.execute("""
    CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub_unique
    ON users(google_sub)
    WHERE google_sub IS NOT NULL AND google_sub != ''
    """)

    cursor.execute("""
    CREATE TABLE IF NOT EXISTS password_reset_tokens (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at TEXT NOT NULL,
        used INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    )
    """)

    cursor.execute("""
    CREATE TABLE IF NOT EXISTS active_visitors (
        visitor_key TEXT PRIMARY KEY,
        user_id INTEGER DEFAULT NULL,
        watching_user_id INTEGER DEFAULT NULL,
        last_seen_at TEXT NOT NULL
    )
    """)
    cursor.execute("PRAGMA table_info(active_visitors)")
    av_cols = [col["name"] for col in cursor.fetchall()]
    if "watching_user_id" not in av_cols:
        cursor.execute("ALTER TABLE active_visitors ADD COLUMN watching_user_id INTEGER DEFAULT NULL")
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS profile_view_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        profile_user_id INTEGER NOT NULL,
        viewer_key TEXT NOT NULL,
        viewed_at TEXT NOT NULL,
        FOREIGN KEY (profile_user_id) REFERENCES users (id) ON DELETE CASCADE
    )
    """)
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_pve_profile_time ON profile_view_events(profile_user_id, viewed_at)")

    # Migrate legacy users: preserve original name in display_name and ensure valid URL-safe username
    cursor.execute("SELECT id, username, display_name FROM users")
    for urow in cursor.fetchall():
        uid = urow["id"]
        cur_uname = urow["username"] or ""
        cur_dname = urow["display_name"]
        if cur_dname is None or str(cur_dname).strip() == "":
            cursor.execute("UPDATE users SET display_name = ? WHERE id = ?", (cur_uname, uid))
        if not USERNAME_REGEX.match(cur_uname) or cur_uname.lower() in RESERVED_USERNAMES:
            base = re.sub(r"[^A-Za-z0-9._]", "", cur_uname.strip().replace(" ", ".")).lower()
            base = re.sub(r"\.{2,}", ".", base).strip(".")
            if len(base) < 3 or base in RESERVED_USERNAMES:
                base = f"user_{uid}"
            candidate = base[:50]
            suffix = 2
            while True:
                cursor.execute("SELECT id FROM users WHERE LOWER(username) = LOWER(?) AND id != ?", (candidate, uid))
                if not cursor.fetchone():
                    break
                candidate = f"{base[:45]}_{suffix}"
                suffix += 1
            cursor.execute("UPDATE users SET username = ? WHERE id = ?", (candidate, uid))
    
    # 2. Categories table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER DEFAULT NULL,
        name TEXT NOT NULL,
        color TEXT NOT NULL,
        sort_order INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
    """)
    
    # 3. Tasks table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER DEFAULT NULL,
        title TEXT NOT NULL,
        category TEXT DEFAULT 'Mind',
        color TEXT DEFAULT '#eab308',
        icon TEXT DEFAULT 'check-circle',
        target_frequency TEXT DEFAULT 'daily',
        sort_order INTEGER DEFAULT 0,
        is_archived INTEGER DEFAULT 0,
        parent_id INTEGER DEFAULT NULL,
        scope TEXT NOT NULL DEFAULT 'monthly',
        start_month TEXT DEFAULT NULL,
        end_month TEXT DEFAULT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (parent_id) REFERENCES tasks(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
    """)
    
    # 4. Completions table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS completions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER DEFAULT NULL,
        task_id INTEGER NOT NULL,
        date TEXT NOT NULL,
        completed INTEGER NOT NULL DEFAULT 1,
        notes TEXT DEFAULT '',
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        UNIQUE(task_id, date)
    )
    """)
    
    # 5. Settings table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS settings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER DEFAULT NULL,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
    """)
    
    # 6. Daily summaries table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS daily_summaries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER DEFAULT NULL,
        date TEXT NOT NULL,
        daily_goal_achieved INTEGER DEFAULT 0,
        focus_note TEXT DEFAULT '',
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
    """)
    
    # Migrations: Ensure user_id exists on all tables
    for tbl in ("categories", "tasks", "completions", "settings", "daily_summaries"):
        cursor.execute(f"PRAGMA table_info({tbl})")
        cols = [r["name"] for r in cursor.fetchall()]
        if "user_id" not in cols:
            cursor.execute(f"ALTER TABLE {tbl} ADD COLUMN user_id INTEGER DEFAULT NULL REFERENCES users(id) ON DELETE CASCADE")
            
    cursor.execute("PRAGMA table_info(tasks)")
    t_cols = [r["name"] for r in cursor.fetchall()]
    if "parent_id" not in t_cols:
        cursor.execute("ALTER TABLE tasks ADD COLUMN parent_id INTEGER DEFAULT NULL REFERENCES tasks(id) ON DELETE CASCADE")
    if "scope" not in t_cols:
        cursor.execute("ALTER TABLE tasks ADD COLUMN scope TEXT NOT NULL DEFAULT 'monthly'")
    if "start_month" not in t_cols:
        cursor.execute("ALTER TABLE tasks ADD COLUMN start_month TEXT DEFAULT NULL")
    if "end_month" not in t_cols:
        cursor.execute("ALTER TABLE tasks ADD COLUMN end_month TEXT DEFAULT NULL")
    if "description" not in t_cols:
        cursor.execute("ALTER TABLE tasks ADD COLUMN description TEXT DEFAULT ''")

    # 7. Task Archives table (period-based archiving)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS task_archives (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        task_id INTEGER NOT NULL,
        start_month TEXT DEFAULT NULL,
        end_month TEXT DEFAULT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    )
    """)

    # Multi-tenant constraint migration: ensure categories has UNIQUE(user_id, name)
    cursor.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='categories'")
    cat_sql = cursor.fetchone()["sql"]
    if "UNIQUE(user_id, name)" not in cat_sql and "UNIQUE (user_id, name)" not in cat_sql:
        cursor.execute("""
        CREATE TABLE categories_v2 (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER DEFAULT NULL,
            name TEXT NOT NULL,
            color TEXT NOT NULL,
            sort_order INTEGER DEFAULT 0,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
            UNIQUE(user_id, name)
        )
        """)
        cursor.execute("INSERT OR IGNORE INTO categories_v2 (id, user_id, name, color, sort_order, created_at) SELECT id, user_id, name, color, sort_order, created_at FROM categories")
        cursor.execute("DROP TABLE categories")
        cursor.execute("ALTER TABLE categories_v2 RENAME TO categories")

    # Multi-tenant constraint migration: ensure settings has UNIQUE(user_id, key)
    cursor.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='settings'")
    set_sql = cursor.fetchone()["sql"]
    if "UNIQUE(user_id, key)" not in set_sql and "UNIQUE (user_id, key)" not in set_sql:
        cursor.execute("""
        CREATE TABLE settings_v2 (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER DEFAULT NULL,
            key TEXT NOT NULL,
            value TEXT NOT NULL,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
            UNIQUE(user_id, key)
        )
        """)
        cursor.execute("INSERT OR IGNORE INTO settings_v2 (user_id, key, value, updated_at) SELECT user_id, key, value, updated_at FROM settings")
        cursor.execute("DROP TABLE settings")
        cursor.execute("ALTER TABLE settings_v2 RENAME TO settings")

    # Multi-tenant constraint migration: ensure daily_summaries has UNIQUE(user_id, date)
    cursor.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='daily_summaries'")
    ds_sql = cursor.fetchone()["sql"]
    if "UNIQUE(user_id, date)" not in ds_sql and "UNIQUE (user_id, date)" not in ds_sql:
        cursor.execute("""
        CREATE TABLE daily_summaries_v2 (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER DEFAULT NULL,
            date TEXT NOT NULL,
            daily_goal_achieved INTEGER DEFAULT 0,
            focus_note TEXT DEFAULT '',
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
            UNIQUE(user_id, date)
        )
        """)
        cursor.execute("INSERT OR IGNORE INTO daily_summaries_v2 (user_id, date, daily_goal_achieved, focus_note, updated_at) SELECT user_id, date, daily_goal_achieved, focus_note, updated_at FROM daily_summaries")
        cursor.execute("DROP TABLE daily_summaries")
        cursor.execute("ALTER TABLE daily_summaries_v2 RENAME TO daily_summaries")

    cursor.execute("""
    CREATE TABLE IF NOT EXISTS checklist_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        year INTEGER NOT NULL,
        month INTEGER NOT NULL,
        parent_id INTEGER DEFAULT NULL,
        title TEXT NOT NULL,
        is_completed INTEGER NOT NULL DEFAULT 0,
        completed_date TEXT DEFAULT NULL,
        deadline TEXT DEFAULT NULL,
        grid_task_id INTEGER DEFAULT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
        FOREIGN KEY (parent_id) REFERENCES checklist_items (id) ON DELETE CASCADE
    )
    """)

    cursor.execute("PRAGMA table_info(checklist_items)")
    checklist_cols = [col["name"] for col in cursor.fetchall()]
    if "deadline" not in checklist_cols:
        cursor.execute("ALTER TABLE checklist_items ADD COLUMN deadline TEXT DEFAULT NULL")
    if "grid_task_id" not in checklist_cols:
        cursor.execute("ALTER TABLE checklist_items ADD COLUMN grid_task_id INTEGER DEFAULT NULL")
        
    # Create indexes for fast sub-millisecond lookups
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_tasks_parent_id ON tasks(parent_id)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_tasks_user_id ON tasks(user_id)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_completions_user_date ON completions(user_id, date)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_completions_task_date ON completions(task_id, date)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_categories_user_id ON categories(user_id)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_settings_user_key ON settings(user_id, key)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_daily_summaries_user_date ON daily_summaries(user_id, date)")

    # Collaborations (shared grids with strict membership isolation)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS collaborations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        created_by INTEGER NOT NULL,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE CASCADE
    )
    """)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS collaboration_members (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        collaboration_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        role TEXT NOT NULL DEFAULT 'member',
        status TEXT NOT NULL DEFAULT 'pending',
        invited_by INTEGER DEFAULT NULL,
        joined_at TEXT DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(collaboration_id, user_id),
        FOREIGN KEY (collaboration_id) REFERENCES collaborations (id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    )
    """)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS collab_categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        collaboration_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        color TEXT DEFAULT '#64748b',
        sort_order INTEGER DEFAULT 0,
        UNIQUE(collaboration_id, name),
        FOREIGN KEY (collaboration_id) REFERENCES collaborations (id) ON DELETE CASCADE
    )
    """)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS collab_tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        collaboration_id INTEGER NOT NULL,
        parent_id INTEGER DEFAULT NULL,
        title TEXT NOT NULL,
        category TEXT DEFAULT NULL,
        color TEXT DEFAULT '#3b82f6',
        icon TEXT DEFAULT 'check',
        target_frequency TEXT DEFAULT 'daily',
        sort_order INTEGER DEFAULT 0,
        is_archived INTEGER DEFAULT 0,
        scope TEXT NOT NULL DEFAULT 'monthly',
        created_by INTEGER DEFAULT NULL,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (collaboration_id) REFERENCES collaborations (id) ON DELETE CASCADE,
        FOREIGN KEY (parent_id) REFERENCES collab_tasks (id) ON DELETE CASCADE
    )
    """)
    cursor.execute("PRAGMA table_info(collab_tasks)")
    collab_task_cols = {r[1] for r in cursor.fetchall()}
    if "scope" not in collab_task_cols:
        cursor.execute("ALTER TABLE collab_tasks ADD COLUMN scope TEXT NOT NULL DEFAULT 'monthly'")
    if "description" not in collab_task_cols:
        cursor.execute("ALTER TABLE collab_tasks ADD COLUMN description TEXT DEFAULT ''")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_collab_tasks_scope ON collab_tasks(collaboration_id, scope, is_archived)")
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS collab_completions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        collaboration_id INTEGER NOT NULL,
        task_id INTEGER NOT NULL,
        date TEXT NOT NULL,
        completed INTEGER DEFAULT 1,
        updated_by INTEGER DEFAULT NULL,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(collaboration_id, task_id, date),
        FOREIGN KEY (collaboration_id) REFERENCES collaborations (id) ON DELETE CASCADE,
        FOREIGN KEY (task_id) REFERENCES collab_tasks (id) ON DELETE CASCADE
    )
    """)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS collab_settings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        collaboration_id INTEGER NOT NULL,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        UNIQUE(collaboration_id, key),
        FOREIGN KEY (collaboration_id) REFERENCES collaborations (id) ON DELETE CASCADE
    )
    """)
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_collab_members_user ON collaboration_members(user_id, status)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_collab_tasks_cid ON collab_tasks(collaboration_id, is_archived)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_collab_comp_cid_date ON collab_completions(collaboration_id, date)")

    cursor.execute("""
    CREATE TABLE IF NOT EXISTS notifications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        type TEXT NOT NULL,
        message TEXT NOT NULL,
        is_read INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    )
    """)
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read, id DESC)")

    # Compact snapshot table preserving heatmap history after a user leaves or deletes a collaboration
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS collab_activity_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        collab_name TEXT NOT NULL,
        task_title TEXT NOT NULL,
        parent_title TEXT DEFAULT NULL,
        date TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'left',
        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
    )
    """)
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_collab_history_user_date ON collab_activity_history(user_id, date)")

    # Ensure Goal task icon is set to 'target'
    cursor.execute("UPDATE tasks SET icon = 'target' WHERE LOWER(TRIM(title)) = 'goal'")
    
    conn.commit()
    conn.close()

# ----------------- User Management & Authentication ----------------- #

def create_user(username, password_hash, display_name=None, email=None):
    username = validate_username(username)
    clean_display_name = (display_name or "").strip() or username
    if len(clean_display_name) > 60:
        raise ValueError("Name must be 60 characters or fewer.")
    clean_email = validate_email(email) if email else None
        
    conn = get_connection()
    cursor = conn.cursor()
    
    cursor.execute("SELECT id FROM users WHERE LOWER(username) = LOWER(?)", (username,))
    if cursor.fetchone():
        conn.close()
        raise ValueError(f"Username '{username}' is already taken. Please choose another.")

    if clean_email:
        cursor.execute("SELECT id FROM users WHERE LOWER(email) = LOWER(?)", (clean_email,))
        if cursor.fetchone():
            conn.close()
            raise ValueError("An account with this email already exists.")
        
    cursor.execute(
        "INSERT INTO users (username, display_name, password_hash, email) VALUES (?, ?, ?, ?)",
        (username, clean_display_name, password_hash, clean_email)
    )
    user_id = cursor.lastrowid
    conn.commit()
    
    # If this is the very first registered user, claim any legacy data from single-user mode
    cursor.execute("SELECT COUNT(*) AS cnt FROM users")
    if cursor.fetchone()["cnt"] == 1:
        cursor.execute("UPDATE tasks SET user_id = ? WHERE user_id IS NULL", (user_id,))
        cursor.execute("UPDATE completions SET user_id = ? WHERE user_id IS NULL", (user_id,))
        cursor.execute("UPDATE categories SET user_id = ? WHERE user_id IS NULL", (user_id,))
        cursor.execute("UPDATE settings SET user_id = ? WHERE user_id IS NULL", (user_id,))
        cursor.execute("UPDATE daily_summaries SET user_id = ? WHERE user_id IS NULL", (user_id,))
        conn.commit()
        
    # Ensure this user has their initial Goal & Full Day tasks, categories, and settings
    seed_user_defaults(user_id, conn=conn)
    
    cursor.execute("SELECT id, username, display_name, email, created_at FROM users WHERE id = ?", (user_id,))
    user = dict(cursor.fetchone())
    conn.close()
    return user


def get_user_by_email(email: str):
    clean = (email or "").strip().lower()
    if not clean:
        return None
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM users WHERE LOWER(email) = LOWER(?)", (clean,))
    row = cursor.fetchone()
    conn.close()
    return dict(row) if row else None


def update_user_email(user_id: int, email: str):
    clean_email = validate_email(email)
    conn = get_connection()
    cursor = conn.cursor()
    if clean_email:
        cursor.execute("SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND id != ?", (clean_email, user_id))
        if cursor.fetchone():
            conn.close()
            raise ValueError("This email is already linked to another account.")
    cursor.execute("UPDATE users SET email = ? WHERE id = ?", (clean_email or None, user_id))
    conn.commit()
    cursor.execute("SELECT id, username, display_name, email, created_at FROM users WHERE id = ?", (user_id,))
    user = dict(cursor.fetchone())
    conn.close()
    return user


def create_password_reset_token(user_id: int, ttl_minutes: int = 30) -> str:
    raw_token = secrets.token_urlsafe(32)
    token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
    now_dt = datetime.utcnow()
    now_iso = now_dt.strftime("%Y-%m-%d %H:%M:%S")
    exp_iso = (now_dt + timedelta(minutes=ttl_minutes)).strftime("%Y-%m-%d %H:%M:%S")

    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("UPDATE password_reset_tokens SET used = 1 WHERE user_id = ? AND used = 0", (user_id,))
    cursor.execute("""
        INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, used, created_at)
        VALUES (?, ?, ?, 0, ?)
    """, (user_id, token_hash, exp_iso, now_iso))
    conn.commit()
    conn.close()
    return raw_token


def verify_and_consume_password_reset_token(raw_token: str, new_password_hash: str):
    clean = (raw_token or "").strip()
    if not clean:
        return None
    token_hash = hashlib.sha256(clean.encode("utf-8")).hexdigest()
    now_iso = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")

    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
        SELECT id, user_id FROM password_reset_tokens
        WHERE token_hash = ? AND used = 0 AND expires_at >= ?
        LIMIT 1
    """, (token_hash, now_iso))
    row = cursor.fetchone()
    if not row:
        conn.close()
        return None

    cursor.execute("UPDATE users SET password_hash = ?, has_password = 1 WHERE id = ?", (new_password_hash, row["user_id"]))
    cursor.execute("UPDATE password_reset_tokens SET used = 1 WHERE id = ?", (row["id"],))
    conn.commit()
    conn.close()
    return row["user_id"]

def get_user_by_username(username):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM users WHERE LOWER(username) = LOWER(?)", (username.strip(),))
    row = cursor.fetchone()
    conn.close()
    return dict(row) if row else None

def get_user_by_id(user_id):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT id, username, display_name, email, nationality, has_password, created_at FROM users WHERE id = ?", (user_id,))
    row = cursor.fetchone()
    conn.close()
    return dict(row) if row else None

def search_users(query: str = "", limit: int = 5):
    clean_q = (query or "").strip()
    safe_limit = max(1, min(int(limit or 5), 20))
    conn = get_connection()
    cursor = conn.cursor()
    if not clean_q:
        cursor.execute("""
        SELECT username, COALESCE(NULLIF(TRIM(display_name), ''), username) AS display_name
        FROM users
        ORDER BY created_at DESC, id DESC
        LIMIT ?
        """, (safe_limit,))
    else:
        escaped = clean_q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        like_any = f"%{escaped}%"
        q_low = clean_q.lower()
        cursor.execute("""
        SELECT username, COALESCE(NULLIF(TRIM(display_name), ''), username) AS display_name
        FROM users
        WHERE LOWER(username) LIKE LOWER(?) ESCAPE '\\'
           OR LOWER(COALESCE(display_name, '')) LIKE LOWER(?) ESCAPE '\\'
        ORDER BY
            CASE
                WHEN INSTR(LOWER(COALESCE(NULLIF(TRIM(display_name), ''), username)), ?) > 0
                     AND INSTR(LOWER(username), ?) > 0
                THEN MIN(
                    INSTR(LOWER(COALESCE(NULLIF(TRIM(display_name), ''), username)), ?),
                    INSTR(LOWER(username), ?)
                )
                WHEN INSTR(LOWER(COALESCE(NULLIF(TRIM(display_name), ''), username)), ?) > 0
                THEN INSTR(LOWER(COALESCE(NULLIF(TRIM(display_name), ''), username)), ?)
                ELSE INSTR(LOWER(username), ?)
            END ASC,
            LOWER(COALESCE(NULLIF(TRIM(display_name), ''), username)) ASC,
            LOWER(username) ASC
        LIMIT ?
        """, (like_any, like_any, q_low, q_low, q_low, q_low, q_low, q_low, q_low, safe_limit))
    rows = [dict(r) for r in cursor.fetchall()]
    conn.close()
    return rows

def get_user_password_hash(user_id):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT password_hash FROM users WHERE id = ?", (user_id,))
    row = cursor.fetchone()
    conn.close()
    return row["password_hash"] if row else None

def update_user_password(user_id, password_hash):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("UPDATE users SET password_hash = ?, has_password = 1 WHERE id = ?", (password_hash, user_id))
    conn.commit()
    conn.close()
    return True


def get_or_create_admin_dummy_user() -> dict:
    """Get or create the dedicated dummy profile used by the app admin for testing."""
    import secrets
    from werkzeug.security import generate_password_hash

    dummy_username = "demo.tester"
    conn = get_connection()
    cursor = conn.cursor()
    row = cursor.execute(
        "SELECT id, username, display_name FROM users WHERE LOWER(username) = LOWER(?)",
        (dummy_username,),
    ).fetchone()
    if row:
        conn.close()
        return dict(row)

    unusable_hash = generate_password_hash(secrets.token_urlsafe(32))
    cursor.execute(
        """
        INSERT INTO users (username, display_name, password_hash, has_password)
        VALUES (?, 'Demo Tester', ?, 0)
        """,
        (dummy_username, unusable_hash),
    )
    uid = cursor.lastrowid
    conn.commit()
    conn.close()
    seed_user_defaults(uid)
    return {"id": uid, "username": dummy_username, "display_name": "Demo Tester"}


def delete_user_account(user_id: int) -> bool:
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("DELETE FROM password_reset_tokens WHERE user_id = ?", (user_id,))
    cursor.execute("DELETE FROM active_visitors WHERE user_id = ? OR watching_user_id = ?", (user_id, user_id))
    cursor.execute("DELETE FROM profile_view_events WHERE profile_user_id = ?", (user_id,))
    # Transfer ownership or remove empty collaborations before deleting user
    collab_rows = cursor.execute("SELECT collaboration_id FROM collaboration_members WHERE user_id = ?", (user_id,)).fetchall()
    cursor.execute("DELETE FROM collaboration_members WHERE user_id = ?", (user_id,))
    for cr in collab_rows:
        cid = cr["collaboration_id"]
        rem = cursor.execute("SELECT id, user_id FROM collaboration_members WHERE collaboration_id = ? ORDER BY id ASC LIMIT 1", (cid,)).fetchone()
        if not rem:
            cursor.execute("DELETE FROM collaborations WHERE id = ?", (cid,))
        else:
            cursor.execute("UPDATE collaborations SET created_by = ? WHERE id = ? AND created_by = ?", (rem["user_id"], cid, user_id))
            cursor.execute("UPDATE collaboration_members SET role = 'owner' WHERE id = ?", (rem["id"],))
    cursor.execute("DELETE FROM checklist_items WHERE user_id = ?", (user_id,))
    cursor.execute("DELETE FROM task_archives WHERE user_id = ?", (user_id,))
    cursor.execute("DELETE FROM completions WHERE user_id = ?", (user_id,))
    cursor.execute("DELETE FROM collab_activity_history WHERE user_id = ?", (user_id,))
    cursor.execute("DELETE FROM daily_summaries WHERE user_id = ?", (user_id,))
    cursor.execute("DELETE FROM tasks WHERE user_id = ?", (user_id,))
    cursor.execute("DELETE FROM categories WHERE user_id = ?", (user_id,))
    cursor.execute("DELETE FROM settings WHERE user_id = ?", (user_id,))
    cursor.execute("DELETE FROM users WHERE id = ?", (user_id,))
    deleted = cursor.rowcount > 0
    conn.commit()
    conn.close()
    return deleted


def get_user_by_google_sub(google_sub: str):
    clean = (google_sub or "").strip()
    if not clean:
        return None
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM users WHERE google_sub = ?", (clean,))
    row = cursor.fetchone()
    conn.close()
    return dict(row) if row else None


def _generate_unique_username(cursor, base_hint: str) -> str:
    raw = re.sub(r"[^A-Za-z0-9._]", "", (base_hint or "").strip())
    raw = re.sub(r"\.{2,}", ".", raw).strip(".")
    if len(raw) < 3:
        raw = f"{raw}user" if raw else "user"
    base = raw[:40]
    candidate = base
    suffix = 1
    while True:
        if candidate.lower() not in RESERVED_USERNAMES:
            cursor.execute("SELECT id FROM users WHERE LOWER(username) = LOWER(?)", (candidate,))
            if not cursor.fetchone():
                return candidate
        candidate = f"{base[:36]}_{suffix}"
        suffix += 1


def find_or_create_google_user(google_sub: str, email: str, display_name: str, unusable_password_hash: str):
    clean_sub = (google_sub or "").strip()
    clean_email = validate_email(email)
    if not clean_sub or not clean_email:
        raise ValueError("Google account did not provide a valid verified email.")

    conn = get_connection()
    cursor = conn.cursor()

    cursor.execute("SELECT * FROM users WHERE google_sub = ?", (clean_sub,))
    row = cursor.fetchone()
    if row:
        user = dict(row)
        conn.close()
        return user

    cursor.execute("SELECT * FROM users WHERE LOWER(email) = LOWER(?)", (clean_email,))
    row = cursor.fetchone()
    if row:
        cursor.execute("UPDATE users SET google_sub = ? WHERE id = ?", (clean_sub, row["id"]))
        conn.commit()
        cursor.execute("SELECT * FROM users WHERE id = ?", (row["id"],))
        user = dict(cursor.fetchone())
        conn.close()
        return user

    email_prefix = clean_email.split("@")[0]
    username = _generate_unique_username(cursor, email_prefix)
    clean_display = (display_name or "").strip()[:60] or username

    cursor.execute("""
        INSERT INTO users (username, display_name, password_hash, email, google_sub, has_password)
        VALUES (?, ?, ?, ?, ?, 0)
    """, (username, clean_display, unusable_password_hash, clean_email, clean_sub))
    user_id = cursor.lastrowid
    conn.commit()

    cursor.execute("SELECT COUNT(*) AS cnt FROM users")
    if cursor.fetchone()["cnt"] == 1:
        cursor.execute("UPDATE tasks SET user_id = ? WHERE user_id IS NULL", (user_id,))
        cursor.execute("UPDATE completions SET user_id = ? WHERE user_id IS NULL", (user_id,))
        cursor.execute("UPDATE categories SET user_id = ? WHERE user_id IS NULL", (user_id,))
        cursor.execute("UPDATE settings SET user_id = ? WHERE user_id IS NULL", (user_id,))
        cursor.execute("UPDATE daily_summaries SET user_id = ? WHERE user_id IS NULL", (user_id,))
        conn.commit()

    seed_user_defaults(user_id, conn=conn)
    cursor.execute("SELECT * FROM users WHERE id = ?", (user_id,))
    user = dict(cursor.fetchone())
    conn.close()
    return user


# ----------------- Analytics, Profile Views & Online Presence ----------------- #

def is_user_admin(user_id: int) -> bool:
    if not user_id:
        return False
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT username, is_admin FROM users WHERE id = ?", (user_id,))
    row = cursor.fetchone()
    conn.close()
    if not row:
        return False
    if row["is_admin"]:
        return True
    env_admin = os.environ.get("GOALPLANNER_ADMIN_USERNAME", "").strip().lower()
    if env_admin and (row["username"] or "").strip().lower() == env_admin:
        return True
    return False


def set_user_admin(username: str, is_admin: bool = True) -> bool:
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("UPDATE users SET is_admin = ? WHERE LOWER(username) = LOWER(?)", (1 if is_admin else 0, username.strip()))
    changed = cursor.rowcount > 0
    conn.commit()
    conn.close()
    return changed


def record_visitor_heartbeat(visitor_key: str, user_id: int = None, watching_user_id: int = None):
    now_iso = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
    prune_iso = (datetime.utcnow() - timedelta(minutes=15)).strftime("%Y-%m-%d %H:%M:%S")
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
        INSERT INTO active_visitors (visitor_key, user_id, watching_user_id, last_seen_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(visitor_key) DO UPDATE SET
            user_id = COALESCE(excluded.user_id, active_visitors.user_id),
            watching_user_id = excluded.watching_user_id,
            last_seen_at = excluded.last_seen_at
    """, (visitor_key, user_id, watching_user_id, now_iso))
    if user_id:
        cursor.execute("UPDATE users SET last_seen_at = ? WHERE id = ?", (now_iso, user_id))
    cursor.execute("DELETE FROM active_visitors WHERE last_seen_at < ?", (prune_iso,))
    conn.commit()
    conn.close()


def get_profile_watching_count(profile_user_id: int, window_minutes: int = 5) -> int:
    online_since = (datetime.utcnow() - timedelta(minutes=window_minutes)).strftime("%Y-%m-%d %H:%M:%S")
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute(
        "SELECT COUNT(*) AS cnt FROM active_visitors WHERE watching_user_id = ? AND last_seen_at >= ?",
        (profile_user_id, online_since)
    )
    cnt = cursor.fetchone()["cnt"]
    conn.close()
    return int(cnt)


def record_profile_view(profile_user_id: int, viewer_key: str) -> int:
    now_dt = datetime.utcnow()
    now_iso = now_dt.strftime("%Y-%m-%d %H:%M:%S")
    dedup_since = (now_dt - timedelta(minutes=30)).strftime("%Y-%m-%d %H:%M:%S")
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
        SELECT 1 FROM profile_view_events
        WHERE profile_user_id = ? AND viewer_key = ? AND viewed_at >= ?
        LIMIT 1
    """, (profile_user_id, viewer_key, dedup_since))
    already_counted = cursor.fetchone() is not None
    if not already_counted:
        cursor.execute(
            "INSERT INTO profile_view_events (profile_user_id, viewer_key, viewed_at) VALUES (?, ?, ?)",
            (profile_user_id, viewer_key, now_iso)
        )
        cursor.execute(
            "UPDATE users SET profile_views = COALESCE(profile_views, 0) + 1 WHERE id = ?",
            (profile_user_id,)
        )
        conn.commit()
    cursor.execute("SELECT COALESCE(profile_views, 0) AS views FROM users WHERE id = ?", (profile_user_id,))
    row = cursor.fetchone()
    conn.close()
    return int(row["views"]) if row else 0


def get_admin_analytics() -> dict:
    now_dt = datetime.utcnow()
    online_since = (now_dt - timedelta(minutes=5)).strftime("%Y-%m-%d %H:%M:%S")
    day_since = (now_dt - timedelta(days=1)).strftime("%Y-%m-%d %H:%M:%S")
    range_cutoffs = {
        "1d": (now_dt - timedelta(days=1)).strftime("%Y-%m-%d %H:%M:%S"),
        "7d": (now_dt - timedelta(days=7)).strftime("%Y-%m-%d %H:%M:%S"),
        "1m": (now_dt - timedelta(days=30)).strftime("%Y-%m-%d %H:%M:%S"),
        "3m": (now_dt - timedelta(days=90)).strftime("%Y-%m-%d %H:%M:%S"),
        "6m": (now_dt - timedelta(days=180)).strftime("%Y-%m-%d %H:%M:%S"),
        "1y": (now_dt - timedelta(days=365)).strftime("%Y-%m-%d %H:%M:%S"),
    }
    week_since = range_cutoffs["7d"]

    conn = get_connection()
    cursor = conn.cursor()

    cursor.execute("SELECT COUNT(*) AS cnt FROM active_visitors WHERE last_seen_at >= ?", (online_since,))
    online_visitors = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(DISTINCT user_id) AS cnt FROM active_visitors WHERE user_id IS NOT NULL AND last_seen_at >= ?", (online_since,))
    online_users = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM users")
    total_users = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM users WHERE last_seen_at >= ?", (day_since,))
    dau = cursor.fetchone()["cnt"]

    active_users_by_range = {"24h": dau, "all": total_users}
    new_users_by_range = {"all": total_users}
    for key, cutoff in range_cutoffs.items():
        cursor.execute("SELECT COUNT(*) AS cnt FROM users WHERE last_seen_at >= ?", (cutoff,))
        active_users_by_range[key] = cursor.fetchone()["cnt"]
        cursor.execute("SELECT COUNT(*) AS cnt FROM users WHERE created_at >= ?", (cutoff,))
        new_users_by_range[key] = cursor.fetchone()["cnt"]

    wau = active_users_by_range["7d"]
    mau = active_users_by_range["1m"]
    new_users_7d = new_users_by_range["7d"]

    cursor.execute("SELECT COALESCE(SUM(profile_views), 0) AS cnt FROM users")
    total_profile_views = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM profile_view_events WHERE viewed_at >= ?", (week_since,))
    profile_views_7d = cursor.fetchone()["cnt"]

    cursor.execute("""
        SELECT DATE(viewed_at) AS day, COUNT(*) AS cnt
        FROM profile_view_events
        WHERE viewed_at >= '2026-11-24 00:00:00'
        GROUP BY DATE(viewed_at)
        ORDER BY day ASC
    """)
    profile_views_daily = [{"date": r["day"], "views": r["cnt"]} for r in cursor.fetchall() if r["day"]]

    cursor.execute("""
        SELECT DATE(created_at) AS day, COUNT(*) AS cnt
        FROM users
        WHERE created_at >= '2026-11-24 00:00:00'
        GROUP BY DATE(created_at)
        ORDER BY day ASC
    """)
    new_users_daily = [{"date": r["day"], "value": r["cnt"]} for r in cursor.fetchall() if r["day"]]

    cursor.execute("""
        SELECT day, COUNT(DISTINCT user_id) AS cnt FROM (
            SELECT date AS day, user_id FROM completions WHERE completed = 1 AND date >= '2026-11-24'
            UNION
            SELECT DATE(last_seen_at) AS day, id AS user_id FROM users WHERE last_seen_at IS NOT NULL AND last_seen_at >= '2026-11-24 00:00:00'
        )
        GROUP BY day
        ORDER BY day ASC
    """)
    active_users_daily = [{"date": r["day"], "value": r["cnt"]} for r in cursor.fetchall() if r["day"]]

    cursor.execute("SELECT COUNT(*) AS cnt FROM tasks WHERE is_archived = 0 AND LOWER(TRIM(title)) NOT IN ('goal', 'full day')")
    total_habits = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM completions WHERE completed = 1")
    total_completions = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM checklist_items")
    total_checklist_items = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM checklist_items WHERE is_completed = 1")
    completed_checklist_items = cursor.fetchone()["cnt"]

    cursor.execute("""
        SELECT username, COALESCE(display_name, username) AS display_name,
               COALESCE(profile_views, 0) AS profile_views, last_seen_at, created_at
        FROM users
        ORDER BY COALESCE(profile_views, 0) DESC, id ASC
        LIMIT 100
    """)
    top_profiles = [dict(r) for r in cursor.fetchall()]

    cursor.execute("""
        SELECT username, COALESCE(display_name, username) AS display_name,
               COALESCE(profile_views, 0) AS profile_views, last_seen_at, created_at
        FROM users
        ORDER BY COALESCE(last_seen_at, created_at) DESC, id DESC
        LIMIT 100
    """)
    recent_users = [dict(r) for r in cursor.fetchall()]

    conn.close()
    return {
        "online_visitors": online_visitors,
        "online_users": online_users,
        "total_users": total_users,
        "dau": dau,
        "wau": wau,
        "mau": mau,
        "new_users_7d": new_users_7d,
        "new_users_by_range": new_users_by_range,
        "active_users_by_range": active_users_by_range,
        "total_profile_views": total_profile_views,
        "profile_views_7d": profile_views_7d,
        "profile_views_daily": profile_views_daily,
        "new_users_daily": new_users_daily,
        "active_users_daily": active_users_daily,
        "total_habits": total_habits,
        "total_completions": total_completions,
        "total_checklist_items": total_checklist_items,
        "completed_checklist_items": completed_checklist_items,
        "top_profiles": top_profiles,
        "recent_users": recent_users,
    }

def update_username(user_id, new_username):
    clean_name = validate_username(new_username)
        
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT id FROM users WHERE LOWER(username) = LOWER(?) AND id != ?", (clean_name, user_id))
    if cursor.fetchone():
        conn.close()
        raise ValueError("Username is already taken.")
        
    cursor.execute("UPDATE users SET username = ? WHERE id = ?", (clean_name, user_id))
    conn.commit()
    cursor.execute("SELECT id, username, display_name, email, created_at FROM users WHERE id = ?", (user_id,))
    user = dict(cursor.fetchone())
    conn.close()
    return user


def get_user_by_email(email: str):
    clean = (email or "").strip().lower()
    if not clean:
        return None
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM users WHERE LOWER(email) = LOWER(?)", (clean,))
    row = cursor.fetchone()
    conn.close()
    return dict(row) if row else None


def update_user_email(user_id: int, email: str):
    clean_email = validate_email(email)
    conn = get_connection()
    cursor = conn.cursor()
    if clean_email:
        cursor.execute("SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND id != ?", (clean_email, user_id))
        if cursor.fetchone():
            conn.close()
            raise ValueError("This email is already linked to another account.")
    cursor.execute("UPDATE users SET email = ? WHERE id = ?", (clean_email or None, user_id))
    conn.commit()
    cursor.execute("SELECT id, username, display_name, email, created_at FROM users WHERE id = ?", (user_id,))
    user = dict(cursor.fetchone())
    conn.close()
    return user


def create_password_reset_token(user_id: int, ttl_minutes: int = 30) -> str:
    raw_token = secrets.token_urlsafe(32)
    token_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
    now_dt = datetime.utcnow()
    now_iso = now_dt.strftime("%Y-%m-%d %H:%M:%S")
    exp_iso = (now_dt + timedelta(minutes=ttl_minutes)).strftime("%Y-%m-%d %H:%M:%S")

    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("UPDATE password_reset_tokens SET used = 1 WHERE user_id = ? AND used = 0", (user_id,))
    cursor.execute("""
        INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, used, created_at)
        VALUES (?, ?, ?, 0, ?)
    """, (user_id, token_hash, exp_iso, now_iso))
    conn.commit()
    conn.close()
    return raw_token


def verify_and_consume_password_reset_token(raw_token: str, new_password_hash: str):
    clean = (raw_token or "").strip()
    if not clean:
        return None
    token_hash = hashlib.sha256(clean.encode("utf-8")).hexdigest()
    now_iso = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")

    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
        SELECT id, user_id FROM password_reset_tokens
        WHERE token_hash = ? AND used = 0 AND expires_at >= ?
        LIMIT 1
    """, (token_hash, now_iso))
    row = cursor.fetchone()
    if not row:
        conn.close()
        return None

    cursor.execute("UPDATE users SET password_hash = ?, has_password = 1 WHERE id = ?", (new_password_hash, row["user_id"]))
    cursor.execute("UPDATE password_reset_tokens SET used = 1 WHERE id = ?", (row["id"],))
    conn.commit()
    conn.close()
    return row["user_id"]

NATIONALITY_TIMEZONE_MAP = {
    "India": "IST (UTC+5:30)",
    "United States": "EST (UTC-5)",
    "United Kingdom": "GMT (UTC+0)",
    "Canada": "EST (UTC-5)",
    "Germany": "CET (UTC+1)",
    "France": "CET (UTC+1)",
    "Netherlands": "CET (UTC+1)",
    "Switzerland": "CET (UTC+1)",
    "UAE": "GST (UTC+4)",
    "Singapore": "SGT (UTC+8)",
    "Japan": "JST (UTC+9)",
    "Australia": "AEST (UTC+10)",
    "Brazil": "BRT (UTC-3)",
    "Other": "UTC (UTC+0)",
}


def update_profile(
    user_id,
    display_name,
    new_username,
    nationality=None,
    timezone=None,
    show_joined=None,
    show_views=None,
    show_watching=None,
    show_nationality=None,
):
    clean_display = (display_name or "").strip()
    if not clean_display:
        raise ValueError("Name cannot be empty.")
    if len(clean_display) > 60:
        raise ValueError("Name must be 60 characters or fewer.")
    clean_username = validate_username(new_username)

    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT id FROM users WHERE LOWER(username) = LOWER(?) AND id != ?", (clean_username, user_id))
    if cursor.fetchone():
        conn.close()
        raise ValueError("Username is already taken.")

    updates = ["display_name = ?", "username = ?"]
    params = [clean_display, clean_username]

    if nationality is not None:
        clean_nat = str(nationality).strip()[:60]
        updates.append("nationality = ?")
        params.append(clean_nat)
        if timezone is None:
            tz_val = NATIONALITY_TIMEZONE_MAP.get(clean_nat, "UTC (UTC+0)" if clean_nat else "")
            updates.append("timezone = ?")
            params.append(tz_val)

    if timezone is not None:
        updates.append("timezone = ?")
        params.append(str(timezone).strip()[:60])

    for col_name, flag_val in (
        ("show_joined", show_joined),
        ("show_views", show_views),
        ("show_watching", show_watching),
        ("show_nationality", show_nationality),
    ):
        if flag_val is not None:
            updates.append(f"{col_name} = ?")
            params.append(1 if flag_val else 0)

    params.append(user_id)
    cursor.execute(f"UPDATE users SET {', '.join(updates)} WHERE id = ?", params)
    conn.commit()
    cursor.execute("""
        SELECT id, username, display_name, created_at, nationality, timezone,
               show_joined, show_views, show_watching, show_nationality
        FROM users WHERE id = ?
    """, (user_id,))
    user = dict(cursor.fetchone())
    conn.close()
    return user

def seed_user_defaults(user_id, conn=None):
    should_close = False
    if conn is None:
        conn = get_connection()
        should_close = True
    cursor = conn.cursor()
    
    # 1. Preset Categories for this user
    cursor.execute("SELECT COUNT(*) AS cnt FROM categories WHERE user_id = ?", (user_id,))
    if cursor.fetchone()["cnt"] == 0:
        for idx, cat in enumerate(DEFAULT_CATEGORIES):
            cursor.execute("""
            INSERT INTO categories (user_id, name, color, sort_order)
            VALUES (?, ?, ?, ?)
            """, (user_id, cat["name"], cat["color"], idx))
            
    # 2. Goal task (Row 0)
    cursor.execute("SELECT id FROM tasks WHERE user_id = ? AND LOWER(TRIM(title)) = 'goal'", (user_id,))
    if not cursor.fetchone():
        cursor.execute("""
        INSERT INTO tasks (user_id, title, category, color, icon, target_frequency, sort_order)
        VALUES (?, 'Goal', 'Mind', '#eab308', 'target', 'daily', 0)
        """, (user_id,))
        
    # 3. Full Day task (Row 1)
    cursor.execute("SELECT id FROM tasks WHERE user_id = ? AND LOWER(TRIM(title)) = 'full day'", (user_id,))
    if not cursor.fetchone():
        cursor.execute("""
        INSERT INTO tasks (user_id, title, category, color, icon, target_frequency, sort_order)
        VALUES (?, 'Full Day', 'Mind', '#f59e0b', 'sun', 'daily', 1)
        """, (user_id,))
        
    # 4. Default Goal Threshold Setting = 3
    cursor.execute("SELECT value FROM settings WHERE user_id = ? AND key = 'goal_threshold'", (user_id,))
    if not cursor.fetchone():
        cursor.execute("INSERT INTO settings (user_id, key, value) VALUES (?, 'goal_threshold', '3')", (user_id,))
        
    conn.commit()
    if should_close:
        conn.close()

# ----------------- Categories CRUD ----------------- #

def get_all_categories(user_id):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM categories WHERE user_id = ? ORDER BY sort_order ASC, id ASC", (user_id,))
    cats = [dict(r) for r in cursor.fetchall()]
    conn.close()
    return cats

def get_category_color_map(user_id):
    cats = get_all_categories(user_id)
    return {c["name"]: c["color"] for c in cats}

def add_category(user_id, name, color):
    name = name.strip()
    color = color.strip()
    if not name:
        raise ValueError("Category name cannot be empty.")
    if not color:
        color = "#3b82f6"
        
    conn = get_connection()
    cursor = conn.cursor()
    
    cursor.execute("SELECT id FROM categories WHERE user_id = ? AND LOWER(TRIM(name)) = LOWER(?)", (user_id, name))
    if cursor.fetchone():
        conn.close()
        raise ValueError(f"Category '{name}' already exists.")
        
    cursor.execute("SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM categories WHERE user_id = ?", (user_id,))
    next_order = cursor.fetchone()["next_order"]
    
    cursor.execute("""
    INSERT INTO categories (user_id, name, color, sort_order)
    VALUES (?, ?, ?, ?)
    """, (user_id, name, color, next_order))
    cat_id = cursor.lastrowid
    conn.commit()
    
    cursor.execute("SELECT * FROM categories WHERE id = ? AND user_id = ?", (cat_id, user_id))
    cat = dict(cursor.fetchone())
    conn.close()
    return cat

def update_category(user_id, cat_id, name=None, color=None):
    conn = get_connection()
    cursor = conn.cursor()
    
    cursor.execute("SELECT * FROM categories WHERE id = ? AND user_id = ?", (cat_id, user_id))
    existing = cursor.fetchone()
    if not existing:
        conn.close()
        raise ValueError("Category not found.")
        
    old_name = existing["name"]
    new_name = name.strip() if name is not None else old_name
    new_color = color.strip() if color is not None else existing["color"]
    
    if not new_name:
        conn.close()
        raise ValueError("Category name cannot be empty.")
        
    cursor.execute("SELECT id FROM categories WHERE user_id = ? AND LOWER(TRIM(name)) = LOWER(?) AND id != ?", (user_id, new_name, cat_id))
    if cursor.fetchone():
        conn.close()
        raise ValueError(f"Category name '{new_name}' is already used.")
        
    cursor.execute("UPDATE categories SET name = ?, color = ? WHERE id = ? AND user_id = ?", (new_name, new_color, cat_id, user_id))
    
    cursor.execute("""
    UPDATE tasks 
    SET category = ?, color = ? 
    WHERE category = ? AND user_id = ?
    """, (new_name, new_color, old_name, user_id))
    
    conn.commit()
    cursor.execute("SELECT * FROM categories WHERE id = ? AND user_id = ?", (cat_id, user_id))
    updated = dict(cursor.fetchone())
    conn.close()
    return updated

def delete_category(user_id, cat_id):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT name FROM categories WHERE id = ? AND user_id = ?", (cat_id, user_id))
    cat = cursor.fetchone()
    if not cat:
        conn.close()
        raise ValueError("Category not found.")
        
    cursor.execute("SELECT COUNT(*) AS cnt FROM categories WHERE user_id = ?", (user_id,))
    if cursor.fetchone()["cnt"] <= 1:
        conn.close()
        raise ValueError("Cannot delete the only remaining category.")
        
    cursor.execute("DELETE FROM categories WHERE id = ? AND user_id = ?", (cat_id, user_id))
    conn.commit()
    conn.close()
    return True


# ----------------- Analytics, Profile Views & Online Presence ----------------- #

def is_user_admin(user_id: int) -> bool:
    if not user_id:
        return False
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT username, is_admin FROM users WHERE id = ?", (user_id,))
    row = cursor.fetchone()
    conn.close()
    if not row:
        return False
    if row["is_admin"]:
        return True
    env_admin = os.environ.get("GOALPLANNER_ADMIN_USERNAME", "").strip().lower()
    if env_admin and (row["username"] or "").strip().lower() == env_admin:
        return True
    return False


def set_user_admin(username: str, is_admin: bool = True) -> bool:
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("UPDATE users SET is_admin = ? WHERE LOWER(username) = LOWER(?)", (1 if is_admin else 0, username.strip()))
    changed = cursor.rowcount > 0
    conn.commit()
    conn.close()
    return changed


def record_visitor_heartbeat(visitor_key: str, user_id: int = None, watching_user_id: int = None):
    now_iso = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
    prune_iso = (datetime.utcnow() - timedelta(minutes=15)).strftime("%Y-%m-%d %H:%M:%S")
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
        INSERT INTO active_visitors (visitor_key, user_id, watching_user_id, last_seen_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(visitor_key) DO UPDATE SET
            user_id = COALESCE(excluded.user_id, active_visitors.user_id),
            watching_user_id = excluded.watching_user_id,
            last_seen_at = excluded.last_seen_at
    """, (visitor_key, user_id, watching_user_id, now_iso))
    if user_id:
        cursor.execute("UPDATE users SET last_seen_at = ? WHERE id = ?", (now_iso, user_id))
    cursor.execute("DELETE FROM active_visitors WHERE last_seen_at < ?", (prune_iso,))
    conn.commit()
    conn.close()


def get_profile_watching_count(profile_user_id: int, window_minutes: int = 5) -> int:
    online_since = (datetime.utcnow() - timedelta(minutes=window_minutes)).strftime("%Y-%m-%d %H:%M:%S")
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute(
        "SELECT COUNT(*) AS cnt FROM active_visitors WHERE watching_user_id = ? AND last_seen_at >= ?",
        (profile_user_id, online_since)
    )
    cnt = cursor.fetchone()["cnt"]
    conn.close()
    return int(cnt)


def record_profile_view(profile_user_id: int, viewer_key: str) -> int:
    now_dt = datetime.utcnow()
    now_iso = now_dt.strftime("%Y-%m-%d %H:%M:%S")
    dedup_since = (now_dt - timedelta(minutes=30)).strftime("%Y-%m-%d %H:%M:%S")
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
        SELECT 1 FROM profile_view_events
        WHERE profile_user_id = ? AND viewer_key = ? AND viewed_at >= ?
        LIMIT 1
    """, (profile_user_id, viewer_key, dedup_since))
    already_counted = cursor.fetchone() is not None
    if not already_counted:
        cursor.execute(
            "INSERT INTO profile_view_events (profile_user_id, viewer_key, viewed_at) VALUES (?, ?, ?)",
            (profile_user_id, viewer_key, now_iso)
        )
        cursor.execute(
            "UPDATE users SET profile_views = COALESCE(profile_views, 0) + 1 WHERE id = ?",
            (profile_user_id,)
        )
        conn.commit()
    cursor.execute("SELECT COALESCE(profile_views, 0) AS views FROM users WHERE id = ?", (profile_user_id,))
    row = cursor.fetchone()
    conn.close()
    return int(row["views"]) if row else 0


def get_admin_analytics() -> dict:
    now_dt = datetime.utcnow()
    online_since = (now_dt - timedelta(minutes=5)).strftime("%Y-%m-%d %H:%M:%S")
    day_since = (now_dt - timedelta(days=1)).strftime("%Y-%m-%d %H:%M:%S")
    range_cutoffs = {
        "1d": (now_dt - timedelta(days=1)).strftime("%Y-%m-%d %H:%M:%S"),
        "7d": (now_dt - timedelta(days=7)).strftime("%Y-%m-%d %H:%M:%S"),
        "1m": (now_dt - timedelta(days=30)).strftime("%Y-%m-%d %H:%M:%S"),
        "3m": (now_dt - timedelta(days=90)).strftime("%Y-%m-%d %H:%M:%S"),
        "6m": (now_dt - timedelta(days=180)).strftime("%Y-%m-%d %H:%M:%S"),
        "1y": (now_dt - timedelta(days=365)).strftime("%Y-%m-%d %H:%M:%S"),
    }
    week_since = range_cutoffs["7d"]

    conn = get_connection()
    cursor = conn.cursor()

    cursor.execute("SELECT COUNT(*) AS cnt FROM active_visitors WHERE last_seen_at >= ?", (online_since,))
    online_visitors = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(DISTINCT user_id) AS cnt FROM active_visitors WHERE user_id IS NOT NULL AND last_seen_at >= ?", (online_since,))
    online_users = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM users")
    total_users = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM users WHERE last_seen_at >= ?", (day_since,))
    dau = cursor.fetchone()["cnt"]

    active_users_by_range = {"24h": dau, "all": total_users}
    new_users_by_range = {"all": total_users}
    for key, cutoff in range_cutoffs.items():
        cursor.execute("SELECT COUNT(*) AS cnt FROM users WHERE last_seen_at >= ?", (cutoff,))
        active_users_by_range[key] = cursor.fetchone()["cnt"]
        cursor.execute("SELECT COUNT(*) AS cnt FROM users WHERE created_at >= ?", (cutoff,))
        new_users_by_range[key] = cursor.fetchone()["cnt"]

    wau = active_users_by_range["7d"]
    mau = active_users_by_range["1m"]
    new_users_7d = new_users_by_range["7d"]

    cursor.execute("SELECT COALESCE(SUM(profile_views), 0) AS cnt FROM users")
    total_profile_views = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM profile_view_events WHERE viewed_at >= ?", (week_since,))
    profile_views_7d = cursor.fetchone()["cnt"]

    cursor.execute("""
        SELECT DATE(viewed_at) AS day, COUNT(*) AS cnt
        FROM profile_view_events
        WHERE viewed_at >= '2026-11-24 00:00:00'
        GROUP BY DATE(viewed_at)
        ORDER BY day ASC
    """)
    profile_views_daily = [{"date": r["day"], "views": r["cnt"]} for r in cursor.fetchall() if r["day"]]

    cursor.execute("""
        SELECT DATE(created_at) AS day, COUNT(*) AS cnt
        FROM users
        WHERE created_at >= '2026-11-24 00:00:00'
        GROUP BY DATE(created_at)
        ORDER BY day ASC
    """)
    new_users_daily = [{"date": r["day"], "value": r["cnt"]} for r in cursor.fetchall() if r["day"]]

    cursor.execute("""
        SELECT day, COUNT(DISTINCT user_id) AS cnt FROM (
            SELECT date AS day, user_id FROM completions WHERE completed = 1 AND date >= '2026-11-24'
            UNION
            SELECT DATE(last_seen_at) AS day, id AS user_id FROM users WHERE last_seen_at IS NOT NULL AND last_seen_at >= '2026-11-24 00:00:00'
        )
        GROUP BY day
        ORDER BY day ASC
    """)
    active_users_daily = [{"date": r["day"], "value": r["cnt"]} for r in cursor.fetchall() if r["day"]]

    cursor.execute("SELECT COUNT(*) AS cnt FROM tasks WHERE is_archived = 0 AND LOWER(TRIM(title)) NOT IN ('goal', 'full day')")
    total_habits = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM completions WHERE completed = 1")
    total_completions = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM checklist_items")
    total_checklist_items = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM checklist_items WHERE is_completed = 1")
    completed_checklist_items = cursor.fetchone()["cnt"]

    cursor.execute("""
        SELECT username, COALESCE(display_name, username) AS display_name,
               COALESCE(profile_views, 0) AS profile_views, last_seen_at, created_at
        FROM users
        ORDER BY COALESCE(profile_views, 0) DESC, id ASC
        LIMIT 100
    """)
    top_profiles = [dict(r) for r in cursor.fetchall()]

    cursor.execute("""
        SELECT username, COALESCE(display_name, username) AS display_name,
               COALESCE(profile_views, 0) AS profile_views, last_seen_at, created_at
        FROM users
        ORDER BY COALESCE(last_seen_at, created_at) DESC, id DESC
        LIMIT 100
    """)
    recent_users = [dict(r) for r in cursor.fetchall()]

    conn.close()
    return {
        "online_visitors": online_visitors,
        "online_users": online_users,
        "total_users": total_users,
        "dau": dau,
        "wau": wau,
        "mau": mau,
        "new_users_7d": new_users_7d,
        "new_users_by_range": new_users_by_range,
        "active_users_by_range": active_users_by_range,
        "total_profile_views": total_profile_views,
        "profile_views_7d": profile_views_7d,
        "profile_views_daily": profile_views_daily,
        "new_users_daily": new_users_daily,
        "active_users_daily": active_users_daily,
        "total_habits": total_habits,
        "total_completions": total_completions,
        "total_checklist_items": total_checklist_items,
        "completed_checklist_items": completed_checklist_items,
        "top_profiles": top_profiles,
        "recent_users": recent_users,
    }

# ----------------- Settings API ----------------- #

def get_setting(user_id, key, default="3"):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT value FROM settings WHERE user_id = ? AND key = ?", (user_id, key))
    row = cursor.fetchone()
    conn.close()
    return row["value"] if row else default

def set_setting(user_id, key, value):
    conn = get_connection()
    cursor = conn.cursor()
    
    cursor.execute("SELECT rowid AS rid FROM settings WHERE user_id = ? AND key = ?", (user_id, key))
    row = cursor.fetchone()
    if row:
        cursor.execute("UPDATE settings SET value = ?, updated_at = CURRENT_TIMESTAMP WHERE rowid = ?", (str(value), row["rid"]))
    else:
        cursor.execute("INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?)", (user_id, key, str(value)))
        
    conn.commit()
    conn.close()

def get_user_year_bounds(user_id):
    cur_year = date.today().year
    max_year = cur_year + 1
    user = get_user_by_id(user_id)
    created_year = cur_year
    created_at_str = None
    if user and user.get("created_at"):
        created_at_str = str(user["created_at"])
        try:
            created_year = int(created_at_str[:4])
        except (TypeError, ValueError):
            created_year = cur_year
    min_allowed_year = created_year - 5
    raw_start = get_setting(user_id, "planner_start_year", default="")
    start_year = created_year
    if raw_start:
        try:
            parsed = int(raw_start)
            if min_allowed_year <= parsed <= cur_year:
                start_year = parsed
        except (TypeError, ValueError):
            pass
    return {
        "created_at": created_at_str,
        "created_year": created_year,
        "start_year": start_year,
        "max_year": max_year
    }

def set_planner_start_year(user_id, start_year=None):
    cur_year = date.today().year
    bounds = get_user_year_bounds(user_id)
    min_allowed_year = bounds["created_year"] - 5
    if start_year is None or str(start_year).strip() == "":
        conn = get_connection()
        cursor = conn.cursor()
        cursor.execute("DELETE FROM settings WHERE user_id = ? AND key = 'planner_start_year'", (user_id,))
        conn.commit()
        conn.close()
        return get_user_year_bounds(user_id)
    try:
        yr = int(start_year)
    except (TypeError, ValueError):
        raise ValueError("Invalid start year.")
    if yr < min_allowed_year or yr > cur_year:
        raise ValueError(f"Start year must be between {min_allowed_year} and {cur_year}.")
    set_setting(user_id, "planner_start_year", str(yr))
    return get_user_year_bounds(user_id)
    
    if key == "goal_threshold":
        recalculate_all_goals(user_id, int(value))
    return value

def get_goal_threshold(user_id, year=None, month=None, scope="monthly"):
    try:
        if scope == "yearly" and year is not None:
            year_key = f"goal_threshold_yearly_{int(year):04d}"
            year_val = get_setting(user_id, year_key, None)
            if year_val is not None:
                return int(year_val)
        elif year is not None and month is not None:
            month_key = f"goal_threshold_{int(year):04d}-{int(month):02d}"
            month_val = get_setting(user_id, month_key, None)
            if month_val is not None:
                return int(month_val)
        return int(get_setting(user_id, "goal_threshold", "3"))
    except (ValueError, TypeError):
        return 3

def set_goal_threshold(user_id, value: int, year=None, month=None, scope="monthly"):
    conn = get_connection()
    cursor = conn.cursor()
    if scope == "yearly" and year is not None:
        key = f"goal_threshold_yearly_{int(year):04d}"
    elif year is not None and month is not None:
        key = f"goal_threshold_{int(year):04d}-{int(month):02d}"
    else:
        key = "goal_threshold"

    cursor.execute("SELECT rowid AS rid FROM settings WHERE user_id = ? AND key = ?", (user_id, key))
    row = cursor.fetchone()
    if row:
        cursor.execute("UPDATE settings SET value = ?, updated_at = CURRENT_TIMESTAMP WHERE rowid = ?", (str(value), row["rid"]))
    else:
        cursor.execute("INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?)", (user_id, key, str(value)))
    conn.commit()
    conn.close()

    if scope == "yearly" and year is not None:
        recalculate_yearly_goals(user_id, int(value), target_year=int(year))
    elif year is not None and month is not None:
        recalculate_all_goals(user_id, int(value), target_year=int(year), target_month=int(month))
    else:
        recalculate_all_goals(user_id, int(value))
    return int(value)

# ----------------- Auto Goal Logic ----------------- #

def ensure_yearly_goal_task(user_id, conn=None):
    should_close = False
    if conn is None:
        conn = get_connection()
        should_close = True
    cursor = conn.cursor()
    cursor.execute("""
    SELECT id FROM tasks
    WHERE user_id = ? AND scope = 'yearly' AND LOWER(TRIM(title)) = 'goal' AND is_archived = 0
    LIMIT 1
    """, (user_id,))
    row = cursor.fetchone()
    if not row:
        cursor.execute("""
        INSERT INTO tasks (user_id, title, category, color, icon, target_frequency, sort_order, scope)
        VALUES (?, 'Goal', 'Mind', '#eab308', 'target', 'yearly', -2, 'yearly')
        """, (user_id,))
        conn.commit()
        goal_id = cursor.lastrowid
    else:
        goal_id = row["id"]
    if should_close:
        conn.close()
    return goal_id

_UNSET = object()

def _normalize_ym(val):
    if val is None:
        return None
    s = str(val).strip()
    if not s or s.lower() in ("beginning", "all", "all time", "all_time", "null", "none"):
        return None
    parts = s.split("-")
    if len(parts) != 2 or len(parts[0]) != 4 or len(parts[1]) != 2:
        raise ValueError(f"Invalid month format '{s}'. Expected YYYY-MM.")
    y, m = int(parts[0]), int(parts[1])
    if m < 1 or m > 12:
        raise ValueError(f"Invalid month '{s}'.")
    return f"{y:04d}-{m:02d}"

def _validate_ym_range(start_month, end_month):
    sm = _normalize_ym(start_month)
    em = _normalize_ym(end_month)
    if sm is not None and em is not None and sm > em:
        raise ValueError("Start month cannot be after end month.")
    return sm, em

def _is_ym_in_range(ym_str, start_m, end_m):
    if start_m and ym_str < start_m:
        return False
    if end_m and ym_str > end_m:
        return False
    return True

def _get_task_archives_map(cursor, user_id):
    cursor.execute("SELECT id, task_id, start_month, end_month FROM task_archives WHERE user_id = ? ORDER BY id ASC", (user_id,))
    arch_map = {}
    for r in cursor.fetchall():
        arch_map.setdefault(r["task_id"], []).append(dict(r))
    return arch_map

def _is_task_archived_for_ym(task_id, ym_str, arch_map, parent_id=None):
    for a in arch_map.get(task_id, []):
        if _is_ym_in_range(ym_str, a["start_month"], a["end_month"]):
            return True
    if parent_id is not None:
        for a in arch_map.get(parent_id, []):
            if _is_ym_in_range(ym_str, a["start_month"], a["end_month"]):
                return True
    return False

def _is_task_active_for_ym(task_dict, ym_str, arch_map, tasks_by_id):
    title = (task_dict.get("title") or "").strip().lower()
    if title in ("goal", "full day"):
        return True
    if not _is_ym_in_range(ym_str, task_dict.get("start_month"), task_dict.get("end_month")):
        return False
    pid = task_dict.get("parent_id")
    if pid is not None:
        parent = tasks_by_id.get(pid)
        if not parent:
            return False
        if not _is_ym_in_range(ym_str, parent.get("start_month"), parent.get("end_month")):
            return False
    if _is_task_archived_for_ym(task_dict["id"], ym_str, arch_map, parent_id=pid):
        return False
    return True

def _format_archive_period_label(start_m, end_m, scope="monthly"):
    def fmt(ym):
        if not ym:
            return None
        y, m = ym.split("-")
        return f"{calendar.month_abbr[int(m)]} {y}"
    s_norm = (start_m or "").strip()
    e_norm = (end_m or "").strip()
    s_lbl = fmt(s_norm) or "Beginning"
    e_lbl = fmt(e_norm) or "All Time"
    if not s_norm and not e_norm:
        return "All Time"
    if s_norm and e_norm and (s_norm == e_norm or s_lbl == e_lbl):
        return s_lbl
    return f"{s_lbl} – {e_lbl}"

def get_effective_task_units(cursor, user_id, scope="monthly", ym_str=None, year=None):
    cursor.execute("""
    SELECT id, title, parent_id, start_month, end_month
    FROM tasks
    WHERE user_id = ? AND scope = ? AND is_archived = 0
      AND LOWER(TRIM(title)) NOT IN ('goal', 'full day')
    """, (user_id, scope))
    rows = [dict(r) for r in cursor.fetchall()]
    if ym_str is not None or year is not None:
        arch_map = _get_task_archives_map(cursor, user_id)
        tasks_by_id = {r["id"]: r for r in rows}
        if ym_str is not None:
            rows = [r for r in rows if _is_task_active_for_ym(r, ym_str, arch_map, tasks_by_id)]
        elif year is not None:
            y_months = [f"{int(year):04d}-{m:02d}" for m in range(1, 13)]
            rows = [r for r in rows if any(_is_task_active_for_ym(r, ym, arch_map, tasks_by_id) for ym in y_months)]
    if scope == "yearly":
        return sum(1 for r in rows if r["parent_id"] is None)
    parent_ids_with_subs = {r["parent_id"] for r in rows if r["parent_id"] is not None}
    return sum(1 for r in rows if r["parent_id"] is not None) + \
           sum(1 for r in rows if r["parent_id"] is None and r["id"] not in parent_ids_with_subs)

def get_special_task_ids(user_id, cursor, scope="monthly"):
    cursor.execute("SELECT id FROM tasks WHERE user_id = ? AND scope = ? AND LOWER(TRIM(title)) = 'goal' AND is_archived = 0 LIMIT 1", (user_id, scope))
    goal_row = cursor.fetchone()
    goal_id = goal_row["id"] if goal_row else None
    
    full_day_id = None
    if scope == "monthly":
        cursor.execute("SELECT id FROM tasks WHERE user_id = ? AND scope = 'monthly' AND LOWER(TRIM(title)) = 'full day' AND is_archived = 0 LIMIT 1", (user_id,))
        full_day_row = cursor.fetchone()
        full_day_id = full_day_row["id"] if full_day_row else None
    
    return goal_id, full_day_id

def evaluate_goal_for_date(user_id, date_str, conn=None):
    should_close = False
    if conn is None:
        conn = get_connection()
        should_close = True
        
    cursor = conn.cursor()
    try:
        y_str, m_str = date_str[:7].split("-")
        threshold = get_goal_threshold(user_id, int(y_str), int(m_str))
    except Exception:
        threshold = get_goal_threshold(user_id)
    active_units = get_effective_task_units(cursor, user_id, scope="monthly", ym_str=date_str[:7])
    if active_units > 0:
        threshold = min(threshold, max(1, min(7, active_units)))
    
    goal_id, full_day_id = get_special_task_ids(user_id, cursor)
    if not goal_id:
        if should_close:
            conn.close()
        return False
        
    # Check if 'Full Day' is checked on this date
    full_day_checked = False
    if full_day_id:
        cursor.execute("SELECT completed FROM completions WHERE user_id = ? AND task_id = ? AND date = ?", (user_id, full_day_id, date_str))
        f_row = cursor.fetchone()
        full_day_checked = bool(f_row and f_row["completed"] == 1)
        
    # Count completed regular tasks (each checked subtask counts as 1; parent/standalone counts as 1 only if none of its subtasks are checked)
    excluded_ids = [goal_id]
    if full_day_id:
        excluded_ids.append(full_day_id)
        
    placeholders = ",".join("?" for _ in excluded_ids)
    cursor.execute(f"""
    SELECT t.id, t.parent_id
    FROM completions c
    JOIN tasks t ON c.task_id = t.id
    WHERE c.user_id = ?
      AND c.date = ? 
      AND c.completed = 1 
      AND t.is_archived = 0
      AND t.scope = 'monthly'
      AND t.id NOT IN ({placeholders})
    """, [user_id, date_str] + excluded_ids)
    
    rows = [dict(r) for r in cursor.fetchall()]
    subtask_parents = {r["parent_id"] for r in rows if r["parent_id"] is not None}
    regular_completed = sum(1 for r in rows if r["parent_id"] is not None) + \
                        sum(1 for r in rows if r["parent_id"] is None and r["id"] not in subtask_parents)

    # Full Day rule: Full Day cannot stay checked if 0 regular tasks are done
    if regular_completed == 0 and full_day_id and full_day_checked:
        cursor.execute("""
        UPDATE completions SET completed = 0, updated_at = CURRENT_TIMESTAMP
        WHERE user_id = ? AND task_id = ? AND date = ?
        """, (user_id, full_day_id, date_str))
        full_day_checked = False
    
    # Goal condition:
    # 1. regular_completed >= threshold, OR
    # 2. full_day_checked is True and regular_completed >= 1
    if regular_completed >= threshold or (full_day_checked and regular_completed >= 1):
        goal_state = 1
    else:
        goal_state = 0
        
    cursor.execute("""
    INSERT INTO completions (user_id, task_id, date, completed, updated_at)
    VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(task_id, date) DO UPDATE SET completed = excluded.completed, updated_at = CURRENT_TIMESTAMP
    """, (user_id, goal_id, date_str, goal_state))
    
    cursor.execute("SELECT rowid AS rid FROM daily_summaries WHERE user_id = ? AND date = ?", (user_id, date_str))
    d_row = cursor.fetchone()
    if d_row:
        cursor.execute("UPDATE daily_summaries SET daily_goal_achieved = ?, updated_at = CURRENT_TIMESTAMP WHERE rowid = ?", (goal_state, d_row["rid"]))
    else:
        cursor.execute("INSERT INTO daily_summaries (user_id, date, daily_goal_achieved) VALUES (?, ?, ?)", (user_id, date_str, goal_state))
        
    conn.commit()
    if should_close:
        conn.close()
    return bool(goal_state)

def recalculate_all_goals(user_id, threshold: int = None, target_year: int = None, target_month: int = None):
    conn = get_connection()
    cursor = conn.cursor()
    
    goal_id, full_day_id = get_special_task_ids(user_id, cursor)
    if not goal_id:
        conn.close()
        return
        
    excluded_ids = [goal_id]
    if full_day_id:
        excluded_ids.append(full_day_id)
    placeholders = ",".join("?" for _ in excluded_ids)

    date_filter = ""
    date_params = []
    if target_year is not None and target_month is not None:
        prefix = f"{int(target_year):04d}-{int(target_month):02d}-"
        date_filter = "AND c.date LIKE ?"
        date_params = [prefix + "%"]
    
    # Dates with regular completions (counting each subtask as 1, and parent if no subtask checked)
    cursor.execute(f"""
    SELECT c.date, t.id, t.parent_id
    FROM completions c
    JOIN tasks t ON c.task_id = t.id
    WHERE c.user_id = ? AND c.completed = 1 AND t.is_archived = 0 AND t.scope = 'monthly' AND t.id NOT IN ({placeholders}) {date_filter}
    """, [user_id] + excluded_ids + date_params)
    all_completions = cursor.fetchall()
    
    completions_by_date = {}
    for r in all_completions:
        d = r["date"]
        if d not in completions_by_date:
            completions_by_date[d] = []
        completions_by_date[d].append((r["id"], r["parent_id"]))
        
    date_counts = {}
    for d, rows in completions_by_date.items():
        subtask_parents = {p_id for _, p_id in rows if p_id is not None}
        cnt = sum(1 for _, p_id in rows if p_id is not None) + \
              sum(1 for t_id, p_id in rows if p_id is None and t_id not in subtask_parents)
        date_counts[d] = cnt
    
    # Dates with Full Day checked
    full_day_dates = set()
    if full_day_id:
        if target_year is not None and target_month is not None:
            cursor.execute("SELECT date FROM completions WHERE user_id = ? AND task_id = ? AND completed = 1 AND date LIKE ?", (user_id, full_day_id, prefix + "%"))
        else:
            cursor.execute("SELECT date FROM completions WHERE user_id = ? AND task_id = ? AND completed = 1", (user_id, full_day_id))
        full_day_dates = {r["date"] for r in cursor.fetchall()}
        
    # Existing Goal dates
    if target_year is not None and target_month is not None:
        cursor.execute("SELECT date FROM completions WHERE user_id = ? AND task_id = ? AND completed = 1 AND date LIKE ?", (user_id, goal_id, prefix + "%"))
    else:
        cursor.execute("SELECT date FROM completions WHERE user_id = ? AND task_id = ? AND completed = 1", (user_id, goal_id))
    existing_goal_dates = {r["date"] for r in cursor.fetchall()}
    
    threshold_cache = {}
    all_dates = set(date_counts.keys()).union(full_day_dates).union(existing_goal_dates)
    for d_str in all_dates:
        cnt = date_counts.get(d_str, 0)
        fd = d_str in full_day_dates
        if target_year is not None and target_month is not None and threshold is not None:
            eff_threshold = threshold
        else:
            ym = d_str[:7]
            if ym not in threshold_cache:
                try:
                    y_part, m_part = ym.split("-")
                    threshold_cache[ym] = get_goal_threshold(user_id, int(y_part), int(m_part))
                except Exception:
                    threshold_cache[ym] = threshold if threshold is not None else get_goal_threshold(user_id)
            eff_threshold = threshold_cache[ym]
        new_state = 1 if (cnt >= eff_threshold or (fd and cnt >= 1)) else 0
        
        cursor.execute("""
        INSERT INTO completions (user_id, task_id, date, completed, updated_at)
        VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(task_id, date) DO UPDATE SET completed = excluded.completed, updated_at = CURRENT_TIMESTAMP
        """, (user_id, goal_id, d_str, new_state))
        
        cursor.execute("SELECT rowid AS rid FROM daily_summaries WHERE user_id = ? AND date = ?", (user_id, d_str))
        d_row = cursor.fetchone()
        if d_row:
            cursor.execute("UPDATE daily_summaries SET daily_goal_achieved = ?, updated_at = CURRENT_TIMESTAMP WHERE rowid = ?", (new_state, d_row["rid"]))
        else:
            cursor.execute("INSERT INTO daily_summaries (user_id, date, daily_goal_achieved) VALUES (?, ?, ?)", (user_id, d_str, new_state))
            
    conn.commit()
    conn.close()

def evaluate_yearly_goal_for_month(user_id, date_str, conn=None):
    should_close = False
    if conn is None:
        conn = get_connection()
        should_close = True

    cursor = conn.cursor()
    try:
        year_int = int(date_str[:4])
        threshold = get_goal_threshold(user_id, year=year_int, scope="yearly")
    except Exception:
        threshold = get_goal_threshold(user_id)
    active_units = get_effective_task_units(cursor, user_id, scope="yearly", ym_str=date_str[:7])
    if active_units > 0:
        threshold = min(threshold, max(1, min(7, active_units)))

    goal_id = ensure_yearly_goal_task(user_id, conn=conn)
    cursor.execute("""
    SELECT t.id, t.parent_id
    FROM completions c
    JOIN tasks t ON c.task_id = t.id
    WHERE c.user_id = ?
      AND c.date = ?
      AND c.completed = 1
      AND t.is_archived = 0
      AND t.scope = 'yearly'
      AND t.id != ?
    """, (user_id, date_str, goal_id))
    rows = [dict(r) for r in cursor.fetchall()]
    regular_completed = sum(1 for r in rows if r["parent_id"] is None)

    goal_state = 1 if regular_completed >= threshold else 0
    cursor.execute("""
    INSERT INTO completions (user_id, task_id, date, completed, updated_at)
    VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(task_id, date) DO UPDATE SET completed = excluded.completed, updated_at = CURRENT_TIMESTAMP
    """, (user_id, goal_id, date_str, goal_state))
    conn.commit()
    if should_close:
        conn.close()
    return bool(goal_state)

def recalculate_yearly_goals(user_id, threshold: int = None, target_year: int = None):
    conn = get_connection()
    cursor = conn.cursor()
    goal_id = ensure_yearly_goal_task(user_id, conn=conn)
    if target_year is None:
        target_year = date.today().year
    base_threshold = threshold if threshold is not None else get_goal_threshold(user_id, year=target_year, scope="yearly")
    arch_map = _get_task_archives_map(cursor, user_id)
    cursor.execute("SELECT id, title, parent_id, start_month, end_month FROM tasks WHERE user_id = ? AND scope = 'yearly' AND is_archived = 0", (user_id,))
    tasks_by_id = {r["id"]: dict(r) for r in cursor.fetchall()}

    subtasks_by_parent = {}
    for t in tasks_by_id.values():
        if t["parent_id"] is not None:
            subtasks_by_parent.setdefault(t["parent_id"], []).append(t)

    for m in range(1, 13):
        d_str = f"{int(target_year):04d}-{m:02d}-01"
        ym_str = d_str[:7]
        cursor.execute("""
        SELECT task_id FROM completions
        WHERE user_id = ? AND date = ? AND completed = 1
        """, (user_id, d_str))
        completed_ids_on_d = {r["task_id"] for r in cursor.fetchall()}

        # Sync each yearly parent task that has active subtasks in ym_str
        for p_id, sub_list in subtasks_by_parent.items():
            active_sub_ids = [s["id"] for s in sub_list if _is_task_active_for_ym(s, ym_str, arch_map, tasks_by_id)]
            if not active_sub_ids:
                continue
            all_done = 1 if all(sid in completed_ids_on_d for sid in active_sub_ids) else 0
            if (all_done == 1 and p_id not in completed_ids_on_d) or (all_done == 0 and p_id in completed_ids_on_d):
                cursor.execute("""
                INSERT INTO completions (user_id, task_id, date, completed, updated_at)
                VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
                ON CONFLICT(task_id, date) DO UPDATE SET completed = excluded.completed, updated_at = CURRENT_TIMESTAMP
                """, (user_id, p_id, d_str, all_done))
                if all_done == 1:
                    completed_ids_on_d.add(p_id)
                else:
                    completed_ids_on_d.discard(p_id)

        active_units = get_effective_task_units(cursor, user_id, scope="yearly", ym_str=ym_str)
        eff_threshold = min(base_threshold, max(1, min(7, active_units))) if active_units > 0 else base_threshold
        cnt = sum(1 for tid in completed_ids_on_d if tid in tasks_by_id and tasks_by_id[tid]["parent_id"] is None and tid != goal_id)
        new_state = 1 if cnt >= eff_threshold else 0
        cursor.execute("""
        INSERT INTO completions (user_id, task_id, date, completed, updated_at)
        VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(task_id, date) DO UPDATE SET completed = excluded.completed, updated_at = CURRENT_TIMESTAMP
        """, (user_id, goal_id, d_str, new_state))

    conn.commit()
    conn.close()

# ----------------- Tasks CRUD ----------------- #

def get_all_tasks(user_id, include_archived=False, scope="monthly"):
    conn = get_connection()
    cursor = conn.cursor()
    
    top_arch = "" if include_archived else "AND is_archived = 0"
    cursor.execute(f"""
    SELECT * FROM tasks 
    WHERE user_id = ? AND scope = ? AND parent_id IS NULL {top_arch}
    ORDER BY 
        CASE WHEN LOWER(TRIM(title)) = 'goal' THEN 0 
             WHEN LOWER(TRIM(title)) = 'full day' THEN 1 
             ELSE 2 END,
        sort_order ASC, id ASC
    """, (user_id, scope))
    parents = [dict(r) for r in cursor.fetchall()]
    
    sub_arch = "" if include_archived else "AND is_archived = 0"
    cursor.execute(f"""
    SELECT * FROM tasks 
    WHERE user_id = ? AND scope = ? AND parent_id IS NOT NULL {sub_arch}
    ORDER BY sort_order ASC, id ASC
    """, (user_id, scope))
    subtasks = [dict(r) for r in cursor.fetchall()]
    conn.close()
    
    subtasks_by_parent = {}
    for st in subtasks:
        subtasks_by_parent.setdefault(st["parent_id"], []).append(st)
        
    ordered = []
    for p in parents:
        ordered.append(p)
        if p["id"] in subtasks_by_parent:
            ordered.extend(subtasks_by_parent[p["id"]])
            
    return ordered

def _check_duplicate_task(cursor, user_id, scope, title, category, parent_id=None, exclude_task_id=None):
    clean_title = (title or "").strip()
    if not clean_title:
        return
    params = [user_id, scope]
    if parent_id is not None:
        sql = """
            SELECT id, title, category FROM tasks
            WHERE user_id = ? AND scope = ? AND parent_id = ?
              AND is_archived = 0 AND LOWER(TRIM(title)) = LOWER(?)
        """
        params.extend([parent_id, clean_title])
    else:
        clean_cat = (category or "").strip()
        sql = """
            SELECT id, title, category FROM tasks
            WHERE user_id = ? AND scope = ? AND parent_id IS NULL
              AND is_archived = 0 AND LOWER(TRIM(category)) = LOWER(?)
              AND LOWER(TRIM(title)) = LOWER(?)
        """
        params.extend([clean_cat, clean_title])
    if exclude_task_id is not None:
        sql += " AND id != ?"
        params.append(exclude_task_id)
    sql += " LIMIT 1"
    cursor.execute(sql, params)
    dup = cursor.fetchone()
    if dup:
        if parent_id is not None:
            cursor.execute("SELECT title FROM tasks WHERE id = ? AND user_id = ? LIMIT 1", (parent_id, user_id))
            p_row = cursor.fetchone()
            parent_title = p_row["title"].strip() if p_row and p_row["title"] else "parent task"
            raise ValueError(f"A subtask named '{dup['title']}' already exists under '{parent_title}'.")
        cat_label = dup["category"] or (category or "").strip()
        raise ValueError(f"A task named '{dup['title']}' already exists in '{cat_label}'.")


def add_task(user_id, title, category="General", parent_id=None, scope="monthly", start_month=None, end_month=None, description=""):
    scope = "yearly" if scope == "yearly" else "monthly"
    clean_description = str(description or "").strip()[:1000]
    clean_title = title.strip().lower()
    if clean_title in ("goal", "full day"):
        raise ValueError(f"Cannot create task named '{title}'. It is a reserved system task.")

    sm, em = _validate_ym_range(start_month, end_month)
        
    conn = get_connection()
    cursor = conn.cursor()
    
    if parent_id is not None:
        try:
            parent_id = int(parent_id)
        except (ValueError, TypeError):
            conn.close()
            raise ValueError("Invalid parent task ID.")
            
        cursor.execute("SELECT * FROM tasks WHERE id = ? AND user_id = ? AND scope = ? AND is_archived = 0", (parent_id, user_id, scope))
        parent_task = cursor.fetchone()
        if not parent_task:
            conn.close()
            raise ValueError("Parent task does not exist or is archived.")
            
        p_clean = parent_task["title"].strip().lower()
        if p_clean in ("goal", "full day"):
            conn.close()
            raise ValueError("Cannot create subtasks for system tasks (Goal or Full Day).")
            
        # Strict level-1 nesting constraint
        if parent_task["parent_id"] is not None:
            conn.close()
            raise ValueError("Subtasks cannot have nested subtasks (maximum 1 level of nesting allowed).")
            
        category = ""
        color = parent_task["color"] or "#94a3b8"
    else:
        category = category.strip()
        color_map = get_category_color_map(user_id)
        color = color_map.get(category, "#3b82f6")

    try:
        _check_duplicate_task(cursor, user_id, scope, title, category, parent_id=parent_id)
    except ValueError:
        conn.close()
        raise

    cursor.execute("SELECT COALESCE(MAX(sort_order), 1) + 1 AS next_order FROM tasks WHERE user_id = ? AND scope = ?", (user_id, scope))
    next_order = cursor.fetchone()["next_order"]
    
    cursor.execute("""
    INSERT INTO tasks (user_id, title, category, color, icon, target_frequency, sort_order, parent_id, scope, start_month, end_month, description)
    VALUES (?, ?, ?, ?, 'check-circle', ?, ?, ?, ?, ?, ?, ?)
    """, (user_id, title.strip(), category, color, "yearly" if scope == "yearly" else "daily", next_order, parent_id, scope, sm, em, clean_description))
    task_id = cursor.lastrowid
    conn.commit()
    
    cursor.execute("SELECT * FROM tasks WHERE id = ? AND user_id = ?", (task_id, user_id))
    task = dict(cursor.fetchone())
    conn.close()
    return task

def update_task(user_id, task_id, title=None, category=None, is_archived=None, start_month=_UNSET, end_month=_UNSET, description=_UNSET):
    conn = get_connection()
    cursor = conn.cursor()
    
    cursor.execute("SELECT * FROM tasks WHERE id = ? AND user_id = ?", (task_id, user_id))
    existing = cursor.fetchone()
    if not existing:
        conn.close()
        return None
        
    clean_title = existing["title"].strip().lower()
    is_protected = clean_title in ("goal", "full day")
    is_subtask = existing["parent_id"] is not None
    
    if is_protected and is_archived:
        conn.close()
        raise ValueError(f"The '{existing['title']}' task cannot be deleted or archived.")
        
    fields = []
    values = []
    if title is not None:
        if is_protected and title.strip().lower() != clean_title:
            conn.close()
            raise ValueError(f"Cannot rename the reserved '{existing['title']}' task.")
        fields.append("title = ?")
        values.append(title.strip())
        
    if category is not None and not is_subtask:
        cat = category.strip()
        color_map = get_category_color_map(user_id)
        color = color_map.get(cat, "#3b82f6")
        fields.append("category = ?")
        values.append(cat)
        fields.append("color = ?")
        values.append(color)
            
    if is_archived is not None and not is_protected:
        fields.append("is_archived = ?")
        values.append(1 if is_archived else 0)

    if description is not _UNSET and not is_protected:
        fields.append("description = ?")
        values.append(str(description or "").strip()[:1000])

    if (start_month is not _UNSET or end_month is not _UNSET) and not is_protected:
        eff_sm = existing["start_month"] if start_month is _UNSET else start_month
        eff_em = existing["end_month"] if end_month is _UNSET else end_month
        sm, em = _validate_ym_range(eff_sm, eff_em)
        fields.append("start_month = ?")
        values.append(sm)
        fields.append("end_month = ?")
        values.append(em)
        
    if not fields:
        conn.close()
        return dict(existing)

    eff_title = title.strip() if title is not None else existing["title"]
    eff_category = category.strip() if (category is not None and not is_subtask) else existing["category"]
    eff_archived = (1 if is_archived else 0) if (is_archived is not None and not is_protected) else existing["is_archived"]
    if eff_archived == 0:
        try:
            _check_duplicate_task(
                cursor,
                user_id,
                existing["scope"],
                eff_title,
                eff_category,
                parent_id=existing["parent_id"],
                exclude_task_id=task_id
            )
        except ValueError:
            conn.close()
            raise

    values.append(task_id)
    values.append(user_id)
    sql = f"UPDATE tasks SET {', '.join(fields)} WHERE id = ? AND user_id = ?"
    cursor.execute(sql, values)
    
    if is_archived and not is_subtask:
        cursor.execute("UPDATE tasks SET is_archived = 1 WHERE parent_id = ? AND user_id = ?", (task_id, user_id))
        
    conn.commit()
    
    cursor.execute("SELECT * FROM tasks WHERE id = ? AND user_id = ?", (task_id, user_id))
    row = cursor.fetchone()
    conn.close()
    return dict(row) if row else None

def delete_task(user_id, task_id, hard_delete=False):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT title, parent_id FROM tasks WHERE id = ? AND user_id = ?", (task_id, user_id))
    row = cursor.fetchone()
    if not row:
        conn.close()
        return False
        
    if row["title"].strip().lower() in ("goal", "full day"):
        conn.close()
        raise ValueError(f"The '{row['title']}' task cannot be deleted.")
        
    if hard_delete:
        cursor.execute("DELETE FROM completions WHERE user_id = ? AND (task_id = ? OR task_id IN (SELECT id FROM tasks WHERE parent_id = ? AND user_id = ?))", (user_id, task_id, task_id, user_id))
        cursor.execute("DELETE FROM tasks WHERE parent_id = ? AND user_id = ?", (task_id, user_id))
        cursor.execute("DELETE FROM tasks WHERE id = ? AND user_id = ?", (task_id, user_id))
    else:
        cursor.execute("UPDATE tasks SET is_archived = 1 WHERE user_id = ? AND (id = ? OR parent_id = ?)", (user_id, task_id, task_id))
        
    conn.commit()
    conn.close()
    return True


# ----------------- Analytics, Profile Views & Online Presence ----------------- #

def is_user_admin(user_id: int) -> bool:
    if not user_id:
        return False
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT username, is_admin FROM users WHERE id = ?", (user_id,))
    row = cursor.fetchone()
    conn.close()
    if not row:
        return False
    if row["is_admin"]:
        return True
    env_admin = os.environ.get("GOALPLANNER_ADMIN_USERNAME", "").strip().lower()
    if env_admin and (row["username"] or "").strip().lower() == env_admin:
        return True
    return False


def set_user_admin(username: str, is_admin: bool = True) -> bool:
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("UPDATE users SET is_admin = ? WHERE LOWER(username) = LOWER(?)", (1 if is_admin else 0, username.strip()))
    changed = cursor.rowcount > 0
    conn.commit()
    conn.close()
    return changed


def record_visitor_heartbeat(visitor_key: str, user_id: int = None, watching_user_id: int = None):
    now_iso = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
    prune_iso = (datetime.utcnow() - timedelta(minutes=15)).strftime("%Y-%m-%d %H:%M:%S")
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
        INSERT INTO active_visitors (visitor_key, user_id, watching_user_id, last_seen_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(visitor_key) DO UPDATE SET
            user_id = COALESCE(excluded.user_id, active_visitors.user_id),
            watching_user_id = excluded.watching_user_id,
            last_seen_at = excluded.last_seen_at
    """, (visitor_key, user_id, watching_user_id, now_iso))
    if user_id:
        cursor.execute("UPDATE users SET last_seen_at = ? WHERE id = ?", (now_iso, user_id))
    cursor.execute("DELETE FROM active_visitors WHERE last_seen_at < ?", (prune_iso,))
    conn.commit()
    conn.close()


def get_profile_watching_count(profile_user_id: int, window_minutes: int = 5) -> int:
    online_since = (datetime.utcnow() - timedelta(minutes=window_minutes)).strftime("%Y-%m-%d %H:%M:%S")
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute(
        "SELECT COUNT(*) AS cnt FROM active_visitors WHERE watching_user_id = ? AND last_seen_at >= ?",
        (profile_user_id, online_since)
    )
    cnt = cursor.fetchone()["cnt"]
    conn.close()
    return int(cnt)


def record_profile_view(profile_user_id: int, viewer_key: str) -> int:
    now_dt = datetime.utcnow()
    now_iso = now_dt.strftime("%Y-%m-%d %H:%M:%S")
    dedup_since = (now_dt - timedelta(minutes=30)).strftime("%Y-%m-%d %H:%M:%S")
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
        SELECT 1 FROM profile_view_events
        WHERE profile_user_id = ? AND viewer_key = ? AND viewed_at >= ?
        LIMIT 1
    """, (profile_user_id, viewer_key, dedup_since))
    already_counted = cursor.fetchone() is not None
    if not already_counted:
        cursor.execute(
            "INSERT INTO profile_view_events (profile_user_id, viewer_key, viewed_at) VALUES (?, ?, ?)",
            (profile_user_id, viewer_key, now_iso)
        )
        cursor.execute(
            "UPDATE users SET profile_views = COALESCE(profile_views, 0) + 1 WHERE id = ?",
            (profile_user_id,)
        )
        conn.commit()
    cursor.execute("SELECT COALESCE(profile_views, 0) AS views FROM users WHERE id = ?", (profile_user_id,))
    row = cursor.fetchone()
    conn.close()
    return int(row["views"]) if row else 0


def get_admin_analytics() -> dict:
    now_dt = datetime.utcnow()
    online_since = (now_dt - timedelta(minutes=5)).strftime("%Y-%m-%d %H:%M:%S")
    day_since = (now_dt - timedelta(days=1)).strftime("%Y-%m-%d %H:%M:%S")
    range_cutoffs = {
        "1d": (now_dt - timedelta(days=1)).strftime("%Y-%m-%d %H:%M:%S"),
        "7d": (now_dt - timedelta(days=7)).strftime("%Y-%m-%d %H:%M:%S"),
        "1m": (now_dt - timedelta(days=30)).strftime("%Y-%m-%d %H:%M:%S"),
        "3m": (now_dt - timedelta(days=90)).strftime("%Y-%m-%d %H:%M:%S"),
        "6m": (now_dt - timedelta(days=180)).strftime("%Y-%m-%d %H:%M:%S"),
        "1y": (now_dt - timedelta(days=365)).strftime("%Y-%m-%d %H:%M:%S"),
    }
    week_since = range_cutoffs["7d"]

    conn = get_connection()
    cursor = conn.cursor()

    cursor.execute("SELECT COUNT(*) AS cnt FROM active_visitors WHERE last_seen_at >= ?", (online_since,))
    online_visitors = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(DISTINCT user_id) AS cnt FROM active_visitors WHERE user_id IS NOT NULL AND last_seen_at >= ?", (online_since,))
    online_users = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM users")
    total_users = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM users WHERE last_seen_at >= ?", (day_since,))
    dau = cursor.fetchone()["cnt"]

    active_users_by_range = {"24h": dau, "all": total_users}
    new_users_by_range = {"all": total_users}
    for key, cutoff in range_cutoffs.items():
        cursor.execute("SELECT COUNT(*) AS cnt FROM users WHERE last_seen_at >= ?", (cutoff,))
        active_users_by_range[key] = cursor.fetchone()["cnt"]
        cursor.execute("SELECT COUNT(*) AS cnt FROM users WHERE created_at >= ?", (cutoff,))
        new_users_by_range[key] = cursor.fetchone()["cnt"]

    wau = active_users_by_range["7d"]
    mau = active_users_by_range["1m"]
    new_users_7d = new_users_by_range["7d"]

    cursor.execute("SELECT COALESCE(SUM(profile_views), 0) AS cnt FROM users")
    total_profile_views = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM profile_view_events WHERE viewed_at >= ?", (week_since,))
    profile_views_7d = cursor.fetchone()["cnt"]

    cursor.execute("""
        SELECT DATE(viewed_at) AS day, COUNT(*) AS cnt
        FROM profile_view_events
        WHERE viewed_at >= '2026-11-24 00:00:00'
        GROUP BY DATE(viewed_at)
        ORDER BY day ASC
    """)
    profile_views_daily = [{"date": r["day"], "views": r["cnt"]} for r in cursor.fetchall() if r["day"]]

    cursor.execute("""
        SELECT DATE(created_at) AS day, COUNT(*) AS cnt
        FROM users
        WHERE created_at >= '2026-11-24 00:00:00'
        GROUP BY DATE(created_at)
        ORDER BY day ASC
    """)
    new_users_daily = [{"date": r["day"], "value": r["cnt"]} for r in cursor.fetchall() if r["day"]]

    cursor.execute("""
        SELECT day, COUNT(DISTINCT user_id) AS cnt FROM (
            SELECT date AS day, user_id FROM completions WHERE completed = 1 AND date >= '2026-11-24'
            UNION
            SELECT DATE(last_seen_at) AS day, id AS user_id FROM users WHERE last_seen_at IS NOT NULL AND last_seen_at >= '2026-11-24 00:00:00'
        )
        GROUP BY day
        ORDER BY day ASC
    """)
    active_users_daily = [{"date": r["day"], "value": r["cnt"]} for r in cursor.fetchall() if r["day"]]

    cursor.execute("SELECT COUNT(*) AS cnt FROM tasks WHERE is_archived = 0 AND LOWER(TRIM(title)) NOT IN ('goal', 'full day')")
    total_habits = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM completions WHERE completed = 1")
    total_completions = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM checklist_items")
    total_checklist_items = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM checklist_items WHERE is_completed = 1")
    completed_checklist_items = cursor.fetchone()["cnt"]

    cursor.execute("""
        SELECT username, COALESCE(display_name, username) AS display_name,
               COALESCE(profile_views, 0) AS profile_views, last_seen_at, created_at
        FROM users
        ORDER BY COALESCE(profile_views, 0) DESC, id ASC
        LIMIT 100
    """)
    top_profiles = [dict(r) for r in cursor.fetchall()]

    cursor.execute("""
        SELECT username, COALESCE(display_name, username) AS display_name,
               COALESCE(profile_views, 0) AS profile_views, last_seen_at, created_at
        FROM users
        ORDER BY COALESCE(last_seen_at, created_at) DESC, id DESC
        LIMIT 100
    """)
    recent_users = [dict(r) for r in cursor.fetchall()]

    conn.close()
    return {
        "online_visitors": online_visitors,
        "online_users": online_users,
        "total_users": total_users,
        "dau": dau,
        "wau": wau,
        "mau": mau,
        "new_users_7d": new_users_7d,
        "new_users_by_range": new_users_by_range,
        "active_users_by_range": active_users_by_range,
        "total_profile_views": total_profile_views,
        "profile_views_7d": profile_views_7d,
        "profile_views_daily": profile_views_daily,
        "new_users_daily": new_users_daily,
        "active_users_daily": active_users_daily,
        "total_habits": total_habits,
        "total_completions": total_completions,
        "total_checklist_items": total_checklist_items,
        "completed_checklist_items": completed_checklist_items,
        "top_profiles": top_profiles,
        "recent_users": recent_users,
    }

def archive_task_period(user_id, task_id, start_month=None, end_month=None):
    sm, em = _validate_ym_range(start_month, end_month)
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT id, title, scope FROM tasks WHERE id = ? AND user_id = ? AND is_archived = 0", (task_id, user_id))
    row = cursor.fetchone()
    if not row:
        conn.close()
        raise ValueError("Task not found.")
    if row["title"].strip().lower() in ("goal", "full day"):
        conn.close()
        raise ValueError(f"The '{row['title']}' task cannot be archived.")
    cursor.execute("""
    INSERT INTO task_archives (user_id, task_id, start_month, end_month)
    VALUES (?, ?, ?, ?)
    """, (user_id, task_id, sm, em))
    archive_id = cursor.lastrowid
    conn.commit()
    t_scope = row["scope"] or "monthly"
    conn.close()

    if t_scope == "yearly":
        recalculate_yearly_goals(user_id)
    else:
        recalculate_all_goals(user_id)
    return {
        "id": archive_id,
        "task_id": task_id,
        "start_month": sm,
        "end_month": em,
        "label": _format_archive_period_label(sm, em, scope=t_scope)
    }

def update_task_archive_period(user_id, archive_id, start_month=None, end_month=None):
    sm, em = _validate_ym_range(start_month, end_month)
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
    SELECT ta.id, ta.task_id, t.scope
    FROM task_archives ta
    JOIN tasks t ON ta.task_id = t.id
    WHERE ta.id = ? AND ta.user_id = ?
    """, (archive_id, user_id))
    row = cursor.fetchone()
    if not row:
        conn.close()
        return None
    cursor.execute("""
    UPDATE task_archives
    SET start_month = ?, end_month = ?
    WHERE id = ? AND user_id = ?
    """, (sm, em, archive_id, user_id))
    conn.commit()
    t_scope = row["scope"] or "monthly"
    t_id = row["task_id"]
    conn.close()

    if t_scope == "yearly":
        recalculate_yearly_goals(user_id)
    else:
        recalculate_all_goals(user_id)
    return {
        "id": archive_id,
        "task_id": t_id,
        "start_month": sm,
        "end_month": em,
        "label": _format_archive_period_label(sm, em, scope=t_scope)
    }

def unarchive_task_period(user_id, archive_id):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
    SELECT ta.id, t.scope
    FROM task_archives ta
    JOIN tasks t ON ta.task_id = t.id
    WHERE ta.id = ? AND ta.user_id = ?
    """, (archive_id, user_id))
    row = cursor.fetchone()
    if not row:
        conn.close()
        return False
    t_scope = row["scope"] or "monthly"
    cursor.execute("DELETE FROM task_archives WHERE id = ? AND user_id = ?", (archive_id, user_id))
    conn.commit()
    conn.close()

    if t_scope == "yearly":
        recalculate_yearly_goals(user_id)
    else:
        recalculate_all_goals(user_id)
    return True

def get_deleted_tasks(user_id):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
    SELECT t.*, p.title AS parent_title
    FROM tasks t
    LEFT JOIN tasks p ON t.parent_id = p.id AND p.user_id = t.user_id
    WHERE t.user_id = ? AND t.is_archived = 1
    ORDER BY t.id DESC
    """, (user_id,))
    rows = [dict(r) for r in cursor.fetchall()]
    conn.close()
    return rows

def restore_task(user_id, task_id):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT id, title, category, parent_id, scope FROM tasks WHERE id = ? AND user_id = ?", (task_id, user_id))
    row = cursor.fetchone()
    if not row:
        conn.close()
        return False

    try:
        _check_duplicate_task(
            cursor,
            user_id,
            row["scope"],
            row["title"],
            row["category"],
            parent_id=row["parent_id"],
            exclude_task_id=task_id
        )
        if row["parent_id"]:
            cursor.execute("SELECT id, title, category, parent_id, scope, is_archived FROM tasks WHERE id = ? AND user_id = ?", (row["parent_id"], user_id))
            parent_row = cursor.fetchone()
            if parent_row and parent_row["is_archived"]:
                _check_duplicate_task(
                    cursor,
                    user_id,
                    parent_row["scope"],
                    parent_row["title"],
                    parent_row["category"],
                    parent_id=parent_row["parent_id"],
                    exclude_task_id=parent_row["id"]
                )
    except ValueError:
        conn.close()
        raise

    # Restore the task itself
    cursor.execute("UPDATE tasks SET is_archived = 0 WHERE id = ? AND user_id = ?", (task_id, user_id))
    # If it is a subtask whose parent is archived, restore parent as well so it appears in the grid
    if row["parent_id"]:
        cursor.execute("UPDATE tasks SET is_archived = 0 WHERE id = ? AND user_id = ?", (row["parent_id"], user_id))
    else:
        # If it's a parent task, also restore its archived subtasks
        cursor.execute("UPDATE tasks SET is_archived = 0 WHERE parent_id = ? AND user_id = ?", (task_id, user_id))
        
    conn.commit()
    conn.close()
    
    recalculate_all_goals(user_id)
    return True

def reorder_tasks(user_id, task_ids):
    conn = get_connection()
    cursor = conn.cursor()
    
    cursor.execute("SELECT id FROM tasks WHERE user_id = ? AND LOWER(TRIM(title)) = 'goal' AND is_archived = 0 LIMIT 1", (user_id,))
    goal_row = cursor.fetchone()
    goal_id = goal_row["id"] if goal_row else None
    
    cursor.execute("SELECT id FROM tasks WHERE user_id = ? AND LOWER(TRIM(title)) = 'full day' AND is_archived = 0 LIMIT 1", (user_id,))
    full_day_row = cursor.fetchone()
    full_day_id = full_day_row["id"] if full_day_row else None

    if goal_id:
        cursor.execute("UPDATE tasks SET sort_order = 0 WHERE id = ? AND user_id = ?", (goal_id, user_id))
    if full_day_id:
        cursor.execute("UPDATE tasks SET sort_order = 1 WHERE id = ? AND user_id = ?", (full_day_id, user_id))

    order_idx = 2
    for t_id in task_ids:
        if t_id not in (goal_id, full_day_id):
            cursor.execute("UPDATE tasks SET sort_order = ? WHERE id = ? AND user_id = ?", (order_idx, t_id, user_id))
            order_idx += 1
            
    if task_ids:
        placeholders = ",".join("?" for _ in task_ids)
        cursor.execute(f"""
        SELECT id FROM tasks 
        WHERE user_id = ? AND parent_id IS NULL AND id NOT IN ({placeholders}) 
          AND LOWER(TRIM(title)) NOT IN ('goal', 'full day')
        ORDER BY sort_order ASC, id ASC
        """, [user_id] + task_ids)
        for r in cursor.fetchall():
            cursor.execute("UPDATE tasks SET sort_order = ? WHERE id = ? AND user_id = ?", (order_idx, r["id"], user_id))
            order_idx += 1

    conn.commit()
    conn.close()
    return True


# ----------------- Analytics, Profile Views & Online Presence ----------------- #

def is_user_admin(user_id: int) -> bool:
    if not user_id:
        return False
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT username, is_admin FROM users WHERE id = ?", (user_id,))
    row = cursor.fetchone()
    conn.close()
    if not row:
        return False
    if row["is_admin"]:
        return True
    env_admin = os.environ.get("GOALPLANNER_ADMIN_USERNAME", "").strip().lower()
    if env_admin and (row["username"] or "").strip().lower() == env_admin:
        return True
    return False


def set_user_admin(username: str, is_admin: bool = True) -> bool:
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("UPDATE users SET is_admin = ? WHERE LOWER(username) = LOWER(?)", (1 if is_admin else 0, username.strip()))
    changed = cursor.rowcount > 0
    conn.commit()
    conn.close()
    return changed


def record_visitor_heartbeat(visitor_key: str, user_id: int = None, watching_user_id: int = None):
    now_iso = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
    prune_iso = (datetime.utcnow() - timedelta(minutes=15)).strftime("%Y-%m-%d %H:%M:%S")
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
        INSERT INTO active_visitors (visitor_key, user_id, watching_user_id, last_seen_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(visitor_key) DO UPDATE SET
            user_id = COALESCE(excluded.user_id, active_visitors.user_id),
            watching_user_id = excluded.watching_user_id,
            last_seen_at = excluded.last_seen_at
    """, (visitor_key, user_id, watching_user_id, now_iso))
    if user_id:
        cursor.execute("UPDATE users SET last_seen_at = ? WHERE id = ?", (now_iso, user_id))
    cursor.execute("DELETE FROM active_visitors WHERE last_seen_at < ?", (prune_iso,))
    conn.commit()
    conn.close()


def get_profile_watching_count(profile_user_id: int, window_minutes: int = 5) -> int:
    online_since = (datetime.utcnow() - timedelta(minutes=window_minutes)).strftime("%Y-%m-%d %H:%M:%S")
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute(
        "SELECT COUNT(*) AS cnt FROM active_visitors WHERE watching_user_id = ? AND last_seen_at >= ?",
        (profile_user_id, online_since)
    )
    cnt = cursor.fetchone()["cnt"]
    conn.close()
    return int(cnt)


def record_profile_view(profile_user_id: int, viewer_key: str) -> int:
    now_dt = datetime.utcnow()
    now_iso = now_dt.strftime("%Y-%m-%d %H:%M:%S")
    dedup_since = (now_dt - timedelta(minutes=30)).strftime("%Y-%m-%d %H:%M:%S")
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
        SELECT 1 FROM profile_view_events
        WHERE profile_user_id = ? AND viewer_key = ? AND viewed_at >= ?
        LIMIT 1
    """, (profile_user_id, viewer_key, dedup_since))
    already_counted = cursor.fetchone() is not None
    if not already_counted:
        cursor.execute(
            "INSERT INTO profile_view_events (profile_user_id, viewer_key, viewed_at) VALUES (?, ?, ?)",
            (profile_user_id, viewer_key, now_iso)
        )
        cursor.execute(
            "UPDATE users SET profile_views = COALESCE(profile_views, 0) + 1 WHERE id = ?",
            (profile_user_id,)
        )
        conn.commit()
    cursor.execute("SELECT COALESCE(profile_views, 0) AS views FROM users WHERE id = ?", (profile_user_id,))
    row = cursor.fetchone()
    conn.close()
    return int(row["views"]) if row else 0


def get_admin_analytics() -> dict:
    now_dt = datetime.utcnow()
    online_since = (now_dt - timedelta(minutes=5)).strftime("%Y-%m-%d %H:%M:%S")
    day_since = (now_dt - timedelta(days=1)).strftime("%Y-%m-%d %H:%M:%S")
    range_cutoffs = {
        "1d": (now_dt - timedelta(days=1)).strftime("%Y-%m-%d %H:%M:%S"),
        "7d": (now_dt - timedelta(days=7)).strftime("%Y-%m-%d %H:%M:%S"),
        "1m": (now_dt - timedelta(days=30)).strftime("%Y-%m-%d %H:%M:%S"),
        "3m": (now_dt - timedelta(days=90)).strftime("%Y-%m-%d %H:%M:%S"),
        "6m": (now_dt - timedelta(days=180)).strftime("%Y-%m-%d %H:%M:%S"),
        "1y": (now_dt - timedelta(days=365)).strftime("%Y-%m-%d %H:%M:%S"),
    }
    week_since = range_cutoffs["7d"]

    conn = get_connection()
    cursor = conn.cursor()

    cursor.execute("SELECT COUNT(*) AS cnt FROM active_visitors WHERE last_seen_at >= ?", (online_since,))
    online_visitors = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(DISTINCT user_id) AS cnt FROM active_visitors WHERE user_id IS NOT NULL AND last_seen_at >= ?", (online_since,))
    online_users = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM users")
    total_users = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM users WHERE last_seen_at >= ?", (day_since,))
    dau = cursor.fetchone()["cnt"]

    active_users_by_range = {"24h": dau, "all": total_users}
    new_users_by_range = {"all": total_users}
    for key, cutoff in range_cutoffs.items():
        cursor.execute("SELECT COUNT(*) AS cnt FROM users WHERE last_seen_at >= ?", (cutoff,))
        active_users_by_range[key] = cursor.fetchone()["cnt"]
        cursor.execute("SELECT COUNT(*) AS cnt FROM users WHERE created_at >= ?", (cutoff,))
        new_users_by_range[key] = cursor.fetchone()["cnt"]

    wau = active_users_by_range["7d"]
    mau = active_users_by_range["1m"]
    new_users_7d = new_users_by_range["7d"]

    cursor.execute("SELECT COALESCE(SUM(profile_views), 0) AS cnt FROM users")
    total_profile_views = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM profile_view_events WHERE viewed_at >= ?", (week_since,))
    profile_views_7d = cursor.fetchone()["cnt"]

    cursor.execute("""
        SELECT DATE(viewed_at) AS day, COUNT(*) AS cnt
        FROM profile_view_events
        WHERE viewed_at >= '2026-11-24 00:00:00'
        GROUP BY DATE(viewed_at)
        ORDER BY day ASC
    """)
    profile_views_daily = [{"date": r["day"], "views": r["cnt"]} for r in cursor.fetchall() if r["day"]]

    cursor.execute("""
        SELECT DATE(created_at) AS day, COUNT(*) AS cnt
        FROM users
        WHERE created_at >= '2026-11-24 00:00:00'
        GROUP BY DATE(created_at)
        ORDER BY day ASC
    """)
    new_users_daily = [{"date": r["day"], "value": r["cnt"]} for r in cursor.fetchall() if r["day"]]

    cursor.execute("""
        SELECT day, COUNT(DISTINCT user_id) AS cnt FROM (
            SELECT date AS day, user_id FROM completions WHERE completed = 1 AND date >= '2026-11-24'
            UNION
            SELECT DATE(last_seen_at) AS day, id AS user_id FROM users WHERE last_seen_at IS NOT NULL AND last_seen_at >= '2026-11-24 00:00:00'
        )
        GROUP BY day
        ORDER BY day ASC
    """)
    active_users_daily = [{"date": r["day"], "value": r["cnt"]} for r in cursor.fetchall() if r["day"]]

    cursor.execute("SELECT COUNT(*) AS cnt FROM tasks WHERE is_archived = 0 AND LOWER(TRIM(title)) NOT IN ('goal', 'full day')")
    total_habits = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM completions WHERE completed = 1")
    total_completions = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM checklist_items")
    total_checklist_items = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM checklist_items WHERE is_completed = 1")
    completed_checklist_items = cursor.fetchone()["cnt"]

    cursor.execute("""
        SELECT username, COALESCE(display_name, username) AS display_name,
               COALESCE(profile_views, 0) AS profile_views, last_seen_at, created_at
        FROM users
        ORDER BY COALESCE(profile_views, 0) DESC, id ASC
        LIMIT 100
    """)
    top_profiles = [dict(r) for r in cursor.fetchall()]

    cursor.execute("""
        SELECT username, COALESCE(display_name, username) AS display_name,
               COALESCE(profile_views, 0) AS profile_views, last_seen_at, created_at
        FROM users
        ORDER BY COALESCE(last_seen_at, created_at) DESC, id DESC
        LIMIT 100
    """)
    recent_users = [dict(r) for r in cursor.fetchall()]

    conn.close()
    return {
        "online_visitors": online_visitors,
        "online_users": online_users,
        "total_users": total_users,
        "dau": dau,
        "wau": wau,
        "mau": mau,
        "new_users_7d": new_users_7d,
        "new_users_by_range": new_users_by_range,
        "active_users_by_range": active_users_by_range,
        "total_profile_views": total_profile_views,
        "profile_views_7d": profile_views_7d,
        "profile_views_daily": profile_views_daily,
        "new_users_daily": new_users_daily,
        "active_users_daily": active_users_daily,
        "total_habits": total_habits,
        "total_completions": total_completions,
        "total_checklist_items": total_checklist_items,
        "completed_checklist_items": completed_checklist_items,
        "top_profiles": top_profiles,
        "recent_users": recent_users,
    }

# ----------------- Completions & Matrix ----------------- #

def toggle_completion(user_id, task_id, date_str, target_state=None):
    conn = get_connection()
    cursor = conn.cursor()
    
    cursor.execute("SELECT id, title, parent_id, scope FROM tasks WHERE id = ? AND user_id = ?", (task_id, user_id))
    task_row = cursor.fetchone()
    if not task_row:
        conn.close()
        raise ValueError("Task not found")
    task_scope = task_row["scope"] or "monthly"
        
    t_clean = task_row["title"].strip().lower()
    if t_clean == "goal":
        conn.close()
        raise ValueError("The 'Goal' main task is automated and cannot be manually toggled.")
        
    cursor.execute("SELECT completed FROM completions WHERE user_id = ? AND task_id = ? AND date = ?", (user_id, task_id, date_str))
    row = cursor.fetchone()
    
    if target_state is not None:
        new_state = 1 if target_state else 0
    else:
        new_state = 0 if (row and row["completed"] == 1) else 1

    # Parent-Subtask rule:
    # - Monthly: cannot uncheck a parent task while any active subtask is checked
    # - Yearly: cannot uncheck a parent task while ALL active subtasks in that month are checked
    if task_row["parent_id"] is None and new_state == 0 and t_clean not in ("goal", "full day"):
        cursor.execute("""
        SELECT id, title, parent_id, start_month, end_month
        FROM tasks
        WHERE user_id = ? AND parent_id = ? AND is_archived = 0
        """, (user_id, task_id))
        sub_rows = [dict(r) for r in cursor.fetchall()]
        if task_scope == "yearly":
            arch_map = _get_task_archives_map(cursor, user_id)
            cursor.execute("SELECT id, title, parent_id, start_month, end_month FROM tasks WHERE id = ? AND user_id = ?", (task_id, user_id))
            p_row_dict = dict(cursor.fetchone())
            tasks_by_id = {p_row_dict["id"]: p_row_dict, **{s["id"]: s for s in sub_rows}}
            ym_str = date_str[:7]
            active_sub_ids = [s["id"] for s in sub_rows if _is_task_active_for_ym(s, ym_str, arch_map, tasks_by_id)]
            if active_sub_ids:
                placeholders_sub = ",".join("?" for _ in active_sub_ids)
                cursor.execute(f"""
                SELECT COUNT(*) AS cnt FROM completions
                WHERE user_id = ? AND task_id IN ({placeholders_sub}) AND date = ? AND completed = 1
                """, [user_id] + active_sub_ids + [date_str])
                if cursor.fetchone()["cnt"] >= len(active_sub_ids):
                    conn.close()
                    raise ValueError("Cannot uncheck a task while all of its subtasks are checked.")
        else:
            cursor.execute("""
            SELECT COUNT(*) AS cnt
            FROM completions c
            JOIN tasks t ON c.task_id = t.id
            WHERE c.user_id = ?
              AND t.parent_id = ?
              AND t.is_archived = 0
              AND c.date = ?
              AND c.completed = 1
            """, (user_id, task_id, date_str))
            if cursor.fetchone()["cnt"] > 0:
                conn.close()
                raise ValueError("Cannot uncheck a task while any of its subtasks are checked.")

    # Full Day rule: Full Day cannot be checked if 0 regular tasks are completed on that date
    if t_clean == "full day" and new_state == 1:
        cursor.execute(f"""
        SELECT t.id, t.parent_id
        FROM completions c
        JOIN tasks t ON c.task_id = t.id
        WHERE c.user_id = ?
          AND c.date = ?
          AND c.completed = 1
          AND t.is_archived = 0
          AND LOWER(TRIM(t.title)) NOT IN ('goal', 'full day')
        """, (user_id, date_str))
        rows = cursor.fetchall()
        subtask_parents = {r["parent_id"] for r in rows if r["parent_id"] is not None}
        regular_completed = sum(1 for r in rows if r["parent_id"] is not None) + \
                            sum(1 for r in rows if r["parent_id"] is None and r["id"] not in subtask_parents)
        if regular_completed == 0:
            conn.close()
            raise ValueError("At least 1 habit must be checked before marking Full Day.")
        
    if row:
        cursor.execute("""
        UPDATE completions 
        SET completed = ?, updated_at = CURRENT_TIMESTAMP 
        WHERE user_id = ? AND task_id = ? AND date = ?
        """, (new_state, user_id, task_id, date_str))
    else:
        cursor.execute("""
        INSERT INTO completions (user_id, task_id, date, completed)
        VALUES (?, ?, ?, ?)
        """, (user_id, task_id, date_str, new_state))
        
    # Automatic parent tick:
    # - Monthly: ticking any subtask automatically ticks the parent
    # - Yearly: parent is ticked automatically iff ALL active subtasks in that month are ticked
    parent_id = task_row["parent_id"]
    if parent_id:
        if task_scope == "yearly":
            cursor.execute("""
            SELECT id, title, parent_id, start_month, end_month
            FROM tasks
            WHERE user_id = ? AND parent_id = ? AND is_archived = 0
            """, (user_id, parent_id))
            sub_rows = [dict(r) for r in cursor.fetchall()]
            arch_map = _get_task_archives_map(cursor, user_id)
            cursor.execute("SELECT id, title, parent_id, start_month, end_month FROM tasks WHERE id = ? AND user_id = ?", (parent_id, user_id))
            p_row_dict = dict(cursor.fetchone())
            tasks_by_id = {p_row_dict["id"]: p_row_dict, **{s["id"]: s for s in sub_rows}}
            ym_str = date_str[:7]
            active_sub_ids = [s["id"] for s in sub_rows if _is_task_active_for_ym(s, ym_str, arch_map, tasks_by_id)]
            all_sub_done = 0
            if active_sub_ids:
                placeholders_sub = ",".join("?" for _ in active_sub_ids)
                cursor.execute(f"""
                SELECT COUNT(*) AS cnt FROM completions
                WHERE user_id = ? AND task_id IN ({placeholders_sub}) AND date = ? AND completed = 1
                """, [user_id] + active_sub_ids + [date_str])
                if cursor.fetchone()["cnt"] >= len(active_sub_ids):
                    all_sub_done = 1
            cursor.execute("""
            INSERT INTO completions (user_id, task_id, date, completed, updated_at)
            VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(task_id, date) DO UPDATE SET completed = excluded.completed, updated_at = CURRENT_TIMESTAMP
            """, (user_id, parent_id, date_str, all_sub_done))
        elif new_state == 1:
            cursor.execute("""
            INSERT INTO completions (user_id, task_id, date, completed, updated_at)
            VALUES (?, ?, ?, 1, CURRENT_TIMESTAMP)
            ON CONFLICT(task_id, date) DO UPDATE SET completed = 1, updated_at = CURRENT_TIMESTAMP
            """, (user_id, parent_id, date_str))
        else:
            cursor.execute("""
            SELECT COUNT(*) AS cnt
            FROM completions c
            JOIN tasks t ON c.task_id = t.id
            WHERE c.user_id = ?
              AND t.parent_id = ?
              AND t.is_archived = 0
              AND c.date = ?
              AND c.completed = 1
            """, (user_id, parent_id, date_str))
            if cursor.fetchone()["cnt"] == 0:
                cursor.execute("""
                UPDATE completions
                SET completed = 0, updated_at = CURRENT_TIMESTAMP
                WHERE user_id = ? AND task_id = ? AND date = ?
                """, (user_id, parent_id, date_str))
        
    conn.commit()
    if task_scope == "yearly":
        goal_completed = evaluate_yearly_goal_for_month(user_id, date_str, conn=conn)
    else:
        goal_completed = evaluate_goal_for_date(user_id, date_str, conn=conn)
    conn.close()
    
    return {
        "task_id": task_id,
        "date": date_str,
        "completed": bool(new_state),
        "parent_id": parent_id,
        "goal_auto_completed": goal_completed
    }

def toggle_daily_goal(user_id, date_str, target_state=None):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT rowid AS rid, daily_goal_achieved FROM daily_summaries WHERE user_id = ? AND date = ?", (user_id, date_str))
    row = cursor.fetchone()
    
    if target_state is not None:
        new_state = 1 if target_state else 0
    else:
        new_state = 0 if (row and row["daily_goal_achieved"] == 1) else 1
        
    if row:
        cursor.execute("""
        UPDATE daily_summaries 
        SET daily_goal_achieved = ?, updated_at = CURRENT_TIMESTAMP 
        WHERE rowid = ?
        """, (new_state, row["rid"]))
    else:
        cursor.execute("""
        INSERT INTO daily_summaries (user_id, date, daily_goal_achieved)
        VALUES (?, ?, ?)
        """, (user_id, date_str, new_state))
        
    conn.commit()
    conn.close()
    return {"date": date_str, "daily_goal_achieved": bool(new_state)}

def save_daily_note(user_id, date_str, note):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT rowid AS rid FROM daily_summaries WHERE user_id = ? AND date = ?", (user_id, date_str))
    row = cursor.fetchone()
    if row:
        cursor.execute("UPDATE daily_summaries SET focus_note = ?, updated_at = CURRENT_TIMESTAMP WHERE rowid = ?", (note, row["rid"]))
    else:
        cursor.execute("INSERT INTO daily_summaries (user_id, date, focus_note) VALUES (?, ?, ?)", (user_id, date_str, note))
    conn.commit()
    conn.close()
    return {"date": date_str, "note": note}

def get_matrix(user_id: int, year: int, month: int, today_str: str = None):
    conn = get_connection()
    cursor = conn.cursor()
    
    num_days = calendar.monthrange(year, month)[1]
    if today_str:
        try:
            today_str = date.fromisoformat(today_str).isoformat()
        except ValueError:
            today_str = date.today().isoformat()
    else:
        today_str = date.today().isoformat()
    
    days_info = []
    day_date_strs = []
    for day in range(1, num_days + 1):
        cur_date = date(year, month, day)
        date_str = cur_date.isoformat()
        day_date_strs.append(date_str)
        is_weekend = cur_date.weekday() in (5, 6)
        days_info.append({
            "day": day,
            "date": date_str,
            "day_of_week": cur_date.strftime("%a"),
            "day_letter": cur_date.strftime("%a")[:2],
            "is_weekend": is_weekend,
            "is_today": (date_str == today_str)
        })
        
    ym_str = f"{year:04d}-{month:02d}"
    all_tasks = get_all_tasks(user_id, include_archived=False, scope="monthly")
    tasks_by_id = {t["id"]: t for t in all_tasks}
    arch_map = _get_task_archives_map(cursor, user_id)
    tasks = [t for t in all_tasks if _is_task_active_for_ym(t, ym_str, arch_map, tasks_by_id)]
    
    start_date = f"{year:04d}-{month:02d}-01"
    end_date = f"{year:04d}-{month:02d}-{num_days:02d}"
    cursor.execute("""
    SELECT task_id, date, completed 
    FROM completions 
    WHERE user_id = ? AND date >= ? AND date <= ? AND completed = 1
    """, (user_id, start_date, end_date))
    
    completed_map = set()
    for r in cursor.fetchall():
        completed_map.add((r["task_id"], r["date"]))
        
    cursor.execute("""
    SELECT date, daily_goal_achieved, focus_note 
    FROM daily_summaries 
    WHERE user_id = ? AND date >= ? AND date <= ?
    """, (user_id, start_date, end_date))
    daily_summaries = {r["date"]: dict(r) for r in cursor.fetchall()}
    
    threshold = get_goal_threshold(user_id, year, month)
    active_units = get_effective_task_units(cursor, user_id, scope="monthly", ym_str=ym_str)
    if active_units > 0:
        threshold = min(threshold, max(1, min(7, active_units)))
    conn.close()
    
    task_rows = []
    for task in tasks:
        task_id = task["id"]
        cells = []
        task_total_completed = 0
        t_clean = task["title"].strip().lower()
        is_goal = t_clean == "goal"
        is_full_day = t_clean == "full day"
        is_subtask = bool(task.get("parent_id"))
        
        for idx, d_str in enumerate(day_date_strs):
            is_done = (task_id, d_str) in completed_map
            cells.append(is_done)
            if is_done:
                task_total_completed += 1
                
        task_rows.append({
            "task": task,
            "is_goal": is_goal,
            "is_full_day": is_full_day,
            "is_subtask": is_subtask,
            "parent_id": task.get("parent_id"),
            "cells": cells,
            "total_completed": task_total_completed
        })

    direct_archives_by_task = {}
    for task in all_tasks:
        t_clean = task["title"].strip().lower()
        if t_clean in ("goal", "full day"):
            continue
        matching_archives = [
            {**a, "label": _format_archive_period_label(a["start_month"], a["end_month"])}
            for a in arch_map.get(task["id"], [])
            if _is_ym_in_range(ym_str, a["start_month"], a["end_month"])
        ]
        if matching_archives:
            direct_archives_by_task[task["id"]] = matching_archives

    archived_rows = []
    for task in all_tasks:
        t_clean = task["title"].strip().lower()
        if t_clean in ("goal", "full day"):
            continue
        pid = task.get("parent_id")
        matching_archives = direct_archives_by_task.get(task["id"], [])
        parent_archived = (
            pid is not None
            and pid in direct_archives_by_task
            and _is_ym_in_range(ym_str, task.get("start_month"), task.get("end_month"))
        )
        if not matching_archives and not parent_archived:
            continue
        task_id = task["id"]
        cells = []
        task_total_completed = 0
        for d_str in day_date_strs:
            is_done = (task_id, d_str) in completed_map
            cells.append(is_done)
            if is_done:
                task_total_completed += 1
        parent_task = tasks_by_id.get(pid) if pid in tasks_by_id else None
        archived_rows.append({
            "task": task,
            "is_subtask": bool(pid),
            "parent_id": pid,
            "parent_title": parent_task["title"] if parent_task else None,
            "parent_category": parent_task["category"] if parent_task else None,
            "is_inherited_archive": bool(parent_archived and not matching_archives),
            "cells": cells,
            "total_completed": task_total_completed,
            "archive_entries": matching_archives
        })
        
    return {
        "year": year,
        "scope": "monthly",
        "month": month,
        "month_name": calendar.month_name[month],
        "days": days_info,
        "tasks": tasks,
        "matrix": task_rows,
        "archived_matrix": archived_rows,
        "total_tasks": len(tasks),
        "total_habits": len([t for t in tasks if t["title"].strip().lower() not in ("goal", "full day")]),
        "num_days": num_days,
        "goal_threshold": threshold
    }

def get_yearly_grid_matrix(user_id: int, year: int, today_str: str = None):
    conn = get_connection()
    cursor = conn.cursor()

    ensure_yearly_goal_task(user_id, conn=conn)
    recalculate_yearly_goals(user_id, target_year=year)

    if today_str:
        try:
            today_dt = date.fromisoformat(today_str)
        except ValueError:
            today_dt = date.today()
    else:
        today_dt = date.today()

    cols_info = []
    col_date_strs = []
    for m in range(1, 13):
        d_str = f"{year:04d}-{m:02d}-01"
        col_date_strs.append(d_str)
        cols_info.append({
            "day": m,
            "month": m,
            "month_name": calendar.month_abbr[m],
            "date": d_str,
            "day_of_week": calendar.month_abbr[m],
            "day_letter": calendar.month_abbr[m],
            "is_weekend": False,
            "is_today": (year == today_dt.year and m == today_dt.month)
        })

    all_tasks = get_all_tasks(user_id, include_archived=False, scope="yearly")
    tasks_by_id = {t["id"]: t for t in all_tasks}
    arch_map = _get_task_archives_map(cursor, user_id)
    y_months = [f"{year:04d}-{m:02d}" for m in range(1, 13)]
    tasks = [t for t in all_tasks if any(_is_task_active_for_ym(t, ym, arch_map, tasks_by_id) for ym in y_months)]

    task_ids = [t["id"] for t in all_tasks]
    completed_map = set()
    if task_ids:
        placeholders = ",".join("?" for _ in task_ids)
        start_date = f"{year:04d}-01-01"
        end_date = f"{year:04d}-12-01"
        cursor.execute(f"""
        SELECT task_id, date
        FROM completions
        WHERE user_id = ? AND task_id IN ({placeholders}) AND date >= ? AND date <= ? AND completed = 1
        """, [user_id] + task_ids + [start_date, end_date])
        for r in cursor.fetchall():
            completed_map.add((r["task_id"], r["date"]))

    threshold = get_goal_threshold(user_id, year=year, scope="yearly")
    active_units = get_effective_task_units(cursor, user_id, scope="yearly", year=year)
    if active_units > 0:
        threshold = min(threshold, max(1, min(7, active_units)))
    conn.close()

    task_rows = []
    for task in tasks:
        task_id = task["id"]
        cells = []
        task_total_completed = 0
        t_clean = task["title"].strip().lower()
        is_goal = t_clean == "goal"
        is_subtask = bool(task.get("parent_id"))

        for d_str in col_date_strs:
            is_done = (task_id, d_str) in completed_map
            cells.append(is_done)
            if is_done:
                task_total_completed += 1

        task_rows.append({
            "task": task,
            "is_goal": is_goal,
            "is_full_day": False,
            "is_subtask": is_subtask,
            "parent_id": task.get("parent_id"),
            "active_months": [True if is_goal else _is_task_active_for_ym(task, ym, arch_map, tasks_by_id) for ym in y_months],
            "cells": cells,
            "total_completed": task_total_completed
        })

    direct_archives_by_task = {}
    for task in all_tasks:
        t_clean = task["title"].strip().lower()
        if t_clean == "goal":
            continue
        matching_archives = [
            {**a, "label": _format_archive_period_label(a["start_month"], a["end_month"], scope="yearly")}
            for a in arch_map.get(task["id"], [])
            if any(_is_ym_in_range(ym, a["start_month"], a["end_month"]) for ym in y_months)
        ]
        if matching_archives:
            direct_archives_by_task[task["id"]] = matching_archives

    archived_rows = []
    for task in all_tasks:
        t_clean = task["title"].strip().lower()
        if t_clean == "goal":
            continue
        pid = task.get("parent_id")
        matching_archives = direct_archives_by_task.get(task["id"], [])
        parent_archived = (
            pid is not None
            and pid in direct_archives_by_task
            and any(_is_ym_in_range(ym, task.get("start_month"), task.get("end_month")) for ym in y_months)
        )
        if not matching_archives and not parent_archived:
            continue
        task_id = task["id"]
        cells = []
        task_total_completed = 0
        for d_str in col_date_strs:
            is_done = (task_id, d_str) in completed_map
            cells.append(is_done)
            if is_done:
                task_total_completed += 1
        parent_task = tasks_by_id.get(pid) if pid in tasks_by_id else None
        archived_rows.append({
            "task": task,
            "is_subtask": bool(pid),
            "parent_id": pid,
            "parent_title": parent_task["title"] if parent_task else None,
            "parent_category": parent_task["category"] if parent_task else None,
            "is_inherited_archive": bool(parent_archived and not matching_archives),
            "archived_months": [_is_task_archived_for_ym(task_id, ym, arch_map, parent_id=pid) for ym in y_months],
            "cells": cells,
            "total_completed": task_total_completed,
            "archive_entries": matching_archives
        })

    return {
        "year": year,
        "scope": "yearly",
        "month": 1,
        "month_name": "Year",
        "days": cols_info,
        "tasks": tasks,
        "matrix": task_rows,
        "archived_matrix": archived_rows,
        "total_tasks": len(tasks),
        "total_habits": len([t for t in tasks if t["title"].strip().lower() != "goal"]),
        "num_days": 12,
        "goal_threshold": threshold
    }

# ----------------- Heatmap & Streaks ----------------- #

def get_heatmap(user_id: int, year: int = None, task_id: int = None, today_str: str = None, category: str = None):
    conn = get_connection()
    cursor = conn.cursor()

    if today_str:
        try:
            today = date.fromisoformat(today_str)
        except ValueError:
            today = date.today()
    else:
        today = date.today()
    today_str = today.isoformat()

    # "Current" mode (year is None): rolling past 365 days ending today.
    # Specific year mode: Jan 1 of that year up to min(Dec 31, today) (no future dates).
    if year is None:
        start = today - timedelta(days=364)
        end = today
        mode = "current"
    else:
        start = date(year, 1, 1)
        end = min(date(year, 12, 31), today)
        mode = "year"
    start_date = start.isoformat()
    end_date = end.isoformat()
    
    cursor.execute("SELECT id FROM tasks WHERE user_id = ? AND scope = 'monthly' AND LOWER(TRIM(title)) = 'goal' AND is_archived = 0 LIMIT 1", (user_id,))
    goal_row = cursor.fetchone()
    goal_id = goal_row["id"] if goal_row else None
    
    if task_id:
        cursor.execute("SELECT * FROM tasks WHERE user_id = ? AND id = ? AND scope = 'monthly'", (user_id, task_id))
        task_row = cursor.fetchone()
        filter_task = dict(task_row) if task_row else None
        cursor.execute("""
        SELECT COUNT(*) AS cnt FROM tasks
        WHERE user_id = ? AND parent_id = ? AND scope = 'monthly' AND is_archived = 0
        """, (user_id, task_id))
        sub_cnt = cursor.fetchone()["cnt"] or 0
        total_tasks_target = sub_cnt if sub_cnt > 0 else 1
    elif category:
        filter_task = None
        cursor.execute("""
        SELECT t.id, t.parent_id
        FROM tasks t
        LEFT JOIN tasks p ON t.parent_id = p.id
        WHERE t.user_id = ? AND t.scope = 'monthly' AND t.is_archived = 0
          AND LOWER(TRIM(t.title)) NOT IN ('goal', 'full day')
          AND COALESCE(NULLIF(t.category, ''), p.category) = ?
        """, (user_id, category))
        active_rows = cursor.fetchall()
        sub_counts_by_parent = {}
        main_ids = []
        for r in active_rows:
            if r["parent_id"]:
                sub_counts_by_parent[r["parent_id"]] = sub_counts_by_parent.get(r["parent_id"], 0) + 1
            else:
                main_ids.append(r["id"])
        total_tasks_target = sum(sub_counts_by_parent.get(mid, 0) or 1 for mid in main_ids) or 1
    else:
        filter_task = None
        # Match Grid Tab Target count: each active main task counts as len(active_subtasks) if it has subtasks, else 1
        cursor.execute("""
        SELECT id, parent_id FROM tasks
        WHERE user_id = ? AND scope = 'monthly' AND is_archived = 0 AND LOWER(TRIM(title)) NOT IN ('goal', 'full day')
        """, (user_id,))
        active_rows = cursor.fetchall()
        sub_counts_by_parent = {}
        main_ids = []
        for r in active_rows:
            if r["parent_id"]:
                sub_counts_by_parent[r["parent_id"]] = sub_counts_by_parent.get(r["parent_id"], 0) + 1
            else:
                main_ids.append(r["id"])
        total_tasks_target = sum(sub_counts_by_parent.get(mid, 0) or 1 for mid in main_ids) or 1
    
    if task_id:
        cursor.execute("""
        SELECT c.date, t.id AS task_id, t.parent_id
        FROM completions c
        JOIN tasks t ON c.task_id = t.id
        WHERE c.user_id = ? AND c.date >= ? AND c.date <= ? AND (c.task_id = ? OR t.parent_id = ?) AND c.completed = 1 AND t.is_archived = 0
        """, (user_id, start_date, end_date, task_id, task_id))
    elif category:
        cursor.execute("""
        SELECT c.date, t.id AS task_id, t.parent_id
        FROM completions c
        JOIN tasks t ON c.task_id = t.id
        LEFT JOIN tasks p ON t.parent_id = p.id
        WHERE c.user_id = ? AND c.date >= ? AND c.date <= ? AND c.completed = 1 AND t.is_archived = 0
          AND t.scope = 'monthly' AND LOWER(TRIM(t.title)) NOT IN ('goal', 'full day')
          AND COALESCE(NULLIF(t.category, ''), p.category) = ?
        """, (user_id, start_date, end_date, category))
    else:
        cursor.execute("""
        SELECT c.date, t.id AS task_id, t.parent_id
        FROM completions c
        JOIN tasks t ON c.task_id = t.id
        WHERE c.user_id = ? AND c.date >= ? AND c.date <= ? AND c.completed = 1 AND t.is_archived = 0 
          AND t.scope = 'monthly' AND LOWER(TRIM(t.title)) NOT IN ('goal', 'full day')
        """, (user_id, start_date, end_date))

    day_rows = {}
    for r in cursor.fetchall():
        day_rows.setdefault(r["date"], []).append((r["task_id"], r["parent_id"]))

    # Also include collaboration tasks ticked by this user (only when unfiltered overall heatmap)
    collab_completion_rows = []
    collab_history_rows = []
    if not task_id and not category:
        cursor.execute("""
        SELECT cc.date, cc.collaboration_id, ct.id AS task_id, ct.parent_id,
               ct.title, p.title AS parent_title, c.name AS collab_name
        FROM collab_completions cc
        JOIN collab_tasks ct ON cc.task_id = ct.id AND ct.collaboration_id = cc.collaboration_id
        LEFT JOIN collab_tasks p ON ct.parent_id = p.id
        JOIN collaborations c ON cc.collaboration_id = c.id
        JOIN collaboration_members cm ON cm.collaboration_id = cc.collaboration_id AND cm.user_id = ? AND cm.status = 'accepted'
        WHERE cc.updated_by = ? AND cc.completed = 1 AND cc.date >= ? AND cc.date <= ?
          AND ct.is_archived = 0 AND LOWER(TRIM(ct.title)) NOT IN ('goal', 'full day')
        ORDER BY (ct.parent_id IS NOT NULL), ct.sort_order ASC, ct.id
        """, (user_id, user_id, start_date, end_date))
        collab_completion_rows = cursor.fetchall()
        for cr in collab_completion_rows:
            cid = cr["collaboration_id"]
            ns_tid = f"collab_{cid}_{cr['task_id']}"
            ns_pid = f"collab_{cid}_{cr['parent_id']}" if cr["parent_id"] else None
            day_rows.setdefault(cr["date"], []).append((ns_tid, ns_pid))

        cursor.execute("""
        SELECT id, collab_name, task_title, parent_title, date, status
        FROM collab_activity_history
        WHERE user_id = ? AND date >= ? AND date <= ?
        ORDER BY (parent_title IS NOT NULL), id ASC
        """, (user_id, start_date, end_date))
        collab_history_rows = cursor.fetchall()
        for hr in collab_history_rows:
            ns_tid = f"collab_hist_{hr['id']}"
            day_rows.setdefault(hr["date"], []).append((ns_tid, None))

    day_counts = {}
    for d_str, rows_for_day in day_rows.items():
        subtask_parents = {pid for _, pid in rows_for_day if pid}
        day_counts[d_str] = sum(1 for tid, pid in rows_for_day if pid or tid not in subtask_parents)
    
    # Dates where Goal was achieved for this user
    goal_dates = set()
    if goal_id:
        cursor.execute("""
        SELECT date FROM completions 
        WHERE user_id = ? AND date >= ? AND date <= ? AND task_id = ? AND completed = 1
        """, (user_id, start_date, end_date, goal_id))
        goal_dates = {r["date"] for r in cursor.fetchall()}
        
    if task_id:
        cursor.execute("""
        SELECT c.date, t.id AS task_id, t.title, t.parent_id, p.title AS parent_title
        FROM completions c
        JOIN tasks t ON c.task_id = t.id
        LEFT JOIN tasks p ON t.parent_id = p.id
        WHERE c.user_id = ? AND c.date >= ? AND c.date <= ? AND (c.task_id = ? OR t.parent_id = ?) AND c.completed = 1
        ORDER BY (t.parent_id IS NOT NULL), t.sort_order ASC, t.id
        """, (user_id, start_date, end_date, task_id, task_id))
    elif category:
        cursor.execute("""
        SELECT c.date, t.id AS task_id, t.title, t.parent_id, p.title AS parent_title
        FROM completions c
        JOIN tasks t ON c.task_id = t.id
        LEFT JOIN tasks p ON t.parent_id = p.id
        WHERE c.user_id = ? AND c.date >= ? AND c.date <= ? AND c.completed = 1 AND t.is_archived = 0
          AND t.scope = 'monthly' AND LOWER(TRIM(t.title)) NOT IN ('goal', 'full day')
          AND COALESCE(NULLIF(t.category, ''), p.category) = ?
        ORDER BY (t.parent_id IS NOT NULL), t.sort_order ASC, t.id
        """, (user_id, start_date, end_date, category))
    else:
        cursor.execute("""
        SELECT c.date, t.id AS task_id, t.title, t.parent_id, p.title AS parent_title
        FROM completions c
        JOIN tasks t ON c.task_id = t.id
        LEFT JOIN tasks p ON t.parent_id = p.id
        WHERE c.user_id = ? AND c.date >= ? AND c.date <= ? AND c.completed = 1 AND t.is_archived = 0 
          AND t.scope = 'monthly' AND LOWER(TRIM(t.title)) NOT IN ('goal', 'full day')
        ORDER BY (t.parent_id IS NOT NULL), t.sort_order ASC, t.id
        """, (user_id, start_date, end_date))
        
    tasks_per_day = {}
    items_per_day = {}
    for r in cursor.fetchall():
        tasks_per_day.setdefault(r["date"], []).append(r["title"])
        items_per_day.setdefault(r["date"], []).append({
            "task_id": r["task_id"],
            "parent_id": r["parent_id"],
            "title": r["title"],
            "parent_title": r["parent_title"],
            "is_subtask": bool(r["parent_id"])
        })

    for cr in collab_completion_rows:
        cid = cr["collaboration_id"]
        label = f"{cr['title']} ({cr['collab_name']})"
        tasks_per_day.setdefault(cr["date"], []).append(label)
        items_per_day.setdefault(cr["date"], []).append({
            "task_id": f"collab_{cid}_{cr['task_id']}",
            "parent_id": f"collab_{cid}_{cr['parent_id']}" if cr["parent_id"] else None,
            "title": label,
            "parent_title": f"{cr['parent_title']} ({cr['collab_name']})" if cr["parent_title"] else None,
            "is_subtask": bool(cr["parent_id"]),
            "is_collab": True,
            "left_collab": False
        })

    for hr in collab_history_rows:
        label = f"{hr['task_title']} ({hr['collab_name']})"
        tasks_per_day.setdefault(hr["date"], []).append(label)
        items_per_day.setdefault(hr["date"], []).append({
            "task_id": f"collab_hist_{hr['id']}",
            "parent_id": None,
            "title": label,
            "parent_title": f"{hr['parent_title']} ({hr['collab_name']})" if hr["parent_title"] else None,
            "is_subtask": False,
            "is_collab": True,
            "left_collab": True,
            "collab_status": hr["status"]
        })

    # All-time stats (up to today_str, honoring task_id or category filter for active days & check-offs)
    if task_id:
        cursor.execute("""
        SELECT c.date, t.id AS task_id, t.parent_id
        FROM completions c
        JOIN tasks t ON c.task_id = t.id
        WHERE c.user_id = ? AND c.date <= ? AND (c.task_id = ? OR t.parent_id = ?) AND c.completed = 1 AND t.is_archived = 0
        """, (user_id, today_str, task_id, task_id))
    elif category:
        cursor.execute("""
        SELECT c.date, t.id AS task_id, t.parent_id
        FROM completions c
        JOIN tasks t ON c.task_id = t.id
        LEFT JOIN tasks p ON t.parent_id = p.id
        WHERE c.user_id = ? AND c.date <= ? AND c.completed = 1 AND t.is_archived = 0
          AND t.scope = 'monthly' AND LOWER(TRIM(t.title)) NOT IN ('goal', 'full day')
          AND COALESCE(NULLIF(t.category, ''), p.category) = ?
        """, (user_id, today_str, category))
    else:
        cursor.execute("""
        SELECT c.date, t.id AS task_id, t.parent_id
        FROM completions c
        JOIN tasks t ON c.task_id = t.id
        WHERE c.user_id = ? AND c.date <= ? AND c.completed = 1 AND t.is_archived = 0
          AND t.scope = 'monthly' AND LOWER(TRIM(t.title)) NOT IN ('goal', 'full day')
        """, (user_id, today_str))

    all_time_day_rows = {}
    for r in cursor.fetchall():
        all_time_day_rows.setdefault(r["date"], []).append((r["task_id"], r["parent_id"]))

    if not task_id and not category:
        cursor.execute("""
        SELECT cc.date, cc.collaboration_id, ct.id AS task_id, ct.parent_id
        FROM collab_completions cc
        JOIN collab_tasks ct ON cc.task_id = ct.id AND ct.collaboration_id = cc.collaboration_id
        JOIN collaboration_members cm ON cm.collaboration_id = cc.collaboration_id AND cm.user_id = ? AND cm.status = 'accepted'
        WHERE cc.updated_by = ? AND cc.completed = 1 AND cc.date <= ?
          AND ct.is_archived = 0 AND LOWER(TRIM(ct.title)) NOT IN ('goal', 'full day')
        """, (user_id, user_id, today_str))
        for cr in cursor.fetchall():
            cid = cr["collaboration_id"]
            ns_tid = f"collab_{cid}_{cr['task_id']}"
            ns_pid = f"collab_{cid}_{cr['parent_id']}" if cr["parent_id"] else None
            all_time_day_rows.setdefault(cr["date"], []).append((ns_tid, ns_pid))

        cursor.execute("""
        SELECT id, date FROM collab_activity_history
        WHERE user_id = ? AND date <= ?
        """, (user_id, today_str))
        for hr in cursor.fetchall():
            all_time_day_rows.setdefault(hr["date"], []).append((f"collab_hist_{hr['id']}", None))

    all_time_active_days = 0
    all_time_completed_actions = 0
    all_time_max_day_count = 0
    all_time_max_day_date = None
    all_time_month_totals = {}
    for d_str, rows_for_day in all_time_day_rows.items():
        subtask_parents = {pid for _, pid in rows_for_day if pid}
        cnt = sum(1 for tid, pid in rows_for_day if pid or tid not in subtask_parents)
        if cnt > 0:
            all_time_active_days += 1
            all_time_completed_actions += cnt
            ym_key = d_str[:7]
            all_time_month_totals[ym_key] = all_time_month_totals.get(ym_key, 0) + cnt
            if cnt > all_time_max_day_count or (cnt == all_time_max_day_count and (all_time_max_day_date is None or d_str > all_time_max_day_date)):
                all_time_max_day_count = cnt
                all_time_max_day_date = d_str

    all_time_max_month_count = 0
    all_time_max_month_ym = None
    all_time_year_totals = {}
    for ym_key, m_cnt in all_time_month_totals.items():
        y_key = ym_key[:4]
        all_time_year_totals[y_key] = all_time_year_totals.get(y_key, 0) + m_cnt
        if m_cnt > all_time_max_month_count or (m_cnt == all_time_max_month_count and (all_time_max_month_ym is None or ym_key > all_time_max_month_ym)):
            all_time_max_month_count = m_cnt
            all_time_max_month_ym = ym_key

    all_time_max_year_count = 0
    all_time_max_year = None
    for y_key, y_cnt in all_time_year_totals.items():
        if y_cnt > all_time_max_year_count or (y_cnt == all_time_max_year_count and (all_time_max_year is None or y_key > all_time_max_year)):
            all_time_max_year_count = y_cnt
            all_time_max_year = y_key

    all_time_longest_streak = 0
    all_time_longest_streak_start = None
    all_time_longest_streak_end = None
    all_goal_dates = set()
    if goal_id:
        cursor.execute("""
        SELECT DISTINCT date FROM completions
        WHERE user_id = ? AND date <= ? AND task_id = ? AND completed = 1
        ORDER BY date ASC
        """, (user_id, today_str, goal_id))
        prev_dt = None
        run_len = 0
        run_start = None
        for r in cursor.fetchall():
            all_goal_dates.add(r["date"])
            try:
                cur_dt = date.fromisoformat(r["date"])
            except ValueError:
                continue
            if prev_dt is not None and (cur_dt - prev_dt).days == 1:
                run_len += 1
            else:
                run_len = 1
                run_start = r["date"]
            if run_len >= all_time_longest_streak:
                all_time_longest_streak = run_len
                all_time_longest_streak_start = run_start
                all_time_longest_streak_end = r["date"]
            prev_dt = cur_dt

    conn.close()
    
    cur = start
    stats_year = today.year if year is None else year
    stats_year_prefix = f"{stats_year}-"
    
    heatmap_days = []
    total_active_days = 0
    total_completed_actions = 0
    max_day_count = 0
    max_day_date = None
    month_totals = {}
    
    all_dates = []
    while cur <= end:
        d_str = cur.isoformat()
        all_dates.append((cur, d_str))
        cnt = day_counts.get(d_str, 0)
        if cur.year == stats_year:
            total_completed_actions += cnt
        
        if cnt > 0:
            total_active_days += 1
            if cur.year == stats_year:
                ym_key = d_str[:7]
                month_totals[ym_key] = month_totals.get(ym_key, 0) + cnt
                if cnt >= max_day_count:
                    max_day_count = cnt
                    max_day_date = d_str
            
        pct = round((cnt / total_tasks_target) * 100, 1) if total_tasks_target > 0 else 0
        
        if cnt == 0:
            level = 0
        elif task_id and total_tasks_target == 1:
            level = 4 if cnt >= 1 else 0
        elif total_tasks_target == 2:
            level = 2 if cnt == 1 else 4
        elif total_tasks_target == 3:
            level = 1 if cnt == 1 else (3 if cnt == 2 else 4)
        else:
            if cnt == 1:
                level = 1
            elif cnt == 2:
                level = 2
            elif cnt == 3:
                level = 3
            else:
                level = 4
                
        heatmap_days.append({
            "date": d_str,
            "day": cur.day,
            "month": cur.month,
            "year": cur.year,
            "day_of_week": cur.weekday(),
            "count": cnt,
            "total_tasks": total_tasks_target,
            "percentage": pct,
            "level": level,
            "completed_tasks": tasks_per_day.get(d_str, []),
            "completed_items": items_per_day.get(d_str, []),
            "is_today": (d_str == today_str),
            "is_future": (cur > today)
        })
        cur += timedelta(days=1)
        
    # Streak Calculation based on GOAL continuity
    longest_streak = 0
    longest_streak_start = None
    longest_streak_end = None
    cur_streak_run = 0
    cur_run_start = None
    
    for day_obj, d_str in all_dates:
        if day_obj > today:
            break
        if d_str in goal_dates:
            if cur_streak_run == 0:
                cur_run_start = d_str
            cur_streak_run += 1
            # In "Current" rolling mode, count streaks that reach into the current calendar year
            # (including streaks carrying over from late previous year, e.g. 28 Dec - 1 Jan).
            if day_obj.year == stats_year and cur_streak_run >= longest_streak:
                longest_streak = cur_streak_run
                longest_streak_start = cur_run_start
                longest_streak_end = d_str
        else:
            cur_streak_run = 0
            cur_run_start = None
            
    current_streak = 0
    streak_start = None
    streak_end = None
    check_date = today
    if today_str not in all_goal_dates:
        check_date = today - timedelta(days=1)
        
    while check_date.isoformat() in all_goal_dates:
        if streak_end is None:
            streak_end = check_date.isoformat()
        streak_start = check_date.isoformat()
        current_streak += 1
        check_date -= timedelta(days=1)
            
    max_month_count = 0
    max_month_ym = None
    for ym_key, m_cnt in month_totals.items():
        if not ym_key.startswith(stats_year_prefix):
            continue
        if m_cnt > max_month_count or (m_cnt == max_month_count and (max_month_ym is None or ym_key > max_month_ym)):
            max_month_count = m_cnt
            max_month_ym = ym_key

    return {
        "mode": mode,
        "year": year if year is not None else today.year,
        "start_date": start_date,
        "end_date": end_date,
        "filter_task": filter_task,
        "filter_category": category,
        "days": heatmap_days,
        "total_active_days": total_active_days,
        "total_completed_actions": total_completed_actions,
        "current_streak": current_streak,
        "current_streak_start": streak_start,
        "current_streak_end": streak_end,
        "longest_streak": longest_streak,
        "longest_streak_start": longest_streak_start,
        "longest_streak_end": longest_streak_end,
        "all_time_longest_streak": all_time_longest_streak,
        "all_time_longest_streak_start": all_time_longest_streak_start,
        "all_time_longest_streak_end": all_time_longest_streak_end,
        "all_time_active_days": all_time_active_days,
        "all_time_completed_actions": all_time_completed_actions,
        "max_day_count": max_day_count,
        "max_day_date": max_day_date,
        "all_time_max_day_count": all_time_max_day_count,
        "all_time_max_day_date": all_time_max_day_date,
        "max_month_count": max_month_count,
        "max_month_ym": max_month_ym,
        "all_time_max_month_count": all_time_max_month_count,
        "all_time_max_month_ym": all_time_max_month_ym,
        "all_time_max_year_count": all_time_max_year_count,
        "all_time_max_year": all_time_max_year,
        "today_goal_met": (today_str in all_goal_dates)
    }

# ----------------- Export & Backup ----------------- #

def export_all(user_id: int):
    conn = get_connection()
    cursor = conn.cursor()
    
    cursor.execute("SELECT * FROM categories WHERE user_id = ?", (user_id,))
    categories = [dict(r) for r in cursor.fetchall()]
    
    cursor.execute("SELECT * FROM tasks WHERE user_id = ?", (user_id,))
    tasks = [dict(r) for r in cursor.fetchall()]
    
    cursor.execute("SELECT * FROM completions WHERE user_id = ?", (user_id,))
    completions = [dict(r) for r in cursor.fetchall()]
    
    cursor.execute("SELECT * FROM settings WHERE user_id = ?", (user_id,))
    settings = [dict(r) for r in cursor.fetchall()]
    
    cursor.execute("SELECT * FROM daily_summaries WHERE user_id = ?", (user_id,))
    summaries = [dict(r) for r in cursor.fetchall()]

    cursor.execute("SELECT * FROM task_archives WHERE user_id = ?", (user_id,))
    task_archives = [dict(r) for r in cursor.fetchall()]
    
    conn.close()
    
    return {
        "exported_at": datetime.now().isoformat(),
        "version": "4.1",
        "user_id": user_id,
        "categories": categories,
        "tasks": tasks,
        "completions": completions,
        "settings": settings,
        "daily_summaries": summaries,
        "task_archives": task_archives
    }

def import_backup(user_id: int, data_dict: dict):
    conn = get_connection()
    cursor = conn.cursor()
    
    # 1. Categories (UNIQUE(user_id, name))
    if "categories" in data_dict:
        for c in data_dict["categories"]:
            cursor.execute("""
            INSERT OR REPLACE INTO categories (user_id, name, color, sort_order)
            VALUES (?, ?, ?, ?)
            """, (user_id, c["name"], c.get("color", "#3b82f6"), c.get("sort_order", 0)))
            
    color_map = {c["name"]: c["color"] for c in data_dict.get("categories", [])}
    
    # 2. Tasks & Subtasks with ID Mapping
    # Fetch existing tasks for this user (e.g. Goal and Full Day seeded on registration)
    cursor.execute("SELECT id, title, parent_id, scope FROM tasks WHERE user_id = ?", (user_id,))
    existing_rows = cursor.fetchall()
    existing_tasks_by_title = {(r["scope"] or "monthly", r["title"].strip().lower()): r["id"] for r in existing_rows if not r["parent_id"]}
    
    task_id_map = {}  # old_id -> new_id
    
    raw_tasks = data_dict.get("tasks", [])
    # Separate parent/main tasks and subtasks
    main_tasks = [t for t in raw_tasks if not t.get("parent_id")]
    sub_tasks = [t for t in raw_tasks if t.get("parent_id")]
    
    # Insert or map main tasks
    for t in main_tasks:
        old_id = t["id"]
        title = t.get("title", "").strip()
        lower_title = title.lower()
        t_scope = t.get("scope", "monthly")
        cat = t.get("category", "General")
        col = color_map.get(cat, t.get("color", "#3b82f6"))
        
        # If task with this title already exists for this user & scope (e.g. 'Goal' or 'Full Day'), reuse it!
        if (t_scope, lower_title) in existing_tasks_by_title:
            new_id = existing_tasks_by_title[(t_scope, lower_title)]
            cursor.execute("""
            UPDATE tasks SET category = ?, color = ?, icon = ?, target_frequency = ?, sort_order = ?, is_archived = ?, scope = ?
            WHERE id = ? AND user_id = ?
            """, (cat, col, t.get("icon", "check-circle"), t.get("target_frequency", "daily"),
                  t.get("sort_order", 0), t.get("is_archived", 0), t_scope, new_id, user_id))
            task_id_map[old_id] = new_id
        else:
            cursor.execute("""
            INSERT INTO tasks (user_id, title, category, color, icon, target_frequency, sort_order, is_archived, parent_id, scope)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)
            """, (user_id, title, cat, col,
                  t.get("icon", "check-circle"), t.get("target_frequency", "daily"),
                  t.get("sort_order", 0), t.get("is_archived", 0), t_scope))
            new_id = cursor.lastrowid
            task_id_map[old_id] = new_id
            existing_tasks_by_title[(t_scope, lower_title)] = new_id
            
    # Insert subtasks (using re-mapped parent_id)
    for t in sub_tasks:
        old_id = t["id"]
        title = t.get("title", "").strip()
        old_parent_id = t.get("parent_id")
        new_parent_id = task_id_map.get(old_parent_id)
        t_scope = t.get("scope", "monthly")
        cat = t.get("category", "General")
        col = color_map.get(cat, t.get("color", "#3b82f6"))
        
        cursor.execute("""
        INSERT INTO tasks (user_id, title, category, color, icon, target_frequency, sort_order, is_archived, parent_id, scope)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (user_id, title, cat, col,
              t.get("icon", "check-circle"), t.get("target_frequency", "daily"),
              t.get("sort_order", 0), t.get("is_archived", 0), new_parent_id, t_scope))
        task_id_map[old_id] = cursor.lastrowid
        
    # 3. Completions (Mapped to new task IDs!)
    if "completions" in data_dict:
        for c in data_dict["completions"]:
            old_task_id = c["task_id"]
            new_task_id = task_id_map.get(old_task_id)
            if not new_task_id:
                continue  # Skip if task couldn't be resolved
            cursor.execute("""
            INSERT OR REPLACE INTO completions (user_id, task_id, date, completed, notes)
            VALUES (?, ?, ?, ?, ?)
            """, (user_id, new_task_id, c["date"], c.get("completed", 1), c.get("notes", "")))
            
    # 4. Settings (UNIQUE(user_id, key))
    if "settings" in data_dict:
        for s in data_dict["settings"]:
            cursor.execute("""
            INSERT OR REPLACE INTO settings (user_id, key, value)
            VALUES (?, ?, ?)
            """, (user_id, s["key"], s["value"]))
            
    # 5. Daily Summaries (UNIQUE(user_id, date))
    if "daily_summaries" in data_dict:
        for s in data_dict["daily_summaries"]:
            cursor.execute("""
            INSERT OR REPLACE INTO daily_summaries (user_id, date, daily_goal_achieved, focus_note)
            VALUES (?, ?, ?, ?)
            """, (user_id, s["date"], s.get("daily_goal_achieved", 0), s.get("focus_note", "")))
            
    conn.commit()
    conn.close()
    
    recalculate_all_goals(user_id)
    return True


# ----------------- Monthly Checklist (Custom Loop-Style Lists) ----------------- #

def get_checklist_items(user_id: int, year: int, month: int = None):
    conn = get_connection()
    cursor = conn.cursor()
    if month is not None:
        cursor.execute("""
        SELECT c.id, c.user_id, c.year, c.month, c.parent_id, c.title, c.is_completed,
               c.completed_date, c.deadline, c.grid_task_id, t.title AS grid_task_title,
               c.sort_order, c.created_at
        FROM checklist_items c
        LEFT JOIN tasks t ON c.grid_task_id = t.id AND t.user_id = c.user_id AND t.is_archived = 0
        WHERE c.user_id = ? AND c.year = ? AND c.month = ?
        ORDER BY c.sort_order ASC, c.id ASC
        """, (user_id, year, month))
    else:
        cursor.execute("""
        SELECT c.id, c.user_id, c.year, c.month, c.parent_id, c.title, c.is_completed,
               c.completed_date, c.deadline, c.grid_task_id, t.title AS grid_task_title,
               c.sort_order, c.created_at
        FROM checklist_items c
        LEFT JOIN tasks t ON c.grid_task_id = t.id AND t.user_id = c.user_id AND t.is_archived = 0
        WHERE c.user_id = ? AND c.year = ?
        ORDER BY c.month DESC, c.sort_order ASC, c.id ASC
        """, (user_id, year))
    rows = [dict(r) for r in cursor.fetchall()]
    conn.close()
    return rows


def _get_checklist_depth(cursor, user_id: int, item_id: int):
    depth = 0
    curr_id = item_id
    for _ in range(5):
        cursor.execute("SELECT parent_id FROM checklist_items WHERE id = ? AND user_id = ?", (curr_id, user_id))
        r = cursor.fetchone()
        if not r or r["parent_id"] is None:
            return depth
        depth += 1
        curr_id = r["parent_id"]
    return depth


def _get_checklist_subtree_depth(cursor, user_id: int, item_id: int):
    cursor.execute("SELECT id FROM checklist_items WHERE parent_id = ? AND user_id = ?", (item_id, user_id))
    children = [r["id"] for r in cursor.fetchall()]
    if not children:
        return 0
    max_child_depth = 0
    for cid in children:
        d = _get_checklist_subtree_depth(cursor, user_id, cid)
        if d > max_child_depth:
            max_child_depth = d
    return 1 + max_child_depth


def _is_checklist_descendant(cursor, user_id: int, ancestor_id: int, candidate_id: int):
    curr_id = candidate_id
    for _ in range(5):
        cursor.execute("SELECT parent_id FROM checklist_items WHERE id = ? AND user_id = ?", (curr_id, user_id))
        r = cursor.fetchone()
        if not r or r["parent_id"] is None:
            return False
        if r["parent_id"] == ancestor_id:
            return True
        curr_id = r["parent_id"]
    return False


def create_checklist_item(user_id: int, year: int, month: int, title: str, parent_id: int = None, after_id: int = None, deadline: str = None, grid_task_id: int = None):
    clean_title = (title or "").strip()
    if clean_title:
        clean_title = clean_title[0].upper() + clean_title[1:]
    has_grid_link = grid_task_id is not None and str(grid_task_id).strip() != ""
    if not clean_title and not has_grid_link:
        return None, "Task title cannot be empty"
    if len(clean_title) > 200:
        return None, "Task title must be 200 characters or fewer"

    clean_deadline = None
    if deadline is not None and str(deadline).strip() != "":
        d_str = str(deadline).strip()
        try:
            date.fromisoformat(d_str)
            clean_deadline = d_str
        except ValueError:
            return None, "Invalid deadline format (expected YYYY-MM-DD)"

    conn = get_connection()
    cursor = conn.cursor()

    clean_grid_task_id = None
    if grid_task_id is not None and grid_task_id != "":
        try:
            gt_id = int(grid_task_id)
        except (TypeError, ValueError):
            conn.close()
            return None, "Invalid daily grid task ID"
        cursor.execute("""
            SELECT id FROM tasks
            WHERE id = ? AND user_id = ? AND scope = 'monthly' AND is_archived = 0
              AND LOWER(TRIM(title)) NOT IN ('goal', 'full day')
        """, (gt_id, user_id))
        if not cursor.fetchone():
            conn.close()
            return None, "Selected daily grid task not found"
        clean_grid_task_id = gt_id

    if parent_id is not None:
        cursor.execute("SELECT id, year, month, parent_id FROM checklist_items WHERE id = ? AND user_id = ?", (parent_id, user_id))
        parent = cursor.fetchone()
        if not parent:
            conn.close()
            return None, "Parent task not found"
        if _get_checklist_depth(cursor, user_id, parent_id) >= 2:
            conn.close()
            return None, "Maximum 3 levels of nesting supported (parent, child, sub-child)"
        year = parent["year"]
        month = parent["month"]

    next_order = None
    if after_id is not None:
        cursor.execute("SELECT sort_order, year, month FROM checklist_items WHERE id = ? AND user_id = ?", (after_id, user_id))
        after_row = cursor.fetchone()
        if after_row and after_row["year"] == year and after_row["month"] == month:
            next_order = after_row["sort_order"] + 1
            cursor.execute("""
            UPDATE checklist_items
            SET sort_order = sort_order + 1
            WHERE user_id = ? AND year = ? AND month = ? AND sort_order >= ?
            """, (user_id, year, month, next_order))

    if next_order is None:
        cursor.execute("""
        SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_order
        FROM checklist_items
        WHERE user_id = ? AND year = ? AND month = ?
        """, (user_id, year, month))
        next_order = cursor.fetchone()["next_order"]

    cursor.execute("""
    INSERT INTO checklist_items (user_id, year, month, parent_id, title, is_completed, completed_date, deadline, grid_task_id, sort_order)
    VALUES (?, ?, ?, ?, ?, 0, NULL, ?, ?, ?)
    """, (user_id, year, month, parent_id, clean_title, clean_deadline, clean_grid_task_id, next_order))
    new_id = cursor.lastrowid
    conn.commit()
    cursor.execute("""
        SELECT c.*, t.title AS grid_task_title
        FROM checklist_items c
        LEFT JOIN tasks t ON c.grid_task_id = t.id AND t.user_id = c.user_id AND t.is_archived = 0
        WHERE c.id = ? AND c.user_id = ?
    """, (new_id, user_id))
    item = dict(cursor.fetchone())
    conn.close()
    return item, None


def _get_effective_checklist_grid_task(cursor, user_id: int, row):
    if row["grid_task_id"]:
        cursor.execute(
            "SELECT id, title FROM tasks WHERE id = ? AND user_id = ? AND is_archived = 0",
            (row["grid_task_id"], user_id)
        )
        t = cursor.fetchone()
        return (t["id"], t["title"]) if t else (None, None)

    curr_pid = row["parent_id"]
    for _ in range(5):
        if curr_pid is None:
            break
        cursor.execute(
            "SELECT id, parent_id, grid_task_id FROM checklist_items WHERE id = ? AND user_id = ?",
            (curr_pid, user_id)
        )
        p = cursor.fetchone()
        if not p:
            break
        if p["grid_task_id"]:
            cursor.execute(
                "SELECT id, title FROM tasks WHERE id = ? AND user_id = ? AND is_archived = 0",
                (p["grid_task_id"], user_id)
            )
            t = cursor.fetchone()
            return (t["id"], t["title"]) if t else (None, None)
        curr_pid = p["parent_id"]
    return None, None


def update_checklist_item(user_id: int, item_id: int, fields: dict):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM checklist_items WHERE id = ? AND user_id = ?", (item_id, user_id))
    row = cursor.fetchone()
    if not row:
        conn.close()
        return None, "Checklist item not found"

    updates = []
    params = []

    effective_grid_id = row["grid_task_id"]
    if "grid_task_id" in fields:
        gt_val = fields["grid_task_id"]
        effective_grid_id = None if (gt_val is None or gt_val == "") else gt_val

    if "title" in fields:
        clean_title = (fields["title"] or "").strip()
        if clean_title:
            clean_title = clean_title[0].upper() + clean_title[1:]
        if not clean_title and effective_grid_id is None:
            conn.close()
            return None, "Task title cannot be empty"
        if len(clean_title) > 200:
            conn.close()
            return None, "Task title must be 200 characters or fewer"
        updates.append("title = ?")
        params.append(clean_title)
    elif effective_grid_id is None and not (row["title"] or "").strip():
        conn.close()
        return None, "Task title cannot be empty"

    if "is_completed" in fields:
        is_comp = 1 if fields["is_completed"] else 0
        updates.append("is_completed = ?")
        params.append(is_comp)

    if "completed_date" in fields:
        cdate = fields["completed_date"]
        if cdate is None or str(cdate).strip() == "":
            updates.append("completed_date = NULL")
        else:
            cdate_str = str(cdate).strip()
            try:
                parsed_cdate = date.fromisoformat(cdate_str)
            except ValueError:
                conn.close()
                return None, "Invalid completion date format (expected YYYY-MM-DD)"
            if parsed_cdate > date.today():
                conn.close()
                return None, "Completion date cannot be in the future"
            updates.append("completed_date = ?")
            params.append(cdate_str)

    if "deadline" in fields:
        dline = fields["deadline"]
        if dline is None or str(dline).strip() == "":
            updates.append("deadline = NULL")
        else:
            dline_str = str(dline).strip()
            try:
                date.fromisoformat(dline_str)
            except ValueError:
                conn.close()
                return None, "Invalid deadline format (expected YYYY-MM-DD)"
            updates.append("deadline = ?")
            params.append(dline_str)

    if "parent_id" in fields:
        new_pid = fields["parent_id"]
        if new_pid is None or new_pid == "":
            updates.append("parent_id = NULL")
        else:
            try:
                new_pid_int = int(new_pid)
            except (TypeError, ValueError):
                conn.close()
                return None, "Invalid parent_id"
            if new_pid_int == item_id:
                conn.close()
                return None, "Task cannot be its own parent"
            cursor.execute("SELECT id, year, month, parent_id FROM checklist_items WHERE id = ? AND user_id = ?", (new_pid_int, user_id))
            parent = cursor.fetchone()
            if not parent:
                conn.close()
                return None, "Parent task not found"
            if _is_checklist_descendant(cursor, user_id, item_id, new_pid_int):
                conn.close()
                return None, "Cannot nest a task under its own descendant"
            if parent["year"] != row["year"] or parent["month"] != row["month"]:
                conn.close()
                return None, "Parent task must be in the same month"
            parent_depth = _get_checklist_depth(cursor, user_id, new_pid_int)
            subtree_depth = _get_checklist_subtree_depth(cursor, user_id, item_id)
            if parent_depth + 1 + subtree_depth > 2:
                conn.close()
                return None, "Maximum 3 levels of nesting supported (parent, child, sub-child)"
            updates.append("parent_id = ?")
            params.append(new_pid_int)

    if "grid_task_id" in fields:
        gt_val = fields["grid_task_id"]
        if gt_val is None or gt_val == "":
            updates.append("grid_task_id = NULL")
        else:
            try:
                gt_int = int(gt_val)
            except (TypeError, ValueError):
                conn.close()
                return None, "Invalid daily grid task ID"
            cursor.execute("""
                SELECT id FROM tasks
                WHERE id = ? AND user_id = ? AND scope = 'monthly' AND is_archived = 0
                  AND LOWER(TRIM(title)) NOT IN ('goal', 'full day')
            """, (gt_int, user_id))
            if not cursor.fetchone():
                conn.close()
                return None, "Selected daily grid task not found"
            updates.append("grid_task_id = ?")
            params.append(gt_int)

    if updates:
        params.extend([item_id, user_id])
        cursor.execute(f"UPDATE checklist_items SET {', '.join(updates)} WHERE id = ? AND user_id = ?", params)
        conn.commit()

    # Auto-complete parent(s) if all children are now marked done, using the most recently completed child's date
    auto_completed_parents = []
    if ("is_completed" in fields or "completed_date" in fields):
        cursor.execute("SELECT parent_id, is_completed, completed_date FROM checklist_items WHERE id = ? AND user_id = ?", (item_id, user_id))
        cur_item = cursor.fetchone()
        cur_parent_id = cur_item["parent_id"] if (cur_item and cur_item["is_completed"]) else None
        for _ in range(5):
            if not cur_parent_id:
                break
            cursor.execute(
                "SELECT id, parent_id, is_completed, completed_date FROM checklist_items WHERE user_id = ? AND parent_id = ?",
                (user_id, cur_parent_id)
            )
            children = cursor.fetchall()
            if not children or not all(bool(c["is_completed"]) for c in children):
                break
            latest_date = max(
                (c["completed_date"] for c in children if c["completed_date"]),
                default=(cur_item["completed_date"] or "")
            )
            cursor.execute(
                "UPDATE checklist_items SET is_completed = 1, completed_date = ? WHERE id = ? AND user_id = ?",
                (latest_date or None, cur_parent_id, user_id)
            )
            auto_completed_parents.append({
                "id": cur_parent_id,
                "is_completed": 1,
                "completed_date": latest_date or None
            })
            cursor.execute("SELECT parent_id FROM checklist_items WHERE id = ? AND user_id = ?", (cur_parent_id, user_id))
            prow = cursor.fetchone()
            cur_parent_id = prow["parent_id"] if prow else None
        if auto_completed_parents:
            conn.commit()

    cursor.execute("""
        SELECT c.*, t.title AS grid_task_title
        FROM checklist_items c
        LEFT JOIN tasks t ON c.grid_task_id = t.id AND t.user_id = c.user_id AND t.is_archived = 0
        WHERE c.id = ? AND c.user_id = ?
    """, (item_id, user_id))
    updated = dict(cursor.fetchone())
    if auto_completed_parents:
        updated["auto_completed_parents"] = auto_completed_parents
    old_grid_id, _ = _get_effective_checklist_grid_task(cursor, user_id, row)
    old_completed = bool(row["is_completed"])
    old_date = row["completed_date"]
    new_grid_id, new_grid_title = _get_effective_checklist_grid_task(cursor, user_id, updated)
    if new_grid_title and not updated.get("grid_task_title"):
        updated["effective_grid_task_title"] = new_grid_title
    conn.close()

    new_completed = bool(updated.get("is_completed"))
    new_date = updated.get("completed_date")

    if old_grid_id and old_completed and old_date:
        if new_grid_id is not None and (old_grid_id == new_grid_id) and (old_date != new_date or not new_completed or not new_date):
            c2 = get_connection()
            cur2 = c2.cursor()
            cur2.execute("""
                SELECT id, parent_id, grid_task_id FROM checklist_items
                WHERE user_id = ? AND id != ? AND is_completed = 1 AND completed_date = ?
            """, (user_id, item_id, old_date))
            still_linked_elsewhere = False
            for other in cur2.fetchall():
                other_gid, _ = _get_effective_checklist_grid_task(cur2, user_id, other)
                if other_gid == old_grid_id:
                    still_linked_elsewhere = True
                    break
            c2.close()
            if not still_linked_elsewhere:
                try:
                    toggle_completion(user_id, old_grid_id, old_date, False)
                    c3 = get_connection()
                    cur3 = c3.cursor()
                    cur3.execute("SELECT parent_id FROM tasks WHERE id = ? AND user_id = ?", (old_grid_id, user_id))
                    t_row = cur3.fetchone()
                    if t_row and t_row["parent_id"]:
                        pid = t_row["parent_id"]
                        cur3.execute("""
                            SELECT COUNT(*) AS cnt
                            FROM completions c
                            JOIN tasks t ON c.task_id = t.id
                            WHERE c.user_id = ? AND t.parent_id = ? AND t.is_archived = 0
                              AND c.date = ? AND c.completed = 1
                        """, (user_id, pid, old_date))
                        if cur3.fetchone()["cnt"] == 0:
                            toggle_completion(user_id, pid, old_date, False)
                    c3.close()
                except Exception:
                    pass

    if new_grid_id and new_completed and new_date:
        try:
            toggle_completion(user_id, new_grid_id, new_date, True)
            updated["grid_synced"] = True
        except Exception:
            updated["grid_synced"] = False

    if "grid_task_id" in fields and old_grid_id != new_grid_id and new_grid_id:
        c3 = get_connection()
        cur3 = c3.cursor()
        desc_ids = _get_checklist_descendant_ids(cur3, user_id, item_id)
        if desc_ids:
            placeholders = ",".join("?" for _ in desc_ids)
            cur3.execute(
                f"""
                SELECT id, parent_id, grid_task_id, completed_date
                FROM checklist_items
                WHERE user_id = ? AND id IN ({placeholders})
                  AND is_completed = 1 AND completed_date IS NOT NULL AND completed_date != ''
                """,
                [user_id] + desc_ids
            )
            desc_rows = [dict(r) for r in cur3.fetchall()]
        else:
            desc_rows = []
        c3.close()

        for dr in desc_rows:
            # Skip descendants that have their own explicit grid_task_id
            if dr.get("grid_task_id"):
                continue
            d_date = dr["completed_date"]
            try:
                toggle_completion(user_id, new_grid_id, d_date, True)
                updated["grid_synced"] = True
            except Exception:
                pass

    return updated, None


def _get_next_checklist_sort_order(cursor, user_id: int, year: int, month: int):
    cursor.execute("""
    SELECT COALESCE(MAX(sort_order), 0) + 1 AS next_order
    FROM checklist_items
    WHERE user_id = ? AND year = ? AND month = ?
    """, (user_id, year, month))
    return cursor.fetchone()["next_order"]


def _get_or_create_target_checklist_parent(cursor, user_id: int, target_year: int, target_month: int, title: str, deadline: str = None, parent_id: int = None):
    if parent_id is None:
        cursor.execute("""
        SELECT * FROM checklist_items
        WHERE user_id = ? AND year = ? AND month = ? AND parent_id IS NULL
          AND LOWER(TRIM(title)) = LOWER(TRIM(?))
        ORDER BY id ASC LIMIT 1
        """, (user_id, target_year, target_month, title))
    else:
        cursor.execute("""
        SELECT * FROM checklist_items
        WHERE user_id = ? AND year = ? AND month = ? AND parent_id = ?
          AND LOWER(TRIM(title)) = LOWER(TRIM(?))
        ORDER BY id ASC LIMIT 1
        """, (user_id, target_year, target_month, parent_id, title))
    existing = cursor.fetchone()
    if existing:
        return dict(existing)

    next_order = _get_next_checklist_sort_order(cursor, user_id, target_year, target_month)
    cursor.execute("""
    INSERT INTO checklist_items (user_id, year, month, parent_id, title, is_completed, completed_date, deadline, sort_order)
    VALUES (?, ?, ?, ?, ?, 0, NULL, ?, ?)
    """, (user_id, target_year, target_month, parent_id, title.strip(), deadline, next_order))
    new_id = cursor.lastrowid
    cursor.execute("SELECT * FROM checklist_items WHERE id = ? AND user_id = ?", (new_id, user_id))
    return dict(cursor.fetchone())


def _get_checklist_descendant_ids(cursor, user_id: int, root_id: int):
    descendants = []
    frontier = [root_id]
    for _ in range(5):
        if not frontier:
            break
        placeholders = ",".join("?" for _ in frontier)
        cursor.execute(
            f"SELECT id FROM checklist_items WHERE user_id = ? AND parent_id IN ({placeholders})",
            [user_id] + frontier
        )
        children = [r["id"] for r in cursor.fetchall()]
        if not children:
            break
        descendants.extend(children)
        frontier = children
    return descendants


def _has_completed_descendant(cursor, user_id: int, item_id: int):
    desc_ids = _get_checklist_descendant_ids(cursor, user_id, item_id)
    if not desc_ids:
        return False
    placeholders = ",".join("?" for _ in desc_ids)
    cursor.execute(
        f"SELECT 1 FROM checklist_items WHERE user_id = ? AND is_completed = 1 AND id IN ({placeholders}) LIMIT 1",
        [user_id] + desc_ids
    )
    return cursor.fetchone() is not None


def _move_subtree_uncompleted_to_target(cursor, user_id: int, source_id: int, target_parent_id: int, target_year: int, target_month: int):
    cursor.execute(
        "SELECT * FROM checklist_items WHERE parent_id = ? AND user_id = ? ORDER BY sort_order ASC, id ASC",
        (source_id, user_id)
    )
    children = [dict(r) for r in cursor.fetchall()]
    for c in children:
        if not c["is_completed"]:
            desc_ids = _get_checklist_descendant_ids(cursor, user_id, c["id"])
            if not _has_completed_descendant(cursor, user_id, c["id"]):
                next_order = _get_next_checklist_sort_order(cursor, user_id, target_year, target_month)
                cursor.execute("""
                UPDATE checklist_items
                SET year = ?, month = ?, parent_id = ?, sort_order = ?
                WHERE id = ? AND user_id = ?
                """, (target_year, target_month, target_parent_id, next_order, c["id"], user_id))
                if desc_ids:
                    placeholders = ",".join("?" for _ in desc_ids)
                    cursor.execute(
                        f"UPDATE checklist_items SET year = ?, month = ? WHERE user_id = ? AND id IN ({placeholders})",
                        [target_year, target_month, user_id] + desc_ids
                    )
            else:
                new_target_child = _get_or_create_target_checklist_parent(
                    cursor, user_id, target_year, target_month, c["title"], c["deadline"], parent_id=target_parent_id
                )
                _move_subtree_uncompleted_to_target(cursor, user_id, c["id"], new_target_child["id"], target_year, target_month)
        else:
            # Completed child stays in source month, but check if it has uncompleted sub-children
            if _get_checklist_descendant_ids(cursor, user_id, c["id"]):
                new_target_child = _get_or_create_target_checklist_parent(
                    cursor, user_id, target_year, target_month, c["title"], c["deadline"], parent_id=target_parent_id
                )
                _move_subtree_uncompleted_to_target(cursor, user_id, c["id"], new_target_child["id"], target_year, target_month)


def move_checklist_item(user_id: int, item_id: int, target_year: int, target_month: int):
    if target_month < 0 or target_month > 12:
        return None, "Invalid target month"

    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM checklist_items WHERE id = ? AND user_id = ?", (item_id, user_id))
    row = cursor.fetchone()
    if not row:
        conn.close()
        return None, "Checklist item not found"

    if row["year"] == target_year and row["month"] == target_month:
        conn.close()
        return dict(row), None

    # Case 1: Moving a child or sub-child -> ensure ancestor chain exists in target month
    if row["parent_id"] is not None:
        ancestors = []
        curr_pid = row["parent_id"]
        for _ in range(5):
            if curr_pid is None:
                break
            cursor.execute("SELECT * FROM checklist_items WHERE id = ? AND user_id = ?", (curr_pid, user_id))
            p_row = cursor.fetchone()
            if not p_row:
                conn.close()
                return None, "Parent task not found"
            ancestors.append(dict(p_row))
            curr_pid = p_row["parent_id"]
        ancestors.reverse()

        target_pid = None
        for anc in ancestors:
            target_anc = _get_or_create_target_checklist_parent(
                cursor, user_id, target_year, target_month, anc["title"], anc["deadline"], parent_id=target_pid
            )
            target_pid = target_anc["id"]

        if not _has_completed_descendant(cursor, user_id, item_id):
            desc_ids = _get_checklist_descendant_ids(cursor, user_id, item_id)
            next_order = _get_next_checklist_sort_order(cursor, user_id, target_year, target_month)
            cursor.execute("""
            UPDATE checklist_items
            SET year = ?, month = ?, parent_id = ?, sort_order = ?
            WHERE id = ? AND user_id = ?
            """, (target_year, target_month, target_pid, next_order, item_id, user_id))
            if desc_ids:
                placeholders = ",".join("?" for _ in desc_ids)
                cursor.execute(
                    f"UPDATE checklist_items SET year = ?, month = ? WHERE user_id = ? AND id IN ({placeholders})",
                    [target_year, target_month, user_id] + desc_ids
                )
            conn.commit()
            cursor.execute("SELECT * FROM checklist_items WHERE id = ? AND user_id = ?", (item_id, user_id))
            moved = dict(cursor.fetchone())
            conn.close()
            return moved, None
        else:
            target_item = _get_or_create_target_checklist_parent(
                cursor, user_id, target_year, target_month, row["title"], row["deadline"], parent_id=target_pid
            )
            _move_subtree_uncompleted_to_target(cursor, user_id, item_id, target_item["id"], target_year, target_month)
            conn.commit()
            conn.close()
            return target_item, None

    # Case 2: Moving a root parent task
    if _has_completed_descendant(cursor, user_id, item_id):
        target_parent = _get_or_create_target_checklist_parent(
            cursor, user_id, target_year, target_month, row["title"], row["deadline"], parent_id=None
        )
        _move_subtree_uncompleted_to_target(cursor, user_id, item_id, target_parent["id"], target_year, target_month)
        conn.commit()
        conn.close()
        return target_parent, None

    # No completed descendants: check if target month already has a parent with the same title
    cursor.execute("""
    SELECT * FROM checklist_items
    WHERE user_id = ? AND year = ? AND month = ? AND parent_id IS NULL
      AND LOWER(TRIM(title)) = LOWER(TRIM(?))
    ORDER BY id ASC LIMIT 1
    """, (user_id, target_year, target_month, row["title"]))
    existing_target_parent = cursor.fetchone()

    if existing_target_parent:
        target_pid = existing_target_parent["id"]
        _move_subtree_uncompleted_to_target(cursor, user_id, item_id, target_pid, target_year, target_month)
        cursor.execute("DELETE FROM checklist_items WHERE id = ? AND user_id = ?", (item_id, user_id))
        conn.commit()
        cursor.execute("SELECT * FROM checklist_items WHERE id = ? AND user_id = ?", (target_pid, user_id))
        moved = dict(cursor.fetchone())
        conn.close()
        return moved, None

    all_ids = [item_id] + _get_checklist_descendant_ids(cursor, user_id, item_id)
    placeholders = ",".join("?" for _ in all_ids)
    cursor.execute(
        f"UPDATE checklist_items SET year = ?, month = ? WHERE user_id = ? AND id IN ({placeholders})",
        [target_year, target_month, user_id] + all_ids
    )
    conn.commit()
    cursor.execute("SELECT * FROM checklist_items WHERE id = ? AND user_id = ?", (item_id, user_id))
    moved = dict(cursor.fetchone())
    conn.close()
    return moved, None


def move_all_uncompleted_checklist_items(user_id: int, source_year: int, source_month: int, target_year: int, target_month: int):
    if source_month < 1 or source_month > 12 or target_month < 1 or target_month > 12:
        return 0, "Invalid month"
    if source_year == target_year and source_month == target_month:
        return 0, "Source and target month must differ"

    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
    SELECT id, is_completed FROM checklist_items
    WHERE user_id = ? AND year = ? AND month = ? AND parent_id IS NULL
    ORDER BY sort_order ASC, id ASC
    """, (user_id, source_year, source_month))
    parents = cursor.fetchall()
    conn.close()

    moved_count = 0
    for p in parents:
        if not p["is_completed"]:
            _, err = move_checklist_item(user_id, p["id"], target_year, target_month)
            if not err:
                moved_count += 1
        else:
            # Even if parent is completed, move any uncompleted subtasks under it
            c2 = get_connection()
            cur2 = c2.cursor()
            cur2.execute("""
            SELECT id FROM checklist_items
            WHERE user_id = ? AND parent_id = ? AND is_completed = 0
            ORDER BY sort_order ASC, id ASC
            """, (user_id, p["id"]))
            uncomp_subs = [r["id"] for r in cur2.fetchall()]
            c2.close()
            for sid in uncomp_subs:
                _, err = move_checklist_item(user_id, sid, target_year, target_month)
                if not err:
                    moved_count += 1

    return moved_count, None


def delete_checklist_item(user_id: int, item_id: int):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT id FROM checklist_items WHERE id = ? AND user_id = ?", (item_id, user_id))
    if not cursor.fetchone():
        conn.close()
        return False
    all_ids = [item_id] + _get_checklist_descendant_ids(cursor, user_id, item_id)
    placeholders = ",".join("?" for _ in all_ids)
    cursor.execute(f"DELETE FROM checklist_items WHERE user_id = ? AND id IN ({placeholders})", [user_id] + all_ids)
    conn.commit()
    conn.close()
    return True


# ----------------- Analytics, Profile Views & Online Presence ----------------- #

def is_user_admin(user_id: int) -> bool:
    if not user_id:
        return False
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT username, is_admin FROM users WHERE id = ?", (user_id,))
    row = cursor.fetchone()
    conn.close()
    if not row:
        return False
    if row["is_admin"]:
        return True
    env_admin = os.environ.get("GOALPLANNER_ADMIN_USERNAME", "").strip().lower()
    if env_admin and (row["username"] or "").strip().lower() == env_admin:
        return True
    return False


def set_user_admin(username: str, is_admin: bool = True) -> bool:
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("UPDATE users SET is_admin = ? WHERE LOWER(username) = LOWER(?)", (1 if is_admin else 0, username.strip()))
    changed = cursor.rowcount > 0
    conn.commit()
    conn.close()
    return changed


def record_visitor_heartbeat(visitor_key: str, user_id: int = None, watching_user_id: int = None):
    now_iso = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
    prune_iso = (datetime.utcnow() - timedelta(minutes=15)).strftime("%Y-%m-%d %H:%M:%S")
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
        INSERT INTO active_visitors (visitor_key, user_id, watching_user_id, last_seen_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(visitor_key) DO UPDATE SET
            user_id = COALESCE(excluded.user_id, active_visitors.user_id),
            watching_user_id = excluded.watching_user_id,
            last_seen_at = excluded.last_seen_at
    """, (visitor_key, user_id, watching_user_id, now_iso))
    if user_id:
        cursor.execute("UPDATE users SET last_seen_at = ? WHERE id = ?", (now_iso, user_id))
    cursor.execute("DELETE FROM active_visitors WHERE last_seen_at < ?", (prune_iso,))
    conn.commit()
    conn.close()


def get_profile_watching_count(profile_user_id: int, window_minutes: int = 5) -> int:
    online_since = (datetime.utcnow() - timedelta(minutes=window_minutes)).strftime("%Y-%m-%d %H:%M:%S")
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute(
        "SELECT COUNT(*) AS cnt FROM active_visitors WHERE watching_user_id = ? AND last_seen_at >= ?",
        (profile_user_id, online_since)
    )
    cnt = cursor.fetchone()["cnt"]
    conn.close()
    return int(cnt)


def record_profile_view(profile_user_id: int, viewer_key: str) -> int:
    now_dt = datetime.utcnow()
    now_iso = now_dt.strftime("%Y-%m-%d %H:%M:%S")
    dedup_since = (now_dt - timedelta(minutes=30)).strftime("%Y-%m-%d %H:%M:%S")
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
        SELECT 1 FROM profile_view_events
        WHERE profile_user_id = ? AND viewer_key = ? AND viewed_at >= ?
        LIMIT 1
    """, (profile_user_id, viewer_key, dedup_since))
    already_counted = cursor.fetchone() is not None
    if not already_counted:
        cursor.execute(
            "INSERT INTO profile_view_events (profile_user_id, viewer_key, viewed_at) VALUES (?, ?, ?)",
            (profile_user_id, viewer_key, now_iso)
        )
        cursor.execute(
            "UPDATE users SET profile_views = COALESCE(profile_views, 0) + 1 WHERE id = ?",
            (profile_user_id,)
        )
        conn.commit()
    cursor.execute("SELECT COALESCE(profile_views, 0) AS views FROM users WHERE id = ?", (profile_user_id,))
    row = cursor.fetchone()
    conn.close()
    return int(row["views"]) if row else 0


def get_admin_analytics() -> dict:
    now_dt = datetime.utcnow()
    online_since = (now_dt - timedelta(minutes=5)).strftime("%Y-%m-%d %H:%M:%S")
    day_since = (now_dt - timedelta(days=1)).strftime("%Y-%m-%d %H:%M:%S")
    range_cutoffs = {
        "1d": (now_dt - timedelta(days=1)).strftime("%Y-%m-%d %H:%M:%S"),
        "7d": (now_dt - timedelta(days=7)).strftime("%Y-%m-%d %H:%M:%S"),
        "1m": (now_dt - timedelta(days=30)).strftime("%Y-%m-%d %H:%M:%S"),
        "3m": (now_dt - timedelta(days=90)).strftime("%Y-%m-%d %H:%M:%S"),
        "6m": (now_dt - timedelta(days=180)).strftime("%Y-%m-%d %H:%M:%S"),
        "1y": (now_dt - timedelta(days=365)).strftime("%Y-%m-%d %H:%M:%S"),
    }
    week_since = range_cutoffs["7d"]

    conn = get_connection()
    cursor = conn.cursor()

    cursor.execute("SELECT COUNT(*) AS cnt FROM active_visitors WHERE last_seen_at >= ?", (online_since,))
    online_visitors = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(DISTINCT user_id) AS cnt FROM active_visitors WHERE user_id IS NOT NULL AND last_seen_at >= ?", (online_since,))
    online_users = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM users")
    total_users = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM users WHERE last_seen_at >= ?", (day_since,))
    dau = cursor.fetchone()["cnt"]

    active_users_by_range = {"24h": dau, "all": total_users}
    new_users_by_range = {"all": total_users}
    for key, cutoff in range_cutoffs.items():
        cursor.execute("SELECT COUNT(*) AS cnt FROM users WHERE last_seen_at >= ?", (cutoff,))
        active_users_by_range[key] = cursor.fetchone()["cnt"]
        cursor.execute("SELECT COUNT(*) AS cnt FROM users WHERE created_at >= ?", (cutoff,))
        new_users_by_range[key] = cursor.fetchone()["cnt"]

    wau = active_users_by_range["7d"]
    mau = active_users_by_range["1m"]
    new_users_7d = new_users_by_range["7d"]

    cursor.execute("SELECT COALESCE(SUM(profile_views), 0) AS cnt FROM users")
    total_profile_views = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM profile_view_events WHERE viewed_at >= ?", (week_since,))
    profile_views_7d = cursor.fetchone()["cnt"]

    cursor.execute("""
        SELECT DATE(viewed_at) AS day, COUNT(*) AS cnt
        FROM profile_view_events
        WHERE viewed_at >= '2026-11-24 00:00:00'
        GROUP BY DATE(viewed_at)
        ORDER BY day ASC
    """)
    profile_views_daily = [{"date": r["day"], "views": r["cnt"]} for r in cursor.fetchall() if r["day"]]

    cursor.execute("""
        SELECT DATE(created_at) AS day, COUNT(*) AS cnt
        FROM users
        WHERE created_at >= '2026-11-24 00:00:00'
        GROUP BY DATE(created_at)
        ORDER BY day ASC
    """)
    new_users_daily = [{"date": r["day"], "value": r["cnt"]} for r in cursor.fetchall() if r["day"]]

    cursor.execute("""
        SELECT day, COUNT(DISTINCT user_id) AS cnt FROM (
            SELECT date AS day, user_id FROM completions WHERE completed = 1 AND date >= '2026-11-24'
            UNION
            SELECT DATE(last_seen_at) AS day, id AS user_id FROM users WHERE last_seen_at IS NOT NULL AND last_seen_at >= '2026-11-24 00:00:00'
        )
        GROUP BY day
        ORDER BY day ASC
    """)
    active_users_daily = [{"date": r["day"], "value": r["cnt"]} for r in cursor.fetchall() if r["day"]]

    cursor.execute("SELECT COUNT(*) AS cnt FROM tasks WHERE is_archived = 0 AND LOWER(TRIM(title)) NOT IN ('goal', 'full day')")
    total_habits = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM completions WHERE completed = 1")
    total_completions = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM checklist_items")
    total_checklist_items = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM checklist_items WHERE is_completed = 1")
    completed_checklist_items = cursor.fetchone()["cnt"]

    cursor.execute("""
        SELECT username, COALESCE(display_name, username) AS display_name,
               COALESCE(profile_views, 0) AS profile_views, last_seen_at, created_at
        FROM users
        ORDER BY COALESCE(profile_views, 0) DESC, id ASC
        LIMIT 100
    """)
    top_profiles = [dict(r) for r in cursor.fetchall()]

    cursor.execute("""
        SELECT username, COALESCE(display_name, username) AS display_name,
               COALESCE(profile_views, 0) AS profile_views, last_seen_at, created_at
        FROM users
        ORDER BY COALESCE(last_seen_at, created_at) DESC, id DESC
        LIMIT 100
    """)
    recent_users = [dict(r) for r in cursor.fetchall()]

    conn.close()
    return {
        "online_visitors": online_visitors,
        "online_users": online_users,
        "total_users": total_users,
        "dau": dau,
        "wau": wau,
        "mau": mau,
        "new_users_7d": new_users_7d,
        "new_users_by_range": new_users_by_range,
        "active_users_by_range": active_users_by_range,
        "total_profile_views": total_profile_views,
        "profile_views_7d": profile_views_7d,
        "profile_views_daily": profile_views_daily,
        "new_users_daily": new_users_daily,
        "active_users_daily": active_users_daily,
        "total_habits": total_habits,
        "total_completions": total_completions,
        "total_checklist_items": total_checklist_items,
        "completed_checklist_items": completed_checklist_items,
        "top_profiles": top_profiles,
        "recent_users": recent_users,
    }


def delete_checklist_items_bulk(user_id: int, item_ids: list):
    clean_ids = []
    for raw_id in (item_ids or []):
        try:
            clean_ids.append(int(raw_id))
        except (TypeError, ValueError):
            continue
    if not clean_ids:
        return 0

    conn = get_connection()
    cursor = conn.cursor()
    placeholders = ",".join("?" for _ in clean_ids)
    cursor.execute(
        f"SELECT id FROM checklist_items WHERE user_id = ? AND id IN ({placeholders})",
        [user_id] + clean_ids
    )
    owned_ids = [r["id"] for r in cursor.fetchall()]
    if not owned_ids:
        conn.close()
        return 0

    all_ids = set(owned_ids)
    for oid in owned_ids:
        all_ids.update(_get_checklist_descendant_ids(cursor, user_id, oid))

    all_list = list(all_ids)
    del_placeholders = ",".join("?" for _ in all_list)
    cursor.execute(
        f"DELETE FROM checklist_items WHERE user_id = ? AND id IN ({del_placeholders})",
        [user_id] + all_list
    )
    deleted_count = cursor.rowcount
    conn.commit()
    conn.close()
    return deleted_count


def reorder_checklist_items(user_id: int, item_ids: list):
    clean_ids = []
    for raw_id in (item_ids or []):
        try:
            clean_ids.append(int(raw_id))
        except (TypeError, ValueError):
            continue
    if not clean_ids:
        return True

    conn = get_connection()
    cursor = conn.cursor()
    for order_idx, cid in enumerate(clean_ids, start=1):
        cursor.execute(
            "UPDATE checklist_items SET sort_order = ? WHERE id = ? AND user_id = ?",
            (order_idx, cid, user_id)
        )
    conn.commit()
    conn.close()
    return True


# ----------------- Analytics, Profile Views & Online Presence ----------------- #

def is_user_admin(user_id: int) -> bool:
    if not user_id:
        return False
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT username, is_admin FROM users WHERE id = ?", (user_id,))
    row = cursor.fetchone()
    conn.close()
    if not row:
        return False
    if row["is_admin"]:
        return True
    env_admin = os.environ.get("GOALPLANNER_ADMIN_USERNAME", "").strip().lower()
    if env_admin and (row["username"] or "").strip().lower() == env_admin:
        return True
    return False


def set_user_admin(username: str, is_admin: bool = True) -> bool:
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("UPDATE users SET is_admin = ? WHERE LOWER(username) = LOWER(?)", (1 if is_admin else 0, username.strip()))
    changed = cursor.rowcount > 0
    conn.commit()
    conn.close()
    return changed


def record_visitor_heartbeat(visitor_key: str, user_id: int = None, watching_user_id: int = None):
    now_iso = datetime.utcnow().strftime("%Y-%m-%d %H:%M:%S")
    prune_iso = (datetime.utcnow() - timedelta(minutes=15)).strftime("%Y-%m-%d %H:%M:%S")
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
        INSERT INTO active_visitors (visitor_key, user_id, watching_user_id, last_seen_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(visitor_key) DO UPDATE SET
            user_id = COALESCE(excluded.user_id, active_visitors.user_id),
            watching_user_id = excluded.watching_user_id,
            last_seen_at = excluded.last_seen_at
    """, (visitor_key, user_id, watching_user_id, now_iso))
    if user_id:
        cursor.execute("UPDATE users SET last_seen_at = ? WHERE id = ?", (now_iso, user_id))
    cursor.execute("DELETE FROM active_visitors WHERE last_seen_at < ?", (prune_iso,))
    conn.commit()
    conn.close()


def get_profile_watching_count(profile_user_id: int, window_minutes: int = 5) -> int:
    online_since = (datetime.utcnow() - timedelta(minutes=window_minutes)).strftime("%Y-%m-%d %H:%M:%S")
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute(
        "SELECT COUNT(*) AS cnt FROM active_visitors WHERE watching_user_id = ? AND last_seen_at >= ?",
        (profile_user_id, online_since)
    )
    cnt = cursor.fetchone()["cnt"]
    conn.close()
    return int(cnt)


def record_profile_view(profile_user_id: int, viewer_key: str) -> int:
    now_dt = datetime.utcnow()
    now_iso = now_dt.strftime("%Y-%m-%d %H:%M:%S")
    dedup_since = (now_dt - timedelta(minutes=30)).strftime("%Y-%m-%d %H:%M:%S")
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
        SELECT 1 FROM profile_view_events
        WHERE profile_user_id = ? AND viewer_key = ? AND viewed_at >= ?
        LIMIT 1
    """, (profile_user_id, viewer_key, dedup_since))
    already_counted = cursor.fetchone() is not None
    if not already_counted:
        cursor.execute(
            "INSERT INTO profile_view_events (profile_user_id, viewer_key, viewed_at) VALUES (?, ?, ?)",
            (profile_user_id, viewer_key, now_iso)
        )
        cursor.execute(
            "UPDATE users SET profile_views = COALESCE(profile_views, 0) + 1 WHERE id = ?",
            (profile_user_id,)
        )
        conn.commit()
    cursor.execute("SELECT COALESCE(profile_views, 0) AS views FROM users WHERE id = ?", (profile_user_id,))
    row = cursor.fetchone()
    conn.close()
    return int(row["views"]) if row else 0


def get_admin_analytics() -> dict:
    now_dt = datetime.utcnow()
    online_since = (now_dt - timedelta(minutes=5)).strftime("%Y-%m-%d %H:%M:%S")
    day_since = (now_dt - timedelta(days=1)).strftime("%Y-%m-%d %H:%M:%S")
    range_cutoffs = {
        "1d": (now_dt - timedelta(days=1)).strftime("%Y-%m-%d %H:%M:%S"),
        "7d": (now_dt - timedelta(days=7)).strftime("%Y-%m-%d %H:%M:%S"),
        "1m": (now_dt - timedelta(days=30)).strftime("%Y-%m-%d %H:%M:%S"),
        "3m": (now_dt - timedelta(days=90)).strftime("%Y-%m-%d %H:%M:%S"),
        "6m": (now_dt - timedelta(days=180)).strftime("%Y-%m-%d %H:%M:%S"),
        "1y": (now_dt - timedelta(days=365)).strftime("%Y-%m-%d %H:%M:%S"),
    }
    week_since = range_cutoffs["7d"]

    conn = get_connection()
    cursor = conn.cursor()

    cursor.execute("SELECT COUNT(*) AS cnt FROM active_visitors WHERE last_seen_at >= ?", (online_since,))
    online_visitors = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(DISTINCT user_id) AS cnt FROM active_visitors WHERE user_id IS NOT NULL AND last_seen_at >= ?", (online_since,))
    online_users = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM users")
    total_users = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM users WHERE last_seen_at >= ?", (day_since,))
    dau = cursor.fetchone()["cnt"]

    active_users_by_range = {"24h": dau, "all": total_users}
    new_users_by_range = {"all": total_users}
    for key, cutoff in range_cutoffs.items():
        cursor.execute("SELECT COUNT(*) AS cnt FROM users WHERE last_seen_at >= ?", (cutoff,))
        active_users_by_range[key] = cursor.fetchone()["cnt"]
        cursor.execute("SELECT COUNT(*) AS cnt FROM users WHERE created_at >= ?", (cutoff,))
        new_users_by_range[key] = cursor.fetchone()["cnt"]

    wau = active_users_by_range["7d"]
    mau = active_users_by_range["1m"]
    new_users_7d = new_users_by_range["7d"]

    cursor.execute("SELECT COALESCE(SUM(profile_views), 0) AS cnt FROM users")
    total_profile_views = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM profile_view_events WHERE viewed_at >= ?", (week_since,))
    profile_views_7d = cursor.fetchone()["cnt"]

    cursor.execute("""
        SELECT DATE(viewed_at) AS day, COUNT(*) AS cnt
        FROM profile_view_events
        WHERE viewed_at >= '2026-11-24 00:00:00'
        GROUP BY DATE(viewed_at)
        ORDER BY day ASC
    """)
    profile_views_daily = [{"date": r["day"], "views": r["cnt"]} for r in cursor.fetchall() if r["day"]]

    cursor.execute("""
        SELECT DATE(created_at) AS day, COUNT(*) AS cnt
        FROM users
        WHERE created_at >= '2026-11-24 00:00:00'
        GROUP BY DATE(created_at)
        ORDER BY day ASC
    """)
    new_users_daily = [{"date": r["day"], "value": r["cnt"]} for r in cursor.fetchall() if r["day"]]

    cursor.execute("""
        SELECT day, COUNT(DISTINCT user_id) AS cnt FROM (
            SELECT date AS day, user_id FROM completions WHERE completed = 1 AND date >= '2026-11-24'
            UNION
            SELECT DATE(last_seen_at) AS day, id AS user_id FROM users WHERE last_seen_at IS NOT NULL AND last_seen_at >= '2026-11-24 00:00:00'
        )
        GROUP BY day
        ORDER BY day ASC
    """)
    active_users_daily = [{"date": r["day"], "value": r["cnt"]} for r in cursor.fetchall() if r["day"]]

    cursor.execute("SELECT COUNT(*) AS cnt FROM tasks WHERE is_archived = 0 AND LOWER(TRIM(title)) NOT IN ('goal', 'full day')")
    total_habits = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM completions WHERE completed = 1")
    total_completions = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM checklist_items")
    total_checklist_items = cursor.fetchone()["cnt"]

    cursor.execute("SELECT COUNT(*) AS cnt FROM checklist_items WHERE is_completed = 1")
    completed_checklist_items = cursor.fetchone()["cnt"]

    cursor.execute("""
        SELECT username, COALESCE(display_name, username) AS display_name,
               COALESCE(profile_views, 0) AS profile_views, last_seen_at, created_at
        FROM users
        ORDER BY COALESCE(profile_views, 0) DESC, id ASC
        LIMIT 100
    """)
    top_profiles = [dict(r) for r in cursor.fetchall()]

    cursor.execute("""
        SELECT username, COALESCE(display_name, username) AS display_name,
               COALESCE(profile_views, 0) AS profile_views, last_seen_at, created_at
        FROM users
        ORDER BY COALESCE(last_seen_at, created_at) DESC, id DESC
        LIMIT 100
    """)
    recent_users = [dict(r) for r in cursor.fetchall()]

    conn.close()
    return {
        "online_visitors": online_visitors,
        "online_users": online_users,
        "total_users": total_users,
        "dau": dau,
        "wau": wau,
        "mau": mau,
        "new_users_7d": new_users_7d,
        "new_users_by_range": new_users_by_range,
        "active_users_by_range": active_users_by_range,
        "total_profile_views": total_profile_views,
        "profile_views_7d": profile_views_7d,
        "profile_views_daily": profile_views_daily,
        "new_users_daily": new_users_daily,
        "active_users_daily": active_users_daily,
        "total_habits": total_habits,
        "total_completions": total_completions,
        "total_checklist_items": total_checklist_items,
        "completed_checklist_items": completed_checklist_items,
        "top_profiles": top_profiles,
        "recent_users": recent_users,
    }
