from datetime import datetime
from flask import Blueprint, request, jsonify, render_template, session
from db import database
from routes import login_required

profile_bp = Blueprint("profile", __name__)


@profile_bp.route("/api/heatmap", methods=["GET"])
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


@profile_bp.route("/api/public/profile/<username>/heatmap", methods=["GET"])
def public_profile_heatmap_endpoint(username):
    if not database.USERNAME_REGEX.match(username) or username.lower() in database.RESERVED_USERNAMES:
        return jsonify({"success": False, "error": "User not found"}), 404
    user = database.get_user_by_username(username)
    if not user:
        return jsonify({"success": False, "error": "User not found"}), 404

    year_param = request.args.get("year", "current")
    year = None if year_param == "current" else int(year_param) if year_param.isdigit() else None
    today_param = request.args.get("today")
    data = database.get_heatmap(user["id"], year=year, today_str=today_param)
    # Strip private task titles from public response
    sanitized_days = [
        {
            "date": d.get("date"),
            "year": d.get("year"),
            "month": d.get("month"),
            "day": d.get("day"),
            "day_of_week": d.get("day_of_week"),
            "count": d.get("count", 0),
            "total_tasks": d.get("total_tasks", 0),
            "percentage": d.get("percentage", 0),
            "level": d.get("level", 0),
            "is_future": d.get("is_future", False),
            "is_today": d.get("is_today", False),
        }
        for d in (data.get("days") or [])
    ]
    data["days"] = sanitized_days
    return jsonify({"success": True, "data": data})


def _get_viewer_user(owner_id=None, owner_streak=None):
    viewer_id = session.get("user_id")
    if not viewer_id:
        return None
    v_row = database.get_user_by_id(viewer_id)
    if not v_row:
        return None
    v_streak = owner_streak if (owner_id == viewer_id and owner_streak is not None) else database.get_heatmap(viewer_id).get("current_streak", 0)
    return {
        "username": v_row["username"],
        "display_name": v_row.get("display_name") or v_row["username"],
        "streak": v_streak,
    }


@profile_bp.route("/<username>")
def public_profile_page(username):
    if not database.USERNAME_REGEX.match(username) or username.lower() in database.RESERVED_USERNAMES:
        return render_template("profile.html", not_found=True, requested_username=username, viewer_user=_get_viewer_user()), 404

    user = database.get_user_by_username(username)
    if not user:
        return render_template("profile.html", not_found=True, requested_username=username, viewer_user=_get_viewer_user()), 404

    heatmap = database.get_heatmap(user["id"])
    bounds = database.get_user_year_bounds(user["id"])
    created_raw = str(user.get("created_at") or "")
    member_since = created_raw[:10] if len(created_raw) >= 10 else "—"

    profile_user = {
        "username": user["username"],
        "display_name": user.get("display_name") or user["username"],
        "member_since": member_since,
        "start_year": bounds.get("start_year", datetime.now().year),
        "max_year": bounds.get("max_year", datetime.now().year + 1),
    }
    stats = {
        "current_streak": heatmap.get("current_streak", 0),
        "longest_streak": heatmap.get("all_time_longest_streak", 0),
        "total_active_days": heatmap.get("total_active_days", 0),
        "total_checkoffs": heatmap.get("total_completed_actions", 0),
        "all_time_active_days": heatmap.get("all_time_active_days", 0),
        "all_time_checkoffs": heatmap.get("all_time_completed_actions", 0),
    }
    public_days = [
        {
            "date": d.get("date"),
            "level": d.get("level", 0),
            "count": d.get("count", 0),
            "month": d.get("month"),
            "year": d.get("year"),
            "day_of_week": d.get("day_of_week"),
        }
        for d in (heatmap.get("days") or [])
        if not d.get("is_future")
    ]
    is_owner = session.get("user_id") == user["id"]
    viewer_user = _get_viewer_user(owner_id=user["id"], owner_streak=stats["current_streak"])
    return render_template(
        "profile.html",
        not_found=False,
        profile_user=profile_user,
        stats=stats,
        public_days=public_days,
        is_owner=is_owner,
        viewer_user=viewer_user,
    )
