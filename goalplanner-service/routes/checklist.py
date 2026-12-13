from datetime import datetime
from flask import Blueprint, request, jsonify, session
from db import database
from routes import login_required

checklist_bp = Blueprint("checklist", __name__)


@checklist_bp.route("/api/checklist", methods=["GET"])
@login_required
def get_checklist_endpoint():
    now = datetime.now()
    mode = request.args.get("mode", "monthly")
    try:
        year = int(request.args.get("year", now.year))
    except (TypeError, ValueError):
        return jsonify({"success": False, "error": "Invalid year"}), 400

    if mode == "yearly":
        month = 0
    else:
        try:
            month = int(request.args.get("month", now.month))
        except (TypeError, ValueError):
            return jsonify({"success": False, "error": "Invalid month"}), 400
        if month < 1 or month > 12:
            return jsonify({"success": False, "error": "Invalid month"}), 400

    items = database.get_checklist_items(session["user_id"], year=year, month=month)
    return jsonify({"success": True, "mode": mode, "year": year, "month": month, "items": items})


@checklist_bp.route("/api/checklist", methods=["POST"])
@login_required
def create_checklist_endpoint():
    data = request.get_json() or {}
    now = datetime.now()
    try:
        year = int(data.get("year", now.year))
        month = int(data.get("month", now.month))
    except (TypeError, ValueError):
        return jsonify({"success": False, "error": "Invalid year or month"}), 400
    if month < 0 or month > 12:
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

    grid_task_id = data.get("grid_task_id")
    if grid_task_id is not None and grid_task_id != "":
        try:
            grid_task_id = int(grid_task_id)
        except (TypeError, ValueError):
            return jsonify({"success": False, "error": "Invalid grid_task_id"}), 400
    else:
        grid_task_id = None

    item, err = database.create_checklist_item(
        session["user_id"],
        year=year,
        month=month,
        title=data.get("title", ""),
        parent_id=parent_id,
        after_id=after_id,
        deadline=data.get("deadline"),
        grid_task_id=grid_task_id
    )
    if err:
        return jsonify({"success": False, "error": err}), 400
    return jsonify({"success": True, "item": item})


@checklist_bp.route("/api/checklist/<int:item_id>", methods=["PATCH"])
@login_required
def update_checklist_endpoint(item_id):
    data = request.get_json() or {}
    item, err = database.update_checklist_item(session["user_id"], item_id, data)
    if err:
        status = 404 if "not found" in err.lower() else 400
        return jsonify({"success": False, "error": err}), status
    return jsonify({"success": True, "item": item})


@checklist_bp.route("/api/checklist/<int:item_id>/move", methods=["POST"])
@login_required
def move_checklist_endpoint(item_id):
    data = request.get_json() or {}
    try:
        target_year = int(data.get("year"))
        target_month = int(data.get("month"))
    except (TypeError, ValueError):
        return jsonify({"success": False, "error": "Invalid target year or month"}), 400

    if target_month < 0 or target_month > 12:
        return jsonify({"success": False, "error": "Invalid target month"}), 400

    item, err = database.move_checklist_item(session["user_id"], item_id, target_year, target_month)
    if err:
        status = 404 if "not found" in err.lower() else 400
        return jsonify({"success": False, "error": err}), status
    return jsonify({"success": True, "item": item})


@checklist_bp.route("/api/checklist/move-uncompleted", methods=["POST"])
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


@checklist_bp.route("/api/checklist/<int:item_id>", methods=["DELETE"])
@login_required
def delete_checklist_endpoint(item_id):
    ok = database.delete_checklist_item(session["user_id"], item_id)
    if not ok:
        return jsonify({"success": False, "error": "Checklist item not found"}), 404
    return jsonify({"success": True})


@checklist_bp.route("/api/checklist/bulk-delete", methods=["POST"])
@login_required
def bulk_delete_checklist_endpoint():
    data = request.get_json() or {}
    item_ids = data.get("item_ids")
    if not isinstance(item_ids, list) or len(item_ids) == 0:
        return jsonify({"success": False, "error": "No tasks selected"}), 400
    deleted_count = database.delete_checklist_items_bulk(session["user_id"], item_ids)
    return jsonify({"success": True, "deleted_count": deleted_count})


@checklist_bp.route("/api/checklist/reorder", methods=["POST"])
@login_required
def reorder_checklist_endpoint():
    data = request.get_json() or {}
    item_ids = data.get("item_ids", [])
    if not isinstance(item_ids, list):
        return jsonify({"success": False, "error": "Invalid item_ids"}), 400
    database.reorder_checklist_items(session["user_id"], item_ids)
    return jsonify({"success": True})
