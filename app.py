import os
import io
import csv
from functools import wraps
from datetime import datetime, date, timedelta
from flask import Flask, render_template, request, jsonify, send_file, send_from_directory, session
from werkzeug.security import generate_password_hash, check_password_hash
import database

app = Flask(__name__, static_folder="static", template_folder="templates")
app.config["SECRET_KEY"] = os.environ.get("SECRET_KEY", "goalplanner-secret-key-2026")
app.config["PERMANENT_SESSION_LIFETIME"] = timedelta(days=3650)  # 10 years persistent login
app.config["SESSION_COOKIE_HTTPONLY"] = True
app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
app.config["TEMPLATES_AUTO_RELOAD"] = True

# Initialize SQLite database schema and migrations on startup
database.init_db()

def login_required(f):
    @wraps(f)
    def decorated_function(*args, **kwargs):
        if "user_id" not in session:
            return jsonify({"success": False, "error": "Authentication required", "requires_login": True}), 401
        return f(*args, **kwargs)
    return decorated_function

@app.route("/")
def index():
    from flask import make_response
    now = datetime.now()
    resp = make_response(render_template("index.html", initial_year=now.year, initial_month=now.month))
    resp.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    resp.headers["Pragma"] = "no-cache"
    return resp

@app.route("/favicon.ico")
def favicon():
    return send_from_directory(os.path.join(app.root_path, "static", "icons"), "favicon.ico", mimetype="image/vnd.microsoft.icon")

# ----------------- Authentication Endpoints ----------------- #

def _build_user_payload(user):
    bounds = database.get_user_year_bounds(user["id"])
    return {"id": user["id"], "username": user["username"], **bounds}

@app.route("/api/auth/me", methods=["GET"])
def auth_me():
    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"success": True, "user": None})
    user = database.get_user_by_id(user_id)
    if not user:
        session.clear()
        return jsonify({"success": True, "user": None})
    return jsonify({"success": True, "user": _build_user_payload(user)})

@app.route("/api/auth/register", methods=["POST"])
def auth_register():
    data = request.get_json() or {}
    username = data.get("username", "").strip()
    password = data.get("password", "").strip()
    remember = data.get("remember", True)
    
    if not username or len(username) < 3:
        return jsonify({"success": False, "error": "Username must be at least 3 characters long."}), 400
    if not password or len(password) < 6:
        return jsonify({"success": False, "error": "Password must be at least 6 characters long."}), 400
        
    password_hash = generate_password_hash(password)
    try:
        user = database.create_user(username, password_hash)
        session.permanent = bool(remember)
        session["user_id"] = user["id"]
        session["username"] = user["username"]
        return jsonify({"success": True, "user": _build_user_payload(user)}), 201
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400

@app.route("/api/auth/login", methods=["POST"])
def auth_login():
    data = request.get_json() or {}
    username = data.get("username", "").strip()
    password = data.get("password", "").strip()
    remember = data.get("remember", True)
    
    if not username or not password:
        return jsonify({"success": False, "error": "Username and password are required."}), 400
        
    user = database.get_user_by_username(username)
    if not user or not check_password_hash(user["password_hash"], password):
        return jsonify({"success": False, "error": "Invalid username or password."}), 401
        
    session.permanent = bool(remember)
    session["user_id"] = user["id"]
    session["username"] = user["username"]
    database.seed_user_defaults(user["id"])
    return jsonify({"success": True, "user": _build_user_payload(user)})

@app.route("/api/auth/logout", methods=["POST"])
def auth_logout():
    session.clear()
    return jsonify({"success": True, "message": "Logged out successfully"})

@app.route("/api/auth/change-password", methods=["POST"])
@login_required
def auth_change_password():
    data = request.get_json() or {}
    current_password = data.get("current_password", "").strip()
    new_password = data.get("new_password", "").strip()
    confirm_new_password = data.get("confirm_new_password", "").strip()
    
    if not current_password:
        return jsonify({"success": False, "error": "Current password is required."}), 400
    if not new_password or len(new_password) < 6:
        return jsonify({"success": False, "error": "New password must be at least 6 characters long."}), 400
    if new_password != confirm_new_password:
        return jsonify({"success": False, "error": "New passwords do not match."}), 400
    if current_password == new_password:
        return jsonify({"success": False, "error": "New password must be different from current password."}), 400
        
    user_id = session["user_id"]
    current_hash = database.get_user_password_hash(user_id)
    if not current_hash or not check_password_hash(current_hash, current_password):
        return jsonify({"success": False, "error": "Incorrect current password."}), 400
        
    new_hash = generate_password_hash(new_password)
    database.update_user_password(user_id, new_hash)
    return jsonify({"success": True, "message": "Password changed successfully!"})

