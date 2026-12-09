-- Add categories already presented in Admin Product Management to the shared
-- catalog so the User Product Guide can render and filter them dynamically.
INSERT IGNORE INTO skinwise.product_categories (category_name)
VALUES ('Cleanser'), ('Treatment');
