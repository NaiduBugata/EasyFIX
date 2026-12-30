# Accounts and access

Usernames are 3 to 40 ASCII characters beginning with a letter, followed by letters, digits, dots, underscores or hyphens. New registrations store lowercase identifiers. The existing administrator signs in as admin. Previously unnamed accounts receive user_ plus their MongoDB ID. Administrators can see these in the account tables. Passwords remain Argon2 hashes. The phone number remains unique for contact.

Only local seed setup creates the administrator. Public registration permits customers and applicants. Administrators create agents and agents can sponsor workers in their localities. Temporary passwords require a change before operational access. The API returns only the user on /state during this step. Profile changes require the current password.

For recovery, support must verify identity independently before the admin expands the phone entry in the relevant account table, enters their own current password and sets a unique temporary password. Communicate that password privately. The reset revokes sessions and creates an audit event. There is no anonymous reset link. Identity proof collection remains a manual process.

JWT access cookies expire after 15 minutes. Single-use rotating refresh cookies expire after seven days. Enable HTTPS=1 behind HTTPS. Failed logins are limited per normalized username in five-minute windows. API routes enforce ownership or role checks. Worker approval and activation precede dispatch. Use separate profiles to avoid sharing cookies across roles.