@app.route("/api/auth/change-username", methods=["POST"])
@login_required
def auth_change_username():
    data = request.get_json() or {}
    new_username = data.get("username", "").strip()
    if not new_username or len(new_username) < 3:
        return jsonify({"success": False, "error": "Username must be at least 3 characters long."}), 400
    try:
        user = database.update_username(session["user_id"], new_username)
        session["username"] = user["username"]
        return jsonify({"success": True, "user": _build_user_payload(user), "message": "Username updated successfully!"})
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400

@app.route("/api/settings/start-year", methods=["GET", "POST"])
@login_required
def settings_start_year_endpoint():
    if request.method == "GET":
        return jsonify({"success": True, **database.get_user_year_bounds(session["user_id"])})
    data = request.get_json() or {}
    try:
        bounds = database.set_planner_start_year(session["user_id"], data.get("start_year"))
        return jsonify({"success": True, **bounds})
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400

# ----------------- Categories Endpoints ----------------- #

@app.route("/api/categories", methods=["GET"])
@login_required
def list_categories():
    categories = database.get_all_categories(session["user_id"])
    return jsonify({"success": True, "categories": categories})

@app.route("/api/categories", methods=["POST"])
@login_required
def create_category():
    data = request.get_json() or {}
    name = data.get("name", "").strip()
    color = data.get("color", "").strip()
    if not name:
        return jsonify({"success": False, "error": "Category name is required"}), 400
    if not color:
        return jsonify({"success": False, "error": "Category color is required"}), 400
        
    try:
        cat = database.add_category(session["user_id"], name=name, color=color)
        return jsonify({"success": True, "category": cat}), 201
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400

@app.route("/api/categories/<int:cat_id>", methods=["PUT"])
@login_required
def update_category_endpoint(cat_id):
    data = request.get_json() or {}
    name = data.get("name")
    color = data.get("color")
    try:
        updated = database.update_category(session["user_id"], cat_id=cat_id, name=name, color=color)
        return jsonify({"success": True, "category": updated})
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400

@app.route("/api/categories/<int:cat_id>", methods=["DELETE"])
@login_required
def delete_category_endpoint(cat_id):
    try:
        database.delete_category(session["user_id"], cat_id=cat_id)
        return jsonify({"success": True, "message": "Category removed"})
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400

# ----------------- Tasks Endpoints ----------------- #

@app.route("/api/tasks", methods=["GET"])
@login_required
def list_tasks():
    include_archived = request.args.get("include_archived", "false").lower() == "true"
    scope = "yearly" if request.args.get("scope") == "yearly" else "monthly"
    tasks = database.get_all_tasks(session["user_id"], include_archived=include_archived, scope=scope)
    return jsonify({"success": True, "tasks": tasks})

@app.route("/api/tasks", methods=["POST"])
@login_required
def create_task():
    data = request.get_json() or {}
    title = data.get("title", "").strip()
    if not title:
        return jsonify({"success": False, "error": "Task title is required"}), 400
    if title.lower() in ("goal", "full day"):
        return jsonify({"success": False, "error": f"'{title}' is reserved as a main task and cannot be created."}), 400
        
    category = data.get("category", "Mind")
    parent_id = data.get("parent_id")
    scope = "yearly" if data.get("scope") == "yearly" else "monthly"
    start_month = data.get("start_month")
    end_month = data.get("end_month")
    try:
        task = database.add_task(
            session["user_id"],
            title=title,
            category=category,
            parent_id=parent_id,
            scope=scope,
            start_month=start_month,
            end_month=end_month
        )
        return jsonify({"success": True, "task": task}), 201
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400

@app.route("/api/tasks/<int:task_id>", methods=["PUT"])
@login_required
def update_task_endpoint(task_id):
    data = request.get_json() or {}
    try:
        kwargs = {}
        if "start_month" in data:
            kwargs["start_month"] = data.get("start_month")
        if "end_month" in data:
            kwargs["end_month"] = data.get("end_month")
        updated = database.update_task(
            session["user_id"],
            task_id=task_id,
            title=data.get("title"),
            category=data.get("category"),
            is_archived=data.get("is_archived"),
            **kwargs
        )
        if not updated:
            return jsonify({"success": False, "error": "Task not found"}), 404
        return jsonify({"success": True, "task": updated})
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400

