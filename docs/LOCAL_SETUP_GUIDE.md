# Local Setup Guide

Use Python 3.11, Node 22.12+ with npm, mongod Community 8.2 on PATH, PowerShell, and Docker Desktop with Linux containers. Existing installations use the root .venv. Run setup.cmd only when dependencies need installing. It checks the existing server/.env and original database and does not initialize a replacement. Keep secrets out of source control.

Start with start.cmd, inspect status.cmd and open http://127.0.0.1:5273. Run test.cmd with ports 27197, 27198, 27199, 5181 and 8029 free. Tests create temporary isolated replicas and report to .local/tests.xml. stop.cmd -AppOnly stops the four managed app processes. Full stop only manages MongoDB and Redis when ownership is recorded. The initial recovery started the existing Mongo and Redis separately.

Use separate browser profiles. Sign in as admin with the existing administrator password. Create a unique username and temporary password on Agents for an unassigned locality. Sign in as that agent and change the temporary password. Register a worker with a synthetic image. Review and approve through Applications. Activate the worker and share browser location. Book nearby as a customer, approve the quotation, share the displayed service OTP with the assigned worker, confirm synthetic cash, slide to finish and review.
