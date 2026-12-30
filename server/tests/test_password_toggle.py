"""Isolated Chromium E2E tests for PasswordInput Show/Hide toggle across all EasyFIX forms."""
import base64
import io
import os
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request

from PIL import Image
from pymongo import MongoClient
from playwright.sync_api import sync_playwright
from service_areas import register_worker


def make_png_file():
    buf = io.BytesIO()
    Image.new('RGB', (32, 32), 'purple').save(buf, 'PNG')
    f = tempfile.NamedTemporaryFile(suffix='.png', delete=False)
    f.write(buf.getvalue())
    f.close()
    return f.name


def test_password_toggles_e2e():
    subprocess.run([sys.executable, __file__], check=True)


def check_toggle(page, input_loc, toggle_loc, sample_text, keyboard=False):
    assert input_loc.get_attribute('type') == 'password'
    assert toggle_loc.get_attribute('aria-pressed') == 'false'
    input_loc.fill(sample_text)
    if keyboard:
        toggle_loc.focus()
        page.keyboard.press('Space')
    else:
        toggle_loc.click()
    assert input_loc.get_attribute('type') == 'text'
    assert input_loc.input_value() == sample_text
    assert toggle_loc.get_attribute('aria-pressed') == 'true'
    assert toggle_loc.get_attribute('aria-label') == 'Hide password'
    if keyboard:
        page.keyboard.press('Enter')
    else:
        toggle_loc.click()
    assert input_loc.get_attribute('type') == 'password'
    assert input_loc.input_value() == sample_text
    assert toggle_loc.get_attribute('aria-label') == 'Show password'