@app.route("/api/tasks/<int:task_id>/archive-period", methods=["POST"])
@login_required
def archive_task_period_endpoint(task_id):
    data = request.get_json() or {}
    try:
        entry = database.archive_task_period(
            session["user_id"],
            task_id=task_id,
            start_month=data.get("start_month"),
            end_month=data.get("end_month")
        )
        return jsonify({"success": True, "archive": entry}), 201
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400

@app.route("/api/task-archives/<int:archive_id>", methods=["PUT"])
@login_required
def update_task_archive_period_endpoint(archive_id):
    data = request.get_json() or {}
    try:
        updated = database.update_task_archive_period(
            session["user_id"],
            archive_id=archive_id,
            start_month=data.get("start_month"),
            end_month=data.get("end_month")
        )
        if not updated:
            return jsonify({"success": False, "error": "Archive entry not found"}), 404
        return jsonify({"success": True, "archive": updated})
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400

@app.route("/api/task-archives/<int:archive_id>", methods=["DELETE"])
@login_required
def unarchive_task_period_endpoint(archive_id):
    removed = database.unarchive_task_period(session["user_id"], archive_id=archive_id)
    if not removed:
        return jsonify({"success": False, "error": "Archive entry not found"}), 404
    return jsonify({"success": True, "message": "Task unarchived for period"})

@app.route("/api/tasks/<int:task_id>", methods=["DELETE"])
@login_required
def delete_task_endpoint(task_id):
    hard_delete = request.args.get("hard", "false").lower() == "true"
    try:
        database.delete_task(session["user_id"], task_id=task_id, hard_delete=hard_delete)
        return jsonify({"success": True, "message": "Task removed"})
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400

@app.route("/api/tasks/deleted", methods=["GET"])
@login_required
def list_deleted_tasks():
    tasks = database.get_deleted_tasks(session["user_id"])
    return jsonify({"success": True, "tasks": tasks})

@app.route("/api/tasks/<int:task_id>/restore", methods=["POST"])
@login_required
def restore_task_endpoint(task_id):
    restored = database.restore_task(session["user_id"], task_id)
    if not restored:
        return jsonify({"success": False, "error": "Task not found"}), 404
    return jsonify({"success": True, "message": "Task restored successfully"})

@app.route("/api/tasks/reorder", methods=["POST"])
@login_required
def reorder_tasks_endpoint():
    data = request.get_json() or {}
    task_ids = data.get("task_ids", [])
    database.reorder_tasks(session["user_id"], task_ids)
    return jsonify({"success": True})

# ----------------- Matrix View Endpoints ----------------- #

@app.route("/api/matrix", methods=["GET"])
@login_required
def get_matrix_data():
    now = datetime.now()
    year = int(request.args.get("year", now.year))
    month = int(request.args.get("month", now.month))
    today_str = request.args.get("today")
    scope = "yearly" if request.args.get("scope") == "yearly" else "monthly"

    if scope == "yearly":
        data = database.get_yearly_grid_matrix(session["user_id"], year, today_str=today_str)
        return jsonify({"success": True, "data": data})
    
    if month < 1 or month > 12:
        return jsonify({"success": False, "error": "Invalid month"}), 400
        
    data = database.get_matrix(session["user_id"], year, month, today_str=today_str)
    return jsonify({"success": True, "data": data})

@app.route("/api/toggle", methods=["POST"])
@login_required
def toggle_task_completion():
    data = request.get_json() or {}
    task_id = data.get("task_id")
    date_str = data.get("date")
    state = data.get("state")
    
    if not task_id or not date_str:
        return jsonify({"success": False, "error": "task_id and date are required"}), 400
        
    try:
        result = database.toggle_completion(session["user_id"], task_id=int(task_id), date_str=date_str, target_state=state)
        return jsonify({"success": True, "result": result})
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400

@app.route("/api/settings/threshold", methods=["GET", "POST"])
@login_required
def goal_threshold_endpoint():
    user_id = session["user_id"]
    if request.method == "POST":
        data = request.get_json() or {}
        val = data.get("threshold")
        year = data.get("year")
        month = data.get("month")
        scope = "yearly" if data.get("scope") == "yearly" else "monthly"
        if val is None:
            return jsonify({"success": False, "error": "threshold is required"}), 400
        try:
            val = int(val)
            if val < 1:
                return jsonify({"success": False, "error": "Threshold must be at least 1"}), 400
            if year is not None:
                year = int(year)
            if month is not None:
                month = int(month)
        except ValueError:
            return jsonify({"success": False, "error": "Threshold, year, and month must be integers"}), 400
            
        saved_val = database.set_goal_threshold(user_id, val, year=year, month=month, scope=scope)
        return jsonify({"success": True, "threshold": int(saved_val)})
    else:
        year = request.args.get("year", type=int)
        month = request.args.get("month", type=int)
        scope = "yearly" if request.args.get("scope") == "yearly" else "monthly"
        threshold = database.get_goal_threshold(user_id, year=year, month=month, scope=scope)
        return jsonify({"success": True, "threshold": threshold})

