-- Idempotent informational products for the Product Guide.
-- Matches the live schema read by main.py and admin_api.py:
--   products(product_name, brand, category_id, description, full_ingredients,
--            key_ingredients JSON, image_path, is_active)
-- key_ingredients use the canonical names in ingredient_catalog.py, so every
-- ingredient the facial skin AI recommends links to at least 2 products.
-- Branded rows list only their key actives; check each product's current
-- label before publishing, since formulas change by market.
-- Safe to run more than once: rows are skipped when the name and brand exist.

START TRANSACTION;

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

-- Skinwise sample listings

INSERT INTO products
    (product_name, brand, category_id, description, full_ingredients, key_ingredients, is_active)
SELECT 'Barrier Support Moisturizer', 'Skinwise Sample', c.category_id,
       'A sample moisturizer with a simple barrier-supporting formula.',
       'Glycerin, ceramides', '["Ceramides"]', 1
FROM product_categories c
WHERE c.category_name = 'Moisturizer'
  AND NOT EXISTS (
    SELECT 1 FROM products p WHERE p.product_name = 'Barrier Support Moisturizer' AND COALESCE(p.brand, '') = 'Skinwise Sample'
  );

INSERT INTO products
    (product_name, brand, category_id, description, full_ingredients, key_ingredients, is_active)
SELECT 'Hydrating Toner', 'Skinwise Sample', c.category_id,
       'A lightweight sample toner for adding hydration after cleansing.',
       'Glycerin, panthenol', NULL, 1
FROM product_categories c
WHERE c.category_name = 'Toner'
  AND NOT EXISTS (
    SELECT 1 FROM products p WHERE p.product_name = 'Hydrating Toner' AND COALESCE(p.brand, '') = 'Skinwise Sample'
  );

INSERT INTO products
    (product_name, brand, category_id, description, full_ingredients, key_ingredients, is_active)
SELECT 'Gentle Face Wash Sample', 'Skinwise Sample', c.category_id,
       'A mild sample cleanser for routine cleansing without scrub particles.',
       'Glycerin, mild surfactants', NULL, 1
FROM product_categories c
WHERE c.category_name = 'Face Wash & Cleansers'
  AND NOT EXISTS (
    SELECT 1 FROM products p WHERE p.product_name = 'Gentle Face Wash Sample' AND COALESCE(p.brand, '') = 'Skinwise Sample'
  );

INSERT INTO products
    (product_name, brand, category_id, description, full_ingredients, key_ingredients, is_active)
SELECT 'Daily Mineral Sunscreen Sample', 'Skinwise Sample', c.category_id,
       'A sample broad-spectrum sunscreen listing for daytime routine reference.',
       'Zinc oxide', '["Broad-spectrum sunscreen SPF 30+"]', 1
FROM product_categories c
WHERE c.category_name = 'Sunscreen'
  AND NOT EXISTS (
    SELECT 1 FROM products p WHERE p.product_name = 'Daily Mineral Sunscreen Sample' AND COALESCE(p.brand, '') = 'Skinwise Sample'
  );

INSERT INTO products
    (product_name, brand, category_id, description, full_ingredients, key_ingredients, is_active)
SELECT 'Hydration Serum Sample', 'Skinwise Sample', c.category_id,
       'A simple sample serum listing focused on humectant ingredients.',
       'Glycerin, hyaluronic acid', NULL, 1
FROM product_categories c
WHERE c.category_name = 'Serum'
  AND NOT EXISTS (
    SELECT 1 FROM products p WHERE p.product_name = 'Hydration Serum Sample' AND COALESCE(p.brand, '') = 'Skinwise Sample'
  );

INSERT INTO products
    (product_name, brand, category_id, description, full_ingredients, key_ingredients, is_active)
SELECT 'Gentle Exfoliant Sample', 'Skinwise Sample', c.category_id,
       'A sample exfoliant listing. Introduce exfoliating products cautiously.',
       'Lactic acid', NULL, 1
FROM product_categories c
WHERE c.category_name = 'Exfoliant'
  AND NOT EXISTS (
    SELECT 1 FROM products p WHERE p.product_name = 'Gentle Exfoliant Sample' AND COALESCE(p.brand, '') = 'Skinwise Sample'
  );

INSERT INTO products
    (product_name, brand, category_id, description, full_ingredients, key_ingredients, is_active)
