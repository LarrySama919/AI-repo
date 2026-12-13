"""Canonical ingredient tags shared by scan results, the Product Guide and Admin.

Each AI-recommended ingredient has one canonical tag, the display name the AI
shows, and search_terms: the names products commonly use for the same
ingredient on labels (INCI names, older names and close variants). The Product
Guide matches a scan ingredient against products with any of its search_terms,
and Admin stores key_ingredients using the display names below.
"""

from __future__ import annotations

import re

INGREDIENT_TAGS: dict[str, dict] = {
    "benzoyl-peroxide": {
        "name": "Benzoyl peroxide",
        "search_terms": ["benzoyl peroxide"],
    },
    "adapalene": {
        "name": "Adapalene",
        "search_terms": ["adapalene"],
    },
    "niacinamide": {
        "name": "Niacinamide",
        "search_terms": ["niacinamide", "nicotinamide", "vitamin b3"],
    },
    "salicylic-acid": {
        "name": "Salicylic acid",
        "search_terms": [
            "salicylic acid", "bha", "beta hydroxy acid", "betaine salicylate",
            "willow bark",
        ],
    },
    "sunscreen": {
        "name": "Broad-spectrum sunscreen SPF 30+",
        "search_terms": [
            "broad-spectrum sunscreen", "broad spectrum", "sunscreen", "spf",
            "zinc oxide", "titanium dioxide", "avobenzone", "octocrylene",
            "homosalate", "tinosorb", "uvinul",
            # INCI names of common EU/Asian UV filters
            "butyl methoxydibenzoylmethane", "ethylhexyl methoxycinnamate",
            "octinoxate", "octisalate", "ethylhexyl salicylate", "ethylhexyl triazone",
            "diethylamino hydroxybenzoyl hexyl benzoate",
            "bis-ethylhexyloxyphenol methoxyphenyl triazine",
            "methylene bis-benzotriazolyl tetramethylbutylphenol",
            "terephthalylidene dicamphor sulfonic acid", "drometrizole trisiloxane",
            "phenylbenzimidazole sulfonic acid",
            "methoxypropylamino cyclohexenylidene ethoxyethylcyanoacetate",
        ],
    },
    "azelaic-acid": {
        "name": "Azelaic acid",
        "search_terms": ["azelaic acid", "potassium azeloyl diglycinate"],
    },
    "ceramides": {
        "name": "Ceramides",
        "search_terms": ["ceramide"],
    },
    "colloidal-oatmeal": {
        "name": "Colloidal oatmeal",
        # Colloidal oatmeal is oat kernel flour; oat seed water or oat extracts
        # are different ingredients and are not matched.
        "search_terms": [
            "colloidal oatmeal", "avena sativa (oat) kernel flour",
            "avena sativa kernel flour", "oat kernel flour",
        ],
    },
    "retinol": {
        "name": "Retinol",
        "search_terms": [
            "retinol", "retinal", "retinaldehyde", "retinyl",
            "hydroxypinacolone retinoate",
        ],
    },
}


def _key(value: str) -> str:
    """Lowercase and collapse spacing/hyphens so 'Broad-Spectrum  SPF' == 'broad spectrum spf'."""
    return re.sub(r"[\s\-_]+", " ", str(value or "")).strip().casefold()


_LOOKUP: dict[str, str] = {}
for _tag, _entry in INGREDIENT_TAGS.items():
    for _alias in (_tag, _entry["name"], *_entry["search_terms"]):
        _LOOKUP.setdefault(_key(_alias), _tag)


def tag_for(value: str) -> str | None:
    """Return the canonical tag for a tag, display name or alias, or None."""
    return _LOOKUP.get(_key(value))


def ingredient_tag_payload(tag: str) -> dict:
    entry = INGREDIENT_TAGS[tag]
    return {"tag": tag, "name": entry["name"], "search_terms": list(entry["search_terms"])}


def all_ingredient_tags() -> list[dict]:
    return [ingredient_tag_payload(tag) for tag in INGREDIENT_TAGS]


def search_terms_for(value: str) -> list[str]:
    """Search terms for an ingredient query; unknown text searches as itself."""
    tag = tag_for(value)
    if tag is None:
        cleaned = str(value or "").strip()
        return [cleaned] if cleaned else []
    return list(INGREDIENT_TAGS[tag]["search_terms"])


def _term_pattern(term: str) -> re.Pattern:
    # Match at the start of a word, and let spaces/hyphens vary, so "ceramide"
    # finds "Ceramide NP" and "Ceramides", and "bha" does not match "abhaya".
    parts = [re.escape(part) for part in re.split(r"[\s\-_]+", term.strip()) if part]
    return re.compile(r"(?<![a-z0-9])" + r"[\s\-_]*".join(parts), re.IGNORECASE)


# Terms too ambiguous to read from a full INCI list: on labels "BHA" usually
# means the preservative butylated hydroxyanisole, not salicylic acid, and
# "spf"/"broad spectrum" are claims, not ingredients.
_DETECTION_SKIP = {"bha", "spf", "broad spectrum", "broad-spectrum sunscreen", "sunscreen"}

_PATTERNS = {
    tag: [
        _term_pattern(term) for term in entry["search_terms"]
        if term not in _DETECTION_SKIP
    ]
    for tag, entry in INGREDIENT_TAGS.items()
}


def detect_tags(text: str | None) -> list[str]:
    """Canonical tags whose search terms appear in a full ingredient list."""
    if not text:
        return []
    return [tag for tag, patterns in _PATTERNS.items() if any(p.search(text) for p in patterns)]


def canonical_key_ingredients(values: list[str], full_ingredients: str | None = None) -> list[str]:
    """Normalize key ingredients to the canonical names and drop duplicates.

    A value that is a canonical name in other casing/spacing is rewritten to
    that name. A known alias (e.g. "Nicotinamide") is kept as typed and the
    canonical name is added after it. Unknown ingredients are kept as typed.
    Canonical ingredients found in the full ingredient list are appended so
    the Product Guide can match them.
    """
    result: list[str] = []
    seen: set[str] = set()

    def add(name: str) -> None:
        key = _key(name)
        if key and key not in seen:
            seen.add(key)
            result.append(name)

    for value in values:
        value = str(value or "").strip()
        if not value:
            continue
        tag = tag_for(value)
        if tag is None:
            add(value)
            continue
        name = INGREDIENT_TAGS[tag]["name"]
        if _key(value) != _key(name) and _key(value) != _key(tag):
            add(value)
        add(name)
    for tag in detect_tags(full_ingredients):
        add(INGREDIENT_TAGS[tag]["name"])
    return result
