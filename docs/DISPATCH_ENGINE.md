# Dispatch update

Administrators can target an eligible worker with a direct offer from an unassigned or searching booking. The worker still acknowledges it. The existing assignment transaction and partial unique indexes arbitrate acceptance. Expiry returns to the staged search. Beat requests dispatch every second and maintenance every 30 seconds. Maintenance checks stale availability, expired sessions, upcoming bookings and late arrivals. Reminder flags are stored in the same transaction as notifications.

## Historical snapshot through 17 December 2026

# Dispatch Engine

MongoDB filters verified, enabled, active, fresh workers in the service area and skill using geospatial proximity. Availability windows constrain online workers when set. Existing verified accounts without the new activation field retain access. Two early rounds rank by distance, merit and recent work. Each invites at most the cohort setting (default three, minimum two). Round three broadcasts to all eligible workers. Later rounds offer one worker at a time. An offer does not reserve the worker. Acceptance uses conditional transaction writes and unique active worker and job indexes. Stage and due guards protect repeated ticks. No fairness guarantee or exclusive pre-acceptance reservation has been established.

Scheduling stores UTC seconds. Form input is interpreted in IST. A provisional one-hour spacing rule applies to the same customer's scheduled requests. This is a local policy assumption pending confirmation. Dispatch occurs at due time. Advance worker reservations are outstanding.