SELECT 'Simple Eye Cream Sample', 'Skinwise Sample', c.category_id,
       'A sample moisturizer listing intended for the eye-area product category.',
       'Glycerin, squalane', NULL, 1
FROM product_categories c
WHERE c.category_name = 'Eye Care'
  AND NOT EXISTS (
    SELECT 1 FROM products p WHERE p.product_name = 'Simple Eye Cream Sample' AND COALESCE(p.brand, '') = 'Skinwise Sample'
  );

-- Branded products, at least 2 per AI-recommended ingredient

INSERT INTO products
    (product_name, brand, category_id, description, full_ingredients, key_ingredients, is_active)
SELECT 'Acne Foaming Wash 4% Benzoyl Peroxide', 'PanOxyl', c.category_id,
       'Foaming face wash with 4% benzoyl peroxide. Can bleach fabrics; start a few times a week. Check the current product label for the full ingredient list.',
       NULL, '["Benzoyl peroxide"]', 1
FROM product_categories c
WHERE c.category_name = 'Cleanser'
  AND NOT EXISTS (
    SELECT 1 FROM products p WHERE p.product_name = 'Acne Foaming Wash 4% Benzoyl Peroxide' AND COALESCE(p.brand, '') = 'PanOxyl'
  );

INSERT INTO products
    (product_name, brand, category_id, description, full_ingredients, key_ingredients, is_active)
SELECT 'Acne Foaming Cream Cleanser', 'CeraVe', c.category_id,
       'Cream-to-foam cleanser with 4% benzoyl peroxide, plus ceramides and niacinamide. Check the current product label for the full ingredient list.',
       NULL, '["Benzoyl peroxide", "Ceramides", "Niacinamide"]', 1
FROM product_categories c
WHERE c.category_name = 'Cleanser'
  AND NOT EXISTS (
    SELECT 1 FROM products p WHERE p.product_name = 'Acne Foaming Cream Cleanser' AND COALESCE(p.brand, '') = 'CeraVe'
  );

INSERT INTO products
    (product_name, brand, category_id, description, full_ingredients, key_ingredients, is_active)
SELECT 'SA Smoothing Cleanser', 'CeraVe', c.category_id,
       'Cleanser with salicylic acid, ceramides and niacinamide for rough or congested skin. Check the current product label for the full ingredient list.',
       NULL, '["Salicylic acid", "Ceramides", "Niacinamide"]', 1
FROM product_categories c
WHERE c.category_name = 'Cleanser'
  AND NOT EXISTS (
    SELECT 1 FROM products p WHERE p.product_name = 'SA Smoothing Cleanser' AND COALESCE(p.brand, '') = 'CeraVe'
  );

INSERT INTO products
    (product_name, brand, category_id, description, full_ingredients, key_ingredients, is_active)
SELECT 'Differin Gel (Adapalene Gel 0.1%)', 'Differin', c.category_id,
       'Adapalene 0.1% retinoid gel for acne. Ask a clinician before use, especially if pregnant or trying to conceive. Prescription-only in some countries. Check the current product label for the full ingredient list.',
       NULL, '["Adapalene"]', 1
FROM product_categories c
WHERE c.category_name = 'Treatment'
  AND NOT EXISTS (
    SELECT 1 FROM products p WHERE p.product_name = 'Differin Gel (Adapalene Gel 0.1%)' AND COALESCE(p.brand, '') = 'Differin'
  );

INSERT INTO products
    (product_name, brand, category_id, description, full_ingredients, key_ingredients, is_active)
SELECT 'Effaclar Adapalene Gel 0.1%', 'La Roche-Posay', c.category_id,
       'Adapalene 0.1% retinoid gel for acne. Ask a clinician before use, especially if pregnant or trying to conceive. Prescription-only in some countries. Check the current product label for the full ingredient list.',
       NULL, '["Adapalene"]', 1
FROM product_categories c
WHERE c.category_name = 'Treatment'
  AND NOT EXISTS (
    SELECT 1 FROM products p WHERE p.product_name = 'Effaclar Adapalene Gel 0.1%' AND COALESCE(p.brand, '') = 'La Roche-Posay'
  );

INSERT INTO products
    (product_name, brand, category_id, description, full_ingredients, key_ingredients, is_active)
