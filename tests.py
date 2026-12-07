import os
import sys

SERVICE_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "goalplanner-service")
if SERVICE_DIR not in sys.path:
    sys.path.insert(0, SERVICE_DIR)

from tests.test_app import run_tests  # noqa: E402

if __name__ == "__main__":
    run_tests()
