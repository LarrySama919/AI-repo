"""Train the nail image classifier from the bundled train/validation folders."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import tensorflow as tf
from sklearn.metrics import classification_report, confusion_matrix


PROJECT_DIR = Path(__file__).resolve().parent
DEFAULT_DATASET_DIR = PROJECT_DIR / "dataset" / "Nail Disease Detection" / "data"
BASE_MODEL_PATH = PROJECT_DIR / "skin_disease_model.keras"
IMAGE_SIZE = 128
SEED = 42
IMAGE_EXTENSIONS = {".bmp", ".gif", ".jpeg", ".jpg", ".png"}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset-dir", type=Path, default=DEFAULT_DATASET_DIR)
    parser.add_argument("--epochs", type=int, default=15)
    parser.add_argument("--batch-size", type=int, default=32)
    parser.add_argument("--model-path", type=Path, default=PROJECT_DIR / "nail_disease_model.keras")
    parser.add_argument("--labels-path", type=Path, default=PROJECT_DIR / "nail_disease_labels.json")
    parser.add_argument("--report-path", type=Path, default=PROJECT_DIR / "nail_disease_training_report.json")
    args = parser.parse_args()
    if args.epochs < 1 or args.batch_size < 1:
        parser.error("--epochs and --batch-size must be positive.")
    return args


def load_split(
    directory: Path, class_names: list[str], batch_size: int, training: bool
) -> tuple[tf.data.Dataset, dict[str, int]]:
    if not directory.is_dir():
        raise FileNotFoundError(f"Dataset split not found: {directory}")
    actual_classes = sorted(path.name for path in directory.iterdir() if path.is_dir())
    if actual_classes != class_names:
        raise ValueError(f"Class folders in {directory} do not match the training split.")
    counts = {
        name: sum(
            path.is_file() and path.suffix.lower() in IMAGE_EXTENSIONS
            for path in (directory / name).rglob("*")
        )
        for name in class_names
    }
    if any(count == 0 for count in counts.values()):
        raise ValueError(f"Every class in {directory} must contain images.")
    dataset = tf.keras.utils.image_dataset_from_directory(
        directory,
        labels="inferred",
        label_mode="int",
        class_names=class_names,
        image_size=(IMAGE_SIZE, IMAGE_SIZE),
        batch_size=batch_size,
        shuffle=training,
        seed=SEED if training else None,
    )
    dataset = dataset.map(
        lambda images, labels: (tf.cast(images, tf.float32) / 255.0, labels),
        num_parallel_calls=tf.data.AUTOTUNE,
    )
    return dataset.prefetch(tf.data.AUTOTUNE), counts


def build_model(class_names: list[str]) -> tf.keras.Model:
    if not BASE_MODEL_PATH.is_file():
        raise FileNotFoundError(f"Transfer-learning source not found: {BASE_MODEL_PATH}")
    source = tf.keras.models.load_model(BASE_MODEL_PATH, compile=False)
    backbone = source.get_layer("mobilenetv2_1.00_128")
    backbone.trainable = False
    inputs = tf.keras.Input(shape=(IMAGE_SIZE, IMAGE_SIZE, 3), name="image")
    x = tf.keras.layers.RandomFlip("horizontal", seed=SEED)(inputs)
    x = tf.keras.layers.RandomRotation(0.06, seed=SEED)(x)
    x = tf.keras.layers.RandomZoom(0.08, seed=SEED)(x)
    x = tf.keras.layers.Rescaling(scale=2.0, offset=-1.0, name="mobilenet_scaling")(x)
    x = backbone(x, training=False)
    x = tf.keras.layers.GlobalAveragePooling2D(name="feature_pool")(x)
    x = tf.keras.layers.Dropout(0.35, seed=SEED)(x)
    outputs = tf.keras.layers.Dense(len(class_names), activation="softmax", name="nail_class")(x)
    model = tf.keras.Model(inputs, outputs, name="skinwise_nail_classifier")
    model.compile(
        optimizer=tf.keras.optimizers.Adam(learning_rate=1e-3),
        loss="sparse_categorical_crossentropy",
        metrics=["accuracy"],
    )
    return model


def main() -> None:
    args = parse_args()
    tf.keras.utils.set_random_seed(SEED)
    train_dir = args.dataset_dir / "train"
    class_names = sorted(path.name for path in train_dir.iterdir() if path.is_dir())
    if len(class_names) < 2:
        raise ValueError(f"Expected at least two class folders in {train_dir}")
    train_data, train_counts = load_split(train_dir, class_names, args.batch_size, True)
    validation_data, validation_counts = load_split(
        args.dataset_dir / "validation", class_names, args.batch_size, False
    )
    model = build_model(class_names)
    model.fit(
        train_data,
        validation_data=validation_data,
        epochs=args.epochs,
        callbacks=[
            tf.keras.callbacks.EarlyStopping(
                monitor="val_loss", patience=4, restore_best_weights=True, verbose=1
            ),
            tf.keras.callbacks.ReduceLROnPlateau(
                monitor="val_loss", factor=0.5, patience=2, min_lr=1e-6, verbose=1
            ),
        ],
        verbose=1,
    )
    validation_loss, validation_accuracy = model.evaluate(validation_data, verbose=0)
    probabilities = model.predict(validation_data, verbose=0)
    true_labels = np.concatenate([labels.numpy() for _, labels in validation_data])
    predictions = np.argmax(probabilities, axis=1)
    indices = list(range(len(class_names)))
    report = classification_report(
        true_labels, predictions, labels=indices, target_names=class_names,
        output_dict=True, zero_division=0,
    )
    args.model_path.parent.mkdir(parents=True, exist_ok=True)
    args.labels_path.parent.mkdir(parents=True, exist_ok=True)
    args.report_path.parent.mkdir(parents=True, exist_ok=True)
    model.save(args.model_path)
    args.labels_path.write_text(json.dumps(class_names, indent=2), encoding="utf-8")
    try:
        dataset_reference = str(args.dataset_dir.resolve().relative_to(PROJECT_DIR))
    except ValueError:
        dataset_reference = str(args.dataset_dir.resolve())
    training_report = {
        "dataset": dataset_reference,
        "model": args.model_path.name,
        "labels": class_names,
        "image_size": IMAGE_SIZE,
        "seed": SEED,
        "epochs_requested": args.epochs,
        "train_counts": train_counts,
        "validation_counts": validation_counts,
        "validation_loss": float(validation_loss),
        "validation_accuracy": float(validation_accuracy),
        "validation_classification_report": report,
        "validation_confusion_matrix": confusion_matrix(
            true_labels, predictions, labels=indices
        ).tolist(),
        "limitations": [
            "The supplied dataset has train and validation splits, but no independent test split.",
            "Folder labels are not clinician-confirmed and validation performance is not clinical validation.",
            "The runtime confidence floor is a heuristic and is not calibrated for out-of-distribution rejection.",
            "The model is educational and is not a diagnosis or treatment recommendation.",
        ],
    }
    args.report_path.write_text(json.dumps(training_report, indent=2), encoding="utf-8")
    print(f"Saved nail model to {args.model_path}")
    print(f"Saved label list to {args.labels_path}")
    print(f"Saved validation report to {args.report_path}")


if __name__ == "__main__":
    main()
