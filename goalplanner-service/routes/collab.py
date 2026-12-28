from datetime import datetime
from flask import Blueprint, request, jsonify, session
from routes import login_required
from db import collab_db

collab_bp = Blueprint("collab", __name__)


@collab_bp.route("/api/collab/list", methods=["GET"])
@login_required
def collab_list():
    data = collab_db.list_user_collaborations(session["user_id"])
    notifs = collab_db.list_user_notifications(session["user_id"])
    return jsonify({"success": True, **data, "notifications": notifs})


@collab_bp.route("/api/notifications/read", methods=["POST"])
@login_required
def notifications_mark_read():
    cleared = collab_db.mark_notifications_read(session["user_id"])
    return jsonify({"success": True, "cleared": cleared})


@collab_bp.route("/api/notifications/<int:notif_id>/read", methods=["POST"])
@login_required
def notification_mark_one_read(notif_id):
    ok = collab_db.mark_single_notification_read(session["user_id"], notif_id)
    return jsonify({"success": True, "updated": ok})


@collab_bp.route("/api/collab/create", methods=["POST"])
@login_required
def collab_create():
    data = request.get_json() or {}
    try:
        collab = collab_db.create_collaboration(session["user_id"], data.get("name", ""))
        return jsonify({"success": True, "collaboration": collab}), 201
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400


@collab_bp.route("/api/collab/users/search", methods=["GET"])
@login_required
def collab_search_users():
    q = (request.args.get("q") or "").strip()
    if len(q) > 50:
        q = q[:50]
    users = collab_db.search_users_for_invite(session["user_id"], q, limit=8)
    return jsonify({"success": True, "users": users})


@collab_bp.route("/api/collab/<int:collab_id>/invite", methods=["POST"])
@login_required
def collab_invite(collab_id):
    data = request.get_json() or {}
    try:
        res = collab_db.invite_collab_member(collab_id, session["user_id"], data.get("username", ""))
        return jsonify({"success": True, "invited": res, "message": f"Invite sent to @{res['username']}!"})
    except PermissionError as e:
        return jsonify({"success": False, "error": str(e)}), 403
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400


@collab_bp.route("/api/collab/<int:collab_id>/respond", methods=["POST"])
@login_required
def collab_respond(collab_id):
    data = request.get_json() or {}
    accept = bool(data.get("accept", False))
    try:
        res = collab_db.respond_collab_invite(collab_id, session["user_id"], accept)
        return jsonify({"success": True, **res})
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400


@collab_bp.route("/api/collab/<int:collab_id>/leave", methods=["POST"])
@login_required
def collab_leave(collab_id):
    data = request.get_json(silent=True) or {}
    new_admin_username = data.get("new_admin_username")
    try:
        res = collab_db.leave_or_delete_collab(collab_id, session["user_id"], new_admin_username=new_admin_username)
        return jsonify({"success": True, **res})
    except PermissionError as e:
        return jsonify({"success": False, "error": str(e)}), 403
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400


@collab_bp.route("/api/collab/<int:collab_id>/matrix", methods=["GET"])
@login_required
def collab_matrix(collab_id):
    now = datetime.now()
    try:
        year = int(request.args.get("year", now.year))
        month = int(request.args.get("month", now.month))
        if not (1 <= month <= 12):
            raise ValueError("Invalid month.")
    except (TypeError, ValueError):
        return jsonify({"success": False, "error": "Invalid year or month."}), 400

    try:
        scope = str(request.args.get("scope", "monthly")).strip().lower()
        matrix = collab_db.get_collab_matrix(collab_id, session["user_id"], year, month, scope=scope)
        return jsonify({"success": True, **matrix})
    except PermissionError as e:
        return jsonify({"success": False, "error": str(e)}), 403


@collab_bp.route("/api/collab/<int:collab_id>/toggle", methods=["POST"])
@login_required
def collab_toggle(collab_id):
    data = request.get_json() or {}
    try:
        task_id = int(data.get("task_id"))
        date_str = str(data.get("date", "")).strip()
        datetime.strptime(date_str, "%Y-%m-%d")
    except (TypeError, ValueError):
        return jsonify({"success": False, "error": "Valid task_id and date (YYYY-MM-DD) are required."}), 400

    try:
        res = collab_db.toggle_collab_completion(collab_id, session["user_id"], task_id, date_str)
        return jsonify({"success": True, **res})
    except PermissionError as e:
        return jsonify({"success": False, "error": str(e)}), 403
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400


