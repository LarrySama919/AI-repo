#!/usr/bin/env python3
"""Clean up Product Guide catalog data: ingredient lists and canonical tags.

Dry run by default: prints every change it would make and writes nothing.

    python scripts/cleanup_product_catalog.py                  # review the plan
    python scripts/cleanup_product_catalog.py --apply          # write it

What it does (idempotent; running it twice changes nothing the second time):

1. Fills full_ingredients for branded seed products whose list is empty, only
   from manufacturer-published lists recorded in VERIFIED_PRODUCTS below. A
   product that already has full_ingredients is never overwritten.
2. Corrects product names/descriptions listed in VERIFIED_PRODUCTS (for example
   the PanOxyl foaming wash is 10% benzoyl peroxide, not 4%). Pregnancy and
   prescription notes in descriptions are kept.
3. For every product that has full_ingredients, makes the canonical tags in
   key_ingredients match the label: a canonical tag is removed when neither
   the ingredient list nor the product name contains it, and added when the
   list or the name contains it (e.g. "Sunscreen", "2% BHA"). Other key ingredients are left as they are. Products
   with no ingredient list keep their tags (they come from the brand's own
   key-active claims).
4. Reports products that share a brand and name. With --deactivate-duplicates
   it sets is_active = 0 on the newer copy of each pair.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from database import database_connection  # noqa: E402
from ingredient_catalog import (  # noqa: E402
    INGREDIENT_TAGS, _term_pattern, detect_tags, tag_for,
)

LABEL_NOTE = " Check the current product label for the full ingredient list."

# Manufacturer-published ingredient lists, checked 2026-12-13. Match is by
# brand + current product_name (case-insensitive).
VERIFIED_PRODUCTS = [
    {
        "brand": "PanOxyl",
        "product_name": "Acne Foaming Wash 4% Benzoyl Peroxide",
        "new_name": "Acne Foaming Wash Benzoyl Peroxide 10%",
        "description": (
            "Foaming face and body wash with 10% benzoyl peroxide, the highest "
            "strength sold without a prescription. Can bleach fabrics; start a "
            "few times a week."
        ),
        "full_ingredients": (
            "Active: Benzoyl Peroxide 10%. Inactive: Carbomer Homopolymer Type C, "
            "Carbomer Interpolymer Type A, Decyl Glucoside, Dimethicone, Dioctyl "
            "Sodium Sulfosuccinate, Glycerin, Palmitic Acid, Polyacrylate "
            "Crosspolymer-6, Polyoxyl 40 Stearate, Propanediol, Purified Water, "
            "Silica, Sodium Chloride, Sodium Citrate, Sodium Hydroxide, Sodium "
            "Laurylglucosides Hydroxypropylsulfonate, Sorbitan Stearate, Stearic "
            "Acid, T-Butyl Alcohol, Xanthan Gum"
        ),
        "source": "https://panoxyl.com/acne-products/acne-foaming-wash-benzoyl-peroxide/",
    },
    {
        "brand": "CeraVe",
        "product_name": "Acne Foaming Cream Cleanser",
        "full_ingredients": (
            "Active: Benzoyl Peroxide 4%. Inactive: Water, Glycerin, Propylene "
            "Glycol, Cocamidopropyl Hydroxysultaine, Sodium C14-16 Olefin "
            "Sulfonate, Xanthan Gum, Potassium Hydroxide, Ceramide NP, Ceramide "
            "AP, Ceramide EOP, Carbomer, Niacinamide, Glycolic Acid, Sodium "
            "Chloride, Sodium Citrate, Sodium Hyaluronate, Sodium Lauroyl "
            "Lactylate, Sodium Hydroxide, Cholesterol, Phenoxyethanol, "
            "Propanediol, Citric Acid, Tetrasodium EDTA, Diethylhexyl Sodium "
            "Sulfosuccinate, Phytosphingosine, Ethylhexylglycerin, Benzoic Acid"
        ),
        "source": "https://www.cerave.com/skincare/cleansers/acne-benzoyl-peroxide-cleanser",
    },
    {
        "brand": "CeraVe",
        "product_name": "SA Smoothing Cleanser",
        "description": (
            "Cleanser with salicylic acid, ceramides and niacinamide for rough or "
            "congested skin. Ingredient list from CeraVe's South Africa label; the "
            "US version is sold as Renewing SA Cleanser."
        ),
        "full_ingredients": (
            "Aqua/Water, Sodium Lauroyl Sarcosinate, Cocamidopropyl "
            "Hydroxysultaine, Glycerin, Niacinamide, Gluconolactone, Sodium Methyl "
            "Cocoyl Taurate, PEG-150 Pentaerythrityl Tetrastearate, Ceramide NP, "
            "Ceramide AP, Ceramide EOP, Carbomer, Calcium Gluconate, Salicylic "
            "Acid, Sodium Benzoate, Sodium Lauroyl Lactylate, Cholesterol, "
            "Phenoxyethanol, Disodium EDTA, Tetrasodium EDTA, Hydrolyzed "
            "Hyaluronic Acid, Phytosphingosine, Xanthan Gum, Ethylhexylglycerin"
        ),
        "source": "https://africa.cerave.com/en/our-products/cleansers/sa-smoothing-cleanser",
    },
    {
        "brand": "Differin",
        "product_name": "Differin Gel (Adapalene Gel 0.1%)",
        "full_ingredients": (
            "Active: Adapalene 0.1%. Inactive: Carbomer 940, Edetate Disodium, "
            "Methylparaben, Poloxamer 182, Propylene Glycol, Purified Water, "
            "Sodium Hydroxide. May contain Hydrochloric Acid to adjust pH"
        ),
        "source": "https://differin.com/shop/differin-gel/3029949.html",
    },
    {
        "brand": "La Roche-Posay",
        "product_name": "Effaclar Adapalene Gel 0.1%",
        "full_ingredients": (
            "Active: Adapalene 0.1%. Inactive: Carbomer Homopolymer, Edetate "
            "Disodium, Methylparaben, Poloxamer 182, Propylene Glycol, Purified "
            "Water, Sodium Hydroxide"
        ),
        "source": "https://www.laroche-posay.us/our-products/face/acne-products/effaclar-adapalene-gel-0.1%25-topical-retinoid-for-acne-3606000527553.html",
    },
    {
        "brand": "The Ordinary",
        "product_name": "Azelaic Acid Suspension 10%",
        "full_ingredients": (
            "Aqua (Water), Isodecyl Neopentanoate, Dimethicone, Azelaic Acid, "
            "Dimethicone/Bis-Isobutyl PPG-20 Crosspolymer, Dimethyl Isosorbide, "
            "Hydroxyethyl Acrylate/Sodium Acryloyldimethyl Taurate Copolymer, "
            "Polysilicone-11, Isohexadecane, Tocopherol, Trisodium "
            "Ethylenediamine Disuccinate, Isoceteth-20, Polysorbate 60, "
            "Triethanolamine, Ethoxydiglycol, Phenoxyethanol, Chlorphenesin"
        ),
        "source": "https://theordinary.com/en-us/azelaic-acid-suspension-10-brightening-serum-100407.html",
    },
    {
        "brand": "The Ordinary",
        "product_name": "Retinol 0.5% in Squalane",
        "full_ingredients": (
            "Squalane, Caprylic/Capric Triglyceride, Simmondsia Chinensis "
            "(Jojoba) Seed Oil, Retinol, Solanum Lycopersicum (Tomato) Fruit "
            "Extract, Rosmarinus Officinalis (Rosemary) Leaf Extract, "
            "Hydroxymethoxyphenyl Decanone, BHT"
        ),
        "source": "https://theordinary.com/en-us/retinol-05-in-squalane-serum-100440.html",
    },
    {
        "brand": "CeraVe",
        "product_name": "Resurfacing Retinol Serum",
        "full_ingredients": (
            "Aqua/Water, Propanediol, Dimethicone, Cetearyl Ethylhexanoate, "
            "Niacinamide, Ammonium Polyacryloyldimethyl Taurate, Dipotassium "
            "Glycyrrhizate, Hydrogenated Lecithin, Potassium Phosphate, Ceramide "
            "NP, Ceramide AP, Ceramide EOP, Carbomer, Cetearyl Alcohol, "
            "Behentrimonium Methosulfate, Dimethiconol, Lecithin, Sodium Citrate, "
            "Retinol, Sodium Hyaluronate, Sodium Lauroyl Lactylate, Cholesterol, "
            "Phenoxyethanol, Alcohol, Isopropyl Myristate, Caprylyl Glycol, Citric "
            "Acid, Trisodium Ethylenediamine Disuccinate, Pentylene Glycol, "
            "Phytosphingosine, Xanthan Gum, Polysorbate 20, Ethylhexylglycerin"
        ),
        "source": "https://www.cerave.com/skincare/facial-serums/resurfacing-retinol-serum",
    },
    {
        "brand": "CeraVe",
        "product_name": "Moisturizing Cream",
        "full_ingredients": (
            "Aqua/Water, Glycerin, Cetearyl Alcohol, Caprylic/Capric Triglyceride, "
            "Cetyl Alcohol, Ceteareth-20, Petrolatum, Potassium Phosphate, "
            "Ceramide NP, Ceramide AP, Ceramide EOP, Carbomer, Dimethicone, "
            "Behentrimonium Methosulfate, Sodium Lauroyl Lactylate, Sodium "
            "Hyaluronate, Cholesterol, Phenoxyethanol, Disodium EDTA, Dipotassium "
            "Phosphate, Tocopherol, Phytosphingosine, Xanthan Gum, "
            "Ethylhexylglycerin"
        ),
        "source": "https://www.cerave.com/skincare/moisturizers/moisturizing-cream",
    },
    {
        "brand": "Beauty of Joseon",
        "product_name": "Glow Serum Niaciamade",
        "new_name": "Glow Serum: Propolis + Niacinamide",
    },
]


def parse_keys(value) -> list[str]:
    if not value:
        return []
    try:
        data = json.loads(value)
    except ValueError:
        return [part.strip() for part in str(value).split(",") if part.strip()]
    return [str(item).strip() for item in data if str(item).strip()] if isinstance(data, list) else []


_NAME_PATTERNS = {
    tag: [_term_pattern(term) for term in entry["search_terms"]]
    for tag, entry in INGREDIENT_TAGS.items()
}


def name_tags(name: str) -> set[str]:
    """Tags a product name states outright, e.g. "SPF 46" or "2% BHA"."""
    return {tag for tag, patterns in _NAME_PATTERNS.items() if any(p.search(name or "") for p in patterns)}


def reconcile_tags(keys: list[str], full_ingredients: str, name: str) -> list[str]:
    supported = set(detect_tags(full_ingredients)) | name_tags(name)
    canonical_names = {entry["name"] for entry in INGREDIENT_TAGS.values()}
    kept = [k for k in keys if k not in canonical_names or tag_for(k) in supported]
    present = {tag_for(k) for k in kept if k in canonical_names}
    for tag in [*detect_tags(full_ingredients), *sorted(name_tags(name))]:
        if tag not in present:
            present.add(tag)
            kept.append(INGREDIENT_TAGS[tag]["name"])
    return kept


def norm(value) -> str:
    return re.sub(r"[^a-z0-9]", "", str(value or "").lower())


def plan(products: list[dict], deactivate_duplicates: bool) -> list[tuple[int, dict, list[str]]]:
    verified = {(norm(v["brand"]), norm(v["product_name"])): v for v in VERIFIED_PRODUCTS}
    changes = []
    for product in products:
        update: dict = {}
        notes: list[str] = []
        name = product["product_name"]
        full = product["full_ingredients"] or ""
        entry = verified.get((norm(product["brand"]), norm(name)))
        if entry:
            if entry.get("new_name") and entry["new_name"] != name:
                update["product_name"] = name = entry["new_name"]
                notes.append(f"rename -> {name!r}")
            if entry.get("description") and entry["description"] + LABEL_NOTE != product["description"] \
                    and entry["description"] != product["description"]:
                desc = entry["description"] + ("" if entry.get("full_ingredients") else LABEL_NOTE)
                update["description"] = desc
                notes.append("description corrected")
            if entry.get("full_ingredients") and not full.strip():
                update["full_ingredients"] = full = entry["full_ingredients"]
                notes.append(f"full_ingredients filled from {entry['source']}")
                if (product["description"] or "").endswith(LABEL_NOTE) and "description" not in update:
                    update["description"] = product["description"][: -len(LABEL_NOTE)]
        keys = parse_keys(product["key_ingredients"])
        if full.strip():
            new_keys = reconcile_tags(keys, full, name)
            if new_keys != keys:
                removed = [k for k in keys if k not in new_keys]
                added = [k for k in new_keys if k not in keys]
                update["key_ingredients"] = json.dumps(new_keys) if new_keys else None
                if removed:
                    notes.append(f"remove tags {removed} (not in ingredient list or name)")
                if added:
                    notes.append(f"add tags {added} (found in ingredient list or name)")
        if update:
            changes.append((product["product_id"], update, notes))

    seen: dict[tuple[str, str], dict] = {}
    for product in sorted(products, key=lambda p: p["product_id"]):
        key = (norm(product["brand"]), norm(product["product_name"]))
        if key in seen and product["is_active"]:
            first = seen[key]
            note = f"duplicate of #{first['product_id']}"
            if deactivate_duplicates:
                changes.append((product["product_id"], {"is_active": 0}, [note + ", deactivate"]))
            else:
                changes.append((product["product_id"], {}, [note + " (report only; use --deactivate-duplicates)"]))
        seen.setdefault(key, product)
    return changes


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--apply", action="store_true", help="Write the changes (default is a dry run)")
    parser.add_argument("--deactivate-duplicates", action="store_true",
                        help="Set is_active = 0 on the newer copy of each brand + name duplicate")
    args = parser.parse_args()

    with database_connection(read_timeout=60) as connection:
        with connection.cursor() as cursor:
            cursor.execute(
                "SELECT product_id, product_name, brand, description, full_ingredients, "
                "CAST(key_ingredients AS CHAR) AS key_ingredients, is_active FROM products "
                "ORDER BY product_id"
            )
            products = cursor.fetchall()
            changes = plan(products, args.deactivate_duplicates)
            names = {p["product_id"]: f"{p['brand']} {p['product_name']}" for p in products}
            for product_id, update, notes in changes:
                print(f"#{product_id} {names[product_id]}")
                for note in notes:
                    print(f"    - {note}")
                if update:
                    assignments = ", ".join(f"{column} = %s" for column in update)
                    print(f"    UPDATE products SET {assignments} WHERE product_id = {product_id};")
            if args.apply:
                for product_id, update, _notes in changes:
                    if update:
                        assignments = ", ".join(f"{column} = %s" for column in update)
                        cursor.execute(
                            f"UPDATE products SET {assignments} WHERE product_id = %s",
                            (*update.values(), product_id),
                        )
                connection.commit()

    writes = sum(1 for _pid, update, _n in changes if update)
    print(f"\nProducts read: {len(products)}. Products to update: {writes}.")
    print("Applied." if args.apply else "Dry run: nothing written. Re-run with --apply to save.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
