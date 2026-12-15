# Skinwise

Skinwise is an educational image project with three separate classifiers and a browser dashboard. It is not a medical device and does not diagnose conditions.

## Run locally (Windows PowerShell)

TensorFlow officially supports Python 3.10–3.13. Python 3.12 is a good choice for a clean setup.

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
python -m uvicorn main:app --reload
```

Open the dashboard at <http://127.0.0.1:8000/frontend/User/dashboard.html>. The API status is at <http://127.0.0.1:8000/>. The root-level model files `skin_disease_model.keras` and `skin_cosmetic_model.keras` are loaded separately by the API.

The same `main:app` server also serves the Admin dashboard API.
Start only this server; the dashboards use the same origin and do not require a
second API process or a separate port.

## TiDB database connection

The password in the credential screenshot should be considered exposed. Ask the
database owner to reset it before connecting, then use only the rotated value.
Install dependencies from `requirements.txt` and copy the placeholder template:

```powershell
Copy-Item .env.example .env
New-Item -ItemType Directory -Force certs
```

Fill `.env` using the fresh TiDB connection details. Use the full TiDB username
(including its prefix) and keep the password quoted because it may contain
special characters. `.env` is ignored by Git; do not share or commit it.

Download the CA certificate from TiDB's Connect dialog. Set `DB_SSL_CA` to
its absolute path (use forward slashes on Windows), or place it at
`certs/isrgrootx1.pem`. Relative paths resolve from the repository root.
The connection verifies the CA and server hostname and requires TLS.
`.env` files and `certs/` are ignored by Git. Never put secrets in frontend JS.
If the connection is rejected, ask the database owner to confirm that this
computer's public IP is allowed by the TiDB cluster's network access settings.

### User registration and login

Set `AUTH_TOKEN_SECRET` and `OTP_SECRET` in `.env` to independent random values
(at least 32 bytes each); do not reuse the database password. Generate each
with:

```powershell
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

Set `GMAIL_ADDRESS` and `GMAIL_APP_PASSWORD` to a Gmail sender and its app
password; these are used to deliver one-time verification codes. Keep all four
values private and restart the API after changing `.env`.

The API exposes `POST /api/auth/register` with JSON `{ "full_name": "...",
"email": "...", "password": "..." }` and `POST /api/auth/login` with
`{ "email": "...", "password": "..." }`. New passwords (register, reset and
change) must be 8–128 characters and include a lowercase letter, an uppercase
letter, a number and a special character. After valid credentials, the API emails a one-time code; submit it
to `POST /api/auth/verify` to complete registration or sign-in. Passwords are
stored as scrypt hashes, and database access uses parameterized SQL and
verified TLS. New accounts use the database defaults
(`role=user`, `email_verified=0`, `account_status=active`); clients cannot
choose their role. Duplicate registration returns 409 and invalid credentials
return a generic 401. Backend dependency failures return 503 to the browser
and are logged server-side for diagnosis. Apply rate limiting before exposing
these endpoints publicly.

Read-only connection check, without loading TensorFlow models:

```powershell
.\.venv\Scripts\python.exe database.py
```

After starting the API, `GET /api/health/database` returns a generic health
response (503 on failure). Restart the API after editing `.env`.
Offline checks: `python -m unittest test_database -v`.

Use `database_connection()` in synchronous backend routes; it closes and rolls
back uncommitted work on exit. Writes need an explicit `connection.commit()`.
Use parameterized SQL (`cursor.execute(sql, params)`). No tables are created or
changed automatically. Prediction history, login and reviews are not yet wired
to database persistence. Before comparison writes are added, validate that the
before/after analyses differ and belong to the requesting user; the TiDB schema
does not have `chk_comparison_different`.

### Product ingredients column

Before deploying the admin product ingredients feature, run
[`migrations/20261127_add_product_ingredients.sql`](./migrations/20261127_add_product_ingredients.sql)
once against the TiDB database. The API does not change the schema automatically.
The Admin catalog uses category IDs and the `full_ingredients`/`key_ingredients`
columns; the current product schema has no price or currency fields, so Admin
does not collect or display prices.
The Admin product catalog first groups product categories into four
code-defined areas. These areas are not database categories; add newly created
product category names to the matching static mapping in
`frontend/Admin/admin.js` for them to appear under an area.

