# Optional integrations

No provider credential is needed for local cash bookings. Keep secrets in server/.env and only browser-safe values in client/.env.local. Restart affected processes after changes.

|Service and purpose|Variables and location|Current behaviour and remaining work|Charges|
|---|---|---|---|
|SMS recovery and phone verification|Backend SMS_PROVIDER. Proposed SMS_API_KEY and SMS_SENDER_ID depend on vendor|Test-only adapter on isolated DB. Use support resets locally. Implement vendor authentication, templates, delivery and failure tests.|Usually per message|
|Payment orders and refunds|Backend PAYMENT_PROVIDER. Proposed PAYMENT_KEY_ID, PAYMENT_KEY_SECRET and PAYMENT_WEBHOOK_SECRET|Gateway protocol exists. Disabled endpoints return unavailable. Use cash and manual records. Implement signed callbacks, reconciliation and refund adapter in sandbox.|Provider fees possible|
|Google Maps and routes|Frontend VITE_GOOGLE_MAPS_API_KEY and VITE_GOOGLE_MAP_ID|Optional loader and route rendering. Restrict browser key by origin and enable required APIs. Verify quotas and fallback. Manual location remains available.|Billing may apply|
|Alternative tiles|Frontend VITE_TILE_URL and VITE_TILE_ATTRIBUTION|Optional map tile template. Check usage terms and attribution before enabling.|Provider dependent|
|Web Push|Backend VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT|Subscription and delivery code exists. Configure keys and HTTPS, test browser permissions, expiry and delivery. In-app notifications remain available. Closed-browser alerts and location tracking are not guaranteed.|Hosting or relay charges possible|

SMS and payment credential names marked proposed are reserved suggestions. Adding them alone cannot activate a provider. No external transfer or paid service was enabled.
