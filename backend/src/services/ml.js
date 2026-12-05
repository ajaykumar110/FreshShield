/** Client for the Python FastAPI ML service. */
const axios = require('axios');
const config = require('../config');

async function predict(reading, shipment) {
  const t = shipment.thresholds || {};
  const body = {
    foodType: shipment.foodType || reading.foodType || 'Unknown',
    temperature: reading.temperature,
    humidity: reading.humidity,
    vibration: reading.vibration,
    shockMagnitude: reading.shockMagnitude,
    weight: reading.weight,
    ethylene: reading.ethylene,
    crateOpen: reading.crateStatus === 'OPEN',
    thresholds: {
      tempMin: t.tempMin, tempMax: t.tempMax,
      humidityMin: t.humidityMin, humidityMax: t.humidityMax,
      maxShock: t.maxShock, maxVibration: t.maxVibration,
      ethyleneWarn: t.ethyleneWarn, ethyleneCritical: t.ethyleneCritical
    },
    baseWeightKg: shipment.baseWeightKg || null
  };
  const res = await axios.post(`${config.mlUrl}/predict`, body, { timeout: 4000 });
  return res.data; // { predictedClass, riskScore, riskCategory, confidence, contributingFactors, recommendations }
}

module.exports = { predict };