@collab_bp.route("/api/collab/<int:collab_id>/tasks", methods=["POST"])
@login_required
def collab_create_task(collab_id):
    data = request.get_json() or {}
    try:
        parent_id = int(data["parent_id"]) if data.get("parent_id") else None
    except (TypeError, ValueError):
        return jsonify({"success": False, "error": "Invalid parent_id."}), 400

    try:
        task = collab_db.create_collab_task(
            collab_id=collab_id,
            user_id=session["user_id"],
            title=data.get("title", ""),
            category=data.get("category"),
            color=data.get("color", "#3b82f6"),
            parent_id=parent_id,
            scope=data.get("scope", "monthly"),
            description=str(data.get("description") or "").strip()[:1000],
        )
        return jsonify({"success": True, "task": task}), 201
    except PermissionError as e:
        return jsonify({"success": False, "error": str(e)}), 403
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400


@collab_bp.route("/api/collab/<int:collab_id>/tasks/<int:task_id>", methods=["PUT"])
@login_required
def collab_update_task(collab_id, task_id):
    data = request.get_json() or {}
    try:
        task = collab_db.update_collab_task(
            collab_id=collab_id,
            user_id=session["user_id"],
            task_id=task_id,
            title=data.get("title", ""),
            category=data.get("category"),
            color=data.get("color"),
            description=str(data.get("description") or "").strip()[:1000] if "description" in data else None,
        )
        return jsonify({"success": True, "task": task})
    except PermissionError as e:
        return jsonify({"success": False, "error": str(e)}), 403
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400


@collab_bp.route("/api/collab/<int:collab_id>/tasks/<int:task_id>", methods=["DELETE"])
@login_required
def collab_delete_task(collab_id, task_id):
    try:
        collab_db.delete_collab_task(collab_id, session["user_id"], task_id)
        return jsonify({"success": True})
    except PermissionError as e:
        return jsonify({"success": False, "error": str(e)}), 403
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400


@collab_bp.route("/api/collab/<int:collab_id>/threshold", methods=["POST"])
@login_required
def collab_threshold(collab_id):
    data = request.get_json() or {}
    now = datetime.now()
    try:
        year = int(data.get("year", now.year))
        month = int(data.get("month", now.month))
        threshold = int(data.get("threshold"))
    except (TypeError, ValueError):
        return jsonify({"success": False, "error": "Valid year, month, and threshold are required."}), 400

    try:
        val = collab_db.update_collab_threshold(collab_id, session["user_id"], year, month, threshold, scope=data.get("scope", "monthly"))
        return jsonify({"success": True, "goal_threshold": val})
    except PermissionError as e:
        return jsonify({"success": False, "error": str(e)}), 403


@collab_bp.route("/api/collab/<int:collab_id>/categories", methods=["GET"])
@login_required
def collab_list_categories(collab_id):
    try:
        cats = collab_db.list_collab_categories(collab_id, session["user_id"])
        return jsonify({"success": True, "categories": cats})
    except PermissionError as e:
        return jsonify({"success": False, "error": str(e)}), 403


@collab_bp.route("/api/collab/<int:collab_id>/categories", methods=["POST"])
@login_required
def collab_create_category(collab_id):
    data = request.get_json() or {}
    try:
        cat = collab_db.create_collab_category(collab_id, session["user_id"], data.get("name", ""), data.get("color", "#3b82f6"))
        return jsonify({"success": True, "category": cat}), 201
    except PermissionError as e:
        return jsonify({"success": False, "error": str(e)}), 403
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400


@collab_bp.route("/api/collab/<int:collab_id>/categories/<int:cat_id>", methods=["PUT"])
@login_required
def collab_update_category(collab_id, cat_id):
    data = request.get_json() or {}
    try:
        cat = collab_db.update_collab_category(collab_id, session["user_id"], cat_id, data.get("name", ""), data.get("color"))
        return jsonify({"success": True, "category": cat})
    except PermissionError as e:
        return jsonify({"success": False, "error": str(e)}), 403
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400


@collab_bp.route("/api/collab/<int:collab_id>/categories/<int:cat_id>", methods=["DELETE"])
@login_required
def collab_delete_category(collab_id, cat_id):
    try:
        collab_db.delete_collab_category(collab_id, session["user_id"], cat_id)
        return jsonify({"success": True})
    except PermissionError as e:
        return jsonify({"success": False, "error": str(e)}), 403
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400


@collab_bp.route("/api/notifications/broadcast", methods=["POST"])
@login_required
def notifications_broadcast():
    data = request.get_json() or {}
    try:
        sent_count = collab_db.broadcast_system_update(session["user_id"], data.get("message", ""))
        return jsonify({"success": True, "sent_count": sent_count}), 201
    except PermissionError as e:
        return jsonify({"success": False, "error": str(e)}), 403
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400
