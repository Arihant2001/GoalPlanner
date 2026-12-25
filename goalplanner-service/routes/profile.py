import uuid
from datetime import datetime
from flask import Blueprint, request, jsonify, render_template, session, make_response
from db import database
from routes import login_required, admin_required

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


@profile_bp.route("/api/users/search", methods=["GET"])
def search_users_endpoint():
    query = request.args.get("q", "")
    try:
        limit = int(request.args.get("limit", 5))
    except (TypeError, ValueError):
        limit = 5
    users = database.search_users(query=query, limit=min(max(limit, 1), 10))
    return jsonify({"success": True, "users": users})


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


def _get_viewer_user(owner_id=None, owner_streak=None, owner_today_met=None):
    viewer_id = session.get("user_id")
    if not viewer_id:
        return None
    v_row = database.get_user_by_id(viewer_id)
    if not v_row:
        return None
    if owner_id == viewer_id and owner_streak is not None:
        v_streak = owner_streak
        v_today_met = bool(owner_today_met)
    else:
        hm = database.get_heatmap(viewer_id)
        v_streak = hm.get("current_streak", 0)
        v_today_met = bool(hm.get("today_goal_met", False))
    return {
        "username": v_row["username"],
        "display_name": v_row.get("display_name") or v_row["username"],
        "is_admin": database.is_user_admin(viewer_id),
        "streak": v_streak,
        "today_goal_met": v_today_met,
    }


@profile_bp.route("/api/profile/<username>", methods=["GET"])
def profile_overview_api(username):
    if not database.USERNAME_REGEX.match(username) or username.lower() in database.RESERVED_USERNAMES:
        return jsonify({"success": False, "error": "Profile not found"}), 404
    user = database.get_user_by_username(username)
    if not user:
        return jsonify({"success": False, "error": "Profile not found"}), 404

    heatmap = database.get_heatmap(user["id"])
    bounds = database.get_user_year_bounds(user["id"])
    created_raw = str(user.get("created_at") or "")
    if len(created_raw) >= 10:
        try:
            member_since = datetime.strptime(created_raw[:10], "%Y-%m-%d").strftime("%d-%m-%Y")
        except ValueError:
            member_since = created_raw[:10]
    else:
        member_since = "—"
    is_owner = session.get("user_id") == user["id"]
    vid = session.get("user_id")
    viewer_key = f"u:{vid}" if vid else f"g:{request.cookies.get('gp_vid') or request.remote_addr or 'anon'}"
    database.record_visitor_heartbeat(viewer_key, user_id=vid, watching_user_id=user["id"])
    if not is_owner:
        profile_views = database.record_profile_view(user["id"], viewer_key)
    else:
        profile_views = int(user.get("profile_views") or 0)
    watching_count = database.get_profile_watching_count(user["id"])

    show_joined = bool(user.get("show_joined", 1))
    show_views = bool(user.get("show_views", 1))
    show_watching = bool(user.get("show_watching", 1))
    show_nationality = bool(user.get("show_nationality", 1))

    return jsonify({
        "success": True,
        "is_owner": is_owner,
        "profile_user": {
            "username": user["username"],
            "display_name": user.get("display_name") or user["username"],
            "member_since": member_since if (is_owner or show_joined) else None,
            "profile_views": profile_views if (is_owner or show_views) else None,
            "watching_count": watching_count if (is_owner or show_watching) else None,
            "nationality": (user.get("nationality") or "") if (is_owner or show_nationality) else None,
            "timezone": (user.get("timezone") or "") if (is_owner or show_nationality) else None,
            "privacy": {
                "show_joined": show_joined,
                "show_views": show_views,
                "show_watching": show_watching,
                "show_nationality": show_nationality,
            } if is_owner else None,
            "start_year": bounds.get("start_year", datetime.now().year),
            "max_year": bounds.get("max_year", datetime.now().year + 1),
        },
        "stats": {
            "current_streak": heatmap.get("current_streak", 0),
            "longest_streak": heatmap.get("all_time_longest_streak", 0),
            "total_active_days": heatmap.get("total_active_days", 0),
            "total_checkoffs": heatmap.get("total_completed_actions", 0),
        },
    })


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
    if len(created_raw) >= 10:
        try:
            member_since = datetime.strptime(created_raw[:10], "%Y-%m-%d").strftime("%d-%m-%Y")
        except ValueError:
            member_since = created_raw[:10]
    else:
        member_since = "—"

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
    vid = session.get("user_id")
    cookie_vid = request.cookies.get("gp_vid")
    viewer_key = f"u:{vid}" if vid else f"g:{cookie_vid or request.remote_addr or 'anon'}"
    database.record_visitor_heartbeat(viewer_key, user_id=vid, watching_user_id=user["id"])
    if not is_owner:
        profile_views = database.record_profile_view(user["id"], viewer_key)
    else:
        profile_views = int(user.get("profile_views") or 0)
    watching_count = database.get_profile_watching_count(user["id"])

    show_joined = bool(user.get("show_joined", 1))
    show_views = bool(user.get("show_views", 1))
    show_watching = bool(user.get("show_watching", 1))
    show_nationality = bool(user.get("show_nationality", 1))

    profile_user["member_since"] = member_since if (is_owner or show_joined) else None
    profile_user["profile_views"] = profile_views if (is_owner or show_views) else None
    profile_user["watching_count"] = watching_count if (is_owner or show_watching) else None
    profile_user["nationality"] = (user.get("nationality") or "") if (is_owner or show_nationality) else None
    profile_user["timezone"] = (user.get("timezone") or "") if (is_owner or show_nationality) else None
    profile_user["privacy"] = {
        "show_joined": show_joined,
        "show_views": show_views,
        "show_watching": show_watching,
        "show_nationality": show_nationality,
    } if is_owner else None

    viewer_user = _get_viewer_user(
        owner_id=user["id"],
        owner_streak=stats["current_streak"],
        owner_today_met=heatmap.get("today_goal_met", False),
    )
    resp = make_response(render_template(
        "profile.html",
        not_found=False,
        profile_user=profile_user,
        stats=stats,
        public_days=public_days,
        is_owner=is_owner,
        viewer_user=viewer_user,
    ))
    if not cookie_vid:
        resp.set_cookie("gp_vid", uuid.uuid4().hex, max_age=60 * 60 * 24 * 365, httponly=True, samesite="Lax")
    return resp


@profile_bp.route("/api/heartbeat", methods=["POST"])
def visitor_heartbeat_endpoint():
    user_id = session.get("user_id")
    cookie_vid = request.cookies.get("gp_vid")
    new_vid = None
    if not cookie_vid:
        new_vid = uuid.uuid4().hex
        cookie_vid = new_vid
    visitor_key = f"u:{user_id}" if user_id else f"g:{cookie_vid}"
    data = request.get_json(silent=True) or {}
    watching_uname = (data.get("watching_username") or "").strip()
    watching_uid = None
    if watching_uname:
        w_user = database.get_user_by_username(watching_uname)
        if w_user:
            watching_uid = w_user["id"]
    database.record_visitor_heartbeat(visitor_key, user_id=user_id, watching_user_id=watching_uid)
    resp = make_response(jsonify({"success": True}))
    if new_vid:
        resp.set_cookie("gp_vid", new_vid, max_age=60 * 60 * 24 * 365, httponly=True, samesite="Lax")
    return resp


@profile_bp.route("/api/admin/analytics", methods=["GET"])
@admin_required
def admin_analytics_endpoint():
    data = database.get_admin_analytics()
    return jsonify({"success": True, "analytics": data})
