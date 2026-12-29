import calendar
from db import database


def _require_member(cursor, collab_id: int, user_id: int):
    row = cursor.execute(
        """
        SELECT role FROM collaboration_members
        WHERE collaboration_id = ? AND user_id = ? AND status = 'accepted'
        """,
        (collab_id, user_id),
    ).fetchone()
    if not row:
        raise PermissionError("You do not have access to this collaboration.")
    return row["role"]


def _normalize_scope(scope: str) -> str:
    return "yearly" if str(scope or "").strip().lower() == "yearly" else "monthly"


def _seed_collab_defaults(cursor, collab_id: int):
    # Do not copy personal default categories (Mind, Power, Reality, Soul, Space, Time).
    # Each collaboration starts with an empty category list managed independently.
    for sc in ("monthly", "yearly"):
        goal_row = cursor.execute(
            "SELECT id FROM collab_tasks WHERE collaboration_id = ? AND scope = ? AND LOWER(TRIM(title)) = 'goal'",
            (collab_id, sc),
        ).fetchone()
        if not goal_row:
            cursor.execute(
                """
                INSERT INTO collab_tasks (collaboration_id, scope, title, category, color, icon, target_frequency, sort_order)
                VALUES (?, ?, 'Goal', 'Mind', '#eab308', 'target', ?, 0)
                """,
                (collab_id, sc, "monthly" if sc == "yearly" else "daily"),
            )

    full_row = cursor.execute(
        "SELECT id FROM collab_tasks WHERE collaboration_id = ? AND scope = 'monthly' AND LOWER(TRIM(title)) = 'full day'",
        (collab_id,),
    ).fetchone()
    if not full_row:
        cursor.execute(
            """
            INSERT INTO collab_tasks (collaboration_id, scope, title, category, color, icon, target_frequency, sort_order)
            VALUES (?, 'monthly', 'Full Day', 'Mind', '#f59e0b', 'sun', 'daily', 1)
            """,
            (collab_id,),
        )

    th_row = cursor.execute(
        "SELECT value FROM collab_settings WHERE collaboration_id = ? AND key = 'goal_threshold'",
        (collab_id,),
    ).fetchone()
    if not th_row:
        cursor.execute(
            "INSERT OR IGNORE INTO collab_settings (collaboration_id, key, value) VALUES (?, 'goal_threshold', '3')",
            (collab_id,),
        )


def _get_threshold_for_month(cursor, collab_id: int, year: int, month: int, scope: str = "monthly") -> int:
    sc = _normalize_scope(scope)
    key = f"goal_threshold_yearly_{year}" if sc == "yearly" else f"goal_threshold_{year}_{month:02d}"
    row = cursor.execute(
        "SELECT value FROM collab_settings WHERE collaboration_id = ? AND key = ?",
        (collab_id, key),
    ).fetchone()
    if not row:
        row = cursor.execute(
            "SELECT value FROM collab_settings WHERE collaboration_id = ? AND key = 'goal_threshold'",
            (collab_id,),
        ).fetchone()
    try:
        return max(1, int(row["value"])) if row else 3
    except (TypeError, ValueError):
        return 3


def create_collaboration(owner_id: int, name: str) -> dict:
    raw_name = (name or "").strip()
    if not raw_name:
        raise ValueError("Collaboration name is required.")
    if len(raw_name) > 20:
        raise ValueError("Collaboration name must be 20 characters or fewer.")
    clean_name = " ".join(w[0].upper() + w[1:] for w in raw_name.split())

    conn = database.get_connection()
    cursor = conn.cursor()
    cursor.execute(
        "INSERT INTO collaborations (name, created_by) VALUES (?, ?)",
        (clean_name, owner_id),
    )
    collab_id = cursor.lastrowid
    cursor.execute(
        """
        INSERT INTO collaboration_members (collaboration_id, user_id, role, status, invited_by)
        VALUES (?, ?, 'owner', 'accepted', ?)
        """,
        (collab_id, owner_id, owner_id),
    )
    _seed_collab_defaults(cursor, collab_id)
    conn.commit()
    conn.close()
    return {"id": collab_id, "name": clean_name, "role": "owner"}