### Dermatologist directory contacts

Apply [doctors_clinic_contacts.sql](./doctors_clinic_contacts.sql) to TiDB before
running the updated directory API. On a fresh database, first run `doctors.sql`,
`doctors_yangon.sql`, `doctors_yangon_contacts.sql`, and `doctors_regional.sql`
in that order to populate the directory. The contact migration can be rerun
and fills missing contact fields on the public listings.

For an existing database, update the directory API before applying
[doctors_drop_township_mm.sql](./doctors_drop_township_mm.sql). The directory
uses the `township` column for display and filtering.

### Session expiry

Before deploying the session expiry change, run these statements once against
an existing TiDB database:

```sql
ALTER TABLE skinwise.user_sessions
    MODIFY COLUMN expires_at DATETIME NULL;

UPDATE skinwise.user_sessions AS s
JOIN skinwise.users AS u ON u.user_id = s.user_id
SET s.expires_at = NULL
WHERE u.role = 'user' AND s.revoked_at IS NULL;
```

Regular-user sessions expire after 1 day, or 7 days with “Remember me”, and
are also revoked by logout, password reset, or account deactivation. Admin
sessions expire after 30 minutes of inactivity. “Remember me” controls whether a
user session survives closing the browser.

## Datasets and models

The project has separate model artifacts for lesion, facial concern, hair/scalp, and nail images:

1. **HAM10000** — 10,015 dermatoscopic images across 7 lesion classes. It backs `skin_disease_model.keras` for the condition-analysis path.
2. **Facial Skin (Acne, Pigmentation, Pores, Wrinkles)** — 4,233 labeled images downloaded from Kaggle under the dataset's listed Apache 2.0 license. Exact duplicate images were removed before splitting; 4,094 unique images remained after removing duplicates and conflicting-label copies. These were split into 3,275 training, 409 validation and 410 held-out test images. It backs `skin_cosmetic_model.keras`, a separate 8-class classifier. The current saved report records 85.1% accuracy on that held-out split; this is not clinical validation.
3. **Hair Diseases** — backs a separate ten-class scalp/hair classifier. Folder labels and reported test metrics are educational dataset results, not clinical validation.
4. **Nail Disease Detection** — six folder-labeled classes in the nail dataset. The nail model was trained from the supplied train/validation split; its 88.6% validation accuracy is based on only 88 images, with no independent test split.


The cosmetic model reuses the frozen MobileNetV2 feature backbone contained in the existing lesion model and trains a new classification head. The saved training report records its class counts, split sizes, per-class metrics and held-out test results.

The cosmetic dataset includes separate blackheads, dark spots and broad pigmentation labels. The old `pigmentation` images must not be copied or randomly divided into melasma/non-melasma classes. Review them individually: put confirmed cases in `melasma`, confirmed non-melasma cases in `other pigmentation`, and leave uncertain images out of the training folders. If both a new `melasma` folder and the old broad `pigmentation` folder remain, the training script stops with an explanation. MEMI-DS is a research melasma segmentation dataset with 716 annotated images; its masks are useful for locating regions, but it is not a ready-made melasma-vs-other classifier. Review access and license terms before use. Folder labels are not a substitute for clinical validation.

Use this structure for the facial concern data. The class folder names become the model labels. Keep the out-of-distribution (OOD) examples separate from the class folders; they are only used to tune and evaluate the Unknown/Uncertain gate.

```text
dataset/facial_skin_concerns/
  images/
    dark spots/
    inflammatory acne/
    non inflammatory acne black heads/   # add more verified blackhead photos here
    non inflammatory acne white heads/
    melasma/                              # only verified melasma examples
    other pigmentation/                   # only reviewed, non-melasma examples
    pores/
    Redness/
    wrinkles/
    _unreviewed_pigmentation/             # excluded; never treated as a class
  unknown_calibration/                    # representative unsupported/OOD images
  unknown_test/                           # separate OOD examples for final evaluation
```

