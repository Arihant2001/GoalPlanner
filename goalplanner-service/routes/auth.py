import json
import os
import secrets
import smtplib
import urllib.error
import urllib.parse
import urllib.request
from email.message import EmailMessage
from flask import Blueprint, request, jsonify, session, make_response, redirect
from werkzeug.security import generate_password_hash, check_password_hash
from db import database
from routes import login_required

auth_bp = Blueprint("auth", __name__)


def _is_google_oauth_configured() -> bool:
    return bool(
        os.environ.get("GOOGLE_CLIENT_ID", "").strip()
        and os.environ.get("GOOGLE_CLIENT_SECRET", "").strip()
    )


def _get_google_redirect_uri() -> str:
    explicit = os.environ.get("GOOGLE_REDIRECT_URI", "").strip()
    if explicit:
        return explicit
    base_url = os.environ.get("APP_BASE_URL", "").strip().rstrip("/") or request.host_url.rstrip("/")
    return f"{base_url}/api/auth/google/callback"


def _is_smtp_configured() -> bool:
    return bool(
        os.environ.get("SMTP_HOST", "").strip()
        and os.environ.get("SMTP_USER", "").strip()
        and os.environ.get("SMTP_PASSWORD", "").strip()
    )


def _send_reset_email(to_email: str, username: str, reset_url: str):
    host = os.environ.get("SMTP_HOST", "").strip()
    port = int(os.environ.get("SMTP_PORT", "587"))
    smtp_user = os.environ.get("SMTP_USER", "").strip()
    smtp_pass = os.environ.get("SMTP_PASSWORD", "").strip()
    sender = os.environ.get("SMTP_FROM", smtp_user).strip() or smtp_user

    if not host or not smtp_user or not smtp_pass:
        raise RuntimeError("Email reset service is not configured on the server.")

    msg = EmailMessage()
    msg["Subject"] = "GoalPlanner - Reset Your Password"
    msg["From"] = sender
    msg["To"] = to_email
    msg.set_content(
        f"Hi {username},\n\n"
        f"We received a request to reset your GoalPlanner password.\n"
        f"Click the link below to choose a new password (valid for 30 minutes):\n\n"
        f"{reset_url}\n\n"
        f"If you did not request this, you can safely ignore this email.\n"
    )

    with smtplib.SMTP(host, port, timeout=15) as server:
        server.starttls()
        server.login(smtp_user, smtp_pass)
        server.send_message(msg)


def _build_user_payload(user):
    bounds = database.get_user_year_bounds(user["id"])
    display_name = user.get("display_name") or user["username"]
    return {
        "id": user["id"],
        "username": user["username"],
        "display_name": display_name,
        "email": user.get("email") or "",
        "nationality": user.get("nationality") or "",
        "has_password": bool(user.get("has_password", 1)),
        "is_admin": database.is_user_admin(user["id"]),
        "is_dummy_session": bool(session.get("is_admin_dummy_session")),
        **bounds
    }


