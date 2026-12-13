"""Import one sample product after its photo is uploaded to Cloudinary."""

import argparse
import ast
import csv
import json
from contextlib import ExitStack
from pathlib import Path
from urllib.parse import urlsplit

from pymysql.err import IntegrityError, OperationalError

from database import database_connection
from ingredient_catalog import canonical_key_ingredients


# Sephora tertiary categories -> Product Guide category names.
GUIDE_CATEGORIES = {
    "face wash & cleansers": "Cleanser",
    "face wash": "Cleanser",
    "cleansers": "Cleanser",
    "face serums": "Serum",
    "serums": "Serum",
    "moisturizers": "Moisturizer",
    "face sunscreen": "Sunscreen",
    "sunscreen": "Sunscreen",
    "toners": "Toner",
    "exfoliators": "Exfoliant",
    "eye creams & treatments": "Eye Care",
    "acne & blemish treatments": "Treatment",
    "facial peels": "Exfoliant",
}


def guide_category_id(cursor, source_category: str) -> int:
    """Find the Product Guide category for a dataset category name."""
    name = (source_category or "").strip()
    candidates = [GUIDE_CATEGORIES.get(name.casefold()), name]
    for candidate in filter(None, candidates):
        cursor.execute(
            "SELECT category_id FROM product_categories "
            "WHERE LOWER(TRIM(category_name)) = LOWER(TRIM(%s))",
            (candidate,),
        )
        row = cursor.fetchone()
        if row:
            return row["category_id"]
    raise LookupError(
        f"No Product Guide category matches '{name}'. Add it in Admin or to GUIDE_CATEGORIES."
    )


HIGHLIGHT_CONCERNS = {
    "Good for: Acne/Blemishes": "acne",
    "Good for: Dark spots": "hyperpigmentation",
    "Good for: Dryness": "dryness",
    "Good for: Pores": "oily_skin",
    "Good for: Redness": "sensitive_skin",
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("product_id", help="Sephora ID from skincare_product_sample.csv")
    parser.add_argument("image_url", help="Public Cloudinary HTTPS image delivery URL")
    args = parser.parse_args()
    url = urlsplit(args.image_url)
    if (url.scheme != "https" or url.netloc != "res.cloudinary.com"
            or "/image/upload/" not in url.path or len(args.image_url) > 500):
        parser.error("Provide a public res.cloudinary.com image/upload URL (maximum 500 characters).")
    path = Path(__file__).with_name("skincare_product_sample.csv")
    with path.open(encoding="utf-8-sig", newline="") as source:
        product = next((row for row in csv.DictReader(source)
                        if row["product_id"] == args.product_id), None)
    if product is None:
        parser.error("Product ID was not found in the sample.")
    with ExitStack() as stack:
        for attempt in range(2):
            try:
                connection = stack.enter_context(database_connection(read_timeout=45))
                break
            except OperationalError as error:
                code = error.args[0]
                if code == 2013 and attempt == 0:
                    print("Connection lost during setup. Retrying once before importing.")
                    continue
                if code in (2003, 2013):
                    parser.exit(1, f"Database connection failed ({code}) before import. "
                                "Test a new connection in MySQL Workbench.\n")
                raise
        cursor = stack.enter_context(connection.cursor())
        try:
            category_id = guide_category_id(cursor, product["tertiary_category"])
        except LookupError as error:
            parser.exit(1, f"{error}\n")
        full_ingredients = product["ingredients"] or None
        key_ingredients = canonical_key_ingredients([], full_ingredients)
        try:
            cursor.execute(
                "INSERT INTO products (source, external_product_id, product_name, brand, "
                "category_id, full_ingredients, key_ingredients, image_path) "
                "VALUES ('sephora',%s,%s,%s,%s,%s,%s,%s)",
                (args.product_id, product["product_name"], product["brand_name"],
                 category_id, full_ingredients,
                 json.dumps(key_ingredients) if key_ingredients else None, args.image_url),
            )
            product_id = cursor.lastrowid
        except IntegrityError as error:
            if error.args[0] != 1062:
                raise
            connection.rollback()
            cursor.execute(
                "SELECT product_id, image_path FROM products WHERE source='sephora' AND external_product_id=%s",
                (args.product_id,),
            )
            existing = cursor.fetchone()
            if existing is None:
                raise
            if existing["image_path"] != args.image_url:
                parser.exit(1, "Matching product already exists. Check it before changing its image.\n")
            product_id = existing["product_id"]
        highlights = ast.literal_eval(product["highlights"] or "[]")
        concerns = {HIGHLIGHT_CONCERNS[tag] for tag in highlights if tag in HIGHLIGHT_CONCERNS}
        for concern in sorted(concerns):
            cursor.execute(
                "INSERT INTO product_concerns (product_id, concern) VALUES (%s,%s) "
                "ON DUPLICATE KEY UPDATE concern=VALUES(concern)",
                (product_id, concern),
            )
        connection.commit()
        print(f"Stored {product['product_name']} with database ID {product_id}.")


if __name__ == "__main__":
    main()
