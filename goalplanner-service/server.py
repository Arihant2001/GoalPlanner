import os
import sys
from datetime import datetime, timedelta
from flask import Flask, render_template, make_response, send_from_directory, session, request, redirect, abort

SERVICE_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.dirname(SERVICE_DIR)
UI_DIR = os.path.join(ROOT_DIR, "goalplanner-ui")
if SERVICE_DIR not in sys.path:
    sys.path.insert(0, SERVICE_DIR)


def _load_local_env():
    """Load key=value pairs from ROOT_DIR/.env without overriding existing env vars."""
    env_path = os.path.join(ROOT_DIR, ".env")
    if not os.path.isfile(env_path):
        return
    with open(env_path, "r", encoding="utf-8") as fh:
        for raw_line in fh:
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, val = line.split("=", 1)
            key = key.strip()
            val = val.strip().strip('"').strip("'")
            if key:
                os.environ.setdefault(key, val)


_load_local_env()

from db import database
from routes.auth import auth_bp
from routes.grid import grid_bp
from routes.checklist import checklist_bp
from routes.profile import profile_bp
from routes.collab import collab_bp

app = Flask(
    __name__,
    static_folder=os.path.join(UI_DIR, "static"),
    template_folder=os.path.join(UI_DIR, "templates"),
)
app.config["SECRET_KEY"] = os.environ.get("SECRET_KEY", "goalplanner-secret-key-2026")
app.config["PERMANENT_SESSION_LIFETIME"] = timedelta(days=3650)  # 10 years persistent login
app.config["SESSION_COOKIE_HTTPONLY"] = True
app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
app.config["TEMPLATES_AUTO_RELOAD"] = True

# Initialize SQLite database schema and migrations on startup
database.init_db()


def _render_workspace(initial_view="matrix"):
    now = datetime.now()
    resp = make_response(render_template("index.html", initial_year=now.year, initial_month=now.month, initial_view=initial_view))
    resp.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    resp.headers["Pragma"] = "no-cache"
    return resp


@app.route("/")
def index():
    uid = session.get("user_id")
    current_user = database.get_user_by_id(uid) if uid else None
    if current_user:
        current_user = dict(current_user)
        current_user["is_admin"] = database.is_user_admin(uid)
        current_user["is_dummy_session"] = bool(session.get("is_admin_dummy_session"))
    resp = make_response(render_template("landing.html", current_user=current_user))
    resp.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    resp.headers["Pragma"] = "no-cache"
    return resp


@app.route("/grid")
def grid_page():
    if not session.get("user_id"):
        return redirect("/")
    return _render_workspace("matrix")


@app.route("/checklist")
def checklist_page():
    if not session.get("user_id"):
        return redirect("/")
    return _render_workspace("today")


@app.route("/analytics")
def analytics_page():
    uid = session.get("user_id")
    if not uid:
        return redirect("/")
    if not database.is_user_admin(uid):
        abort(404)
    return _render_workspace("analytics")


@app.route("/tour")
def tour_page():
    if not session.get("user_id"):
        return redirect("/")
    return _render_workspace("matrix")


@app.route("/privacy")
def privacy_page():
    return render_template("privacy.html")


@app.errorhandler(404)
def page_not_found(e):
    uid = session.get("user_id")
    current_user = database.get_user_by_id(uid) if uid else None
    if current_user:
        current_user = dict(current_user)
        current_user["is_admin"] = database.is_user_admin(uid)
        current_user["is_dummy_session"] = bool(session.get("is_admin_dummy_session"))
    return render_template("404.html", current_user=current_user), 404


@app.route("/favicon.ico")
def favicon():
    return send_from_directory(os.path.join(app.static_folder, "icons"), "favicon.ico", mimetype="image/vnd.microsoft.icon")


@app.route("/manifest.json")
def pwa_manifest():
    return send_from_directory(app.static_folder, "manifest.json", mimetype="application/manifest+json")


@app.route("/service-worker.js")
def service_worker():
    return send_from_directory(app.static_folder, "service-worker.js", mimetype="application/javascript")


# Register modular route blueprints (profile_bp last because of /<username> catch-all)
app.register_blueprint(auth_bp)
app.register_blueprint(grid_bp)
app.register_blueprint(checklist_bp)
app.register_blueprint(profile_bp)
app.register_blueprint(collab_bp)


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 8000))
    print(f"GoalPlanner server running at: http://localhost:{port}")
    app.run(host="0.0.0.0", port=port, debug=False)