@auth_bp.route("/api/admin/switch-dummy", methods=["POST"])
@login_required
def admin_switch_dummy():
    # Switch back to the real admin account
    if session.get("is_admin_dummy_session"):
        origin_id = session.get("admin_origin_user_id")
        if origin_id and database.is_user_admin(origin_id):
            origin_user = database.get_user_by_id(origin_id)
            if origin_user:
                session["user_id"] = origin_user["id"]
                session.pop("is_admin_dummy_session", None)
                session.pop("admin_origin_user_id", None)
                return jsonify({"success": True, "mode": "admin", "user": _build_user_payload(origin_user)})
        session.clear()
        return jsonify({"success": False, "error": "Admin session expired. Please log in again."}), 401

    # Only the configured app admin can switch into the dummy profile
    current_uid = session["user_id"]
    if not database.is_user_admin(current_uid):
        return jsonify({"success": False, "error": "Admin access required."}), 403

    dummy = database.get_or_create_admin_dummy_user()
    dummy_user = database.get_user_by_id(dummy["id"])
    session["admin_origin_user_id"] = current_uid
    session["is_admin_dummy_session"] = True
    session["user_id"] = dummy_user["id"]
    return jsonify({"success": True, "mode": "dummy", "user": _build_user_payload(dummy_user)})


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
    email = data.get("email", "").strip()
    password = data.get("password", "").strip()
    remember = data.get("remember", True)

    if not password or len(password) < 8 or not any(c.isalpha() for c in password) or not any(c.isdigit() for c in password):
        return jsonify({"success": False, "error": "At least 8 characters, with letters and numbers."}), 400

    password_hash = generate_password_hash(password)
    try:
        user = database.create_user(username, password_hash, display_name=display_name or None, email=email or None)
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

    user = database.get_user_by_email(username) if "@" in username else database.get_user_by_username(username)
    if user and not user.get("has_password", 1):
        return jsonify({
            "success": False,
            "error": "This account uses Google Sign-In. Please continue with Google."
        }), 401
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
    current_user = database.get_user_by_id(session["user_id"])
    if not current_user:
        return jsonify({"success": False, "error": "User not found."}), 404

    display_name = (data.get("display_name") if "display_name" in data else (current_user.get("display_name") or current_user["username"]) or "").strip()
    new_username = (data.get("username") if "username" in data else current_user["username"] or "").strip()
    kwargs = {}
    if "nationality" in data:
        kwargs["nationality"] = data.get("nationality")
        # Timezone is always calculated on the backend from country (for admin reference)
    for k in ("show_joined", "show_views", "show_watching", "show_nationality"):
        if k in data:
            kwargs[k] = bool(data.get(k))
    try:
        user = database.update_profile(session["user_id"], display_name, new_username, **kwargs)
        session["username"] = user["username"]
        return jsonify({
            "success": True,
            "user": _build_user_payload(user),
            "profile_details": {
                "nationality": user.get("nationality") or "",
                "timezone": user.get("timezone") or "",
                "show_joined": bool(user.get("show_joined", 1)),
                "show_views": bool(user.get("show_views", 1)),
                "show_watching": bool(user.get("show_watching", 1)),
                "show_nationality": bool(user.get("show_nationality", 1)),
            },
            "message": "Profile updated successfully!"
        })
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


@auth_bp.route("/api/auth/email", methods=["POST"])
@login_required
def auth_update_email():
    data = request.get_json() or {}
    email = data.get("email", "").strip()
    try:
        user = database.update_user_email(session["user_id"], email)
        return jsonify({"success": True, "user": _build_user_payload(user), "message": "Recovery email updated!"})
    except ValueError as e:
        return jsonify({"success": False, "error": str(e)}), 400


@auth_bp.route("/api/auth/forgot-password", methods=["POST"])
def auth_forgot_password():
    if not _is_smtp_configured():
        return jsonify({
            "success": False,
            "error": "Email service is not configured on the server yet (SMTP_HOST, SMTP_USER, SMTP_PASSWORD)."
        }), 503

    data = request.get_json() or {}
    identifier = (data.get("identifier") or data.get("email") or "").strip()
    if not identifier:
        return jsonify({"success": False, "error": "Please enter your email or username."}), 400

    user = database.get_user_by_email(identifier) if "@" in identifier else database.get_user_by_username(identifier)
    if user and (user.get("email") or "").strip():
        raw_token = database.create_password_reset_token(user["id"], ttl_minutes=30)
        base_url = os.environ.get("APP_BASE_URL", "").strip().rstrip("/") or request.host_url.rstrip("/")
        reset_url = f"{base_url}/?reset_token={raw_token}"
        try:
            _send_reset_email(user["email"], user["username"], reset_url)
        except Exception:
            return jsonify({"success": False, "error": "Failed to send reset email. Please try again later."}), 500

    return jsonify({
        "success": True,
        "message": "If an account with a recovery email matches, a password reset link has been sent."
    })


@auth_bp.route("/api/auth/reset-password", methods=["POST"])
def auth_reset_password():
    data = request.get_json() or {}
    token = (data.get("token") or "").strip()
    new_password = (data.get("new_password") or "").strip()
    confirm_password = (data.get("confirm_password") or "").strip()

    if not token:
        return jsonify({"success": False, "error": "Reset token is missing."}), 400
    if not new_password or len(new_password) < 6:
        return jsonify({"success": False, "error": "New password must be at least 6 characters long."}), 400
    if new_password != confirm_password:
        return jsonify({"success": False, "error": "Passwords do not match."}), 400

    new_hash = generate_password_hash(new_password)
    uid = database.verify_and_consume_password_reset_token(token, new_hash)
    if not uid:
        return jsonify({"success": False, "error": "Invalid or expired reset link. Please request a new one."}), 400

    return jsonify({"success": True, "message": "Password reset successfully! You can now sign in."})


