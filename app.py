import os
import sys

SERVICE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "goalplanner-service")
if SERVICE_DIR not in sys.path:
    sys.path.insert(0, SERVICE_DIR)

from server import app  # noqa: E402

if __name__ == "__main__":
    port = int(os.environ.get("PORT", 8000))
    print(f"GoalPlanner server running at: http://localhost:{port}")
    app.run(host="0.0.0.0", port=port, debug=False)
