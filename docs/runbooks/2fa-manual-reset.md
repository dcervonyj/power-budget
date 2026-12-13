# 2FA Manual Reset Runbook

Power Budget has no 2FA recovery codes (PO decision q23=b, 4 Dec 2026). A user who lost the authenticator device gets a manual reset from the operator, using this procedure. Do not skip step 1: a reset removes the second factor, so anyone who can talk the operator into it can take over the account.

## 1. Verify identity out of band

Do all of these before touching the database:

1. Reply only to the email address stored in `users.email`, never to a different address in the request.
2. Ask a question only the owner can answer from inside the app (for example the household name and the date of the last bank sync), plus a live video or voice call where the operator knows the person.
3. For a household with two members, ask the other member to confirm by their own channel.
4. Write down who verified what and when. If any check fails, stop and do not reset.

## 2. Reset (owner role, one transaction)

Use the owner / migrator URL (`MIGRATION_DATABASE_URL`, see `db-roles-and-migrations.md`). The app role cannot do this and must never be used for it. Replace `<USER_EMAIL>` and `<OPERATOR>`.

```sql
BEGIN;
-- audit_log has row level security: the owner is bound too (FORCE), so the insert needs the bypass flag.
SET LOCAL app.rls_bypass = 'on';

-- 2a. Look the user up and check it is exactly one row.
SELECT id, email, email_verified_at, session_version FROM users WHERE lower(email) = lower('<USER_EMAIL>');

-- 2b. Remove the second factor. No row in totp_secrets means 2FA is off (TotpAuthenticator.isEnabled).
--     This also drops any pending replacement secret (pending_encrypted_secret).
DELETE FROM totp_secrets WHERE user_id = (SELECT id FROM users WHERE lower(email) = lower('<USER_EMAIL>'));

-- 2c. Revoke every session. Refresh tokens live in Redis (key refresh:<sha256>) with the user's
--     session_version in the value; access tokens carry it as claim `sv`. Bumping the version
--     rejects every refresh and access token issued before it, on every device.
UPDATE users SET session_version = session_version + 1, updated_at = now()
WHERE lower(email) = lower('<USER_EMAIL>');

-- 2d. Audit note. household_id stays NULL, actor is the operator (no user row), subject is the user.
INSERT INTO audit_log (id, household_id, actor_user_id, action, subject_type, subject_id, context, at)
SELECT gen_random_uuid(), NULL, NULL, 'AUTH_TOTP_RESET_MANUAL', 'user', id,
       jsonb_build_object('operator', '<OPERATOR>', 'channel', 'out-of-band identity check done', 'ticket', '<TICKET_OR_DATE>'),
       now()
FROM users WHERE lower(email) = lower('<USER_EMAIL>');

-- 2e. Check before committing: expect 0 rows left, session_version +1, one audit row.
SELECT count(*) AS totp_rows_left FROM totp_secrets WHERE user_id = (SELECT id FROM users WHERE lower(email) = lower('<USER_EMAIL>'));
SELECT session_version FROM users WHERE lower(email) = lower('<USER_EMAIL>');
SELECT action, at FROM audit_log WHERE action = 'AUTH_TOTP_RESET_MANUAL' ORDER BY at DESC LIMIT 1;
COMMIT;  -- or ROLLBACK; if any number is off
```

Notes:

- The `sessions` table exists in the schema but the refresh path uses Redis plus `users.session_version`; the version bump is the revocation. Do not delete Redis keys by hand.
- A step-up stamp (TOTP re-verification within 5 minutes) is short-lived and dies with the session version bump plus its TTL; nothing to clean.
- If the user's email is not verified (`email_verified_at IS NULL`), stop: it is not a 2FA problem, follow the unverified-account flow.
- The reset must be one run against the production database only after step 1 is done. Test the SQL on a non-production copy first the first time.

## 3. How the user re-enrols

1. Tell the user, by email to the stored address, that 2FA is off and all devices are signed out.
2. User signs in with email and password (or Google / magic link). No code is asked, because no enrolment exists.
3. User opens Settings, Security, turns 2FA on, scans the QR code with a new authenticator app and confirms with a first code. Enrolment needs no step-up while 2FA is off.
4. Ask the user to confirm the new device works by signing out and in once.

## 4. Afterwards

- Keep the identity-check notes with the ticket for at least as long as the audit log row.
- If resets become frequent, revisit recovery codes (deferred by the PO, 4 Dec 2026).
