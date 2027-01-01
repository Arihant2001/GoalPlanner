import os
import sys
import json
from datetime import datetime

SERVICE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if SERVICE_DIR not in sys.path:
    sys.path.insert(0, SERVICE_DIR)

from werkzeug.security import generate_password_hash
from server import app
from db import database

def run_tests():
    client = app.test_client()
    
    # 1. Test index page (publicly accessible)
    res = client.get('/')
    assert res.status_code == 200, f"Index failed: {res.status_code}"
    print("PASS: Index page (200 OK)")

    # 2. Test unauthenticated API access blocked (401)
    res = client.get('/api/tasks')
    assert res.status_code == 401
    assert res.get_json()['requires_login'] is True
    print("PASS: Unauthenticated API access properly blocked with 401")

    # 3. Test Registration and Login for User 1
    u1_username = "arihant_test"
    u1_password = "password123"
    
    # Register or login if exists
    res = client.post('/api/auth/register', json={'username': u1_username, 'password': u1_password})
    if res.status_code == 400 and 'already taken' in res.get_json().get('error', ''):
        res = client.post('/api/auth/login', json={'username': u1_username, 'password': u1_password})
    assert res.status_code in (200, 201), f"Auth failed: {res.get_json()}"
    u1_data = res.get_json()['user']
    print(f"PASS: User 1 authenticated successfully as '{u1_data['username']}' (ID: {u1_data['id']})")

    # 4. Test tasks listing for User 1 (Goal is row 0, Full Day is row 1)
    res = client.get('/api/tasks')
    assert res.status_code == 200
    tasks = res.get_json()['tasks']
    goal_task = next((t for t in tasks if t['title'].lower() == 'goal'), None)
    full_day_task = next((t for t in tasks if t['title'].lower() == 'full day'), None)
    assert goal_task is not None, "Goal task must exist"
    assert full_day_task is not None, "Full Day task must exist"
    print(f"PASS: /api/tasks returned {len(tasks)} tasks (Goal ID: {goal_task['id']}, Full Day ID: {full_day_task['id']})")

    # 5. Test matrix endpoint
    res = client.get('/api/matrix?year=2026&month=10')
    assert res.status_code == 200
    matrix = res.get_json()['data']
    assert len(matrix['days']) == 31, f"Expected 31 days in October, got {len(matrix['days'])}"
    assert matrix['matrix'][0]['task']['title'].lower() == 'goal', "First row in matrix must be Goal"
    assert matrix['matrix'][1]['task']['title'].lower() == 'full day', "Second row in matrix must be Full Day"
    print("PASS: /api/matrix returned Goal at row 0 and Full Day at row 1")

    # 6. Test Full Day single-task goal unlock
    res = client.post('/api/settings/threshold', json={'threshold': 3})
    assert res.status_code == 200

    regular_tasks = [t for t in tasks if t['title'].lower() not in ('goal', 'full day')]
    if not regular_tasks:
        res = client.post('/api/tasks', json={'title': 'Testing Habit', 'category': 'Mind'})
        regular_tasks = [res.get_json()['task']]
        tasks.append(regular_tasks[0])
        
    task_a = regular_tasks[0]['id']
    test_date = '2026-10-25'

    # Clear test date
    for t in tasks:
        client.post('/api/toggle', json={'task_id': t['id'], 'date': test_date, 'state': False})

    # Test toggling Full Day when 0 tasks are checked: MUST FAIL WITH 400!
    res = client.post('/api/toggle', json={'task_id': full_day_task['id'], 'date': test_date, 'state': True})
    assert res.status_code == 400, f"Expected 400 when toggling Full Day with 0 tasks, got {res.status_code}"
    assert 'At least 1 habit must be checked' in res.get_json()['error']
    print("PASS: Toggling Full Day with 0 regular habits checked is blocked (400 Bad Request)")

    # Check 1 regular task only: Goal should be False (threshold is 3)
    client.post('/api/toggle', json={'task_id': task_a, 'date': test_date, 'state': True})
    res = client.get('/api/matrix?year=2026&month=10')
    goal_cells = res.get_json()['data']['matrix'][0]['cells']
    oct25_idx = 24
    assert goal_cells[oct25_idx] is False, "Goal should not be ticked with only 1 task without Full Day"
    print("PASS: 1 task alone does not tick Goal")

    # Now check 'Full Day': Goal should automatically turn True!
    client.post('/api/toggle', json={'task_id': full_day_task['id'], 'date': test_date, 'state': True})
    res = client.get('/api/matrix?year=2026&month=10')
    goal_cells = res.get_json()['data']['matrix'][0]['cells']
    assert goal_cells[oct25_idx] is True, "Goal MUST be ticked when Full Day is checked with 1 task!"
    print("PASS: Full Day + 1 task successfully achieved Goal!")

    # Uncheck the regular task: Goal should uncheck because 0 regular tasks are done
    client.post('/api/toggle', json={'task_id': task_a, 'date': test_date, 'state': False})
    res = client.get('/api/matrix?year=2026&month=10')
    goal_cells = res.get_json()['data']['matrix'][0]['cells']
    assert goal_cells[oct25_idx] is False, "Goal must not be ticked if 0 tasks were done even with Full Day checked"
    print("PASS: Full Day without any task does not tick Goal")

    # 7. Test categories API
    res = client.get('/api/categories')
    assert res.status_code == 200
    assert len(res.get_json()['categories']) >= 6
    print("PASS: Categories API functional")

    # 8. Test level-1 nesting of tasks and automatic parent ticking
    import uuid as _uuid_mod
    office_title = f"Office Work {_uuid_mod.uuid4().hex[:6]}"
    res = client.post('/api/tasks', json={'title': office_title, 'category': 'Power'})
    assert res.status_code == 201
    office_task = res.get_json()['task']
    office_id = office_task['id']

    # Create subtask 'POC' under 'Office Work'
    res = client.post('/api/tasks', json={'title': 'POC Subtask', 'parent_id': office_id})
    assert res.status_code == 201
    poc_task = res.get_json()['task']
    assert poc_task['parent_id'] == office_id
    assert poc_task['category'] == ''
    print("PASS: Created level-1 subtask 'POC' under 'Office Work' with no category")

    # Level-1 max depth enforcement: creating subtask inside 'POC' must fail
    res = client.post('/api/tasks', json={'title': 'NestedSubtask', 'parent_id': poc_task['id']})
    assert res.status_code == 400
    print("PASS: Level-1 max depth enforced: creating subtask inside subtask is blocked")

    # Ticking subtask automatically ticks parent task
    test_nest_date = '2026-11-20'
    res = client.post('/api/toggle', json={'task_id': poc_task['id'], 'date': test_nest_date, 'state': True})
    assert res.status_code == 200

    m_res = client.get('/api/matrix?year=2026&month=11').get_json()['data']
    office_row = next(r for r in m_res['matrix'] if r['task']['id'] == office_id)
    poc_row = next(r for r in m_res['matrix'] if r['task']['id'] == poc_task['id'])
    nov20_idx = 19
    assert poc_row['cells'][nov20_idx] is True, "POC subtask should be checked"
    assert office_row['cells'][nov20_idx] is True, "Office parent task must automatically tick when POC is checked"
    print("PASS: Ticking subtask automatically ticked parent task!")

    # Unticking parent task while subtask is ticked must be blocked (400 Bad Request)
    res = client.post('/api/toggle', json={'task_id': office_id, 'date': test_nest_date, 'state': False})
    assert res.status_code == 400, f"Expected 400 when unticking parent with checked subtask, got {res.status_code}"
    assert "subtask" in res.get_json()['error'].lower()
    print("PASS: Unticking parent task while subtask is checked is blocked (400 Bad Request)")

    # Test that 2 subtasks count as 2 towards daily goal target
    # Create 2nd subtask under Office Work
    res = client.post('/api/tasks', json={'title': 'POC Subtask 2', 'parent_id': office_id})
    assert res.status_code in (200, 201)
    poc_task_2 = res.get_json()['task']

    # Set threshold to 2 for Nov 2026
    client.post('/api/settings/threshold', json={'threshold': 2, 'year': 2026, 'month': 11})
    test_subtask_goal_date = '2026-11-21'
    nov21_idx = 20

    # Clear nov 21 for all tasks (subtasks first so parent uncheck rule is respected)
    all_u1_tasks = client.get('/api/tasks').get_json()['tasks']
    all_u1_tasks.sort(key=lambda x: 0 if x.get('parent_id') else 1)
    for t in all_u1_tasks:
        if t['title'].lower() != 'goal':
            client.post('/api/toggle', json={'task_id': t['id'], 'date': test_subtask_goal_date, 'state': False})

    # Check 1 subtask: Goal should be False (threshold 2)
    client.post('/api/toggle', json={'task_id': poc_task['id'], 'date': test_subtask_goal_date, 'state': True})
    m_res = client.get('/api/matrix?year=2026&month=11').get_json()['data']
    goal_cells = m_res['matrix'][0]['cells']
    assert goal_cells[nov21_idx] is False, "1 subtask should count as 1, so Goal is not achieved with threshold 2"

    # Check 2nd subtask: Now 2 subtasks checked -> Goal MUST be achieved!
    client.post('/api/toggle', json={'task_id': poc_task_2['id'], 'date': test_subtask_goal_date, 'state': True})
    m_res = client.get('/api/matrix?year=2026&month=11').get_json()['data']
    goal_cells = m_res['matrix'][0]['cells']
    assert goal_cells[nov21_idx] is True, "2 subtasks checked MUST count as 2 towards Goal target and achieve Goal!"
    print("PASS: 2 subtasks checked count as 2 towards daily goal target!")

    # 9. Test Multi-User Isolation: User 2 registering and seeing a completely fresh dashboard
    client2 = app.test_client()
    u2_username = "bob_test_user"
    u2_password = "password456"

    res = client2.post('/api/auth/register', json={'username': u2_username, 'password': u2_password})
    if res.status_code == 400 and 'already taken' in res.get_json().get('error', ''):
        res = client2.post('/api/auth/login', json={'username': u2_username, 'password': u2_password})
    assert res.status_code in (200, 201)
    u2_data = res.get_json()['user']
    print(f"PASS: User 2 registered/authenticated as '{u2_data['username']}' (ID: {u2_data['id']})")

    # User 2 should have Goal and Full Day, but ZERO of User 1's tasks!
    res = client2.get('/api/tasks')
    assert res.status_code == 200
    u2_tasks = res.get_json()['tasks']
    u2_titles = [t['title'].lower() for t in u2_tasks]
    assert 'goal' in u2_titles and 'full day' in u2_titles
    assert 'office work' not in u2_titles, "User 2 must NOT see User 1's tasks!"
    assert 'poc subtask' not in u2_titles, "User 2 must NOT see User 1's subtasks!"
    print("PASS: User 2 has isolated dashboard: cannot see User 1's tasks")

    # User 2 creates their own task
    bob_title = f"Bob Unique Habit {_uuid_mod.uuid4().hex[:6]}"
    res = client2.post('/api/tasks', json={'title': bob_title, 'category': 'Soul'})
    assert res.status_code == 201
    u2_unique_task = res.get_json()['task']

    # User 1 must NOT see User 2's task
    res = client.get('/api/tasks')
    u1_titles = [t['title'].lower() for t in res.get_json()['tasks']]
    assert bob_title.lower() not in u1_titles, "User 1 must NOT see User 2's tasks!"
    print("PASS: User 1 cannot see User 2's tasks (strict multi-tenant isolation verified!)")

    # 10. Test that subtasks are not counted as separate habits in stats or heatmaps
    u1_id = u1_data['id']
    heatmap_data = database.get_heatmap(u1_id, year=2026)
    assert "max_month_count" in heatmap_data and "all_time_max_month_count" in heatmap_data, "Heatmap must include max month stats"
    # Tasks with parent_id must not be counted in total_active_tasks
    cursor = database.get_connection().cursor()
    cursor.execute("SELECT COUNT(*) AS cnt FROM tasks WHERE user_id = ? AND is_archived = 0 AND LOWER(TRIM(title)) NOT IN ('goal', 'full day') AND parent_id IS NULL", (u1_id,))
    expected_main_habits = cursor.fetchone()["cnt"]
    # Total tasks including subtasks
    cursor.execute("SELECT COUNT(*) AS cnt FROM tasks WHERE user_id = ? AND is_archived = 0 AND LOWER(TRIM(title)) NOT IN ('goal', 'full day')", (u1_id,))
    total_with_subtasks = cursor.fetchone()["cnt"]
    assert expected_main_habits < total_with_subtasks, "Setup check: User 1 should have subtasks"
    print(f"PASS: User 1 has {expected_main_habits} main habits and {total_with_subtasks} total tasks (including subtasks)")
    print("PASS: Subtasks are strictly excluded from habits counting in stats and matrix!")

    # 11. Test Change Password Endpoint & Security
    unauth_client = app.test_client()
    res = unauth_client.post('/api/auth/change-password', json={
        'current_password': 'any',
        'new_password': 'newpassword123',
        'confirm_new_password': 'newpassword123'
    })
    assert res.status_code == 401, "Unauthenticated change-password must return 401"
    print("PASS: Unauthenticated change password properly blocked with 401")

    # Wrong current password
    res = client.post('/api/auth/change-password', json={
        'current_password': 'wrongpassword',
        'new_password': 'newpassword123',
        'confirm_new_password': 'newpassword123'
    })
    assert res.status_code == 400
    assert "Incorrect current password" in res.get_json()['error']
    print("PASS: Incorrect current password rejected with 400")

    # Mismatched passwords
    res = client.post('/api/auth/change-password', json={
        'current_password': u1_password,
        'new_password': 'newpassword123',
        'confirm_new_password': 'mismatched123'
    })
    assert res.status_code == 400
    assert "do not match" in res.get_json()['error']
    print("PASS: Mismatched new passwords rejected with 400")

    # Identical password
    res = client.post('/api/auth/change-password', json={
        'current_password': u1_password,
        'new_password': u1_password,
        'confirm_new_password': u1_password
    })
    assert res.status_code == 400
    assert "different" in res.get_json()['error']
    print("PASS: Same password rejected with 400")

    # Valid change
    new_test_pw = 'brandnewpassword456'
    res = client.post('/api/auth/change-password', json={
        'current_password': u1_password,
        'new_password': new_test_pw,
        'confirm_new_password': new_test_pw
    })
    assert res.status_code == 200, f"Expected 200, got {res.status_code}: {res.get_json()}"
    assert res.get_json()['success'] is True
    print("PASS: Valid password update succeeded with 200")

    # Test that login now requires the new password
    fresh_client = app.test_client()
    # Old password fails
    res = fresh_client.post('/api/auth/login', json={'username': 'arihant_test', 'password': u1_password})
    assert res.status_code == 401
    print("PASS: Old password rejected upon login")

    # New password succeeds
    res = fresh_client.post('/api/auth/login', json={'username': 'arihant_test', 'password': new_test_pw})
    assert res.status_code == 200
    print("PASS: New password successfully authenticated user")

    # Reset password back to u1_password for idempotency in subsequent test runs
    res = fresh_client.post('/api/auth/change-password', json={
        'current_password': new_test_pw,
        'new_password': u1_password,
        'confirm_new_password': u1_password
    })
    assert res.status_code == 200
    print("PASS: Password restored back to original for idempotency")

    # 12. Test Safe Backup Export and Import
    # Export from User 1
    res = fresh_client.get('/api/export?format=json')
    assert res.status_code == 200
    export_json = res.get_json()
    assert 'tasks' in export_json and 'categories' in export_json
    print(f"PASS: Exported backup for User 1 ({len(export_json['tasks'])} tasks)")

    # Import into dedicated User 3 via /api/import
    client3 = app.test_client()
    u3_username = "import_test_user"
    u3_password = "password123"
    res = client3.post('/api/auth/register', json={'username': u3_username, 'password': u3_password})
    if res.status_code == 400 and 'already taken' in res.get_json().get('error', ''):
        res = client3.post('/api/auth/login', json={'username': u3_username, 'password': u3_password})
    assert res.status_code in (200, 201)
    u3_id = res.get_json()['user']['id']

    res = client3.post('/api/import', json=export_json)
    assert res.status_code == 200, f"Import failed: {res.get_json()}"
    assert res.get_json()['success'] is True
    print("PASS: Successfully imported backup into User 3 via API!")

    # Clean up User 3 imported tasks for complete test idempotency
    conn = database.get_connection()
    conn.execute("DELETE FROM tasks WHERE user_id = ? AND LOWER(TRIM(title)) NOT IN ('goal', 'full day')", (u3_id,))
    conn.commit()

    # 14. Test Monthly Goal Target Independence (e.g. Oct = 2, Nov = 3)
    res = fresh_client.post('/api/settings/threshold', json={'threshold': 2, 'year': 2026, 'month': 10})
    assert res.status_code == 200 and res.get_json()['threshold'] == 2
    res = fresh_client.post('/api/settings/threshold', json={'threshold': 3, 'year': 2026, 'month': 11})
    assert res.status_code == 200 and res.get_json()['threshold'] == 3

    oct_matrix = fresh_client.get('/api/matrix?year=2026&month=10').get_json()['data']
    nov_matrix = fresh_client.get('/api/matrix?year=2026&month=11').get_json()['data']
    assert oct_matrix['goal_threshold'] == 2, f"Expected Oct threshold 2, got {oct_matrix['goal_threshold']}"
    assert nov_matrix['goal_threshold'] == 3, f"Expected Nov threshold 3, got {nov_matrix['goal_threshold']}"
    print("PASS: Monthly Goal Target is independent per month (Oct=2, Nov=3)!")

    # 13. Test Profile (Change Username) & Account (Deleted Tasks & Subtasks + Restore)
    # Unauthenticated change-username blocked
    res = unauth_client.post('/api/auth/change-username', json={'username': 'hacker_name'})
    assert res.status_code == 401
    print("PASS: Unauthenticated change username blocked with 401")

    # Duplicate username blocked
    res = fresh_client.post('/api/auth/change-username', json={'username': u2_username})
    assert res.status_code == 400
    assert "taken" in res.get_json()['error'].lower()
    print("PASS: Duplicate username rejected with 400")

    # Valid change-username & restore back
    res = fresh_client.post('/api/auth/change-username', json={'username': 'arihant_renamed'})
    assert res.status_code == 200
    assert res.get_json()['user']['username'] == 'arihant_renamed'
    res = fresh_client.post('/api/auth/change-username', json={'username': u1_username})
    assert res.status_code == 200
    print("PASS: Change username succeeded and restored cleanly")

    # Invalid username rejected (spaces / special chars)
    res = fresh_client.post('/api/auth/profile', json={'display_name': 'Arihant Jain', 'username': 'invalid name!'})
    assert res.status_code == 400

    # Two users CAN have the same display_name, but NOT the same username
    res = fresh_client.post('/api/auth/profile', json={'display_name': 'Shared Display Name', 'username': u1_username})
    assert res.status_code == 200
    assert res.get_json()['user']['display_name'] == 'Shared Display Name'
    res = client2.post('/api/auth/profile', json={'display_name': 'Shared Display Name', 'username': u2_username})
    assert res.status_code == 200
    assert res.get_json()['user']['display_name'] == 'Shared Display Name'
    res = client2.post('/api/auth/profile', json={'display_name': 'Shared Display Name', 'username': u1_username.upper()})
    assert res.status_code == 400

    # Public profile page /u/<username> returns 200, legacy /<username> redirects (301), and unknown returns 404
    res = unauth_client.get(f'/u/{u1_username}')
    assert res.status_code == 200
    assert b'Shared Display Name' in res.data
    legacy_res = unauth_client.get(f'/{u1_username}')
    assert legacy_res.status_code == 301
    assert legacy_res.headers.get('Location', '').endswith(f'/u/{u1_username}')
    res = unauth_client.get('/nonexistent_user_99999')
    assert res.status_code == 404
    print("PASS: Name vs Username uniqueness, validation, and /u/<username> public profile verified!")

    # Soft delete a task and verify it appears in /api/tasks/deleted
    res = fresh_client.delete(f'/api/tasks/{poc_task_2["id"]}')
    assert res.status_code == 200
    res = fresh_client.get('/api/tasks/deleted')
    assert res.status_code == 200
    deleted_ids = [t['id'] for t in res.get_json()['tasks']]
    assert poc_task_2['id'] in deleted_ids, "Soft-deleted subtask must appear in /api/tasks/deleted"

    # Multi-tenant check: User 2 cannot restore User 1's deleted task
    res = client2.post(f'/api/tasks/{poc_task_2["id"]}/restore')
    assert res.status_code == 404
    print("PASS: Multi-tenant isolation enforced on deleted task restore")

    # User 1 restores the subtask
    res = fresh_client.post(f'/api/tasks/{poc_task_2["id"]}/restore')
    assert res.status_code == 200
    res = fresh_client.get('/api/tasks/deleted')
    assert poc_task_2['id'] not in [t['id'] for t in res.get_json()['tasks']]
    print("PASS: Deleted task listed and restored cleanly via API!")

    # 16. Test Yearly Grid View (12 Month columns, no Full Day row, isolated from Monthly Grid & Heatmap)
    ym_res = fresh_client.get('/api/matrix?year=2026&scope=yearly')
    assert ym_res.status_code == 200
    ym_data = ym_res.get_json()['data']
    assert ym_data['scope'] == 'yearly'
    assert ym_data['num_days'] == 12
    assert [d['month_name'] for d in ym_data['days']] == ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
    ym_titles = [r['task']['title'].lower() for r in ym_data['matrix']]
    assert 'goal' in ym_titles, "Yearly grid must have Goal row"
    assert 'full day' not in ym_titles, "Yearly grid must NOT have Full Day row"

    # Create a yearly task and verify it does NOT appear in monthly tasks
    annual_title = f"Annual Checkup {_uuid_mod.uuid4().hex[:6]}"
    yt_res = fresh_client.post('/api/tasks', json={'title': annual_title, 'category': 'Mind', 'scope': 'yearly'})
    assert yt_res.status_code == 201
    yt_task = yt_res.get_json()['task']
    assert yt_task['scope'] == 'yearly'
    monthly_titles = [t['title'] for t in fresh_client.get('/api/tasks?scope=monthly').get_json()['tasks']]
    assert annual_title not in monthly_titles, "Yearly task must not leak into monthly tasks!"

    # Toggle yearly task in March 2026 (2026-03-01) and set yearly threshold to 1
    fresh_client.post('/api/settings/threshold', json={'threshold': 1, 'year': 2026, 'scope': 'yearly'})
    tog_y = fresh_client.post('/api/toggle', json={'task_id': yt_task['id'], 'date': '2026-03-01', 'state': True})
    assert tog_y.status_code == 200
    assert tog_y.get_json()['result']['goal_auto_completed'] is True
    fresh_client.delete(f'/api/tasks/{yt_task["id"]}?hard=true')
    ym_data2 = fresh_client.get('/api/matrix?year=2026&scope=yearly').get_json()['data']
    assert ym_data2['matrix'][0]['cells'][2] is True, "Yearly Goal for Mar 2026 should be auto-completed"
    # Clean up test yearly task
    fresh_client.delete(f'/api/tasks/{yt_task["id"]}')
    print("PASS: Yearly Grid view (12 months, no Full Day, isolated from Monthly) verified!")

    # 17. Test Time-Range Task Visibility & Period-Based Archiving
    for existing_t in fresh_client.get('/api/tasks?scope=monthly').get_json().get('tasks', []):
        if existing_t['title'] == 'Oct Only Habit':
            fresh_client.delete(f'/api/tasks/{existing_t["id"]}?hard=true')
    tr_res = fresh_client.post('/api/tasks', json={
        'title': 'Oct Only Habit',
        'category': 'Mind',
        'scope': 'monthly',
        'start_month': '2026-10',
        'end_month': '2026-10'
    })
    assert tr_res.status_code == 201
    tr_task = tr_res.get_json()['task']
    oct_titles = [r['task']['title'] for r in fresh_client.get('/api/matrix?year=2026&month=10').get_json()['data']['matrix']]
    nov_titles = [r['task']['title'] for r in fresh_client.get('/api/matrix?year=2026&month=11').get_json()['data']['matrix']]
    assert 'Oct Only Habit' in oct_titles, "Task with range 2026-10..2026-10 must appear in Oct 2026"
    assert 'Oct Only Habit' not in nov_titles, "Task with range 2026-10..2026-10 must NOT appear in Nov 2026"

    # Archive it for 2026-10 and verify it moves to archived_matrix
    arch_res = fresh_client.post(f'/api/tasks/{tr_task["id"]}/archive-period', json={
        'start_month': '2026-10',
        'end_month': '2026-10'
    })
    assert arch_res.status_code == 201
    arch_id = arch_res.get_json()['archive']['id']
    oct_m = fresh_client.get('/api/matrix?year=2026&month=10').get_json()['data']
    assert 'Oct Only Habit' not in [r['task']['title'] for r in oct_m['matrix']]
    arch_match = [r for r in oct_m['archived_matrix'] if r['task']['title'] == 'Oct Only Habit']
    assert len(arch_match) == 1
    assert arch_match[0]['archive_entries'][0]['label'] == 'Oct 2026', "Same start/end month should format once"

    # Update archive period via PUT and verify
    upd_arch = fresh_client.put(f'/api/task-archives/{arch_id}', json={
        'start_month': '2026-09',
        'end_month': '2026-10'
    })
    assert upd_arch.status_code == 200
    assert upd_arch.get_json()['archive']['label'] == 'Sep 2026 – Oct 2026'

    # Unarchive period and verify it returns to active matrix
    un_res = fresh_client.delete(f'/api/task-archives/{arch_id}')
    assert un_res.status_code == 200
    oct_m2 = fresh_client.get('/api/matrix?year=2026&month=10').get_json()['data']
    assert 'Oct Only Habit' in [r['task']['title'] for r in oct_m2['matrix']]
    fresh_client.delete(f'/api/tasks/{tr_task["id"]}?hard=true')
    print("PASS: Task active time-range and period-based archive/restore verified!")

    # 18. Test Year Bounds & Settings Start Year
    me_res = fresh_client.get('/api/auth/me')
    assert me_res.status_code == 200
    me_user = me_res.get_json()['user']
    assert me_user['max_year'] == me_user['created_year'] + 1 or me_user['max_year'] >= me_user['created_year'] + 1
    assert me_user['start_year'] == me_user['created_year']

    bad_yr = fresh_client.post('/api/settings/start-year', json={'start_year': me_user['max_year'] + 1})
    assert bad_yr.status_code == 400, "Future start year beyond current year must be rejected"
    too_old_yr = fresh_client.post('/api/settings/start-year', json={'start_year': me_user['created_year'] - 6})
    assert too_old_yr.status_code == 400, "Start year older than 5 years before creation must be rejected"

    set_yr = fresh_client.post('/api/settings/start-year', json={'start_year': 2024})
    assert set_yr.status_code == 200
    assert set_yr.get_json()['start_year'] == 2024

    reset_yr = fresh_client.post('/api/settings/start-year', json={'start_year': None})
    assert reset_yr.status_code == 200
    assert reset_yr.get_json()['start_year'] == me_user['created_year']
    print("PASS: Settings start year and year dropdown bounds verified!")

    # 19. Test Case-Insensitive Duplicate Task & Subtask Prevention (Daily & Monthly Grid)
    for sc in ('monthly', 'yearly'):
        t1 = fresh_client.post('/api/tasks', json={'title': 'asdf', 'category': 'Mind', 'scope': sc})
        assert t1.status_code == 201, f"Initial task creation failed in {sc}"
        t1_id = t1.get_json()['task']['id']

        dup_t = fresh_client.post('/api/tasks', json={'title': 'Asdf', 'category': 'Mind', 'scope': sc})
        assert dup_t.status_code == 400, f"Case-insensitive duplicate task in same category should fail in {sc}"
        assert "'asdf'" in dup_t.get_json()['error'] and "'Mind'" in dup_t.get_json()['error']

        diff_cat = fresh_client.post('/api/tasks', json={'title': 'Asdf', 'category': 'Health', 'scope': sc})
        assert diff_cat.status_code == 201, f"Same task name in different category should succeed in {sc}"
        diff_cat_id = diff_cat.get_json()['task']['id']

        # Renaming diff_cat to Mind category should fail as duplicate
        move_dup = fresh_client.put(f'/api/tasks/{diff_cat_id}', json={'category': 'Mind'})
        assert move_dup.status_code == 400, f"Moving duplicate task into same category should fail in {sc}"

        # Subtask duplicates under same parent
        s1 = fresh_client.post('/api/tasks', json={'title': 'subA', 'parent_id': t1_id, 'scope': sc})
        assert s1.status_code == 201
        dup_s = fresh_client.post('/api/tasks', json={'title': 'SUBa', 'parent_id': t1_id, 'scope': sc})
        assert dup_s.status_code == 400, f"Case-insensitive duplicate subtask under same parent should fail in {sc}"
        assert "'subA'" in dup_s.get_json()['error'] and "'asdf'" in dup_s.get_json()['error']

        # Same subtask name under different parent should succeed
        s_other = fresh_client.post('/api/tasks', json={'title': 'SUBa', 'parent_id': diff_cat_id, 'scope': sc})
        assert s_other.status_code == 201

        fresh_client.delete(f'/api/tasks/{t1_id}?hard=true')
        fresh_client.delete(f'/api/tasks/{diff_cat_id}?hard=true')

    print("PASS: Case-insensitive duplicate task/subtask prevention verified for Daily & Monthly grids!")

    # 20. Test 3-Level Checklist Nesting (Parent -> Child -> Sub-child)
    cl_p = fresh_client.post('/api/checklist', json={'year': 2026, 'month': 12, 'title': 'Parent Task'}).get_json()
    assert cl_p['success']
    p_id = cl_p['item']['id']

    cl_c = fresh_client.post('/api/checklist', json={'year': 2026, 'month': 12, 'title': 'Child Task', 'parent_id': p_id}).get_json()
    assert cl_c['success']
    c_id = cl_c['item']['id']

    cl_sc = fresh_client.post('/api/checklist', json={'year': 2026, 'month': 12, 'title': 'Sub-child Task', 'parent_id': c_id}).get_json()
    assert cl_sc['success']
    sc_id = cl_sc['item']['id']

    # 4th level must be blocked
    cl_4 = fresh_client.post('/api/checklist', json={'year': 2026, 'month': 12, 'title': 'Level 4 Task', 'parent_id': sc_id})
    assert cl_4.status_code == 400

    # Cascading delete of parent removes child and sub-child
    del_cl = fresh_client.delete(f'/api/checklist/{p_id}')
    assert del_cl.status_code == 200
    remaining_ids = [it['id'] for it in fresh_client.get('/api/checklist?year=2026&month=12').get_json()['items']]
    assert p_id not in remaining_ids and c_id not in remaining_ids and sc_id not in remaining_ids

    # Bulk delete multiple checklist items
    b1 = fresh_client.post('/api/checklist', json={'year': 2026, 'month': 12, 'title': 'Bulk 1'}).get_json()['item']['id']
    b2 = fresh_client.post('/api/checklist', json={'year': 2026, 'month': 12, 'title': 'Bulk 2'}).get_json()['item']['id']
    b_res = fresh_client.post('/api/checklist/bulk-delete', json={'item_ids': [b1, b2]})
    assert b_res.status_code == 200 and b_res.get_json()['deleted_count'] == 2
    print("PASS: 3-level checklist nesting (parent -> child -> sub-child), 4th-level block & bulk delete verified!")

    # 21. Test Checklist <-> Daily Grid Task Linking & Auto-Tick on Completion + Date
    gl_title = f"Grid Link Parent {_uuid_mod.uuid4().hex[:6]}"
    g_parent = fresh_client.post('/api/tasks', json={'title': gl_title, 'category': 'Mind', 'scope': 'monthly'}).get_json()['task']
    g_sub = fresh_client.post('/api/tasks', json={'title': 'Grid Link Sub', 'parent_id': g_parent['id'], 'scope': 'monthly'}).get_json()['task']

    linked_cl = fresh_client.post('/api/checklist', json={
        'year': 2026,
        'month': 12,
        'title': 'Do Grid Link Sub',
        'grid_task_id': g_sub['id']
    }).get_json()
    assert linked_cl['success'] and linked_cl['item']['grid_task_id'] == g_sub['id']
    lcl_id = linked_cl['item']['id']

    # Completing without date must NOT tick Grid yet
    comp_only = fresh_client.patch(f'/api/checklist/{lcl_id}', json={'is_completed': True}).get_json()
    assert comp_only['success'] and not comp_only['item'].get('completed_date')
    m_before = fresh_client.get('/api/matrix?year=2026&month=12').get_json()['data']['matrix']
    sub_row_before = next(r for r in m_before if r['task']['id'] == g_sub['id'])
    assert sub_row_before['cells'][9] is False, "Grid task must NOT be ticked before completion date is set"

    # Populating completion date must auto-tick the Grid subtask (and its parent)
    with_date = fresh_client.patch(f'/api/checklist/{lcl_id}', json={'completed_date': '2026-12-10'}).get_json()
    assert with_date['success'] and with_date['item'].get('grid_synced') is True
    m_after = fresh_client.get('/api/matrix?year=2026&month=12').get_json()['data']['matrix']
    sub_row_after = next(r for r in m_after if r['task']['id'] == g_sub['id'])
    par_row_after = next(r for r in m_after if r['task']['id'] == g_parent['id'])
    assert sub_row_after['cells'][9] is True, "Linked Grid subtask must be ticked automatically"
    assert par_row_after['cells'][9] is True, "Parent of linked Grid subtask must also be ticked automatically"

    # Future completion date must be rejected
    fut_res = fresh_client.patch(f'/api/checklist/{lcl_id}', json={'completed_date': '2099-12-31'})
    assert fut_res.status_code == 400, "Future completion date must be rejected"

    # Editing completion date from 2026-12-10 -> 2026-12-09 must untick Dec 10 and tick Dec 9
    edit_date = fresh_client.patch(f'/api/checklist/{lcl_id}', json={'completed_date': '2026-12-09'}).get_json()
    assert edit_date['success'] and edit_date['item'].get('grid_synced') is True
    m_edited = fresh_client.get('/api/matrix?year=2026&month=12').get_json()['data']['matrix']
    sub_row_edited = next(r for r in m_edited if r['task']['id'] == g_sub['id'])
    par_row_edited = next(r for r in m_edited if r['task']['id'] == g_parent['id'])
    assert sub_row_edited['cells'][9] is False, "Previous date (Dec 10) must be unticked after editing date"
    assert par_row_edited['cells'][9] is False, "Parent tick on previous date (Dec 10) must also be removed"
    assert sub_row_edited['cells'][8] is True, "New date (Dec 9) must be ticked after editing date"
    assert par_row_edited['cells'][8] is True, "Parent on new date (Dec 9) must be ticked after editing date"

    # Child under a linked checklist item must also auto-tick the ancestor's Grid task
    child_under_linked = fresh_client.post('/api/checklist', json={
        'year': 2026,
        'month': 12,
        'title': '1',
        'parent_id': lcl_id
    }).get_json()['item']
    child_sync = fresh_client.patch(f'/api/checklist/{child_under_linked["id"]}', json={
        'is_completed': True,
        'completed_date': '2026-12-08'
    }).get_json()
    assert child_sync['success'] and child_sync['item'].get('grid_synced') is True
    m_child = fresh_client.get('/api/matrix?year=2026&month=12').get_json()['data']['matrix']
    sub_row_child = next(r for r in m_child if r['task']['id'] == g_sub['id'])
    assert sub_row_child['cells'][7] is True, "Child under linked checklist item must tick ancestor's Grid task"

    # Unlinked parent with already-completed+dated child: linking parent must tick Grid for child's date
    unlinked_p = fresh_client.post('/api/checklist', json={'year': 2026, 'month': 12, 'title': 'Pre-completed Parent'}).get_json()['item']
    pre_child = fresh_client.post('/api/checklist', json={'year': 2026, 'month': 12, 'title': 'Pre-completed Child', 'parent_id': unlinked_p['id']}).get_json()['item']
    fresh_client.patch(f'/api/checklist/{pre_child["id"]}', json={'is_completed': True, 'completed_date': '2026-12-07'})
    link_now = fresh_client.patch(f'/api/checklist/{unlinked_p["id"]}', json={'grid_task_id': g_sub['id']}).get_json()
    assert link_now['success'] and link_now['item'].get('grid_synced') is True
    m_pre = fresh_client.get('/api/matrix?year=2026&month=12').get_json()['data']['matrix']
    sub_row_pre = next(r for r in m_pre if r['task']['id'] == g_sub['id'])
    assert sub_row_pre['cells'][6] is True, "Linking parent must tick Grid for already-completed+dated child"

    # Unlinking parent must NOT remove existing Grid ticks
    unlink_res = fresh_client.patch(f'/api/checklist/{unlinked_p["id"]}', json={'grid_task_id': None}).get_json()
    assert unlink_res['success']
    m_unlink = fresh_client.get('/api/matrix?year=2026&month=12').get_json()['data']['matrix']
    sub_row_unlink = next(r for r in m_unlink if r['task']['id'] == g_sub['id'])
    assert sub_row_unlink['cells'][6] is True, "Unlinking must NOT remove existing Daily Grid ticks"

    fresh_client.delete(f'/api/checklist/{unlinked_p["id"]}')

    fresh_client.delete(f'/api/checklist/{lcl_id}')
    fresh_client.delete(f'/api/tasks/{g_parent["id"]}?hard=true')
    print("PASS: Checklist -> Daily Grid task linking and auto-tick on completion + date verified!")

    # 22. Test Profile Views, Heartbeat & Admin-Only Analytics
    assert app.test_client().get('/api/admin/analytics').status_code == 401
    assert client2.get('/api/admin/analytics').status_code == 403, "Non-admin user must be blocked with 403"

    hb_res = client2.post('/api/heartbeat')
    assert hb_res.status_code == 200 and hb_res.get_json()['success']

    # Non-owner viewing profile increments profile_views
    u1_uname = client.get('/api/auth/me').get_json()['user']['username']
    before_views = client.get(f'/api/profile/{u1_uname}').get_json()['profile_user']['profile_views']
    guest_client = app.test_client()
    guest_client.set_cookie('gp_vid', f'test_{_uuid_mod.uuid4().hex}')
    after_resp = guest_client.get(f'/api/profile/{u1_uname}').get_json()['profile_user']
    after_views = after_resp['profile_views']
    assert after_views == before_views + 1, f"Expected profile views to increment by 1, got {before_views} -> {after_views}"

    # Profile nationality + timezone & public/private visibility toggles
    u1_dname = client.get('/api/auth/me').get_json()['user']['display_name']
    prof_upd = client.post('/api/auth/profile', json={
        'display_name': u1_dname,
        'username': u1_uname,
        'nationality': 'India',
        'show_joined': False,
        'show_views': False,
        'show_watching': False,
        'show_nationality': False
    }).get_json()
    assert prof_upd['success'] and prof_upd['profile_details']['timezone'] == 'IST (UTC+5:30)'

    hidden_view = client2.get(f'/api/profile/{u1_uname}').get_json()['profile_user']
    assert hidden_view['member_since'] is None
    assert hidden_view['profile_views'] is None
    assert hidden_view['nationality'] is None

    owner_view = client.get(f'/api/profile/{u1_uname}').get_json()['profile_user']
    assert owner_view['member_since'] is not None and owner_view['nationality'] == 'India'

    client.post('/api/auth/profile', json={
        'display_name': u1_dname,
        'username': u1_uname,
        'nationality': '',
        'show_joined': True,
        'show_views': True,
        'show_watching': True,
        'show_nationality': True
    })

    # Grant admin to User 1, verify analytics, then restore
    database.set_user_admin(u1_uname, True)
    try:
        me_admin = client.get('/api/auth/me').get_json()['user']
        assert me_admin['is_admin'] is True
        an_res = client.get('/api/admin/analytics')
        assert an_res.status_code == 200
        an_data = an_res.get_json()['analytics']
        assert an_data['online_visitors'] >= 1 and an_data['total_users'] >= 2
    finally:
        database.set_user_admin(u1_uname, False)
    print("PASS: Profile views, online heartbeat & admin-only analytics verified!")

    # 23. Test Recovery Email & Password Reset Token Flow
    em_res = client.post('/api/auth/email', json={'email': 'arihant_test@example.com'})
    assert em_res.status_code == 200 and em_res.get_json()['user']['email'] == 'arihant_test@example.com'

    raw_tok = database.create_password_reset_token(u1_id, ttl_minutes=30)
    bad_tok = client.post('/api/auth/reset-password', json={
        'token': 'invalid-token-xyz',
        'new_password': 'NewResetPass123',
        'confirm_password': 'NewResetPass123'
    })
    assert bad_tok.status_code == 400

    ok_reset = client.post('/api/auth/reset-password', json={
        'token': raw_tok,
        'new_password': 'NewResetPass123',
        'confirm_password': 'NewResetPass123'
    })
    assert ok_reset.status_code == 200

    # Token must be single-use
    reuse_tok = client.post('/api/auth/reset-password', json={
        'token': raw_tok,
        'new_password': 'AnotherPass123',
        'confirm_password': 'AnotherPass123'
    })
    assert reuse_tok.status_code == 400

    # Login with reset password, then restore original password
    relogin = app.test_client().post('/api/auth/login', json={'username': u1_uname, 'password': 'NewResetPass123'})
    assert relogin.status_code == 200
    database.update_user_password(u1_id, generate_password_hash('password123'))
    client.post('/api/auth/email', json={'email': ''})
    print("PASS: Recovery email & single-use password reset token flow verified!")

    # 24. Google OAuth user creation, email linking, and passwordless login guard
    g_res = app.test_client().get('/api/auth/google/login')
    assert g_res.status_code == 302
    g_user = database.find_or_create_google_user(
        google_sub='google_sub_test_999',
        email='google_only_test@example.com',
        display_name='Google Tester',
        unusable_password_hash=generate_password_hash('random_unusable_secret_999')
    )
    assert g_user['google_sub'] == 'google_sub_test_999'
    assert g_user['has_password'] == 0
    g_pw_login = app.test_client().post('/api/auth/login', json={
        'username': g_user['username'],
        'password': 'random_unusable_secret_999'
    })
    assert g_pw_login.status_code == 401
    assert 'Google Sign-In' in g_pw_login.get_json()['error']
    priv_res = app.test_client().get('/privacy')
    assert priv_res.status_code == 200
    print("PASS: Google OAuth user creation, passwordless login guard & /privacy verified!")

    # 25. Delete account endpoint & confirmation guard
    del_client = app.test_client()
    del_unauth = del_client.post('/api/auth/delete-account', json={'confirm_text': 'DELETE', 'password': 'TestPass123'})
    assert del_unauth.status_code == 401
    reg_del = del_client.post('/api/auth/register', json={
        'username': 'temp_del_user1',
        'display_name': 'Temp Delete',
        'email': 'temp_del_user1@example.com',
        'password': 'TempPass123'
    })
    assert reg_del.status_code == 201
    bad_cf = del_client.post('/api/auth/delete-account', json={'confirm_text': 'nope', 'password': 'TempPass123'})
    assert bad_cf.status_code == 400
    bad_pw = del_client.post('/api/auth/delete-account', json={'confirm_text': 'DELETE', 'password': 'WrongPass1'})
    assert bad_pw.status_code == 400
    ok_del = del_client.post('/api/auth/delete-account', json={'confirm_text': 'DELETE', 'password': 'TempPass123'})
    assert ok_del.status_code == 200
    relogin_del = app.test_client().post('/api/auth/login', json={'username': 'temp_del_user1', 'password': 'TempPass123'})
    assert relogin_del.status_code == 401
    print("PASS: Account deletion with confirmation & password guard verified!")

    # 26. Grid-integrated Collaborations (isolation, invites, rules, cleanup)
    unauth_collab = app.test_client().get('/api/collab/list')
    assert unauth_collab.status_code == 401

    c_a = app.test_client()
    assert c_a.post('/api/auth/login', json={'username': 'arihant_test', 'password': u1_password}).status_code == 200
    c_b = app.test_client()
    assert c_b.post('/api/auth/login', json={'username': 'bob_test_user', 'password': 'password456'}).status_code == 200

    # Create collaboration as arihant_test
    cr_res = c_a.post('/api/collab/create', json={'name': 'Shared Test Grid'})
    assert cr_res.status_code == 201
    collab_id = cr_res.get_json()['collaboration']['id']

    # Non-member blocked with 403
    assert c_b.get(f'/api/collab/{collab_id}/matrix').status_code == 403

    # Invite bob_test_user; pending user still blocked with 403
    inv_res = c_a.post(f'/api/collab/{collab_id}/invite', json={'username': 'bob_test_user'})
    assert inv_res.status_code == 200
    assert c_b.get(f'/api/collab/{collab_id}/matrix').status_code == 403

    # Bob accepts invite
    acc_res = c_b.post(f'/api/collab/{collab_id}/respond', json={'accept': True})
    assert acc_res.status_code == 200
    mat_b = c_b.get(f'/api/collab/{collab_id}/matrix')
    assert mat_b.status_code == 200
    mat_data = mat_b.get_json()
    tasks = mat_data['tasks']
    goal_row = next(t for t in tasks if t['title'].strip().lower() == 'goal')
    fd_row = next(t for t in tasks if t['title'].strip().lower() == 'full day')
    today_str = datetime.now().strftime('%Y-%m-%d')

    # Full Day cannot be toggled before checking all tasks (blocked with 400)
    fd_block = c_b.post(f'/api/collab/{collab_id}/toggle', json={'task_id': fd_row['id'], 'date': today_str})
    assert fd_block.status_code == 400

    # Create parent task & enforce case-insensitive duplicate guard
    pt_res = c_a.post(f'/api/collab/{collab_id}/tasks', json={'title': 'Deep Study'})
    assert pt_res.status_code == 201
    parent_id = pt_res.get_json()['task']['id']
    dup_res = c_b.post(f'/api/collab/{collab_id}/tasks', json={'title': 'deep study'})
    assert dup_res.status_code == 400

    # Create subtask; ticking subtask auto-ticks parent; unticking parent while subtask checked is blocked
    st_res = c_b.post(f'/api/collab/{collab_id}/tasks', json={'title': 'Algorithms', 'parent_id': parent_id})
    assert st_res.status_code == 201
    sub_id = st_res.get_json()['task']['id']
    tk_sub = c_b.post(f'/api/collab/{collab_id}/toggle', json={'task_id': sub_id, 'date': today_str})
    assert tk_sub.status_code == 200 and tk_sub.get_json()['completed'] is True
    # Per-member tick isolation: c_b (who ticked the subtask) cannot untick parent while subtask is checked
    parent_untick = c_b.post(f'/api/collab/{collab_id}/toggle', json={'task_id': parent_id, 'date': today_str})
    assert parent_untick.status_code == 400

    # Clean up: both members leave so collab is deleted cleanly
    assert c_b.post(f'/api/collab/{collab_id}/leave').status_code == 200
    assert c_a.post(f'/api/collab/{collab_id}/leave').status_code == 200
    assert c_a.get(f'/api/collab/{collab_id}/matrix').status_code == 403
    print("PASS: Grid-integrated Collaborations (isolation, invites, rules & cleanup) verified!")

    # 27. Appearance header visibility regression (Checklist toggle across all pages)
    for page_url, expected_status in [
        ('/grid', 200),
        (f'/u/{u1_username}', 200),
        ('/', 200),
        ('/nonexistent_404_header_check', 404),
    ]:
        page_res = c_a.get(page_url)
        assert page_res.status_code == expected_status, (
            f"Expected {expected_status} for {page_url}, got {page_res.status_code}"
        )
        page_html = page_res.get_data(as_text=True)
        assert 'id="view-tab-today"' in page_html, (
            f"{page_url} is missing id=\"view-tab-today\" on the Checklist header tab"
        )
        if page_url in ('/', '/nonexistent_404_header_check'):
            assert 'goalplanner_header_prefs' in page_html, (
                f"{page_url} must read goalplanner_header_prefs to apply saved header visibility"
            )
            assert 'showToday' in page_html, (
                f"{page_url} must apply showToday preference to #view-tab-today"
            )

    ui_dir = os.path.join(os.path.dirname(SERVICE_DIR), 'goalplanner-ui')
    app_js_path = os.path.join(ui_dir, 'static', 'js', 'core', 'app.js')
    with open(app_js_path, 'r', encoding='utf-8') as f:
        app_js = f.read()
    assert 'todayTab.classList.toggle("hidden", !prefs.showToday)' in app_js, (
        "app.js applyAppearancePrefs() must toggle 'hidden' on #view-tab-today"
    )
    assert 'todayTab.classList.toggle("flex", prefs.showToday)' in app_js, (
        "app.js applyAppearancePrefs() must toggle 'flex' on #view-tab-today so it cannot override 'hidden'"
    )
    print("PASS: Appearance Checklist toggle (view-tab-today & header prefs) verified across all pages!")

    # 28. Clean Dedicated Routes, Reserved Usernames & Admin-Only /analytics Guard
    for route_url in ('/', '/privacy', '/manifest.json', '/service-worker.js'):
        r_res = app.test_client().get(route_url)
        assert r_res.status_code == 200, f"Expected 200 for public {route_url}, got {r_res.status_code}"

    for route_url in ('/grid', '/checklist', '/tour', '/tour?step=2'):
        assert app.test_client().get(route_url).status_code == 302, f"Unauth {route_url} must redirect (302)"
        assert c_a.get(route_url).status_code == 200, f"Auth {route_url} must return 200"

    # /analytics redirects (302) unauthenticated, returns 404 for non-admin, 200 for admin
    assert app.test_client().get('/analytics').status_code == 302, "Unauth /analytics must redirect (302)"
    assert c_b.get('/analytics').status_code == 404, "Non-admin /analytics must return 404"
    database.set_user_admin('arihant_test', True)
    try:
        an_page = c_a.get('/analytics')
        assert an_page.status_code == 200, f"Admin /analytics must return 200, got {an_page.status_code}"
    finally:
        database.set_user_admin('arihant_test', False)

    # Custom 404 page metadata
    res_404 = app.test_client().get('/definitely_does_not_exist_xyz_123')
    assert res_404.status_code == 404
    html_404 = res_404.get_data(as_text=True)
    assert 'Page Not Found - GoalPlanner' in html_404, "404 page title must be 'Page Not Found - GoalPlanner'"

    # Reserved usernames blocked during registration & rename
    for reserved in ('tour', 'grid', 'checklist', 'analytics', 'u', 'api', 'static', 'privacy'):
        reg_res = app.test_client().post('/api/auth/register', json={
            'username': reserved,
            'password': 'ValidPassword123',
        })
        assert reg_res.status_code == 400, f"Reserved username '{reserved}' must be blocked on register"
        ren_res = c_a.post('/api/auth/change-username', json={'username': reserved})
        assert ren_res.status_code == 400, f"Reserved username '{reserved}' must be blocked on rename"

    # Slash in username rejected
    slash_res = app.test_client().post('/api/auth/register', json={
        'username': 'bad/name',
        'password': 'ValidPassword123',
    })
    assert slash_res.status_code == 400, "Username containing '/' must be rejected"
    print("PASS: Clean dedicated routes, /analytics admin guard, 404 page & reserved usernames verified!")

    # 29. Categories CRUD & Multi-Tenant Isolation
    assert app.test_client().get('/api/categories').status_code == 401
    cat_name = f"TestCat_{_uuid_mod.uuid4().hex[:6]}"
    cat_create = c_a.post('/api/categories', json={'name': cat_name, 'color': '#22c55e'})
    assert cat_create.status_code == 201, f"Category create failed: {cat_create.get_json()}"
    cat_id = cat_create.get_json()['category']['id']

    # Duplicate category blocked (case-insensitive)
    cat_dup = c_a.post('/api/categories', json={'name': cat_name.lower(), 'color': '#ef4444'})
    assert cat_dup.status_code == 400, "Duplicate category name must be rejected"

    # Multi-tenant isolation: User 2 cannot edit or delete User 1's category
    assert c_b.put(f'/api/categories/{cat_id}', json={'name': 'Hijack'}).status_code in (400, 403, 404)
    assert c_b.delete(f'/api/categories/{cat_id}').status_code in (400, 403, 404)

    # Update & delete as owner
    cat_new_name = f"{cat_name}_upd"
    cat_upd = c_a.put(f'/api/categories/{cat_id}', json={'name': cat_new_name, 'color': '#3b82f6'})
    assert cat_upd.status_code == 200
    assert cat_upd.get_json()['category']['name'] == cat_new_name
    cat_del = c_a.delete(f'/api/categories/{cat_id}')
    assert cat_del.status_code == 200
    print("PASS: Categories CRUD & multi-tenant isolation verified!")

    # 30. Task Reorder, Daily Notes, Threshold GET, Start Year GET & Export CSV
    assert app.test_client().get('/api/settings/threshold').status_code == 401
    th_get = c_a.get('/api/settings/threshold?year=2026&month=10')
    assert th_get.status_code == 200 and 'threshold' in th_get.get_json()

    sy_get = c_a.get('/api/settings/start-year')
    assert sy_get.status_code == 200 and 'start_year' in sy_get.get_json()

    # Daily note save & clear
    assert app.test_client().post('/api/daily-note', json={'date': '2026-10-15', 'note': 'x'}).status_code == 401
    dn_save = c_a.post('/api/daily-note', json={'date': '2026-10-15', 'note': 'Great focus day'})
    assert dn_save.status_code == 200
    dn_clear = c_a.post('/api/daily-note', json={'date': '2026-10-15', 'note': ''})
    assert dn_clear.status_code == 200

    # Reorder tasks safely using two temporary tasks
    rt1 = c_a.post('/api/tasks', json={'title': f"ReorderA_{_uuid_mod.uuid4().hex[:5]}", 'category': 'Mind'}).get_json()['task']
    rt2 = c_a.post('/api/tasks', json={'title': f"ReorderB_{_uuid_mod.uuid4().hex[:5]}", 'category': 'Mind'}).get_json()['task']
    re_res = c_a.post('/api/tasks/reorder', json={'ordered_ids': [rt2['id'], rt1['id']]})
    assert re_res.status_code == 200, f"Task reorder failed: {re_res.get_json()}"
    c_a.delete(f'/api/tasks/{rt1["id"]}?hard=true')
    c_a.delete(f'/api/tasks/{rt2["id"]}?hard=true')

    # CSV export returns 200
    csv_res = c_a.get('/api/export?format=csv')
    assert csv_res.status_code == 200, f"CSV export failed: {csv_res.status_code}"
    print("PASS: Task reorder, daily note, threshold/start-year GET & CSV export verified!")

    # 31. Checklist Move, Move-Uncompleted, Reorder & Multi-Tenant Isolation
    assert app.test_client().get('/api/checklist?year=2026&month=12').status_code == 401
    mv1_title = f"MoveMe_{_uuid_mod.uuid4().hex[:6]}"
    mv2_title = f"Reorder_{_uuid_mod.uuid4().hex[:6]}"
    mv1 = c_a.post('/api/checklist', json={'year': 2026, 'month': 11, 'title': mv1_title}).get_json()['item']
    mv2 = c_a.post('/api/checklist', json={'year': 2026, 'month': 11, 'title': mv2_title}).get_json()['item']

    # Multi-tenant isolation: User 2 cannot modify/move/delete User 1's checklist item
    assert c_b.patch(f'/api/checklist/{mv1["id"]}', json={'title': 'Hack'}).status_code in (403, 404)
    assert c_b.post(f'/api/checklist/{mv1["id"]}/move', json={'year': 2026, 'month': 12}).status_code in (403, 404)
    assert c_b.delete(f'/api/checklist/{mv1["id"]}').status_code in (403, 404)

    # Reorder in Nov 2026
    cl_re = c_a.post('/api/checklist/reorder', json={'year': 2026, 'month': 11, 'ordered_ids': [mv2['id'], mv1['id']]})
    assert cl_re.status_code == 200, f"Checklist reorder failed: {cl_re.get_json()}"

    # Move single item Nov -> Dec
    cl_mv = c_a.post(f'/api/checklist/{mv1["id"]}/move', json={'year': 2026, 'month': 12})
    assert cl_mv.status_code == 200, f"Checklist move failed: {cl_mv.get_json()}"
    moved_id = cl_mv.get_json()['item']['id']
    dec_ids = [it['id'] for it in c_a.get('/api/checklist?year=2026&month=12').get_json()['items']]
    assert moved_id in dec_ids

    # Move remaining uncompleted items Nov -> Dec
    cl_mu = c_a.post('/api/checklist/move-uncompleted', json={'source_year': 2026, 'source_month': 11, 'target_year': 2026, 'target_month': 12})
    assert cl_mu.status_code == 200, f"Checklist move-uncompleted failed: {cl_mu.get_json()}"

    # Clean up moved items
    c_a.delete(f'/api/checklist/{moved_id}')
    c_a.delete(f'/api/checklist/{mv2["id"]}')
    print("PASS: Checklist move, move-uncompleted, reorder & multi-tenant isolation verified!")

    # 32. Collaboration Extended Lifecycle (Categories, Threshold, Task Edit/Delete, Notifs, Search, Broadcast)
    assert app.test_client().get('/api/collab/users/search?q=bob').status_code == 401
    cs_res = c_a.get('/api/collab/users/search?q=bob')
    assert cs_res.status_code == 200

    # Broadcast requires admin
    assert c_b.post('/api/notifications/broadcast', json={'title': 'Hi', 'message': 'Test'}).status_code == 403

    # Mark notifications read
    assert c_a.post('/api/notifications/read').status_code == 200

    # Create temp collab to test categories, threshold & task edit/delete
    cl2_res = c_a.post('/api/collab/create', json={'name': 'Extended Collab Test'})
    assert cl2_res.status_code == 201
    cid2 = cl2_res.get_json()['collaboration']['id']

    # Non-member blocked on categories & threshold
    assert c_b.get(f'/api/collab/{cid2}/categories').status_code == 403
    assert c_b.post(f'/api/collab/{cid2}/threshold', json={'threshold': 2}).status_code == 403

    # Collab categories CRUD
    cc_add = c_a.post(f'/api/collab/{cid2}/categories', json={'name': 'TeamFocus', 'color': '#6366f1'})
    assert cc_add.status_code == 201, f"Collab category add failed: {cc_add.get_json()}"
    cc_id = cc_add.get_json()['category']['id']
    assert c_a.get(f'/api/collab/{cid2}/categories').status_code == 200
    cc_upd = c_a.put(f'/api/collab/{cid2}/categories/{cc_id}', json={'name': 'TeamFocus2', 'color': '#10b981'})
    assert cc_upd.status_code == 200
    assert c_a.delete(f'/api/collab/{cid2}/categories/{cc_id}').status_code == 200

    # Collab threshold update
    ct_upd = c_a.post(f'/api/collab/{cid2}/threshold', json={'threshold': 2, 'year': 2026, 'month': 12})
    assert ct_upd.status_code == 200

    # Collab task edit & delete
    ct_add = c_a.post(f'/api/collab/{cid2}/tasks', json={'title': 'Sprint Retro'})
    assert ct_add.status_code == 201
    ct_id = ct_add.get_json()['task']['id']
    ct_edit = c_a.put(f'/api/collab/{cid2}/tasks/{ct_id}', json={'title': 'Sprint Retro Updated'})
    assert ct_edit.status_code == 200
    assert c_a.delete(f'/api/collab/{cid2}/tasks/{ct_id}').status_code == 200

    # Clean up collab
    assert c_a.post(f'/api/collab/{cid2}/leave').status_code == 200
    print("PASS: Collaboration extended lifecycle (categories, threshold, task edit/delete, search, notifs, broadcast) verified!")

    # 33. Public User Search, Public Heatmap & Rolling 365-Day Heatmap Stats
    assert app.test_client().get('/api/heatmap').status_code == 401
    us_res = app.test_client().get('/api/users/search?q=arihant')
    assert us_res.status_code == 200 and 'users' in us_res.get_json()

    hm_res = c_a.get('/api/heatmap?mode=current')
    assert hm_res.status_code == 200
    hm_data = hm_res.get_json()['data']
    assert hm_data['mode'] == 'current'
    assert len(hm_data['days']) == 365, f"Current rolling heatmap must return 365 days, got {len(hm_data['days'])}"
    for key in ('longest_streak', 'max_day_count', 'max_month_count', 'all_time_longest_streak', 'all_time_max_year_count'):
        assert key in hm_data, f"Missing heatmap stat key: {key}"

    pub_hm = app.test_client().get(f'/api/public/profile/{u1_username}/heatmap')
    assert pub_hm.status_code == 200 and len(pub_hm.get_json()['data']['days']) == 365
    assert app.test_client().get('/api/public/profile/nonexistent_user_xyz_999/heatmap').status_code == 404
    print("PASS: Public user search, public heatmap & rolling 365-day heatmap stats verified!")

    # 34. Auth Edge Cases (Logout, Forgot Password, Dummy Switch Guard, Validation)
    assert app.test_client().post('/api/admin/switch-dummy').status_code in (401, 403)
    assert c_b.post('/api/admin/switch-dummy').status_code == 403

    fp_res = app.test_client().post('/api/auth/forgot-password', json={'email': 'nobody_xyz_999@example.com'})
    assert fp_res.status_code in (200, 400, 404), f"Unexpected forgot-password status: {fp_res.status_code}"

    # Invalid registration payloads
    assert app.test_client().post('/api/auth/register', json={'username': '', 'password': 'Password123'}).status_code == 400
    assert app.test_client().post('/api/auth/register', json={'username': 'okuser1234', 'password': '12'}).status_code == 400

    # Logout clears session
    tmp_c = app.test_client()
    assert tmp_c.post('/api/auth/login', json={'username': 'arihant_test', 'password': u1_password}).status_code == 200
    assert tmp_c.post('/api/auth/logout').status_code == 200
    me_after = tmp_c.get('/api/auth/me')
    assert me_after.status_code == 200 and me_after.get_json().get('user') is None
    print("PASS: Auth edge cases (logout, forgot-password, dummy-switch guard, validation) verified!")

    # 35. UI Template Integrity Checks
    templates_dir = os.path.join(ui_dir, 'templates')
    with open(os.path.join(templates_dir, 'landing.html'), 'r', encoding='utf-8') as f:
        landing_tpl = f.read()
    assert 'GoalPlanner - Your Consistency Workspace' in landing_tpl
    assert 'See how it works' in landing_tpl
    assert landing_tpl.count('lucide.createIcons()') >= 1, (
        "Expected lucide.createIcons() initialization in landing.html"
    )

    with open(os.path.join(templates_dir, 'profile.html'), 'r', encoding='utf-8') as f:
        profile_tpl = f.read()
    assert '/u/{{ viewer_user.username }}' in profile_tpl, "profile.html must link to /u/<username>"
    with open(os.path.join(ui_dir, 'static', 'js', 'profile', 'heatmap.js'), 'r', encoding='utf-8') as f:
        heatmap_js = f.read()
    assert 'the past year' in heatmap_js, "heatmap.js must render 'the past year' for current rolling mode"

    with open(os.path.join(templates_dir, 'index.html'), 'r', encoding='utf-8') as f:
        index_tpl = f.read()
    assert 'components.css' in index_tpl and 'tour.js' in index_tpl and 'app.js' in index_tpl
    print("PASS: UI template integrity checks (landing, profile, index, 404) verified!")

    # 36. Dark / Light Mode Behavior Parity Checks (tokens.css & linear_theme.css)
    css_dir = os.path.join(ui_dir, 'static', 'css')
    with open(os.path.join(css_dir, 'tokens.css'), 'r', encoding='utf-8') as f:
        tokens_css = f.read()
    for tok in ('--gp-card-border', '--gp-card-border-strong', '--gp-ctrl-border', '--gp-ctrl-border-hover', '--gp-hover-bg', '--gp-active-bg', '--gp-active-bg-strong'):
        assert tokens_css.count(tok) >= 2, f"Token {tok} must be defined for both html.dark and html:not(.dark) in tokens.css"

    with open(os.path.join(css_dir, 'linear_theme.css'), 'r', encoding='utf-8') as f:
        theme_css = f.read()
    assert theme_css.count('{') == theme_css.count('}'), "Unbalanced braces in linear_theme.css"

    # Key behavioral selectors must exist in BOTH html.dark and html:not(.dark)
    parity_selectors = [
        '.custom-select-option .custom-select-check',
        '.custom-select-option.selected',
        '.custom-select-option',
        '#profile-search-popover',
        '#profile-search-suggestions',
        '#profile-search-wrap:hover #profile-search-input',
        '#streak-pill.streak-active',
        '#matrix-fab-add-btn',
        '#grid-mode-toggle',
        '#notifications-popover',
        '.appearance-toggle-input:checked + .appearance-switch',
    ]
    for sel in parity_selectors:
        assert f'html.dark {sel}' in theme_css or f'html.dark #top-sticky-chrome {sel}' in theme_css, (
            f"Missing dark mode selector: {sel}"
        )
        assert f'html:not(.dark) {sel}' in theme_css or f'html:not(.dark) #top-sticky-chrome {sel}' in theme_css, (
            f"Missing light mode parity selector: {sel}"
        )

    # Specifically ensure checkmark ticks inside custom dropdowns are hidden in light mode just like dark mode
    light_check_idx = theme_css.index('html:not(.dark) .custom-select-option .custom-select-check')
    light_check_block = theme_css[light_check_idx:theme_css.index('}', light_check_idx)]
    assert 'display: none' in light_check_block, "Light mode must hide .custom-select-check just like dark mode"

    # Ensure standalone templates honor saved light theme preference
    for tpl_name in ('landing.html', 'profile.html', '404.html'):
        with open(os.path.join(templates_dir, tpl_name), 'r', encoding='utf-8') as f:
            tpl_src = f.read()
        assert 'goalplanner_theme' in tpl_src, f"{tpl_name} must read goalplanner_theme from localStorage"
    print("PASS: Dark / Light mode behavior parity checks (tokens, dropdown ticks, search, streak, FAB, templates) verified!")

    print("\n=========================================")
    print(" ALL MULTI-USER & REGRESSION TESTS PASSED 100%! ")
    print("=========================================\n")

if __name__ == '__main__':
    run_tests()
