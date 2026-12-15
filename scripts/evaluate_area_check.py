"""Measure the photo area check on local dataset images.

For each image group it prints the per-area probabilities and, for every scan
mode, how often the photo would be rejected as a mismatch. Use it to tune
AREA_PROMPTS and the thresholds in area_check.py.

    .venv/Scripts/python.exe scripts/evaluate_area_check.py --per-group 60
"""

from __future__ import annotations

import argparse
import random
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import area_check  # noqa: E402

IMAGE_SUFFIXES = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}

# group name -> (folder, scan mode the photos belong to, or None for unrelated photos)
GROUPS = {
    "face": (ROOT / "dataset/facial_skin_concerns/rgb_images_v2", "skincare"),
    "skin_mark": (ROOT / "dataset/Skin Cancer MNIST HAM10000/HAM10000_images_part_1", "condition"),
    "hair": (ROOT / "dataset/Hair Diseases/Hair Diseases/test", "hair"),
    "nail": (ROOT / "dataset/Nail Disease Detection/data/validation", "nail"),
    "unrelated": (ROOT / "dataset/facial_skin_concerns/rgb_unknown_test", None),
}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--per-group", type=int, default=60)
    parser.add_argument("--seed", type=int, default=7)
    parser.add_argument("--extra", type=Path, action="append", default=[],
                        help="Extra folder of unrelated photos (repeatable).")
    args = parser.parse_args()
    random.seed(args.seed)

    groups = dict(GROUPS)
    for index, folder in enumerate(args.extra):
        groups[f"extra{index + 1}"] = (folder, None)

    model = area_check.load_model()
    if model is None:
        raise SystemExit("The area check model could not be loaded.")
    thresholds = area_check.AreaThresholds.from_env()
    modes = list(area_check.MODE_ACCEPTS)
    print(f"Thresholds: {thresholds}\n")
    header = f"{'group':<11}{'n':>4}  " + "  ".join(f"{m:>9}" for m in modes) + "   top areas"
    print(header)
    for name, (folder, own_mode) in groups.items():
        if not folder.is_dir():
            print(f"{name:<11}  (missing: {folder})")
            continue
        files = [p for p in folder.rglob("*") if p.suffix.lower() in IMAGE_SUFFIXES]
        if not files:
            print(f"{name:<11}  (no images)")
            continue
        files = random.sample(files, min(args.per_group, len(files)))
        rejected = {mode: 0 for mode in modes}
        top_counts: dict[str, int] = {}
        for path in files:
            with Image.open(path) as image:
                scores = model.area_scores(image.convert("RGB"))
            top = max(scores, key=scores.get)
            top_counts[top] = top_counts.get(top, 0) + 1
            for mode in modes:
                if area_check.decide(mode, scores, thresholds).is_mismatch:
                    rejected[mode] += 1
        cells = []
        for mode in modes:
            rate = rejected[mode] / len(files)
            marker = "*" if mode == own_mode else " "
            cells.append(f"{rate:>8.0%}{marker}")
        tops = ", ".join(f"{k}:{v}" for k, v in sorted(top_counts.items(), key=lambda kv: -kv[1]))
        print(f"{name:<11}{len(files):>4}  " + "  ".join(cells) + f"   {tops}")
    print("\nCells show the share of photos rejected as a mismatch for each scan mode.")
    print("* marks the photo's own scan: that rate should be close to 0%; the others high.")


if __name__ == "__main__":
    main()