def main():
    sys.path.insert(0, os.getcwd())
    img_path = make_png_file()
    with tempfile.TemporaryDirectory() as db_dir, tempfile.TemporaryDirectory() as storage_dir:
        proc = subprocess.Popen([
            'mongod', '--dbpath', db_dir, '--port', '27191', '--replSet', 'pwtest',
            '--bind_ip', '127.0.0.1', '--logpath', os.path.join(db_dir, 'mongo.log')
        ])
        uv_proc = None
        vite_proc = None
        try:
            mongo = MongoClient('mongodb://127.0.0.1:27191/?directConnection=true', serverSelectionTimeoutMS=10000)
            assert mongo.admin.command('serverStatus')['pid'] == proc.pid
            mongo.admin.command('replSetInitiate', {'_id': 'pwtest', 'members': [{'_id': 0, 'host': '127.0.0.1:27191'}]})
            for _ in range(80):
                if mongo.admin.command('hello')['isWritablePrimary']:
                    break
                time.sleep(0.2)

            os.environ.update(
                MONGODB_URI='mongodb://127.0.0.1:27191/?replicaSet=pwtest',
                MONGODB_DATABASE='easyfix_test_pw',
                JWT_SECRET=secrets.token_hex(32),
                ADMIN_PASSWORD='AdminPwTest!1234',
                ADMIN_PHONE='9000000000',
                REDIS_URL='redis://127.0.0.1:27190',
                EASYFIX_MANUAL_TICK='1',
                EASYFIX_TEST_STORAGE=storage_dir,
            )
            os.environ.pop('EASYFIX_SCHEMA_READY', None)
            for port in (8035, 5187):
                with socket.socket() as s:
                    s.bind(('127.0.0.1', port))

            subprocess.run([sys.executable, '-m', 'app.database.store'], check=True)
            uv_proc = subprocess.Popen([sys.executable, '-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8035', '--log-level', 'warning'])
            os.environ['EASYFIX_API'] = 'http://127.0.0.1:8035'
            vite_proc = subprocess.Popen(['node', 'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5187', '--strictPort', '--bypass-lock'], cwd='../client')

            for port in (8035, 5187):
                for _ in range(40):
                    assert uv_proc.poll() is None and vite_proc.poll() is None
                    try:
                        with urllib.request.urlopen(f'http://127.0.0.1:{port}/api/catalog', timeout=2) as r:
                            if r.status == 200:
                                break
                    except OSError:
                        time.sleep(0.25)
                else:
                    raise RuntimeError(f'Port {port} not ready')

            with sync_playwright() as pw:
                browser = pw.chromium.launch(args=[
                    '--use-fake-device-for-media-stream',
                    '--use-fake-ui-for-media-stream',
                ])
                errors = []
                url = 'http://127.0.0.1:5187'

                # 1. Check Forgot Password form & all 4 portal login pages (click + keyboard + mobile 360px)
                for idx, role in enumerate(['admin', 'agent', 'worker', 'customer']):
                    p = browser.new_page(viewport={'width': 360 if idx == 0 else 1280, 'height': 800})
                    p.set_default_timeout(12000)
                    p.on('pageerror', lambda e: errors.append(str(e)))
                    p.goto(f'{url}/{role}')
                    pw_input = p.locator('input[name="password"]').first
                    toggle_btn = pw_input.locator('..').locator('button')
                    check_toggle(p, pw_input, toggle_btn, f'TestSecret@{role}', keyboard=(idx % 2 == 1))
                    # Forgot password collapsible toggle check (rendered when SMS recovery UI is shown)
                    if p.locator('summary', has_text='Forgot password?').count():
                        p.get_by_text('Forgot password?', exact=True).click()
                        forgot_pw = p.locator('details input[name="password"]')
                        forgot_btn = forgot_pw.locator('..').locator('button')
                        check_toggle(p, forgot_pw, forgot_btn, 'RecoveredPass123!')
                    assert not p.evaluate('document.documentElement.scrollWidth>innerWidth')
                    p.close()

                # 2. Admin logs in -> checks Add Agent temporary password toggle & creates Agent -> checks Reset Password toggles
                ap = browser.new_page()
                ap.set_default_timeout(12000)
                ap.on('pageerror', lambda e: errors.append(str(e)))
                ap.goto(f'{url}/admin')
                ap.locator('input[name="username"]').fill('admin')
                ap.locator('input[name="password"]').fill(os.environ['ADMIN_PASSWORD'])
                ap.get_by_role('button', name='Sign in', exact=True).click()
                ap.locator('nav').wait_for()
                ap.goto(f'{url}/admin/Agents')
                ap.get_by_role('button', name='Add Agent', exact=True).click()
                agent_temp_pw = ap.locator('form input[name="password"]')
                agent_temp_btn = agent_temp_pw.locator('..').locator('button')
                check_toggle(ap, agent_temp_pw, agent_temp_btn, 'TempAgentPass!12')
                ap.locator('input[name="name"]').fill('Toggle Agent')
                ap.locator('input[name="username"]').fill('toggle_agent')
                ap.locator('input[name="phone"]').fill('9811111111')
                ap.get_by_role('dialog').get_by_label('Madhapur').check()
                ap.get_by_role('button', name='Create agent', exact=True).click()
                ap.get_by_text('Agent created.', exact=False).wait_for()

                # 3. Worker self-registration: independent toggles on Password and Confirm Password
                wp = browser.new_page(permissions=['camera'])
                wp.set_default_timeout(12000)
                wp.on('pageerror', lambda e: errors.append(str(e)))
                wp.goto(f'{url}/worker')
                wp.get_by_role('button', name='Register as a Worker', exact=True).click()
                w_pw = wp.locator('input[name="password"]')
                w_cpw = wp.locator('input[name="confirmPassword"]')
                w_cpw.wait_for()
                w_toggles = wp.locator('form').get_by_role('button', name='Show password', exact=True)
                assert w_toggles.count() == 2
                w_pw.fill('WorkerToggle!123')
                w_cpw.fill('WorkerToggle!123')
                # Reveal Password only -> Confirm Password MUST remain type="password"
                w_toggles.nth(0).click()
                assert w_pw.get_attribute('type') == 'text'
                assert w_cpw.get_attribute('type') == 'password'
                # Reveal Confirm Password too -> both text, Hide Password leaves Confirm visible
                wp.get_by_role('button', name='Show password', exact=True).click()
                assert w_cpw.get_attribute('type') == 'text'
                wp.get_by_role('button', name='Hide password', exact=True).first.click()
                assert w_pw.get_attribute('type') == 'password'
                assert w_cpw.get_attribute('type') == 'text'
                wp.get_by_role('button', name='Hide password', exact=True).first.click()

                # Complete worker registration cleanly while hidden
                register_worker(wp, 'Madhapur', img_path, 'Toggle Worker', 'toggle_worker', '9822222222', 'WorkerToggle!123')

                # Log in as newly registered worker and test Profile Change Password toggles
                wp.locator('[name="username"]').fill('toggle_worker')
                wp.locator('[name="password"]').fill('WorkerToggle!123')
                wp.get_by_role('button', name='Sign in', exact=True).click()
                wp.locator('nav').wait_for()
                wp.goto(f'{url}/worker/Profile')
                wp.get_by_role('button', name='Change password', exact=True).click()
                cur_pw = wp.locator('input[name="current"]')
                new_pw = wp.locator('input[name="password"]')
                cur_btn = wp.locator('button[aria-label="Show password"]').nth(0)
                new_btn = wp.locator('button[aria-label="Show password"]').nth(1)
                cur_pw.fill('WorkerToggle!123')
                new_pw.fill('WorkerUpdated!456')
                cur_btn.click()
                assert cur_pw.get_attribute('type') == 'text' and new_pw.get_attribute('type') == 'password'
                wp.get_by_role('button', name='Hide password', exact=True).click()
                new_btn = wp.locator('button[aria-label="Show password"]').nth(1)
                new_btn.click()
                assert new_pw.get_attribute('type') == 'text'
                wp.get_by_role('button', name='Change password', exact=True).click()
                wp.locator('nav').wait_for()
                wp.get_by_role('button', name='Sign out', exact=True).click()
                wp.locator('[name="username"]').wait_for()
                wp.locator('[name="username"]').fill('toggle_worker')
                wp.locator('[name="password"]').fill('WorkerUpdated!456')
                wp.get_by_role('button', name='Sign in', exact=True).click()
                wp.locator('nav').wait_for()

                # 4. Temporary password forced change + Admin Reset Password form toggles
                gp = browser.new_page()
                gp.set_default_timeout(12000)
                gp.on('pageerror', lambda e: errors.append(str(e)))
                gp.goto(f'{url}/agent')
                gp.locator('[name="username"]').fill('toggle_agent')
                gp.locator('[name="password"]').fill('TempAgentPass!12')
                gp.get_by_role('button', name='Sign in', exact=True).click()
                gp.get_by_text('Change your temporary password', exact=False).wait_for()
                assert gp.locator('button[aria-label="Show password"]').count() == 2
                gp.locator('input[name="current"]').fill('TempAgentPass!12')
                gp.locator('input[name="password"]').fill('PermAgentPass!99')
                gp.get_by_role('button', name='Change password', exact=True).click()
                gp.locator('nav').wait_for()
                gp.get_by_role('button', name='Sign out', exact=True).click()
                gp.locator('[name="username"]').wait_for()
                gp.locator('[name="username"]').fill('toggle_agent')
                gp.locator('[name="password"]').fill('PermAgentPass!99')
                gp.get_by_role('button', name='Sign in', exact=True).click()
                gp.locator('nav').wait_for()

                # Admin reset user password toggle inside Agents details
                ap.goto(f'{url}/admin/Agents')
                ap.locator('.ef-card.ef-row-click').first.click()
                # The reset form now opens from the Account security section in its own dialog
                ap.get_by_role('dialog').locator('.ef-security-row').get_by_role('button', name='Reset password').click()
                reset = ap.get_by_role('dialog').locator('.ef-password-reset')
                reset.locator('input[name="current"]').wait_for()
                assert reset.locator('button[aria-label="Show password"]').count() == 2
                reset.locator('input[name="current"]').fill(os.environ['ADMIN_PASSWORD'])
                reset.locator('input[name="password"]').fill('AdminResetTemp!99')
                reset.get_by_role('button', name='Reset password', exact=True).click()
                ap.get_by_text('Temporary password saved', exact=False).wait_for()

                assert not errors, errors
                browser.close()
                print('ALL PASSWORD VISIBILITY TOGGLE E2E CHECKS PASSED')
        finally:
            if os.path.exists(img_path):
                os.unlink(img_path)
            if uv_proc:
                uv_proc.terminate()
                uv_proc.wait()
            if vite_proc:
                vite_proc.terminate()
                vite_proc.wait()
            proc.terminate()
            proc.wait()


if __name__ == '__main__':
    main()