@app.route("/api/daily-note", methods=["POST"])
@login_required
def save_daily_note_endpoint():
    data = request.get_json() or {}
    date_str = data.get("date")
    note = data.get("note", "")
    
    if not date_str:
        return jsonify({"success": False, "error": "date is required"}), 400
        
    result = database.save_daily_note(session["user_id"], date_str=date_str, note=note)
    return jsonify({"success": True, "result": result})

# ----------------- Heatmap & Yearly Stats ----------------- #

@app.route("/api/heatmap", methods=["GET"])
@login_required
def get_heatmap_endpoint():
    year_param = request.args.get("year", "current")
    if not year_param or str(year_param).lower() == "current":
        year = None
    else:
        year = int(year_param)
    task_id_param = request.args.get("task_id")
    task_id = int(task_id_param) if task_id_param and task_id_param != "all" else None
    category_param = request.args.get("category")
    category = category_param.strip() if category_param and category_param.strip().lower() != "all" else None
    today_str = request.args.get("today")
    
    data = database.get_heatmap(session["user_id"], year=year, task_id=task_id, today_str=today_str, category=category)
    return jsonify({"success": True, "data": data})

@app.route("/api/yearly-stats", methods=["GET"])
@login_required
def get_yearly_stats_endpoint():
    now = datetime.now()
    year = int(request.args.get("year", now.year))
    data = database.get_yearly_stats(session["user_id"], year=year)
    return jsonify({"success": True, "data": data})

# ----------------- Export & Backup ----------------- #

@app.route("/api/export", methods=["GET"])
@login_required
def export_data():
    fmt = request.args.get("format", "json").lower()
    data = database.export_all(session["user_id"])
    
    if fmt == "json":
        return jsonify(data)
        
    output = io.StringIO()
    writer = csv.writer(output)
    
    writer.writerow(["=== CATEGORIES ==="])
    writer.writerow(["ID", "Name", "Color", "Sort Order"])
    for c in data.get("categories", []):
        writer.writerow([c["id"], c["name"], c["color"], c.get("sort_order", 0)])
        
    writer.writerow([])
    writer.writerow(["=== TASKS ==="])
    writer.writerow(["ID", "Title", "Category", "Color", "Icon", "Target Frequency", "Sort Order", "Is Archived"])
    for t in data["tasks"]:
        writer.writerow([t["id"], t["title"], t["category"], t["color"], t["icon"], t.get("target_frequency", "daily"), t["sort_order"], t["is_archived"]])
        
    writer.writerow([])
    writer.writerow(["=== COMPLETIONS ==="])
    writer.writerow(["ID", "Task ID", "Date", "Completed", "Notes"])
    for c in data["completions"]:
        writer.writerow([c["id"], c["task_id"], c["date"], c["completed"], c.get("notes", "")])
        
    output.seek(0)
    return send_file(
        io.BytesIO(output.getvalue().encode("utf-8")),
        mimetype="text/csv",
        as_attachment=True,
        download_name=f"goalplanner_backup_{date.today().isoformat()}.csv"
    )

@app.route("/api/import", methods=["POST"])
@login_required
def import_data():
    if "file" not in request.files:
        data = request.get_json()
        if not data:
            return jsonify({"success": False, "error": "No file or JSON data provided"}), 400
    else:
        import json
        file = request.files["file"]
        try:
            data = json.load(file)
        except Exception as e:
            return jsonify({"success": False, "error": f"Invalid JSON file: {str(e)}"}), 400
            
    try:
        database.import_backup(session["user_id"], data)
        return jsonify({"success": True, "message": "Backup imported successfully"})
    except Exception as e:
        return jsonify({"success": False, "error": f"Failed to restore backup: {str(e)}"}), 500

# ----------------- Monthly Checklist (Custom Lists) ----------------- #