The `images/` class set should not contain both the legacy broad `pigmentation/` class and `melasma/`. The script ignores class folders starting with `_`, so unreviewed data can be retained there while it is awaiting reliable labels. Add only images whose labels and usage rights are clear. For stronger evaluation, keep images from the same person/source together in a single split; do not let near-duplicates cross splits.

If using MEMI-DS, keep its source photos and segmentation masks outside the class folders. The current classifier loader treats every image under a class folder as a separate classification photograph; it would incorrectly learn from mask files placed there. To train a classifier from MEMI-DS, first create documented image-level labels and suitable non-melasma examples. To use the masks for region localization, build and evaluate a separate segmentation model.

Amazon Beauty is an optional source in `eda.py` for product and review analysis. It is not an image dataset, is not stored locally in this project, and was not used to train either classifier.

## Train the models

The User dashboard routes facial skin and lesion photos to POST /api/analyze-skin, and hair/scalp and nail photos to POST /api/predict. Facial skin results use the cosmetic classifier's image label to provide general ingredient names and reasons; product images are not part of scan recommendations. Blurry, tiny, unsupported, or low-signal inputs receive a re-upload warning. The lesion model's closest label is shown as uncertain until its OOD acceptance threshold has been calibrated.

HAM10000 model training and comparison:

```powershell
python train_model.py
```

This compares a custom CNN with MobileNetV2 and saves the validation-selected model to `skin_disease_model.keras`. It expects HAM10000 metadata and images in `dataset/Skin Cancer MNIST HAM10000/`.

Cosmetic image classifier:

```powershell
python train_cosmetic_model.py --epochs 15 --batch-size 32 --max-ood-accept-rate 0.05
```

The script uses `dataset/facial_skin_concerns/images/`, normalizes mixed image formats to RGB, removes exact duplicates and conflicting-label copies, creates stratified train/validation/test splits, trains the classifier and writes the model, labels, report, and `skin_cosmetic_threshold.json`. It requires separate `unknown_calibration/` and `unknown_test/` images. Use diverse unsupported inputs from the same intended camera workflow, such as normal skin, untrained skin conditions, non-skin photos, and unusable/blurry images. The threshold is chosen on the known validation and OOD calibration sets to limit the observed OOD acceptance rate (default target 5%) while retaining as many known validation images as possible. The untouched OOD test folder reports how often the gate rejects unsupported images. Generated normalized image caches stay under `dataset/facial_skin_concerns/` and are rebuilt by the script.

At inference, the cosmetic API returns `predicted_class: "unknown"` when its top softmax score is below the calibrated threshold; `candidate_class` preserves the model's top label for explanation. This maximum-softmax gate is a heuristic: it only measures behavior on the supplied OOD examples and cannot guarantee that every unfamiliar image will be rejected. The condition/lesion model still needs its own separately calibrated OOD threshold before it can make an equivalent Unknown/Uncertain claim.

Hair/scalp image classifier retraining:

```powershell
python train_hair_model.py --epochs 15 --batch-size 32
```

It reads the prepared train, validation, and test splits under `dataset/Hair Diseases/` and writes `skin_hair_disease_model.keras`, `skin_hair_labels.json`, and `skin_hair_training_report.json`.

Nail image classifier retraining: python train_nail_model.py --epochs 15 --batch-size 32. It reads the nail dataset train and validation folders and writes the nail model, label list, and validation report. Its runtime confidence floor is a heuristic, not a calibrated OOD gate.

## Safety and scope

- The cosmetic classifier's labels reflect its dataset folders, not medical diagnoses. Melasma should only appear as its own class after reliable per-image labeling; do not split the old broad pigmentation folder by guesswork.
- The seven-class lesion model's confidence is not a calibrated cancer probability. The interface must not display it as cancer risk.
- No model should be used to choose medical treatment or delay professional care. Seek a qualified clinician for concerning skin, hair or scalp symptoms.
- The dashboard stores report summaries in this browser's local storage. It currently has no accounts, cloud history, or connected product/review database; product listings and reviews are sample demo content.
