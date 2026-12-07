import os
import sys
from datetime import datetime, timedelta
from flask import Flask, render_template, make_response, send_from_directory

SERVICE_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT_DIR = os.path.dirname(SERVICE_DIR)
UI_DIR = os.path.join(ROOT_DIR, "goalplanner-ui")
if SERVICE_DIR not in sys.path:
    sys.path.insert(0, SERVICE_DIR)

from db import database
from routes.auth import auth_bp
from routes.grid import grid_bp
from routes.checklist import checklist_bp
from routes.profile import profile_bp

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


@app.route("/")
def index():
    now = datetime.now()
    resp = make_response(render_template("index.html", initial_year=now.year, initial_month=now.month))
    resp.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
    resp.headers["Pragma"] = "no-cache"
    return resp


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


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 8000))
    print(f"GoalPlanner server running at: http://localhost:{port}")
    app.run(host="0.0.0.0", port=port, debug=False)
