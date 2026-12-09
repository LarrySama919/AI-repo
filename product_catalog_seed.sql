-- Idempotent informational samples for the Product guide.
-- Product categories are stored in product_categories; products use the matching
-- category name so the catalog API can filter against that table.
INSERT IGNORE INTO product_categories (category_name) VALUES
    ('Moisturizer'),
    ('Toner'),
    ('Face Wash & Cleansers'),
    ('Sunscreen'),
    ('Serum'),
    ('Exfoliant'),
    ('Eye Care'),
    ('Cleanser'),
    ('Treatment');

INSERT INTO products
    (product_name, brand, category, description, ingredients, price, currency, is_active)
SELECT 'Barrier Support Moisturizer', 'Skinwise Sample', 'Moisturizer',
       'A sample moisturizer with a simple barrier-supporting formula.',
       'Glycerin, ceramides', 18.00, 'USD', 1
WHERE NOT EXISTS (
    SELECT 1 FROM products WHERE category = 'Moisturizer'
      AND product_name = 'Barrier Support Moisturizer'
);

INSERT INTO products
    (product_name, brand, category, description, ingredients, price, currency, is_active)
SELECT 'Hydrating Toner', 'Skinwise Sample', 'Toner',
       'A lightweight sample toner for adding hydration after cleansing.',
       'Glycerin, panthenol', 14.00, 'USD', 1
WHERE NOT EXISTS (
    SELECT 1 FROM products WHERE category = 'Toner'
      AND product_name = 'Hydrating Toner'
);

INSERT INTO products
    (product_name, brand, category, description, ingredients, price, currency, is_active)
SELECT 'Gentle Face Wash Sample', 'Skinwise Sample', 'Face Wash & Cleansers',
       'A mild sample cleanser for routine cleansing without scrub particles.',
       'Glycerin, mild surfactants', 12.00, 'USD', 1
WHERE NOT EXISTS (
    SELECT 1 FROM products WHERE category = 'Face Wash & Cleansers'
      AND product_name = 'Gentle Face Wash Sample'
);

INSERT INTO products
    (product_name, brand, category, description, ingredients, price, currency, is_active)
SELECT 'Daily Mineral Sunscreen Sample', 'Skinwise Sample', 'Sunscreen',
       'A sample broad-spectrum sunscreen listing for daytime routine reference.',
       'Zinc oxide', 20.00, 'USD', 1
WHERE NOT EXISTS (
    SELECT 1 FROM products WHERE category = 'Sunscreen'
      AND product_name = 'Daily Mineral Sunscreen Sample'
);

INSERT INTO products
    (product_name, brand, category, description, ingredients, price, currency, is_active)
SELECT 'Hydration Serum Sample', 'Skinwise Sample', 'Serum',
       'A simple sample serum listing focused on humectant ingredients.',
       'Glycerin, hyaluronic acid', 16.00, 'USD', 1
WHERE NOT EXISTS (
    SELECT 1 FROM products WHERE category = 'Serum'
      AND product_name = 'Hydration Serum Sample'
);

INSERT INTO products
    (product_name, brand, category, description, ingredients, price, currency, is_active)
SELECT 'Gentle Exfoliant Sample', 'Skinwise Sample', 'Exfoliant',
       'A sample exfoliant listing. Introduce exfoliating products cautiously.',
       'Lactic acid', 15.00, 'USD', 1
WHERE NOT EXISTS (
    SELECT 1 FROM products WHERE category = 'Exfoliant'
      AND product_name = 'Gentle Exfoliant Sample'
);

INSERT INTO products
    (product_name, brand, category, description, ingredients, price, currency, is_active)
SELECT 'Simple Eye Cream Sample', 'Skinwise Sample', 'Eye Care',
       'A sample moisturizer listing intended for the eye-area product category.',
       'Glycerin, squalane', 17.00, 'USD', 1
WHERE NOT EXISTS (
    SELECT 1 FROM products WHERE category = 'Eye Care'
      AND product_name = 'Simple Eye Cream Sample'
);

COMMIT;
