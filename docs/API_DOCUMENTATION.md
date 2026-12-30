# Local API

Generated from the running FastAPI OpenAPI document. See http://127.0.0.1:8100/docs for schemas. Browser clients use the Vite /api proxy and same-origin cookies. 401 indicates missing or expired credentials, 403 access denial, 409 a conflict or invalid transition, 422 validation failure and 429 throttling. External actions can return 503.

The authenticated WebSocket at /api/live sends sync hints. Fetch /api/state on connection and updates. The administrator reports endpoint accepts optional start and end dates in YYYY-MM-DD, inclusive IST. Booking exports accept area and service. Cancellations filter by booking creation date. Historical customers without a creation time are omitted from date-bounded exports.

|Method|Path|Operation|
|---|---|---|
|GET|/api/reports/{kind}|Report|
|GET|/api/push|Config|
|POST|/api/push|Save|
|POST|/api/push/remove|Remove|
|POST|/api/mobile/request|Request|
|POST|/api/mobile/confirm|Confirm|
|POST|/api/manage/{kind}|Manage|
|POST|/api/coverage|Coverage|
|POST|/api/areas|Preferences|
|POST|/api/addresses|Address|
|POST|/api/skills|Skill|
|POST|/api/action/{key}|Action|
|POST|/api/login|Login|
|POST|/api/reset/{target}|Password Change|
|POST|/api/password|Password Change|
|POST|/api/logout|Refresh|
|POST|/api/refresh|Refresh|
|GET|/api/health|Health|
|GET|/api/ready|Ready|
|GET|/api/catalog|Catalog|
|POST|/api/files/{kind}/{key}|Upload|
|GET|/api/files/{kind}/{key}|Versions|
|GET|/api/attachment/{item}|Attachment|
|POST|/api/resubmit|Resubmit|
|POST|/api/register|Register|
|POST|/api/activate|Activate|
|GET|/api/document/{key}|Document|
|POST|/api/verify/{key}|Verify|
|POST|/api/settings|Settings|
|POST|/api/windows|Availability|
|POST|/api/worker/activate|Activate Worker|
|POST|/api/location|Locate|
|POST|/api/book|Book|
|POST|/api/job/{key}|Job|
|GET|/api/state|State|
|GET|/api/invoice/{key}|Invoice|
|POST|/api/order/{key}|Order|
|POST|/api/payment/webhook|Callback|
