# Local database

Read-only inventory of easyfix_dev on 27018, replica set easyfix, 18 December 2026. Collection existence alone does not establish usage. The baseline collection list is database/migrations/001.txt. See app/database/store.py for validators and the additive identity upgrade. User IDs link accounts to workers. A booking ID keys its invoice, payment, commission, earnings and settlement. Active assignment uniqueness applies separately to worker and job. Location points use longitude first. Times are Unix seconds unless a BSON TTL date is required.

New identity images use random file IDs under .local/private/<database> with SHA-256, size, format and upload time in verification_documents. Legacy inline images are readable. Back up the private directory alongside MongoDB. This workspace is under OneDrive. Use synthetic documents only.

|Collection|Observed indexes|
|---|---|
|agent_assignments|_id 1|
|agents|_id 1|
|audit_logs|_id 1|
|cities|_id 1|
|commissions|_id 1|
|customers|_id 1|
|dispatch_offers|_id 1 / worker 1, until 1|
|disputes|_id 1 / job 1, status 1|
|invoices|_id 1|
|limits|_id 1 / expires 1 TTL|
|localities|_id 1|
|merit_score_history|_id 1|
|merit_scores|_id 1|
|notifications|_id 1 / user 1, at -1|
|payments|_id 1|
|problem_types|_id 1|
|professions|_id 1|
|quotations|_id 1|
|refunds|_id 1|
|reviews|_id 1|
|roles|_id 1|
|saved_addresses|_id 1|
|service_assignments|_id 1 / worker 1 unique active only / job 1 unique active only|
|service_categories|_id 1|
|service_requests|_id 1 / location 2dsphere / status 1, due 1|
|service_status_history|_id 1 / job 1, at 1|
|service_subcategories|_id 1|
|sessions|_id 1 / hash 1 unique sparse / user 1|
|settlements|_id 1|
|skill_approval_requests|_id 1|
|system_settings|_id 1|
|users|_id 1 / phone 1 unique / username 1 unique sparse|
|verification_documents|_id 1 / owner 1, kind 1, uploaded -1|
|verification_requests|_id 1|
|worker_availability|_id 1|
|worker_earnings|_id 1|
|worker_locations|_id 1 / location 2dsphere|
|worker_professions|_id 1|
|workers|_id 1 / location 2dsphere / agent 1, application 1|
