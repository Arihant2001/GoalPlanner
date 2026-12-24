from flask import Blueprint, request, jsonify, session, make_response
from werkzeug.security import generate_password_hash, check_password_hash
from db import database
from routes import login_required

auth_bp = Blueprint("auth", __name__)


def _build_user_payload(user):
    bounds = database.get_user_year_bounds(user["id"])
    display_name = user.get("display_name") or user["username"]
    return {
        "id": user["id"],
        "username": user["username"],
        "display_name": display_name,
        "is_admin": database.is_user_admin(user["id"]),
        **bounds
    }


@auth_bp.route("/api/auth/me", methods=["GET"])
def auth_me():
    user_id = session.get("user_id")
    if not user_id:
        resp = make_response(jsonify({"success": True, "user": None}))
    else:
        user = database.get_user_by_id(user_id)
        if not user:
            session.clear()
            resp = make_response(jsonify({"success": True, "user": None}))
        else:
            resp = make_response(jsonify({"success": True, "user": _build_user_payload(user)}))
    resp.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    resp.headers["Pragma"] = "no-cache"
    return resp


@auth_bp.route("/api/auth/register", methods=["POST"])
def auth_register():
    data = request.get_json() or {}
    username = data.get("username", "").strip()
    display_name = data.get("display_name", "").strip()
    password = data.get("password", "").strip()
    remember = data.get("remember", True)

    if not password or len(password) < 6:
        return jsonify({"success": False, "error": "Password must be at least 6 characters long."}), 400

    password_hash = generate_password_hash(password)
    try:
        user = database.create_user(username, password_hash, display_name=display_name or None)
        session.permanent = bool(remember)
        session["user_id"] = user["id"]
        session["username"] = user["username"]
        return jsonify({"success": True, "user": _build_user_payload(user)}), 201
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400


@auth_bp.route("/api/auth/login", methods=["POST"])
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


@auth_bp.route("/api/auth/logout", methods=["POST"])
def auth_logout():
    session.clear()
    return jsonify({"success": True, "message": "Logged out successfully"})


@auth_bp.route("/api/auth/change-password", methods=["POST"])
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


@auth_bp.route("/api/auth/change-username", methods=["POST"])
@login_required
def auth_change_username():
    data = request.get_json() or {}
    new_username = data.get("username", "").strip()
    try:
        user = database.update_username(session["user_id"], new_username)
        session["username"] = user["username"]
        return jsonify({"success": True, "user": _build_user_payload(user), "message": "Username updated successfully!"})
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400


@auth_bp.route("/api/auth/profile", methods=["POST"])
@login_required
def auth_update_profile():
    data = request.get_json() or {}
    display_name = data.get("display_name", "").strip()
    new_username = data.get("username", "").strip()
    try:
        user = database.update_profile(session["user_id"], display_name, new_username)
        session["username"] = user["username"]
        return jsonify({"success": True, "user": _build_user_payload(user), "message": "Profile updated successfully!"})
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400


@auth_bp.route("/api/settings/start-year", methods=["GET", "POST"])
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
