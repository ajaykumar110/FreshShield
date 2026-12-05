"""
FreshShield ML service (FastAPI).

POST /predict receives one telemetry reading plus the shipment's configured
thresholds, converts it to deviation-based features (same transformation
used at training time), and returns:

    predictedClass       NORMAL | ENVIRONMENTAL_STRESS | MECHANICAL_STRESS
                         | SECURITY_EVENT | HIGH_RISK
    riskScore            0-100
    riskCategory         Normal | Low | Medium | High | Critical
    confidence           top-class probability
    contributingFactors  the feature deviations that drove the prediction
    recommendations      preventive actions matched to the detected issues

Run:  uvicorn app:app --host 0.0.0.0 --port 8000
(train first: python train_model.py)
"""
import json
import os
from typing import Optional

import numpy as np
import pandas as pd
from fastapi import FastAPI, HTTPException
from joblib import load
from pydantic import BaseModel, Field

HERE = os.path.dirname(os.path.abspath(__file__))
MODEL_PATH = os.path.join(HERE, "model.joblib")
META_PATH = os.path.join(HERE, "model_meta.json")

app = FastAPI(title="FreshShield ML Service", version="1.0.0")

model = None
meta = {}
if os.path.exists(MODEL_PATH):
    model = load(MODEL_PATH)
    with open(META_PATH) as fh:
        meta = json.load(fh)
else:
    print("WARNING: model.joblib not found. Run `python train_model.py` first.")


class Thresholds(BaseModel):
    tempMin: Optional[float] = None
    tempMax: Optional[float] = None
    humidityMin: Optional[float] = None
    humidityMax: Optional[float] = None
    maxShock: Optional[float] = 2.0
    maxVibration: Optional[float] = 0.25
    ethyleneWarn: Optional[float] = 3.0
    ethyleneCritical: Optional[float] = 6.0


class Reading(BaseModel):
    foodType: str = "Unknown"
    temperature: float = Field(..., ge=-30, le=60)
    humidity: float = Field(..., ge=0, le=100)
    vibration: float = Field(..., ge=0, le=20)
    shockMagnitude: float = Field(..., ge=0, le=50)
    weight: Optional[float] = None
    ethylene: Optional[float] = None
    crateOpen: bool = False
    thresholds: Thresholds = Thresholds()
    baseWeightKg: Optional[float] = None


# Risk weight per class: how bad that condition is on a 0-100 scale.
CLASS_RISK = {
    "NORMAL": 8,
    "ENVIRONMENTAL_STRESS": 55,
    "MECHANICAL_STRESS": 60,
    "SECURITY_EVENT": 70,
    "HIGH_RISK": 95,
}

RECS = {
    "temp_dev": "Check the cooling system and verify the fruit-specific temperature limit.",
    "hum_dev": "Inspect ventilation and moisture-control conditions.",
    "vib_ratio": "Check vehicle suspension and load securing.",
    "shock_ratio": "Inspect crate positioning and cushioning.",
    "ethylene_ratio": "Ventilate the cargo area and verify refrigeration; ethylene build-up accelerates ripening and spoilage.",
    "weight_dev_pct": "Verify crate contents; possible pilferage or load shift.",
    "crate_open": "Verify access authorization for this crate immediately.",
}

FACTOR_LABELS = {
    "temp_dev": "Temperature outside configured range",
    "hum_dev": "Humidity outside configured range",
    "vib_ratio": "Sustained vibration level",
    "shock_ratio": "Shock impact level",
    "ethylene_ratio": "Ethylene (ripening gas) concentration",
    "weight_dev_pct": "Weight deviation from expected load",
    "crate_open": "Crate opened",
}


def featurize(r: Reading) -> dict:
    t = r.thresholds
    temp_dev = 0.0
    if t.tempMax is not None and r.temperature > t.tempMax:
        temp_dev = r.temperature - t.tempMax
    elif t.tempMin is not None and r.temperature < t.tempMin:
        temp_dev = t.tempMin - r.temperature

    hum_dev = 0.0
    if t.humidityMax is not None and r.humidity > t.humidityMax:
        hum_dev = r.humidity - t.humidityMax
    elif t.humidityMin is not None and r.humidity < t.humidityMin:
        hum_dev = t.humidityMin - r.humidity

    vib_ratio = r.vibration / (t.maxVibration or 0.25)
    shock_ratio = r.shockMagnitude / (t.maxShock or 2.0)
    ethylene_ratio = (r.ethylene or 0.0) / (t.ethyleneCritical or 6.0)

    weight_dev_pct = 0.0
    if r.weight is not None and r.baseWeightKg:
        weight_dev_pct = abs(r.weight - r.baseWeightKg) / r.baseWeightKg * 100

    return {
        "temp_dev": round(temp_dev, 3),
        "hum_dev": round(hum_dev, 3),
        "vib_ratio": round(vib_ratio, 3),
        "shock_ratio": round(shock_ratio, 3),
        "ethylene_ratio": round(ethylene_ratio, 3),
        "weight_dev_pct": round(weight_dev_pct, 3),
        "crate_open": 1.0 if r.crateOpen else 0.0,
    }


def risk_category(score: float) -> str:
    if score < 20:
        return "Normal"
    if score < 40:
        return "Low"
    if score < 60:
        return "Medium"
    if score < 80:
        return "High"
    return "Critical"


@app.get("/health")
def health():
    return {"ok": True, "modelLoaded": model is not None, "classes": meta.get("classes", [])}


@app.post("/predict")
def predict(reading: Reading):
    if model is None:
        raise HTTPException(status_code=503, detail="Model not trained. Run train_model.py.")

    feats = featurize(reading)
    X = pd.DataFrame([feats])[meta["features"]]
    proba = model.predict_proba(X)[0]
    classes = list(model.classes_)
    top_idx = int(np.argmax(proba))
    predicted = classes[top_idx]
    confidence = float(proba[top_idx])

    # Risk score: probability-weighted blend of class severities.
    score = float(sum(p * CLASS_RISK[c] for p, c in zip(proba, classes)))
    score = max(0.0, min(100.0, score))

    # Contributing factors: features meaningfully deviating, ordered by severity.
    severity = {
        "temp_dev": feats["temp_dev"] / 3.0,
        "hum_dev": feats["hum_dev"] / 8.0,
        "vib_ratio": max(0.0, feats["vib_ratio"] - 0.8),
        "shock_ratio": max(0.0, feats["shock_ratio"] - 0.8),
        "ethylene_ratio": max(0.0, feats["ethylene_ratio"] - 0.6),
        "weight_dev_pct": feats["weight_dev_pct"] / 8.0,
        "crate_open": feats["crate_open"],
    }
    active = sorted(((k, v) for k, v in severity.items() if v > 0.05),
                    key=lambda kv: kv[1], reverse=True)
    factors = [{"factor": FACTOR_LABELS[k], "feature": k, "severity": round(min(v, 3.0), 2)}
               for k, v in active[:4]]
    recs = [RECS[k] for k, _ in active[:3]]
    if not recs:
        recs = ["Conditions are within configured limits. Continue monitoring."]

    return {
        "predictedClass": predicted,
        "riskScore": round(score, 1),
        "riskCategory": risk_category(score),
        "confidence": round(confidence, 3),
        "probabilities": {c: round(float(p), 3) for c, p in zip(classes, proba)},
        "contributingFactors": factors,
        "recommendations": recs,
        "features": feats,
    }