@app.route("/api/checklist", methods=["GET"])
@login_required
def get_checklist_endpoint():
    now = datetime.now()
    mode = request.args.get("mode", "monthly")
    try:
        year = int(request.args.get("year", now.year))
    except (TypeError, ValueError):
        return jsonify({"success": False, "error": "Invalid year"}), 400

    month = None
    if mode != "yearly":
        try:
            month = int(request.args.get("month", now.month))
        except (TypeError, ValueError):
            return jsonify({"success": False, "error": "Invalid month"}), 400
        if month < 1 or month > 12:
            return jsonify({"success": False, "error": "Invalid month"}), 400

    items = database.get_checklist_items(session["user_id"], year=year, month=month)
    return jsonify({"success": True, "mode": mode, "year": year, "month": month, "items": items})


@app.route("/api/checklist", methods=["POST"])
@login_required
def create_checklist_endpoint():
    data = request.get_json() or {}
    now = datetime.now()
    try:
        year = int(data.get("year", now.year))
        month = int(data.get("month", now.month))
    except (TypeError, ValueError):
        return jsonify({"success": False, "error": "Invalid year or month"}), 400
    if month < 1 or month > 12:
        return jsonify({"success": False, "error": "Invalid month"}), 400

    parent_id = data.get("parent_id")
    if parent_id is not None and parent_id != "":
        try:
            parent_id = int(parent_id)
        except (TypeError, ValueError):
            return jsonify({"success": False, "error": "Invalid parent_id"}), 400
    else:
        parent_id = None

    after_id = data.get("after_id")
    if after_id is not None and after_id != "":
        try:
            after_id = int(after_id)
        except (TypeError, ValueError):
            after_id = None
    else:
        after_id = None

    item, err = database.create_checklist_item(
        session["user_id"], year=year, month=month, title=data.get("title", ""), parent_id=parent_id, after_id=after_id, deadline=data.get("deadline")
    )
    if err:
        return jsonify({"success": False, "error": err}), 400
    return jsonify({"success": True, "item": item})


@app.route("/api/checklist/<int:item_id>", methods=["PATCH"])
@login_required
def update_checklist_endpoint(item_id):
    data = request.get_json() or {}
    item, err = database.update_checklist_item(session["user_id"], item_id, data)
    if err:
        status = 404 if "not found" in err.lower() else 400
        return jsonify({"success": False, "error": err}), status
    return jsonify({"success": True, "item": item})


@app.route("/api/checklist/<int:item_id>/move", methods=["POST"])
@login_required
def move_checklist_endpoint(item_id):
    data = request.get_json() or {}
    try:
        target_year = int(data.get("year"))
        target_month = int(data.get("month"))
    except (TypeError, ValueError):
        return jsonify({"success": False, "error": "Invalid target year or month"}), 400

    item, err = database.move_checklist_item(session["user_id"], item_id, target_year, target_month)
    if err:
        status = 404 if "not found" in err.lower() else 400
        return jsonify({"success": False, "error": err}), status
    return jsonify({"success": True, "item": item})


@app.route("/api/checklist/move-uncompleted", methods=["POST"])
@login_required
def move_uncompleted_checklist_endpoint():
    data = request.get_json() or {}
    try:
        source_year = int(data.get("source_year"))
        source_month = int(data.get("source_month"))
        target_year = int(data.get("target_year"))
        target_month = int(data.get("target_month"))
    except (TypeError, ValueError):
        return jsonify({"success": False, "error": "Invalid source or target month/year"}), 400

    moved_count, err = database.move_all_uncompleted_checklist_items(
        session["user_id"], source_year, source_month, target_year, target_month
    )
    if err:
        return jsonify({"success": False, "error": err}), 400
    return jsonify({"success": True, "moved_count": moved_count})


@app.route("/api/checklist/<int:item_id>", methods=["DELETE"])
@login_required
def delete_checklist_endpoint(item_id):
    ok = database.delete_checklist_item(session["user_id"], item_id)
    if not ok:
        return jsonify({"success": False, "error": "Checklist item not found"}), 404
    return jsonify({"success": True})


# ----------------- PWA Files ----------------- #

@app.route("/manifest.json")
def pwa_manifest():
    return send_from_directory("static", "manifest.json", mimetype="application/manifest+json")

@app.route("/service-worker.js")
def service_worker():
    return send_from_directory("static", "service-worker.js", mimetype="application/javascript")

if __name__ == "__main__":
    port = int(os.environ.get("PORT", 8000))
    print(f"GoalPlanner server running at: http://localhost:{port}")
    app.run(host="0.0.0.0", port=port, debug=False)
