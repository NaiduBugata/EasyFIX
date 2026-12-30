"""Service areas for isolated test databases that have no location directory."""
import os
import secrets
from pymongo import MongoClient


def add_area(name, city):
    assert os.environ['MONGODB_DATABASE'].startswith('easyfix_test')
    with MongoClient(os.environ['MONGODB_URI']) as client:
        db = client[os.environ['MONGODB_DATABASE']]
        db.cities.update_one({'_id': city}, {'$setOnInsert': {'name': city}}, upsert=True)
        db.localities.update_one({'_id': name}, {'$set': {'city': city}, '$setOnInsert': {'lid': secrets.token_hex(12)}}, upsert=True)


def lead(db, admin='admin'):
    """The first test account runs the whole platform, as the Super Admin does: it manages services, places and Agents."""
    db.users.update_one({'_id': admin, 'role': 'admin'}, {'$set': {'role': 'super_admin'}})


def choose_area(page, name):
    """Pick a locality in the registration form."""
    page.get_by_label('Search locality').fill(name)
    page.locator('.ef-loc-results li button', has_text=name).first.click()
    page.get_by_role('button', name='Change locality').wait_for()


ITEMS = {'Plumbing': 'tap-repair', 'Carpentry': 'door-repair', 'Electrical': 'fan-repair'}


def shape(path, data):
    """Send a test account or booking to the address and with the fields that the portals use."""
    if isinstance(data, list):
        return path, data
    data = dict(data or {})
    if path == 'register':
        role = data.pop('role')
        path = {'agent': 'admin/agents', 'worker': 'worker/register', 'customer': 'customer/register'}[role]
    elif path == 'login' and 'portal' not in data:
        with MongoClient(os.environ['MONGODB_URI']) as client:
            db = client[os.environ['MONGODB_DATABASE']]
            user = db.users.find_one({'username': data['username'].strip().lower()})
            if user and user['_id'] == 'admin':
                lead(db)
                user['role'] = 'super_admin'
        data['portal'] = user['role'].replace('_', '-') if user else 'customer'
    elif path == 'book' and 'serviceId' not in data:
        data['serviceId'] = ITEMS[data['service']]
    return path, data


def nav_links(page):
    """Every sidebar address, including those inside closed menus."""
    page.locator('nav a').first.wait_for(state='attached')
    links = page.locator('nav a').evaluate_all('(l) => l.map((x) => x.href)')
    for parent in page.locator('nav .ef-nav-parent').all():
        if parent.get_attribute('aria-expanded') != 'true':
            parent.evaluate('(x) => x.click()')
        page.wait_for_timeout(120)
        links += page.locator('nav a').evaluate_all('(l) => l.map((x) => x.href)')
    return list(dict.fromkeys(links))


def open_booking(page, service, area=None):
    """From the services to the booking form of one service, as a signed-in Customer."""
    page.locator('.site-tile', has=page.get_by_role('heading', name=service, exact=True)).first.click()
    if page.get_by_role('button', name='Select your location').count() and area:
        page.locator('.site-choice-place').click()
        page.get_by_role('dialog').get_by_role('button', name=area).first.click()
    page.get_by_role('button', name='Book Service', exact=True).click()
    page.wait_for_url('**/book')


def mark_service(page, pin=(16.3067, 80.4365)):
    """The exact service position from the device, then confirmed."""
    page.context.grant_permissions(['geolocation'])
    page.context.set_geolocation({'latitude': pin[0], 'longitude': pin[1]})
    page.locator('.ef-place').get_by_role('button', name='Use current location', exact=True).click()
    page.get_by_label('Confirm service location').click()
    page.locator('[aria-label="Confirm service location"]:checked').wait_for()


def forward(page):
    page.get_by_role('button', name='Continue', exact=True).click()


def selfie(page):
    page.get_by_role('button', name='Capture Live Selfie', exact=True).click()
    page.get_by_role('button', name='Capture', exact=True).click()
    page.get_by_role('button', name='Confirm', exact=True).click()
    page.get_by_text('Live selfie captured and confirmed.').wait_for()


def confirm_place(page, address, pin=(17.45, 78.39)):
    page.locator('[name=address]').fill(address)
    page.context.grant_permissions(['geolocation', 'camera'])
    page.context.set_geolocation({'latitude': pin[0], 'longitude': pin[1]})
    page.get_by_role('button', name='Use current location', exact=True).click()
    page.get_by_label('Confirm home location').check()


def register_worker(page, area, file, name, username, phone, password, address='1 Test Street', experience='3 years', service='Plumbing', pin=(17.45, 78.39), documents=None):
    """The five registration steps, up to the application being accepted."""
    for key, value in dict(name=name, username=username, phone=phone, password=password, confirmPassword=password).items():
        page.locator(f'[name={key}]').fill(value)
    forward(page)
    page.locator('[name=service]').select_option(service)
    page.locator('[name=experience]').fill(experience)
    forward(page)
    choose_area(page, area)
    confirm_place(page, address, pin)
    forward(page)
    if documents:
        documents()
    else:
        for label in ('PAN Card Upload', 'Aadhaar Front Upload', 'Address Proof Upload'):
            page.locator(f'input[aria-label="{label}"]').set_input_files(file)
        selfie(page)
    forward(page)
    page.get_by_label('Accept identity verification consent').check()
    page.get_by_label('Confirm details are correct').check()
    page.get_by_role('button', name='Submit application', exact=True).click()
    page.get_by_text('Account created', exact=False).wait_for()