@auth_bp.route("/api/auth/delete-account", methods=["POST"])
@login_required
def auth_delete_account():
    data = request.get_json() or {}
    confirm_text = (data.get("confirm_text") or "").strip()
    password = (data.get("password") or "").strip()

    if confirm_text != "DELETE":
        return jsonify({"success": False, "error": "Please type DELETE to confirm account deletion."}), 400

    user = database.get_user_by_username(session.get("username", ""))
    if not user or user["id"] != session["user_id"]:
        return jsonify({"success": False, "error": "Account not found."}), 404

    if user.get("has_password", 1):
        if not password or not check_password_hash(user["password_hash"], password):
            return jsonify({"success": False, "error": "Incorrect password."}), 400

    database.delete_user_account(session["user_id"])
    session.clear()
    return jsonify({"success": True, "message": "Account deleted permanently."})


@auth_bp.route("/api/auth/google/login", methods=["GET"])
def auth_google_login():
    if not _is_google_oauth_configured():
        msg = urllib.parse.quote("Google Sign-In is not configured on the server yet.")
        return redirect(f"/?auth_error={msg}")

    state = secrets.token_urlsafe(24)
    session["google_oauth_state"] = state
    params = urllib.parse.urlencode({
        "client_id": os.environ.get("GOOGLE_CLIENT_ID", "").strip(),
        "redirect_uri": _get_google_redirect_uri(),
        "response_type": "code",
        "scope": "openid email profile",
        "state": state,
        "prompt": "select_account",
    })
    return redirect(f"https://accounts.google.com/o/oauth2/v2/auth?{params}")


@auth_bp.route("/api/auth/google/callback", methods=["GET"])
def auth_google_callback():
    if not _is_google_oauth_configured():
        msg = urllib.parse.quote("Google Sign-In is not configured on the server yet.")
        return redirect(f"/?auth_error={msg}")

    error_param = request.args.get("error", "").strip()
    if error_param:
        msg = urllib.parse.quote("Google sign-in was cancelled or denied.")
        return redirect(f"/?auth_error={msg}")

    state = request.args.get("state", "")
    expected_state = session.pop("google_oauth_state", None)
    if not state or not expected_state or not secrets.compare_digest(state, expected_state):
        msg = urllib.parse.quote("Invalid Google sign-in session state. Please try again.")
        return redirect(f"/?auth_error={msg}")

    code = request.args.get("code", "").strip()
    if not code:
        msg = urllib.parse.quote("Missing authorization code from Google.")
        return redirect(f"/?auth_error={msg}")

    try:
        token_payload = urllib.parse.urlencode({
            "code": code,
            "client_id": os.environ.get("GOOGLE_CLIENT_ID", "").strip(),
            "client_secret": os.environ.get("GOOGLE_CLIENT_SECRET", "").strip(),
            "redirect_uri": _get_google_redirect_uri(),
            "grant_type": "authorization_code",
        }).encode("utf-8")
        token_req = urllib.request.Request(
            "https://oauth2.googleapis.com/token",
            data=token_payload,
            headers={"Content-Type": "application/x-www-form-urlencoded"},
            method="POST",
        )
        with urllib.request.urlopen(token_req, timeout=15) as resp:
            token_data = json.loads(resp.read().decode("utf-8"))

        access_token = token_data.get("access_token", "")
        if not access_token:
            raise ValueError("Missing access token from Google.")

        userinfo_req = urllib.request.Request(
            "https://openidconnect.googleapis.com/v1/userinfo",
            headers={"Authorization": f"Bearer {access_token}"},
            method="GET",
        )
        with urllib.request.urlopen(userinfo_req, timeout=15) as resp:
            userinfo = json.loads(resp.read().decode("utf-8"))

        if not userinfo.get("email_verified"):
            msg = urllib.parse.quote("Your Google email address is not verified.")
            return redirect(f"/?auth_error={msg}")

        google_sub = str(userinfo.get("sub") or "").strip()
        email = str(userinfo.get("email") or "").strip()
        display_name = str(userinfo.get("name") or "").strip()
        unusable_hash = generate_password_hash(secrets.token_urlsafe(32))

        user = database.find_or_create_google_user(
            google_sub=google_sub,
            email=email,
            display_name=display_name,
            unusable_password_hash=unusable_hash,
        )
        session.permanent = True
        session["user_id"] = user["id"]
        session["username"] = user["username"]
        database.seed_user_defaults(user["id"])
        return redirect("/")
    except Exception:
        msg = urllib.parse.quote("Google sign-in failed. Please try again.")
        return redirect(f"/?auth_error={msg}")