def list_user_collaborations(user_id: int) -> dict:
    conn = database.get_connection()
    cursor = conn.cursor()

    accepted_rows = cursor.execute(
        """
        SELECT c.id, c.name, c.created_at, m.role
        FROM collaborations c
        JOIN collaboration_members m ON m.collaboration_id = c.id
        WHERE m.user_id = ? AND m.status = 'accepted'
        ORDER BY c.id DESC
        """,
        (user_id,),
    ).fetchall()

    collaborations = []
    for r in accepted_rows:
        members = cursor.execute(
            """
            SELECT u.id, u.username, COALESCE(NULLIF(TRIM(u.display_name), ''), u.username) AS display_name,
                   m.role, m.status
            FROM collaboration_members m
            JOIN users u ON u.id = m.user_id
            WHERE m.collaboration_id = ?
            ORDER BY CASE m.role WHEN 'owner' THEN 0 ELSE 1 END, m.id ASC
            """,
            (r["id"],),
        ).fetchall()
        collaborations.append({
            "id": r["id"],
            "name": r["name"],
            "role": r["role"],
            "created_at": r["created_at"],
            "members": [dict(m) for m in members],
        })

    invite_rows = cursor.execute(
        """
        SELECT c.id AS collaboration_id, c.name, m.joined_at AS invited_at,
               u.username AS inviter_username,
               COALESCE(NULLIF(TRIM(u.display_name), ''), u.username) AS inviter_name
        FROM collaboration_members m
        JOIN collaborations c ON c.id = m.collaboration_id
        LEFT JOIN users u ON u.id = m.invited_by
        WHERE m.user_id = ? AND m.status = 'pending'
        ORDER BY m.id DESC
        """,
        (user_id,),
    ).fetchall()

    conn.close()
    return {
        "collaborations": collaborations,
        "invites": [dict(ir) for ir in invite_rows],
    }


