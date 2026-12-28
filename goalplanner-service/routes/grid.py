import io
import csv
import json
from datetime import datetime, date
from flask import Blueprint, request, jsonify, send_file, session
from db import database
from routes import login_required

grid_bp = Blueprint("grid", __name__)


# ----------------- Categories Endpoints ----------------- #

@grid_bp.route("/api/categories", methods=["GET"])
@login_required
def list_categories():
    categories = database.get_all_categories(session["user_id"])
    return jsonify({"success": True, "categories": categories})


@grid_bp.route("/api/categories", methods=["POST"])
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


@grid_bp.route("/api/categories/<int:cat_id>", methods=["PUT"])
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


@grid_bp.route("/api/categories/<int:cat_id>", methods=["DELETE"])
@login_required
def delete_category_endpoint(cat_id):
    try:
        database.delete_category(session["user_id"], cat_id=cat_id)
        return jsonify({"success": True, "message": "Category removed"})
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400


# ----------------- Tasks Endpoints ----------------- #

@grid_bp.route("/api/tasks", methods=["GET"])
@login_required
def list_tasks():
    include_archived = request.args.get("include_archived", "false").lower() == "true"
    scope = "yearly" if request.args.get("scope") == "yearly" else "monthly"
    tasks = database.get_all_tasks(session["user_id"], include_archived=include_archived, scope=scope)
    return jsonify({"success": True, "tasks": tasks})


@grid_bp.route("/api/tasks", methods=["POST"])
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
    description = str(data.get("description") or "").strip()[:1000]
    try:
        task = database.add_task(
            session["user_id"],
            title=title,
            category=category,
            parent_id=parent_id,
            scope=scope,
            start_month=start_month,
            end_month=end_month,
            description=description
        )
        return jsonify({"success": True, "task": task}), 201
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400


@grid_bp.route("/api/tasks/<int:task_id>", methods=["PUT"])
@login_required
def update_task_endpoint(task_id):
    data = request.get_json() or {}
    try:
        kwargs = {}
        if "start_month" in data:
            kwargs["start_month"] = data.get("start_month")
        if "end_month" in data:
            kwargs["end_month"] = data.get("end_month")
        if "description" in data:
            kwargs["description"] = str(data.get("description") or "").strip()[:1000]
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


@grid_bp.route("/api/tasks/<int:task_id>/archive-period", methods=["POST"])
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


@grid_bp.route("/api/task-archives/<int:archive_id>", methods=["PUT"])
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


@grid_bp.route("/api/task-archives/<int:archive_id>", methods=["DELETE"])
@login_required
def unarchive_task_period_endpoint(archive_id):
    removed = database.unarchive_task_period(session["user_id"], archive_id=archive_id)
    if not removed:
        return jsonify({"success": False, "error": "Archive entry not found"}), 404
    return jsonify({"success": True, "message": "Task unarchived for period"})


@grid_bp.route("/api/tasks/<int:task_id>", methods=["DELETE"])
@login_required
def delete_task_endpoint(task_id):
    hard_delete = request.args.get("hard", "false").lower() == "true"
    try:
        database.delete_task(session["user_id"], task_id=task_id, hard_delete=hard_delete)
        return jsonify({"success": True, "message": "Task removed"})
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400


@grid_bp.route("/api/tasks/deleted", methods=["GET"])
@login_required
def list_deleted_tasks():
    tasks = database.get_deleted_tasks(session["user_id"])
    return jsonify({"success": True, "tasks": tasks})


@grid_bp.route("/api/tasks/<int:task_id>/restore", methods=["POST"])
@login_required
def restore_task_endpoint(task_id):
    try:
        restored = database.restore_task(session["user_id"], task_id)
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400
    if not restored:
        return jsonify({"success": False, "error": "Task not found"}), 404
    return jsonify({"success": True, "message": "Task restored successfully"})


@grid_bp.route("/api/tasks/reorder", methods=["POST"])
@login_required
def reorder_tasks_endpoint():
    data = request.get_json() or {}
    task_ids = data.get("task_ids", [])
    database.reorder_tasks(session["user_id"], task_ids)
    return jsonify({"success": True})


# ----------------- Matrix View Endpoints ----------------- #

@grid_bp.route("/api/matrix", methods=["GET"])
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

    if month < 0 or month > 12:
        return jsonify({"success": False, "error": "Invalid month"}), 400

    data = database.get_matrix(session["user_id"], year, month, today_str=today_str)
    return jsonify({"success": True, "data": data})


@grid_bp.route("/api/toggle", methods=["POST"])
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


@grid_bp.route("/api/settings/threshold", methods=["GET", "POST"])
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


@grid_bp.route("/api/daily-note", methods=["POST"])
@login_required
def save_daily_note_endpoint():
    data = request.get_json() or {}
    date_str = data.get("date")
    note = data.get("note", "")

    if not date_str:
        return jsonify({"success": False, "error": "date is required"}), 400

    result = database.save_daily_note(session["user_id"], date_str=date_str, note=note)
    return jsonify({"success": True, "result": result})


# ----------------- Export & Backup ----------------- #

@grid_bp.route("/api/export", methods=["GET"])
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


@grid_bp.route("/api/import", methods=["POST"])
@login_required
def import_data():
    if "file" not in request.files:
        data = request.get_json()
        if not data:
            return jsonify({"success": False, "error": "No file or JSON data provided"}), 400
    else:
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
