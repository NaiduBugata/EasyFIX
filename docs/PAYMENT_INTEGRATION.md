# Payment Integration

Cash receipt requires a second confirmation by the customer. The worker can complete after a matching payment exists. Invoice, earnings and commission entries share a transaction. New records include integer paise and legacy rupee fields. GET /api/invoice/{key} authorizes participants or admin and generates a PDF from stored values. Refund requests support an admin decision. Approval remains transfer pending. Settlement references record manual bookkeeping only.

The sandbox interface in server/app/services/payments.py has no approved provider adapter. Order and webhook endpoints return 503 without it. Signature handling, provider idempotency, reconciliation, UI checkout, real refunds and payouts require further work and approval. No live charges.
