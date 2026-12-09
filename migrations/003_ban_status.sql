-- Adds a permanent "banned" account status next to "suspended".
-- Suspended = temporary hold an admin can lift; banned = blocked for good (an admin can still unban).
-- Both statuses block sign-in, password reset and existing sessions (they only accept 'active').
ALTER TABLE users
  MODIFY account_status ENUM('active','suspended','banned') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active';

-- Rollback (run only if no rows are 'banned'):
-- UPDATE users SET account_status = 'suspended' WHERE account_status = 'banned';
-- ALTER TABLE users MODIFY account_status ENUM('active','suspended') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active';
