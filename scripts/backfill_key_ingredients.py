#!/usr/bin/env python3
"""Backfill canonical key_ingredients on existing Product Guide products.

For each product, key_ingredients is rewritten with the canonical names from
ingredient_catalog.py (the names scan results link to), and canonical
ingredients found in full_ingredients are added. Existing key ingredients are
kept. Runs as a dry run unless --apply is given.

    python scripts/backfill_key_ingredients.py            # report only
    python scripts/backfill_key_ingredients.py --apply    # write changes
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from database import database_connection  # noqa: E402
from ingredient_catalog import INGREDIENT_TAGS, canonical_key_ingredients, tag_for  # noqa: E402


def parse_key_ingredients(value) -> list[str]:
    if value is None or value == "":
        return []
    if isinstance(value, (bytes, bytearray)):
        value = value.decode("utf-8")
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            return [part.strip() for part in value.replace(",", "\n").splitlines() if part.strip()]
    if isinstance(value, list):
        return [str(item).strip() for item in value if str(item).strip()]
    return []


def plan_updates(products: list[dict]) -> list[tuple[int, list[str], list[str]]]:
    updates = []
    for product in products:
        current = parse_key_ingredients(product.get("key_ingredients"))
        updated = canonical_key_ingredients(current, product.get("full_ingredients"))
        if updated != current:
            updates.append((product["product_id"], current, updated))
    return updates


def coverage(products: list[dict], updates: dict[int, list[str]]) -> dict[str, int]:
    counts = {entry["name"]: 0 for entry in INGREDIENT_TAGS.values()}
    for product in products:
        if not product.get("is_active"):
            continue
        names = updates.get(product["product_id"]) or parse_key_ingredients(product.get("key_ingredients"))
        for tag in {tag_for(name) for name in names} - {None}:
            counts[INGREDIENT_TAGS[tag]["name"]] += 1
    return counts


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--apply", action="store_true", help="Write the changes (default is a dry run)")
    args = parser.parse_args()

    with database_connection(read_timeout=60) as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT product_id, product_name, full_ingredients, "
                "CAST(key_ingredients AS CHAR) AS key_ingredients, is_active FROM products"
            )
            products = cursor.fetchall()
            updates = plan_updates(products)
            names = {product["product_id"]: product["product_name"] for product in products}
            for product_id, before, after in updates:
                print(f"#{product_id} {names[product_id]}: {before} -> {after}")
            if args.apply and updates:
                for product_id, _before, after in updates:
                    cursor.execute(
                        "UPDATE products SET key_ingredients = %s WHERE product_id = %s",
                        (json.dumps(after), product_id),
                    )
                connection.commit()

    print(f"\nProducts read: {len(products)}. Products to update: {len(updates)}.")
    print("Applied." if args.apply else "Dry run: nothing written. Re-run with --apply to save.")
    print("\nActive products per AI-recommended ingredient (after backfill):")
    for name, count in coverage(products, {pid: after for pid, _b, after in updates}).items():
        flag = "  <- fewer than 2" if count < 2 else ""
        print(f"  {name}: {count}{flag}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
