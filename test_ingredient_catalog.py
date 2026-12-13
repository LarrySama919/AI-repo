"""Checks that AI ingredient recommendations link to Product Guide data."""

import json
import re
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

import ingredient_catalog as catalog
import user_api

ROOT = Path(__file__).resolve().parent


class IngredientCatalogTests(unittest.TestCase):
    def test_aliases_resolve_to_canonical_tags(self):
        cases = {
            "Niacinamide": "niacinamide",
            "vitamin B3": "niacinamide",
            "Nicotinamide": "niacinamide",
            "BHA": "salicylic-acid",
            "Betaine salicylate": "salicylic-acid",
            "Broad-spectrum sunscreen SPF 30+": "sunscreen",
            "broad spectrum sunscreen spf 30+": "sunscreen",
            "Ceramides": "ceramides",
            "ceramide": "ceramides",
            "Avena Sativa (Oat) Kernel Flour": "colloidal-oatmeal",
            "Avena Sativa": None,
            "retinaldehyde": "retinol",
            "zinc PCA": None,
        }
        for value, tag in cases.items():
            with self.subTest(value=value):
                self.assertEqual(catalog.tag_for(value), tag)

    def test_detects_inci_names_in_full_ingredient_lists(self):
        text = "Aqua, Ceramide NP, Avena Sativa (Oat) Kernel Flour, Zinc Oxide, Retinyl Palmitate"
        self.assertEqual(
            set(catalog.detect_tags(text)),
            {"ceramides", "colloidal-oatmeal", "sunscreen", "retinol"},
        )

    def test_oat_water_is_not_colloidal_oatmeal_and_eu_filters_are_sunscreen(self):
        self.assertEqual(catalog.detect_tags("Avena Sativa (Oat) Seed Water, Glycerin"), [])
        self.assertEqual(
            catalog.detect_tags("Water, Ethylhexyl Triazone, Bis-Ethylhexyloxyphenol Methoxyphenyl Triazine"),
            ["sunscreen"],
        )

    def test_bha_preservative_is_not_read_as_salicylic_acid(self):
        self.assertEqual(catalog.detect_tags("Water, Glycerin, BHA, Tocopherol"), [])

    def test_key_ingredients_use_canonical_names(self):
        self.assertEqual(
            catalog.canonical_key_ingredients(
                ["niacinamide", "Nicotinamide", "Zinc PCA", "NIACINAMIDE"],
                "Water, Salicylic Acid",
            ),
            ["Niacinamide", "Nicotinamide", "Zinc PCA", "Salicylic acid"],
        )

    def test_saved_scan_ingredients_gain_tags_on_read(self):
        saved = json.dumps([{"ingredient": "Ceramides", "why": "Barrier"}, {"ingredient": "Other"}])
        first, second = user_api._ingredients_from_text(saved)
        self.assertEqual(first["tag"], "ceramides")
        self.assertIn("ceramide", first["search_terms"])
        self.assertNotIn("tag", second)


def guidance_ingredients() -> set[str]:
    """Ingredient names in main._INGREDIENT_GUIDANCE, read without loading TensorFlow."""
    source = (ROOT / "main.py").read_text(encoding="utf-8")
    block = source.split("_INGREDIENT_GUIDANCE = {", 1)[1].split("\n}\n", 1)[0]
    return set(re.findall(r'\("([^"]+)",\s*"', block))


class CoverageTests(unittest.TestCase):
    def test_every_recommended_ingredient_has_a_tag(self):
        names = guidance_ingredients()
        self.assertEqual(len(names), 9)
        for name in names:
            with self.subTest(name=name):
                self.assertIsNotNone(catalog.tag_for(name))

    def test_seed_gives_every_recommended_ingredient_two_products(self):
        seed = (ROOT / "product_catalog_seed.sql").read_text(encoding="utf-8")
        self.assertNotRegex(seed, r"\(product_name, brand, category, ")
        counts = {name: 0 for name in guidance_ingredients()}
        for key_list in re.findall(r"'(\[[^']*\])', 1\n", seed):
            for name in json.loads(key_list):
                if name in counts:
                    counts[name] += 1
        for name, count in counts.items():
            with self.subTest(name=name):
                self.assertGreaterEqual(count, 2)


class ProductSearchTests(unittest.TestCase):
    def test_product_search_expands_aliases(self):
        import main  # noqa: PLC0415 - loads models, so imported only here

        connection = MagicMock()
        cursor = connection.cursor.return_value.__enter__.return_value
        cursor.fetchall.return_value = []
        context = MagicMock()
        context.__enter__.return_value = connection
        with patch.object(main, "database_connection", return_value=context):
            main.get_category_products(category_id=None, ingredient="Ceramides")
        query, params = cursor.execute.call_args.args
        self.assertIn("key_ingredients", query)
        self.assertEqual(params, ("%ceramide%", "%ceramide%"))

        with patch.object(main, "database_connection", return_value=context):
            main.get_category_products(category_id=None, ingredient="Salicylic acid")
        _query, params = cursor.execute.call_args.args
        self.assertIn("%bha%", params)
        self.assertIn("%willow bark%", params)

        recommendations = main._ingredient_recommendations("Redness")
        self.assertEqual([item["tag"] for item in recommendations], ["ceramides", "colloidal-oatmeal"])
        self.assertTrue(all({"ingredient", "why", "tag", "search_terms"} <= set(item) for item in recommendations))


if __name__ == "__main__":
    unittest.main()