SELECT 'Azelaic Acid Suspension 10%', 'The Ordinary', c.category_id,
       'Cream-gel with 10% azelaic acid for uneven tone and post-blemish marks. Check the current product label for the full ingredient list.',
       NULL, '["Azelaic acid"]', 1
FROM product_categories c
WHERE c.category_name = 'Treatment'
  AND NOT EXISTS (
    SELECT 1 FROM products p WHERE p.product_name = 'Azelaic Acid Suspension 10%' AND COALESCE(p.brand, '') = 'The Ordinary'
  );

INSERT INTO products
    (product_name, brand, category_id, description, full_ingredients, key_ingredients, is_active)
SELECT '10% Azelaic Acid Booster', 'Paula''s Choice', c.category_id,
       'Lightweight cream with 10% azelaic acid for uneven tone and redness-prone skin. Check the current product label for the full ingredient list.',
       NULL, '["Azelaic acid"]', 1
FROM product_categories c
WHERE c.category_name = 'Treatment'
  AND NOT EXISTS (
    SELECT 1 FROM products p WHERE p.product_name = '10% Azelaic Acid Booster' AND COALESCE(p.brand, '') = 'Paula''s Choice'
  );

INSERT INTO products
    (product_name, brand, category_id, description, full_ingredients, key_ingredients, is_active)
SELECT 'Niacinamide 10% + Zinc 1%', 'The Ordinary', c.category_id,
       'Water-based serum with 10% niacinamide and zinc for visible oiliness and pores. Check the current product label for the full ingredient list.',
       NULL, '["Niacinamide"]', 1
FROM product_categories c
WHERE c.category_name = 'Serum'
  AND NOT EXISTS (
    SELECT 1 FROM products p WHERE p.product_name = 'Niacinamide 10% + Zinc 1%' AND COALESCE(p.brand, '') = 'The Ordinary'
  );

INSERT INTO products
    (product_name, brand, category_id, description, full_ingredients, key_ingredients, is_active)
SELECT '10% Niacinamide Booster', 'Paula''s Choice', c.category_id,
       'Serum with 10% niacinamide for pores, oiliness and uneven tone. Check the current product label for the full ingredient list.',
       NULL, '["Niacinamide"]', 1
FROM product_categories c
WHERE c.category_name = 'Serum'
  AND NOT EXISTS (
    SELECT 1 FROM products p WHERE p.product_name = '10% Niacinamide Booster' AND COALESCE(p.brand, '') = 'Paula''s Choice'
  );

INSERT INTO products
    (product_name, brand, category_id, description, full_ingredients, key_ingredients, is_active)
SELECT 'Retinol 0.5% in Squalane', 'The Ordinary', c.category_id,
       'Retinol 0.5% in squalane for fine lines. Use at night and start slowly; avoid during pregnancy. Check the current product label for the full ingredient list.',
       NULL, '["Retinol"]', 1
FROM product_categories c
WHERE c.category_name = 'Serum'
  AND NOT EXISTS (
    SELECT 1 FROM products p WHERE p.product_name = 'Retinol 0.5% in Squalane' AND COALESCE(p.brand, '') = 'The Ordinary'
  );

INSERT INTO products
    (product_name, brand, category_id, description, full_ingredients, key_ingredients, is_active)
SELECT 'Resurfacing Retinol Serum', 'CeraVe', c.category_id,
       'Encapsulated retinol serum with niacinamide and ceramides. Use at night; avoid during pregnancy. Check the current product label for the full ingredient list.',
       NULL, '["Retinol", "Niacinamide", "Ceramides"]', 1
FROM product_categories c
WHERE c.category_name = 'Serum'
  AND NOT EXISTS (
    SELECT 1 FROM products p WHERE p.product_name = 'Resurfacing Retinol Serum' AND COALESCE(p.brand, '') = 'CeraVe'
  );

INSERT INTO products
    (product_name, brand, category_id, description, full_ingredients, key_ingredients, is_active)
SELECT 'Skin Perfecting 2% BHA Liquid Exfoliant', 'Paula''s Choice', c.category_id,
       'Leave-on exfoliant with 2% salicylic acid (BHA) for clogged pores and blackheads. Check the current product label for the full ingredient list.',
       NULL, '["Salicylic acid"]', 1