def search_users_for_invite(current_user_id: int, query: str, limit: int = 8) -> list:
    clean_q = (query or "").strip().lstrip("@")
    if not clean_q:
        return []
    safe_q = clean_q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    pattern = f"%{safe_q}%"
    conn = database.get_connection()
    cursor = conn.cursor()
    rows = cursor.execute(
        """
        SELECT username, COALESCE(NULLIF(TRIM(display_name), ''), username) AS display_name
        FROM users
        WHERE id != ?
          AND (LOWER(username) LIKE LOWER(?) ESCAPE '\\' OR LOWER(COALESCE(display_name, '')) LIKE LOWER(?) ESCAPE '\\')
        ORDER BY CASE WHEN LOWER(username) LIKE LOWER(?) ESCAPE '\\' THEN 0 ELSE 1 END, username ASC
        LIMIT ?
        """,
        (current_user_id, pattern, pattern, f"{safe_q}%", max(1, min(int(limit), 20))),
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def invite_collab_member(collab_id: int, inviter_id: int, target_username: str) -> dict:
    clean_uname = (target_username or "").strip().lstrip("@")
    if not clean_uname:
        raise ValueError("Please enter a username to invite.")

    conn = database.get_connection()
    cursor = conn.cursor()
    _require_member(cursor, collab_id, inviter_id)

    target = cursor.execute(
        "SELECT id, username, COALESCE(NULLIF(TRIM(display_name), ''), username) AS display_name FROM users WHERE LOWER(username) = LOWER(?)",
        (clean_uname,),
    ).fetchone()
    if not target:
        conn.close()
        raise ValueError(f"User '@{clean_uname}' was not found.")
    if target["id"] == inviter_id:
        conn.close()
        raise ValueError("You are already a member of this collaboration.")

    existing = cursor.execute(
        "SELECT status FROM collaboration_members WHERE collaboration_id = ? AND user_id = ?",
        (collab_id, target["id"]),
    ).fetchone()
    if existing:
        conn.close()
        if existing["status"] == "accepted":
            raise ValueError(f"@{target['username']} is already in this collaboration.")
        raise ValueError(f"An invite to @{target['username']} is already pending.")

    cursor.execute(
        """
        INSERT INTO collaboration_members (collaboration_id, user_id, role, status, invited_by)
        VALUES (?, ?, 'member', 'pending', ?)
        """,
        (collab_id, target["id"], inviter_id),
    )
    conn.commit()
    conn.close()
    return {"username": target["username"], "display_name": target["display_name"], "status": "pending"}


def _add_notification(cursor, user_id: int, ntype: str, message: str):
    cursor.execute(
        "INSERT INTO notifications (user_id, type, message, is_read) VALUES (?, ?, ?, 0)",
        (user_id, ntype, message),
    )


def list_user_notifications(user_id: int, limit: int = 30) -> list:
    conn = database.get_connection()
    cursor = conn.cursor()
    rows = cursor.execute(
        """
        SELECT id, type, message, is_read, created_at
        FROM notifications
        WHERE user_id = ? AND (is_read = 0 OR type = 'system_update')
        ORDER BY id DESC
        LIMIT ?
        """,
        (user_id, limit),
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def mark_notifications_read(user_id: int) -> int:
    conn = database.get_connection()
    cursor = conn.cursor()
    cursor.execute(
        "UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0",
        (user_id,),
    )
    cnt = cursor.rowcount
    conn.commit()
    conn.close()
    return cnt


def mark_single_notification_read(user_id: int, notif_id: int) -> bool:
    conn = database.get_connection()
    cursor = conn.cursor()
    cursor.execute(
        "UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ? AND is_read = 0",
        (notif_id, user_id),
    )
    ok = cursor.rowcount > 0
    conn.commit()
    conn.close()
    return ok


def broadcast_system_update(admin_user_id: int, message: str) -> int:
    if not database.is_user_admin(admin_user_id):
        raise PermissionError("Only admins can post system updates.")
    clean_msg = str(message or "").strip()[:500]
    if not clean_msg:
        raise ValueError("Update message cannot be empty.")

    conn = database.get_connection()
    cursor = conn.cursor()
    user_rows = cursor.execute("SELECT id FROM users").fetchall()
    rows = [(r["id"], "system_update", clean_msg) for r in user_rows]
    if rows:
        cursor.executemany(
            "INSERT INTO notifications (user_id, type, message, is_read) VALUES (?, ?, ?, 0)",
            rows,
        )
    conn.commit()
    conn.close()
    return len(rows)


def respond_collab_invite(collab_id: int, user_id: int, accept: bool) -> dict:
    conn = database.get_connection()
    cursor = conn.cursor()
    row = cursor.execute(
        """
        SELECT m.id, m.invited_by, c.name AS collab_name, c.created_by, u.username
        FROM collaboration_members m
        JOIN collaborations c ON c.id = m.collaboration_id
        JOIN users u ON u.id = m.user_id
        WHERE m.collaboration_id = ? AND m.user_id = ? AND m.status = 'pending'
        """,
        (collab_id, user_id),
    ).fetchone()
    if not row:
        conn.close()
        raise ValueError("Pending invitation not found.")

    if accept:
        cursor.execute(
            "UPDATE collaboration_members SET status = 'accepted', joined_at = CURRENT_TIMESTAMP WHERE id = ?",
            (row["id"],),
        )
        other_members = cursor.execute(
            "SELECT user_id FROM collaboration_members WHERE collaboration_id = ? AND status = 'accepted' AND user_id != ?",
            (collab_id, user_id),
        ).fetchall()
        for om in other_members:
            _add_notification(
                cursor,
                om["user_id"],
                "collab_accepted",
                f"@{row['username']} joined {row['collab_name']}",
            )
    else:
        cursor.execute("DELETE FROM collaboration_members WHERE id = ?", (row["id"],))
        target_uid = row["invited_by"] or row["created_by"]
        if target_uid and target_uid != user_id:
            _add_notification(
                cursor,
                target_uid,
                "collab_declined",
                f"@{row['username']} declined your invite to {row['collab_name']}",
            )
    conn.commit()
    conn.close()
    return {"collaboration_id": collab_id, "accepted": bool(accept)}


def leave_or_delete_collab(collab_id: int, user_id: int, new_admin_username: str = None) -> dict:
    conn = database.get_connection()
    cursor = conn.cursor()
    leaving_role = _require_member(cursor, collab_id, user_id)

    info = cursor.execute(
        "SELECT c.name AS collab_name, u.username FROM collaborations c JOIN users u ON u.id = ? WHERE c.id = ?",
        (user_id, collab_id),
    ).fetchone()

    other_accepted = cursor.execute(
        """
        SELECT m.id, m.user_id, u.username
        FROM collaboration_members m
        JOIN users u ON u.id = m.user_id
        WHERE m.collaboration_id = ? AND m.status = 'accepted' AND m.user_id != ?
        ORDER BY m.id ASC
        """,
        (collab_id, user_id),
    ).fetchall()

    # If the leaving admin has 2+ other accepted members, validate explicit new admin choice
    chosen_admin = None
    if leaving_role == "owner" and len(other_accepted) > 1:
        clean_new = (new_admin_username or "").strip().lstrip("@").lower()
        if not clean_new:
            conn.close()
            raise ValueError("Please select a New Admin before leaving.")
        chosen_admin = next((m for m in other_accepted if m["username"].lower() == clean_new), None)
        if not chosen_admin:
            conn.close()
            raise ValueError("Selected New Admin must be an accepted member of this collaboration.")
    elif leaving_role == "owner" and len(other_accepted) == 1:
        chosen_admin = other_accepted[0]

    other_pending = cursor.execute(
        """
        SELECT user_id FROM collaboration_members
        WHERE collaboration_id = ? AND status = 'pending' AND user_id != ?
        """,
        (collab_id, user_id),
    ).fetchall()
    snapshot_status = "deleted" if len(other_accepted) == 0 else "left"

    # Snapshot only this user's completed regular tasks before leaving/deleting so heatmap stays intact
    if info:
        user_comp_rows = cursor.execute(
            """
            SELECT cc.date, ct.title AS task_title, p.title AS parent_title
            FROM collab_completions cc
            JOIN collab_tasks ct ON cc.task_id = ct.id AND ct.collaboration_id = cc.collaboration_id
            LEFT JOIN collab_tasks p ON ct.parent_id = p.id
            WHERE cc.collaboration_id = ? AND cc.updated_by = ? AND cc.completed = 1
              AND ct.is_archived = 0 AND LOWER(TRIM(ct.title)) NOT IN ('goal', 'full day')
            """,
            (collab_id, user_id),
        ).fetchall()
        if user_comp_rows:
            cursor.executemany(
                """
                INSERT INTO collab_activity_history (user_id, collab_name, task_title, parent_title, date, status)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                [
                    (user_id, info["collab_name"], r["task_title"], r["parent_title"], r["date"], snapshot_status)
                    for r in user_comp_rows
                ],
            )

    cursor.execute(
        "DELETE FROM collaboration_members WHERE collaboration_id = ? AND user_id = ?",
        (collab_id, user_id),
    )
    deleted_collab = False
    if len(other_accepted) == 0:
        if info:
            for pm in other_pending:
                _add_notification(
                    cursor,
                    pm["user_id"],
                    "collab_left",
                    f"@{info['username']} deleted {info['collab_name']} before you joined",
                )
        cursor.execute("DELETE FROM collaborations WHERE id = ?", (collab_id,))
        deleted_collab = True
    else:
        rem = other_accepted[0]
        if chosen_admin:
            cursor.execute("UPDATE collaboration_members SET role = 'member' WHERE collaboration_id = ?", (collab_id,))
            cursor.execute("UPDATE collaboration_members SET role = 'owner' WHERE id = ?", (chosen_admin["id"],))
            cursor.execute("UPDATE collaborations SET created_by = ? WHERE id = ?", (chosen_admin["user_id"], collab_id))
        else:
            cursor.execute(
                "UPDATE collaborations SET created_by = ? WHERE id = ? AND created_by = ?",
                (rem["user_id"], collab_id, user_id),
            )
            cursor.execute("UPDATE collaboration_members SET role = 'owner' WHERE id = ?", (rem["id"],))

        if info:
            for om in other_accepted:
                if chosen_admin and om["user_id"] == chosen_admin["user_id"]:
                    msg = f"@{info['username']} left {info['collab_name']}. You are now the Admin"
                else:
                    msg = f"@{info['username']} left {info['collab_name']}"
                _add_notification(cursor, om["user_id"], "collab_left", msg)

    conn.commit()
    conn.close()
    return {"deleted_collab": deleted_collab}


def get_collab_matrix(collab_id: int, user_id: int, year: int, month: int, scope: str = "monthly") -> dict:
    sc = _normalize_scope(scope)
    conn = database.get_connection()
    cursor = conn.cursor()
    role = _require_member(cursor, collab_id, user_id)
    _seed_collab_defaults(cursor, collab_id)
    conn.commit()

    collab_row = cursor.execute("SELECT id, name FROM collaborations WHERE id = ?", (collab_id,)).fetchone()
    members_rows = cursor.execute(
        """
        SELECT u.id, u.username, COALESCE(NULLIF(TRIM(u.display_name), ''), u.username) AS display_name,
               m.role, m.status
        FROM collaboration_members m
        JOIN users u ON u.id = m.user_id
        WHERE m.collaboration_id = ?
        ORDER BY CASE m.role WHEN 'owner' THEN 0 ELSE 1 END, m.id ASC
        """,
        (collab_id,),
    ).fetchall()

    categories = [
        dict(r)
        for r in cursor.execute(
            "SELECT id, name, color FROM collab_categories WHERE collaboration_id = ? ORDER BY sort_order ASC, id ASC",
            (collab_id,),
        ).fetchall()
    ]

    all_tasks = [
        dict(r)
        for r in cursor.execute(
            """
            SELECT id, parent_id, title, category, color, icon, target_frequency, sort_order, scope
            FROM collab_tasks
            WHERE collaboration_id = ? AND scope = ? AND is_archived = 0
            ORDER BY
                CASE WHEN LOWER(TRIM(title)) = 'goal' THEN 0
                     WHEN LOWER(TRIM(title)) = 'full day' THEN 1
                     ELSE 2 END,
                sort_order ASC, id ASC
            """,
            (collab_id, sc),
        ).fetchall()
    ]

    if sc == "yearly":
        start_date = f"{year}-01-01"
        end_date = f"{year}-12-01"
        dates = [f"{year}-{m:02d}-01" for m in range(1, 13)]
    else:
        days_in_month = calendar.monthrange(year, month)[1]
        start_date = f"{year}-{month:02d}-01"
        end_date = f"{year}-{month:02d}-{days_in_month:02d}"
        dates = [f"{year}-{month:02d}-{d:02d}" for d in range(1, days_in_month + 1)]

    comp_rows = cursor.execute(
        """
        SELECT c.task_id, c.date, c.completed, u.username AS updated_by_username
        FROM collab_completions c
        JOIN collab_tasks t ON t.id = c.task_id
        LEFT JOIN users u ON u.id = c.updated_by
        WHERE c.collaboration_id = ? AND t.scope = ? AND c.date >= ? AND c.date <= ? AND c.completed = 1
        """,
        (collab_id, sc, start_date, end_date),
    ).fetchall()

    completions = {}
    attribution = {}
    for cr in comp_rows:
        tid = str(cr["task_id"])
        completions.setdefault(tid, {})[cr["date"]] = True
        if cr["updated_by_username"]:
            attribution.setdefault(tid, {})[cr["date"]] = cr["updated_by_username"]

    goal_threshold = _get_threshold_for_month(cursor, collab_id, year, month, sc)
    conn.close()

    subtasks_by_parent = {}
    parents = []
    for t in all_tasks:
        if t["parent_id"]:
            subtasks_by_parent.setdefault(t["parent_id"], []).append(t)
        else:
            parents.append(t)

    ordered_tasks = []
    for p in parents:
        ordered_tasks.append({**p, "has_subtasks": bool(subtasks_by_parent.get(p["id"]))})
        for st in subtasks_by_parent.get(p["id"], []):
            ordered_tasks.append({**st, "has_subtasks": False})

    return {
        "collaboration": {
            "id": collab_row["id"],
            "name": collab_row["name"],
            "role": role,
            "members": [dict(m) for m in members_rows],
        },
        "scope": sc,
        "year": year,
        "month": month,
        "dates": dates,
        "goal_threshold": goal_threshold,
        "categories": categories,
        "tasks": ordered_tasks,
        "completions": completions,
        "attribution": attribution,
    }


def _count_regular_checked(cursor, collab_id: int, date_str: str, scope: str = "monthly") -> int:
    sc = _normalize_scope(scope)
    rows = cursor.execute(
        """
        SELECT t.id, t.parent_id
        FROM collab_completions c
        JOIN collab_tasks t ON t.id = c.task_id
        WHERE c.collaboration_id = ? AND t.scope = ? AND c.date = ? AND c.completed = 1
          AND t.is_archived = 0
          AND LOWER(TRIM(t.title)) NOT IN ('goal', 'full day')
        """,
        (collab_id, sc, date_str),
    ).fetchall()
    subtask_parents = {r["parent_id"] for r in rows if r["parent_id"]}
    return sum(1 for r in rows if r["parent_id"] or r["id"] not in subtask_parents)


def _recompute_collab_goal(cursor, collab_id: int, date_str: str, scope: str = "monthly"):
    sc = _normalize_scope(scope)
    parts = date_str.split("-")
    year, month = int(parts[0]), int(parts[1])
    threshold = _get_threshold_for_month(cursor, collab_id, year, month, sc)

    goal_row = cursor.execute(
        "SELECT id FROM collab_tasks WHERE collaboration_id = ? AND scope = ? AND is_archived = 0 AND LOWER(TRIM(title)) = 'goal'",
        (collab_id, sc),
    ).fetchone()
    if not goal_row:
        return None

    regular_count = _count_regular_checked(cursor, collab_id, date_str, sc)
    if sc == "yearly":
        goal_met = 1 if regular_count >= threshold else 0
    else:
        full_row = cursor.execute(
            "SELECT id FROM collab_tasks WHERE collaboration_id = ? AND scope = 'monthly' AND is_archived = 0 AND LOWER(TRIM(title)) = 'full day'",
            (collab_id,),
        ).fetchone()
        if not full_row:
            return None
        full_checked = cursor.execute(
            "SELECT completed FROM collab_completions WHERE collaboration_id = ? AND task_id = ? AND date = ?",
            (collab_id, full_row["id"], date_str),
        ).fetchone()
        is_full = bool(full_checked and full_checked["completed"] == 1)
        goal_met = 1 if (is_full and regular_count >= threshold) else 0

    if goal_met:
        cursor.execute(
            """
            INSERT INTO collab_completions (collaboration_id, task_id, date, completed, updated_at)
            VALUES (?, ?, ?, 1, CURRENT_TIMESTAMP)
            ON CONFLICT(collaboration_id, task_id, date)
            DO UPDATE SET completed = 1, updated_at = CURRENT_TIMESTAMP
            """,
            (collab_id, goal_row["id"], date_str),
        )
    else:
        cursor.execute(
            "DELETE FROM collab_completions WHERE collaboration_id = ? AND task_id = ? AND date = ?",
            (collab_id, goal_row["id"], date_str),
        )
    return {"goal_task_id": goal_row["id"], "goal_met": bool(goal_met), "regular_count": regular_count, "threshold": threshold}


def toggle_collab_completion(collab_id: int, user_id: int, task_id: int, date_str: str) -> dict:
    conn = database.get_connection()
    cursor = conn.cursor()
    _require_member(cursor, collab_id, user_id)

    task = cursor.execute(
        "SELECT id, title, parent_id, scope FROM collab_tasks WHERE id = ? AND collaboration_id = ? AND is_archived = 0",
        (task_id, collab_id),
    ).fetchone()
    if not task:
        conn.close()
        raise ValueError("Task not found.")

    low_title = task["title"].strip().lower()
    if low_title == "goal":
        conn.close()
        raise ValueError("Goal is updated automatically based on Full Day and completed tasks.")

    existing = cursor.execute(
        """
        SELECT c.completed, c.updated_by, u.username AS updated_by_username
        FROM collab_completions c
        LEFT JOIN users u ON u.id = c.updated_by
        WHERE c.collaboration_id = ? AND c.task_id = ? AND c.date = ?
        """,
        (collab_id, task_id, date_str),
    ).fetchone()
    currently_checked = bool(existing and existing["completed"] == 1)
    if currently_checked and existing["updated_by"] is not None and int(existing["updated_by"]) != int(user_id):
        owner_name = existing["updated_by_username"] or "another member"
        conn.close()
        raise PermissionError(f"This tick was made by @{owner_name} and cannot be edited by other members.")
    new_state = not currently_checked

    if low_title == "full day" and new_state:
        if _count_regular_checked(cursor, collab_id, date_str) == 0:
            conn.close()
            raise ValueError("Complete at least 1 regular task before ticking Full Day.")

    if not new_state and not task["parent_id"]:
        checked_sub = cursor.execute(
            """
            SELECT c.task_id FROM collab_completions c
            JOIN collab_tasks t ON t.id = c.task_id
            WHERE c.collaboration_id = ? AND t.parent_id = ? AND c.date = ? AND c.completed = 1 AND t.is_archived = 0
            LIMIT 1
            """,
            (collab_id, task_id, date_str),
        ).fetchone()
        if checked_sub:
            conn.close()
            raise ValueError("Uncheck all subtasks before unchecking the parent task.")

    if new_state:
        cursor.execute(
            """
            INSERT INTO collab_completions (collaboration_id, task_id, date, completed, updated_by, updated_at)
            VALUES (?, ?, ?, 1, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(collaboration_id, task_id, date)
            DO UPDATE SET completed = 1, updated_by = excluded.updated_by, updated_at = CURRENT_TIMESTAMP
            """,
            (collab_id, task_id, date_str, user_id),
        )
        if task["parent_id"]:
            cursor.execute(
                """
                INSERT INTO collab_completions (collaboration_id, task_id, date, completed, updated_by, updated_at)
                VALUES (?, ?, ?, 1, ?, CURRENT_TIMESTAMP)
                ON CONFLICT(collaboration_id, task_id, date)
                DO UPDATE SET completed = 1, updated_by = excluded.updated_by, updated_at = CURRENT_TIMESTAMP
                """,
                (collab_id, task["parent_id"], date_str, user_id),
            )
    else:
        cursor.execute(
            "DELETE FROM collab_completions WHERE collaboration_id = ? AND task_id = ? AND date = ?",
            (collab_id, task_id, date_str),
        )
        if task["parent_id"]:
            remaining_sub = cursor.execute(
                """
                SELECT c.task_id FROM collab_completions c
                JOIN collab_tasks t ON t.id = c.task_id
                WHERE c.collaboration_id = ? AND t.parent_id = ? AND c.date = ? AND c.completed = 1 AND t.is_archived = 0
                LIMIT 1
                """,
                (collab_id, task["parent_id"], date_str),
            ).fetchone()
            if not remaining_sub:
                cursor.execute(
                    "DELETE FROM collab_completions WHERE collaboration_id = ? AND task_id = ? AND date = ?",
                    (collab_id, task["parent_id"], date_str),
                )

    goal_info = _recompute_collab_goal(cursor, collab_id, date_str, task["scope"] if "scope" in task.keys() else "monthly")
    conn.commit()
    conn.close()
    return {"task_id": task_id, "date": date_str, "completed": new_state, "goal": goal_info}


def create_collab_task(collab_id: int, user_id: int, title: str, category: str = None, color: str = "#3b82f6", parent_id=None, scope: str = "monthly", description: str = "") -> dict:
    sc = _normalize_scope(scope)
    clean_title = (title or "").strip()[:80]
    clean_description = str(description or "").strip()[:1000]
    if not clean_title:
        raise ValueError("Task title cannot be empty.")

    conn = database.get_connection()
    cursor = conn.cursor()
    _require_member(cursor, collab_id, user_id)

    clean_parent_id = int(parent_id) if parent_id else None
    clean_category = (category or "").strip() or None

    if clean_parent_id:
        parent = cursor.execute(
            "SELECT id, title, parent_id, scope FROM collab_tasks WHERE id = ? AND collaboration_id = ? AND is_archived = 0",
            (clean_parent_id, collab_id),
        ).fetchone()
        if not parent:
            conn.close()
            raise ValueError("Parent task not found.")
        sc = _normalize_scope(parent["scope"])
        if parent["parent_id"]:
            conn.close()
            raise ValueError("Cannot create a subtask inside another subtask (max 1 level).")
        dup = cursor.execute(
            """
            SELECT title FROM collab_tasks
            WHERE collaboration_id = ? AND scope = ? AND parent_id = ? AND is_archived = 0 AND LOWER(TRIM(title)) = LOWER(?)
            LIMIT 1
            """,
            (collab_id, sc, clean_parent_id, clean_title),
        ).fetchone()
        if dup:
            conn.close()
            raise ValueError(f"Task named {dup['title']} already exists under {parent['title']}.")
        clean_category = None
    else:
        dup = cursor.execute(
            """
            SELECT title FROM collab_tasks
            WHERE collaboration_id = ? AND scope = ? AND parent_id IS NULL AND is_archived = 0
              AND COALESCE(LOWER(TRIM(category)), '') = COALESCE(LOWER(TRIM(?)), '')
              AND LOWER(TRIM(title)) = LOWER(?)
            LIMIT 1
            """,
            (collab_id, sc, clean_category, clean_title),
        ).fetchone()
        if dup:
            parent_label = clean_category or "this category"
            conn.close()
            raise ValueError(f"Task named {dup['title']} already exists under {parent_label}.")

    max_order = cursor.execute(
        "SELECT COALESCE(MAX(sort_order), 1) AS m FROM collab_tasks WHERE collaboration_id = ? AND scope = ?",
        (collab_id, sc),
    ).fetchone()["m"]

    cursor.execute(
        """
        INSERT INTO collab_tasks (collaboration_id, scope, parent_id, title, category, color, sort_order, created_by, description)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (collab_id, sc, clean_parent_id, clean_title, clean_category, color or "#3b82f6", max_order + 1, user_id, clean_description),
    )
    tid = cursor.lastrowid
    conn.commit()
    conn.close()
    return {"id": tid, "title": clean_title, "category": clean_category, "parent_id": clean_parent_id, "scope": sc, "description": clean_description}


def update_collab_task(collab_id: int, user_id: int, task_id: int, title: str, category: str = None, color: str = None, description=None) -> dict:
    clean_title = (title or "").strip()[:80]
    if not clean_title:
        raise ValueError("Task title cannot be empty.")

    conn = database.get_connection()
    cursor = conn.cursor()
    _require_member(cursor, collab_id, user_id)

    task = cursor.execute(
        "SELECT id, title, parent_id, category, color, scope, description FROM collab_tasks WHERE id = ? AND collaboration_id = ? AND is_archived = 0",
        (task_id, collab_id),
    ).fetchone()
    if not task:
        conn.close()
        raise ValueError("Task not found.")
    if task["title"].strip().lower() in ("goal", "full day"):
        conn.close()
        raise ValueError("Goal and Full Day rows cannot be edited.")

    clean_cat = (category or task["category"] or "General").strip()[:40] if not task["parent_id"] else None
    clean_color = (color or task["color"] or "#3b82f6").strip()[:20]
    clean_description = task["description"] if description is None else str(description or "").strip()[:1000]
    task_scope = _normalize_scope(task["scope"])

    if task["parent_id"]:
        dup = cursor.execute(
            "SELECT id FROM collab_tasks WHERE collaboration_id = ? AND scope = ? AND parent_id = ? AND LOWER(TRIM(title)) = LOWER(?) AND id != ? AND is_archived = 0",
            (collab_id, task_scope, task["parent_id"], clean_title, task_id),
        ).fetchone()
    else:
        dup = cursor.execute(
            "SELECT id FROM collab_tasks WHERE collaboration_id = ? AND scope = ? AND parent_id IS NULL AND COALESCE(LOWER(TRIM(category)), '') = COALESCE(LOWER(TRIM(?)), '') AND LOWER(TRIM(title)) = LOWER(?) AND id != ? AND is_archived = 0",
            (collab_id, task_scope, clean_cat, clean_title, task_id),
        ).fetchone()
    if dup:
        conn.close()
        raise ValueError("A task with this name already exists in this category.")

    cursor.execute(
        "UPDATE collab_tasks SET title = ?, category = ?, color = ?, description = ? WHERE id = ? AND collaboration_id = ?",
        (clean_title, clean_cat, clean_color, clean_description, task_id, collab_id),
    )
    conn.commit()
    conn.close()
    return {"id": task_id, "title": clean_title, "category": clean_cat, "color": clean_color, "parent_id": task["parent_id"], "description": clean_description}


def delete_collab_task(collab_id: int, user_id: int, task_id: int) -> bool:
    conn = database.get_connection()
    cursor = conn.cursor()
    _require_member(cursor, collab_id, user_id)

    task = cursor.execute(
        "SELECT id, title FROM collab_tasks WHERE id = ? AND collaboration_id = ? AND is_archived = 0",
        (task_id, collab_id),
    ).fetchone()
    if not task:
        conn.close()
        raise ValueError("Task not found.")
    if task["title"].strip().lower() in ("goal", "full day"):
        conn.close()
        raise ValueError("Goal and Full Day rows cannot be deleted.")

    cursor.execute(
        "UPDATE collab_tasks SET is_archived = 1 WHERE collaboration_id = ? AND (id = ? OR parent_id = ?)",
        (collab_id, task_id, task_id),
    )
    conn.commit()
    conn.close()
    return True


def update_collab_threshold(collab_id: int, user_id: int, year: int, month: int, threshold: int, scope: str = "monthly") -> int:
    sc = _normalize_scope(scope)
    val = max(1, min(int(threshold), 50))
    conn = database.get_connection()
    cursor = conn.cursor()
    _require_member(cursor, collab_id, user_id)

    key = f"goal_threshold_yearly_{year}" if sc == "yearly" else f"goal_threshold_{year}_{month:02d}"
    cursor.execute(
        """
        INSERT INTO collab_settings (collaboration_id, key, value)
        VALUES (?, ?, ?)
        ON CONFLICT(collaboration_id, key) DO UPDATE SET value = excluded.value
        """,
        (collab_id, key, str(val)),
    )
    date_prefix = f"{year}-%" if sc == "yearly" else f"{year}-{month:02d}-%"
    month_dates = cursor.execute(
        "SELECT DISTINCT c.date FROM collab_completions c JOIN collab_tasks t ON t.id = c.task_id WHERE c.collaboration_id = ? AND t.scope = ? AND c.date LIKE ?",
        (collab_id, sc, date_prefix),
    ).fetchall()
    for md in month_dates:
        _recompute_collab_goal(cursor, collab_id, md["date"], sc)
    conn.commit()
    conn.close()
    return val


def list_collab_categories(collab_id: int, user_id: int) -> list:
    conn = database.get_connection()
    cursor = conn.cursor()
    _require_member(cursor, collab_id, user_id)
    rows = cursor.execute(
        "SELECT id, name, color, sort_order FROM collab_categories WHERE collaboration_id = ? ORDER BY sort_order ASC, id ASC",
        (collab_id,),
    ).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def create_collab_category(collab_id: int, user_id: int, name: str, color: str = "#3b82f6") -> dict:
    clean_name = (name or "").strip()[:40]
    if not clean_name:
        raise ValueError("Category name is required.")
    clean_color = (color or "#3b82f6").strip()[:20]

    conn = database.get_connection()
    cursor = conn.cursor()
    _require_member(cursor, collab_id, user_id)

    dup = cursor.execute(
        "SELECT id FROM collab_categories WHERE collaboration_id = ? AND LOWER(TRIM(name)) = LOWER(?)",
        (collab_id, clean_name),
    ).fetchone()
    if dup:
        conn.close()
        raise ValueError("A category with this name already exists in this collaboration.")

    max_order = cursor.execute(
        "SELECT COALESCE(MAX(sort_order), 0) AS mx FROM collab_categories WHERE collaboration_id = ?",
        (collab_id,),
    ).fetchone()["mx"]
    cursor.execute(
        "INSERT INTO collab_categories (collaboration_id, name, color, sort_order) VALUES (?, ?, ?, ?)",
        (collab_id, clean_name, clean_color, max_order + 1),
    )
    cid = cursor.lastrowid
    conn.commit()
    conn.close()
    return {"id": cid, "name": clean_name, "color": clean_color, "sort_order": max_order + 1}


def update_collab_category(collab_id: int, user_id: int, cat_id: int, name: str, color: str = None) -> dict:
    clean_name = (name or "").strip()[:40]
    if not clean_name:
        raise ValueError("Category name is required.")

    conn = database.get_connection()
    cursor = conn.cursor()
    _require_member(cursor, collab_id, user_id)

    cat = cursor.execute(
        "SELECT id, name, color FROM collab_categories WHERE id = ? AND collaboration_id = ?",
        (cat_id, collab_id),
    ).fetchone()
    if not cat:
        conn.close()
        raise ValueError("Category not found.")

    dup = cursor.execute(
        "SELECT id FROM collab_categories WHERE collaboration_id = ? AND LOWER(TRIM(name)) = LOWER(?) AND id != ?",
        (collab_id, clean_name, cat_id),
    ).fetchone()
    if dup:
        conn.close()
        raise ValueError("A category with this name already exists in this collaboration.")

    clean_color = (color or cat["color"] or "#3b82f6").strip()[:20]
    old_name = cat["name"]

    cursor.execute(
        "UPDATE collab_categories SET name = ?, color = ? WHERE id = ? AND collaboration_id = ?",
        (clean_name, clean_color, cat_id, collab_id),
    )
    cursor.execute(
        "UPDATE collab_tasks SET category = ?, color = ? WHERE collaboration_id = ? AND LOWER(TRIM(category)) = LOWER(?)",
        (clean_name, clean_color, collab_id, old_name),
    )
    conn.commit()
    conn.close()
    return {"id": cat_id, "name": clean_name, "color": clean_color}


def delete_collab_category(collab_id: int, user_id: int, cat_id: int) -> bool:
    conn = database.get_connection()
    cursor = conn.cursor()
    _require_member(cursor, collab_id, user_id)

    cat = cursor.execute(
        "SELECT id, name FROM collab_categories WHERE id = ? AND collaboration_id = ?",
        (cat_id, collab_id),
    ).fetchone()
    if not cat:
        conn.close()
        raise ValueError("Category not found.")

    in_use = cursor.execute(
        "SELECT COUNT(*) AS cnt FROM collab_tasks WHERE collaboration_id = ? AND is_archived = 0 AND LOWER(TRIM(title)) NOT IN ('goal', 'full day') AND LOWER(TRIM(category)) = LOWER(?)",
        (collab_id, cat["name"]),
    ).fetchone()["cnt"]
    if in_use > 0:
        conn.close()
        raise ValueError(f"Cannot delete '{cat['name']}' while {in_use} task(s) still use it.")

    cursor.execute("DELETE FROM collab_categories WHERE id = ? AND collaboration_id = ?", (cat_id, collab_id))
    conn.commit()
    conn.close()
    return True
