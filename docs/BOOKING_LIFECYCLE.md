# Booking lifecycle

A customer submits an immediate or scheduled request. The server snapshots charges and dispatch settings. A scheduled job waits for its due time. Searching can end in acknowledgement required, assigned or unassigned. The worker travels, arrives, inspects and submits an itemized quotation. Rejection returns to inspection. Approval allows the customer to share a short-lived service OTP. The worker verifies it before work begins.

After work the worker requests payment and acknowledges receipt of cash. The customer confirms payment. An open dispute blocks that confirmation. Completion generates the accounting records. Customers can review a completed booking. Earlier cancellation and reassignment remove active offers or assignments. Admin cancellation requires a reason. See services/engine.py for allowed transitions and the service_status_history collection for the timeline.