FROM product_categories c
WHERE c.category_name = 'Exfoliant'
  AND NOT EXISTS (
    SELECT 1 FROM products p WHERE p.product_name = 'Skin Perfecting 2% BHA Liquid Exfoliant' AND COALESCE(p.brand, '') = 'Paula''s Choice'
  );

INSERT INTO products
    (product_name, brand, category_id, description, full_ingredients, key_ingredients, is_active)
SELECT 'Anthelios UVMune 400 Invisible Fluid SPF 50+', 'La Roche-Posay', c.category_id,
       'Broad-spectrum SPF 50+ facial sunscreen fluid for daily use. Check the current product label for the full ingredient list.',
       NULL, '["Broad-spectrum sunscreen SPF 30+"]', 1
FROM product_categories c
WHERE c.category_name = 'Sunscreen'
  AND NOT EXISTS (
    SELECT 1 FROM products p WHERE p.product_name = 'Anthelios UVMune 400 Invisible Fluid SPF 50+' AND COALESCE(p.brand, '') = 'La Roche-Posay'
  );

INSERT INTO products
    (product_name, brand, category_id, description, full_ingredients, key_ingredients, is_active)
SELECT 'UV Clear Broad-Spectrum SPF 46', 'EltaMD', c.category_id,
       'Broad-spectrum SPF 46 facial sunscreen with zinc oxide and niacinamide. Check the current product label for the full ingredient list.',
       NULL, '["Broad-spectrum sunscreen SPF 30+", "Niacinamide"]', 1
FROM product_categories c
WHERE c.category_name = 'Sunscreen'
  AND NOT EXISTS (
    SELECT 1 FROM products p WHERE p.product_name = 'UV Clear Broad-Spectrum SPF 46' AND COALESCE(p.brand, '') = 'EltaMD'
  );

INSERT INTO products
    (product_name, brand, category_id, description, full_ingredients, key_ingredients, is_active)
SELECT 'Moisturizing Cream', 'CeraVe', c.category_id,
       'Rich face and body cream with three ceramides and hyaluronic acid. Check the current product label for the full ingredient list.',
       NULL, '["Ceramides"]', 1
FROM product_categories c
WHERE c.category_name = 'Moisturizer'
  AND NOT EXISTS (
    SELECT 1 FROM products p WHERE p.product_name = 'Moisturizing Cream' AND COALESCE(p.brand, '') = 'CeraVe'
  );

INSERT INTO products
    (product_name, brand, category_id, description, full_ingredients, key_ingredients, is_active)
SELECT 'Ceramidin Cream', 'Dr. Jart+', c.category_id,
       'Ceramide moisturizer for dry, easily irritated skin. Check the current product label for the full ingredient list.',
       NULL, '["Ceramides"]', 1
FROM product_categories c
WHERE c.category_name = 'Moisturizer'
  AND NOT EXISTS (
    SELECT 1 FROM products p WHERE p.product_name = 'Ceramidin Cream' AND COALESCE(p.brand, '') = 'Dr. Jart+'
  );

INSERT INTO products
    (product_name, brand, category_id, description, full_ingredients, key_ingredients, is_active)
SELECT 'Daily Moisturizing Lotion', 'Aveeno', c.category_id,
       'Fragrance-free lotion with colloidal oatmeal for dry skin. Check the current product label for the full ingredient list.',
       NULL, '["Colloidal oatmeal"]', 1
FROM product_categories c
WHERE c.category_name = 'Moisturizer'
  AND NOT EXISTS (
    SELECT 1 FROM products p WHERE p.product_name = 'Daily Moisturizing Lotion' AND COALESCE(p.brand, '') = 'Aveeno'
  );

INSERT INTO products
    (product_name, brand, category_id, description, full_ingredients, key_ingredients, is_active)
SELECT 'Ultra Repair Cream', 'First Aid Beauty', c.category_id,
       'Thick cream with colloidal oatmeal for dry, irritated-feeling skin. Check the current product label for the full ingredient list.',
       NULL, '["Colloidal oatmeal", "Ceramides"]', 1
FROM product_categories c
WHERE c.category_name = 'Moisturizer'
  AND NOT EXISTS (
    SELECT 1 FROM products p WHERE p.product_name = 'Ultra Repair Cream' AND COALESCE(p.brand, '') = 'First Aid Beauty'
  );

COMMIT;
