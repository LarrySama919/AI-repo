-- 1. Per-user choice to keep scan photos private from admins.
--    0 (default) = admins can view the user's scan photos; 1 = private.
ALTER TABLE skinwise.users
    ADD COLUMN scan_photos_private TINYINT(1) NOT NULL DEFAULT 0;

-- 2. Remove the moderator role. Existing moderator accounts become regular users
--    (review this first: SELECT user_id, full_name, email FROM skinwise.users WHERE role = 'moderator';).
UPDATE skinwise.users SET role = 'user' WHERE role = 'moderator';

ALTER TABLE skinwise.users
    MODIFY COLUMN role ENUM('user', 'admin') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'user';

-- Roll back with:
-- ALTER TABLE skinwise.users MODIFY COLUMN role ENUM('user','moderator','admin') COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'user';
-- ALTER TABLE skinwise.users DROP COLUMN scan_photos_private;
