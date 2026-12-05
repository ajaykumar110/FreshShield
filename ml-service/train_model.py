"""
FreshShield risk model training.

The model classifies a telemetry reading into one of five transport
condition classes:

    NORMAL               - everything within the fruit's limits
    ENVIRONMENTAL_STRESS - temperature / humidity / ethylene abuse
    MECHANICAL_STRESS    - shock / sustained vibration
    SECURITY_EVENT       - crate opened (plus any co-occurring deviation)
    HIGH_RISK            - multiple severe deviations at once

Labelling strategy: the training set is SYNTHETIC, generated from the
physics of each class relative to fruit-specific thresholds (the same
thresholds the rule engine uses). We deliberately do NOT train on the
`alertStatus` strings carried inside incoming telemetry: those are produced
upstream (possibly by simulators or earlier AI output) and are not verified
ground truth. Generating from first principles gives a model whose labels
are correct by construction, while still learning smooth decision
boundaries (it generalises to borderline readings the rules handle crudely).

Features are DEVIATION-BASED (how far outside the fruit's window a value
is), so one model serves every fruit type.

Run:  python train_model.py
Outputs: model.joblib + model_meta.json
"""
import json
import numpy as np
import pandas as pd
from joblib import dump
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import classification_report
from sklearn.model_selection import train_test_split

rng = np.random.default_rng(42)

CLASSES = ["NORMAL", "ENVIRONMENTAL_STRESS", "MECHANICAL_STRESS", "SECURITY_EVENT", "HIGH_RISK"]

FEATURES = [
    "temp_dev",        # degrees outside [tempMin, tempMax] (0 if inside)
    "hum_dev",         # % outside humidity window
    "vib_ratio",       # vibration / maxVibration
    "shock_ratio",     # shock / maxShock
    "ethylene_ratio",  # ethylene / ethyleneCritical
    "weight_dev_pct",  # |weight-base|/base * 100
    "crate_open",      # 0/1
]


def sample(n, kind):
    """Generate n feature rows for a given class."""
    def inside(n):
        return dict(
            temp_dev=np.abs(rng.normal(0, 0.15, n)) * (rng.random(n) < 0.1),
            hum_dev=np.abs(rng.normal(0, 0.4, n)) * (rng.random(n) < 0.1),
            vib_ratio=rng.uniform(0.05, 0.6, n),
            shock_ratio=rng.uniform(0.1, 0.7, n),
            ethylene_ratio=rng.uniform(0.02, 0.5, n),
            weight_dev_pct=np.abs(rng.normal(0, 1.0, n)),
            crate_open=np.zeros(n),
        )

    f = inside(n)
    if kind == "NORMAL":
        pass
    elif kind == "ENVIRONMENTAL_STRESS":
        pick = rng.integers(0, 3, n)
        f["temp_dev"] = np.where(pick == 0, rng.uniform(1.0, 8.0, n), f["temp_dev"])
        f["hum_dev"] = np.where(pick == 1, rng.uniform(3.0, 15.0, n), f["hum_dev"])
        f["ethylene_ratio"] = np.where(pick == 2, rng.uniform(0.8, 2.5, n), f["ethylene_ratio"])
        # often correlated: warm fruit emits more ethylene
        f["ethylene_ratio"] += np.where(pick == 0, rng.uniform(0, 0.6, n), 0)
    elif kind == "MECHANICAL_STRESS":
        pick = rng.integers(0, 2, n)
        f["shock_ratio"] = np.where(pick == 0, rng.uniform(1.1, 2.8, n), f["shock_ratio"])
        f["vib_ratio"] = np.where(pick == 1, rng.uniform(1.05, 2.0, n), rng.uniform(0.6, 1.3, n))
    elif kind == "SECURITY_EVENT":
        f["crate_open"] = np.ones(n)
        f["weight_dev_pct"] = np.where(rng.random(n) < 0.4, rng.uniform(5, 15, n), f["weight_dev_pct"])
    elif kind == "HIGH_RISK":
        f["temp_dev"] = rng.uniform(3.0, 10.0, n)
        f["ethylene_ratio"] = rng.uniform(1.0, 3.0, n)
        f["shock_ratio"] = rng.uniform(0.8, 2.5, n)
        f["vib_ratio"] = rng.uniform(0.8, 2.0, n)
        f["hum_dev"] = rng.uniform(0, 12, n)
        f["weight_dev_pct"] = np.where(rng.random(n) < 0.5, rng.uniform(4, 12, n), f["weight_dev_pct"])
    df = pd.DataFrame(f)[FEATURES]
    df["label"] = kind
    return df


def main():
    per_class = 6000
    data = pd.concat([sample(per_class, c) for c in CLASSES], ignore_index=True)
    X, y = data[FEATURES], data["label"]
    Xtr, Xte, ytr, yte = train_test_split(X, y, test_size=0.2, stratify=y, random_state=42)

    model = RandomForestClassifier(
        n_estimators=200, max_depth=12, min_samples_leaf=5,
        class_weight="balanced", random_state=42, n_jobs=-1
    )
    model.fit(Xtr, ytr)

    print(classification_report(yte, model.predict(Xte)))

    dump(model, "model.joblib")
    meta = {
        "features": FEATURES,
        "classes": list(model.classes_),
        "feature_importances": dict(zip(FEATURES, [round(float(v), 4) for v in model.feature_importances_])),
        "trained_rows": len(data),
    }
    with open("model_meta.json", "w") as fh:
        json.dump(meta, fh, indent=2)
    print("Saved model.joblib + model_meta.json")


if __name__ == "__main__":
    main()
