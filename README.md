# EasyFIX

React and FastAPI application with MongoDB, Redis and Celery. Online payments, SMS and payouts are not enabled.

## Daily start

Use two terminals. Press Ctrl+C in each to stop.

```powershell
cd server
python run.py
```

```powershell
cd client
npm run dev
```

Open http://127.0.0.1:5273. The ports are set in `.env` in this folder (`.env.example` shows the format).

## Existing Windows installation

Run from the repository root using PowerShell or the matching CMD wrapper.

```powershell
.\start.ps1
.\status.ps1
.\test.ps1
.\stop.ps1
```

Open http://127.0.0.1:5273 and http://127.0.0.1:8100/docs. Use separate browser profiles for each role. The database is the existing easyfix replica set on 27018. Avoid starting Compose Mongo on the same port. Only use the Compose Redis service. Never point tests at easyfix_dev.

See [local setup](docs/LOCAL_SETUP_GUIDE.md) and [optional integrations](docs/EXTERNAL_CONFIGURATION_REQUIREMENTS.md).

## Username login

Use [Admin](http://127.0.0.1:5273/admin), [Agent](http://127.0.0.1:5273/agent), [Worker](http://127.0.0.1:5273/worker) or [Customer](http://127.0.0.1:5273/customer). The administrator username is admin. See [account migration and recovery](docs/AUTHENTICATION_AND_AUTHORIZATION.md). Use the .cmd wrappers where PowerShell script execution is disabled.

## Production

Nothing here depends on a particular hosting company. The application is four processes from two Linux images, and MongoDB (a replica set or Atlas) and Redis are hosted separately.

|Process|Image|Command|
|---|---|---|
|Website|`deploy/client.Dockerfile`|nginx with the built pages; passes `/api` to the backend|
|Backend|`deploy/server.Dockerfile`|the image's own command, health check `/api/health`, readiness `/api/ready`|
|Background worker|`deploy/server.Dockerfile`|`celery -A app.tasks.jobs:app worker -P solo -l warning`|
|Scheduler, exactly one|`deploy/server.Dockerfile`|`celery -A app.tasks.jobs:app beat -s /tmp/easyfix-schedule --pidfile= -l warning`|

1. Copy `.env.production.example` to `.env.production` and fill it in. The backend refuses to start with missing or weak settings.
2. Move the existing records, which include the state, district and place directory. Keep a backup first.

   ```
   mongodump --uri "CURRENT_URI" --db easyfix_dev --archive=easyfix.archive
   mongorestore --uri "HOSTED_URI" --archive=easyfix.archive --nsFrom "easyfix_dev.*" --nsTo "easyfix.*"
   ```

   For an empty start, run `python scripts/create_super_admin.py` in the backend image after step 4 and fill the place directory with `server/scripts/import_locations.py`.
3. Copy the uploaded files. Their folders carry the database name: `.local/media/easyfix_dev` becomes `media/easyfix` and `.local/private/easyfix_dev` becomes `private/easyfix` on the volume at `EASYFIX_STORAGE_DIR`. They must belong to user 10001. The backend and the worker share this volume.
4. Start: `docker compose --env-file .env.production -f docker-compose.production.yml up -d --build`. The `prepare` step adds missing collections and indexes and never removes anything.
5. Put HTTPS in front of the website's port. Sign-in, notifications, camera and location need it.

Run one backend process: the free address search allows one request a second for the whole application.

### Vercel

`client` and `server` are two Vercel projects of this repository; each has its own `vercel.json`. The website passes `/api` to the server, so the sign-in cookies stay on one address. Only `main` is deployed.

The server project needs the settings of `.env.production.example` for Production only, with `EASYFIX_ENV=production`, `EASYFIX_SCHEMA_READY=1` and `EASYFIX_FILES=mongodb`. The client project needs `VITE_MAX_REQUEST_BYTES=4400000`. After a change of collections or indexes, run `python -m app.database.store` with the production settings once.

Vercel does not run Celery. Until those services exist, `EASYFIX_BACKGROUND=requests` (server) and `VITE_LIVE_UPDATES=polling` (client) run EasyFIX in a testing mode: signed-in requests do due work and pages ask for news. Reminders, expiry and dispatch rounds then wait until somebody uses EasyFIX. Remove both settings and set `REDIS_URL` to leave it. The worker, the single scheduler and Redis run on another host from `deploy/server.Dockerfile`, with the same settings.
