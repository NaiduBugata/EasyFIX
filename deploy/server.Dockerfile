# The API, the Celery worker and Celery Beat all run from this image. Build it from the project folder:
#   docker build -f deploy/server.Dockerfile -t easyfix-backend .
FROM python:3.11-slim
ENV PYTHONUNBUFFERED=1 PYTHONUTF8=1 PYTHONDONTWRITEBYTECODE=1 EASYFIX_ENV=production EASYFIX_STORAGE_DIR=/data
WORKDIR /srv/easyfix/server
COPY server/requirements.txt server/constraints.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY server/database ./database
COPY server/app ./app
COPY server/scripts/create_super_admin.py ./scripts/
RUN useradd --uid 10001 --no-create-home easyfix && install -d -o easyfix /data
USER easyfix
VOLUME /data
EXPOSE 8000
# exec keeps the server as the first process, so it receives the stop signal and ends open connections properly.
# One process on purpose: the free address search allows one request a second for the whole application.
CMD ["sh", "-c", "exec uvicorn app.main:app --host ${HOST:-0.0.0.0} --port ${PORT:-8000} --proxy-headers --no-access-log --no-server-header --timeout-graceful-shutdown 20"]
