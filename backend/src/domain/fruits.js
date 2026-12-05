/**
 * Default fruit-specific transport thresholds.
 * These are DEFAULTS applied at shipment creation; each shipment stores its
 * own copy which the admin can override, so changing a value here never
 * affects shipments already created.
 *
 * ethylene is measured in ppm.
 *  - producer: how much ethylene the fruit itself emits (high producers ripen
 *    themselves and neighbours faster).
 *  - warn / critical: ppm levels that trigger RIPENING_RISK / HIGH_ETHYLENE.
 */
const PROFILES = {
  Avocado:    { temp: [4, 10.5], humidity: [78, 90], maxShock: 2.0, maxVibration: 0.25, weightTolerancePct: 5, ethylene: { warn: 5,   critical: 10 },  producer: 'high' },
  Mango:      { temp: [8, 13],   humidity: [78, 90], maxShock: 2.0, maxVibration: 0.25, weightTolerancePct: 5, ethylene: { warn: 4,   critical: 8 },   producer: 'high' },
  Banana:     { temp: [12, 15],  humidity: [80, 95], maxShock: 2.0, maxVibration: 0.25, weightTolerancePct: 5, ethylene: { warn: 3,   critical: 6 },   producer: 'high' },
  Apple:      { temp: [1, 10.5], humidity: [80, 92], maxShock: 2.0, maxVibration: 0.25, weightTolerancePct: 5, ethylene: { warn: 6,   critical: 12 },  producer: 'high' },
  Grapes:     { temp: [0, 10],   humidity: [80, 92], maxShock: 1.8, maxVibration: 0.22, weightTolerancePct: 5, ethylene: { warn: 1,   critical: 2.5 }, producer: 'low' },
  Orange:     { temp: [4, 10.5], humidity: [80, 92], maxShock: 2.0, maxVibration: 0.25, weightTolerancePct: 5, ethylene: { warn: 1.5, critical: 3 },   producer: 'low' },
  Strawberry: { temp: [0, 9],    humidity: [82, 95], maxShock: 1.5, maxVibration: 0.2,  weightTolerancePct: 5, ethylene: { warn: 1,   critical: 2 },   producer: 'low' },
  Papaya:     { temp: [7, 13],   humidity: [80, 92], maxShock: 2.0, maxVibration: 0.25, weightTolerancePct: 5, ethylene: { warn: 4,   critical: 8 },   producer: 'high' },
  Kiwi:       { temp: [0, 10.5], humidity: [85, 95], maxShock: 2.0, maxVibration: 0.25, weightTolerancePct: 5, ethylene: { warn: 0.5, critical: 1.5 }, producer: 'low' },
  Pear:       { temp: [0, 10.5], humidity: [85, 95], maxShock: 2.0, maxVibration: 0.25, weightTolerancePct: 5, ethylene: { warn: 3,   critical: 6 },   producer: 'high' }
};

const DEFAULT = { temp: [4, 10.5], humidity: [78, 92], maxShock: 2.0, maxVibration: 0.25, weightTolerancePct: 5, ethylene: { warn: 3, critical: 6 }, producer: 'medium' };

function profileFor(foodType) {
  return PROFILES[foodType] || DEFAULT;
}

/** Build the per-shipment thresholds object stored on the shipment record. */
function defaultThresholds(foodType) {
  const p = profileFor(foodType);
  return {
    tempMin: p.temp[0], tempMax: p.temp[1],
    humidityMin: p.humidity[0], humidityMax: p.humidity[1],
    maxShock: p.maxShock, maxVibration: p.maxVibration,
    weightTolerancePct: p.weightTolerancePct,
    ethyleneWarn: p.ethylene.warn, ethyleneCritical: p.ethylene.critical
  };
}

module.exports = { PROFILES, DEFAULT, profileFor, defaultThresholds, FRUIT_NAMES: Object.keys(PROFILES) };
