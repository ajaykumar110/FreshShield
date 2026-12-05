/**
 * Local in-memory database with the same command interface as the DynamoDB
 * DocumentClient (`ddb.send(new PutCommand({...}))` etc.). Used when the
 * backend runs without AWS credentials (USE_LOCAL_DB=1) so the whole app
 * works on a laptop with zero cloud setup.
 *
 * Data is persisted to backend/data/localdb.json (debounced) so users,
 * shipments and telemetry survive restarts. On first run the store is
 * seeded with demo users, devices and shipments.
 */
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

const DATA_DIR = path.resolve(__dirname, '../../data');
const DATA_FILE = path.join(DATA_DIR, 'localdb.json');

// Key schema per table suffix (table names arrive as `<prefix>-<suffix>`).
const KEY_SCHEMA = {
  Users: { pk: 'email' },
  Shipments: { pk: 'shipmentId' },
  Devices: { pk: 'deviceId' },
  Telemetry: { pk: 'shipmentId', sk: 'timestamp' },
  Predictions: { pk: 'shipmentId', sk: 'timestamp' },
  Alerts: { pk: 'shipmentId', sk: 'sortKey' },
  Events: { pk: 'shipmentId', sk: 'sortKey' }
};

// tables: { [tableName]: Array<item> }
let tables = {};

function schemaFor(tableName) {
  const suffix = tableName.split('-').pop();
  const schema = KEY_SCHEMA[suffix];
  if (!schema) throw new Error(`[localdb] unknown table ${tableName}`);
  return schema;
}

function rows(tableName) {
  if (!tables[tableName]) tables[tableName] = [];
  return tables[tableName];
}

// ---- persistence ----
let saveTimer = null;
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(DATA_FILE, JSON.stringify(tables));
    } catch (err) {
      console.error('[localdb] failed to save:', err.message);
    }
  }, 500);
}

function load() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      tables = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
      return true;
    }
  } catch (err) {
    console.error('[localdb] failed to load, starting empty:', err.message);
  }
  tables = {};
  return false;
}

// ---- expression helpers ----
const resolveName = (name, attrNames) => (attrNames && attrNames[name]) || name;

function parseKeyCondition(expr, attrNames, attrValues) {
  // Supports: `pk = :v` and `pk = :v AND sk <op> :v2` (ops: =, >=, <=, >, <)
  return expr.split(/\s+AND\s+/i).map((clause) => {
    const m = clause.trim().match(/^([#\w]+)\s*(=|>=|<=|>|<)\s*(:[\w]+)$/);
    if (!m) throw new Error(`[localdb] unsupported KeyConditionExpression clause: ${clause}`);
    return { attr: resolveName(m[1], attrNames), op: m[2], value: attrValues[m[3]] };
  });
}

const OPS = {
  '=': (a, b) => a === b,
  '>=': (a, b) => a >= b,
  '<=': (a, b) => a <= b,
  '>': (a, b) => a > b,
  '<': (a, b) => a < b
};

function applyUpdate(item, expr, attrNames, attrValues) {
  // Supports: `SET a = :x, #b = :y, ...`
  const m = expr.trim().match(/^SET\s+(.+)$/i);
  if (!m) throw new Error(`[localdb] unsupported UpdateExpression: ${expr}`);
  for (const part of m[1].split(',')) {
    const pm = part.trim().match(/^([#\w]+)\s*=\s*(:[\w]+)$/);
    if (!pm) throw new Error(`[localdb] unsupported SET clause: ${part}`);
    item[resolveName(pm[1], attrNames)] = attrValues[pm[2]];
  }
}

function keyMatches(item, key) {
  return Object.entries(key).every(([k, v]) => item[k] === v);
}

// ---- command execution ----
function execute(name, input) {
  const { TableName } = input;
  const schema = schemaFor(TableName);
  const items = rows(TableName);

  switch (name) {
    case 'PutCommand': {
      const idx = items.findIndex((it) =>
        it[schema.pk] === input.Item[schema.pk] &&
        (!schema.sk || it[schema.sk] === input.Item[schema.sk]));
      if (idx >= 0) items[idx] = input.Item;
      else items.push(input.Item);
      scheduleSave();
      return {};
    }
    case 'GetCommand': {
      const item = items.find((it) => keyMatches(it, input.Key));
      return { Item: item ? { ...item } : undefined };
    }
    case 'QueryCommand': {
      const conds = parseKeyCondition(
        input.KeyConditionExpression, input.ExpressionAttributeNames, input.ExpressionAttributeValues);
      let out = items.filter((it) => conds.every((c) => OPS[c.op](it[c.attr], c.value)));
      if (schema.sk) {
        out = out.sort((a, b) => String(a[schema.sk]).localeCompare(String(b[schema.sk])));
      }
      if (input.ScanIndexForward === false) out = out.reverse();
      if (input.Limit) out = out.slice(0, input.Limit);
      return { Items: out.map((it) => ({ ...it })) };
    }
    case 'ScanCommand': {
      let out = items;
      if (input.Limit) out = out.slice(0, input.Limit);
      return { Items: out.map((it) => ({ ...it })) };
    }
    case 'UpdateCommand': {
      let item = items.find((it) => keyMatches(it, input.Key));
      if (!item) { item = { ...input.Key }; items.push(item); }
      applyUpdate(item, input.UpdateExpression, input.ExpressionAttributeNames, input.ExpressionAttributeValues);
      scheduleSave();
      return {};
    }
    case 'DeleteCommand': {
      const idx = items.findIndex((it) => keyMatches(it, input.Key));
      if (idx >= 0) { items.splice(idx, 1); scheduleSave(); }
      return {};
    }
    default:
      throw new Error(`[localdb] unsupported command ${name}`);
  }
}

// ---- demo seed (first run only) ----
function seed(tablePrefix) {
  const T = (s) => `${tablePrefix}-${s}`;
  const now = Date.now();
  const iso = (msAgo) => new Date(now - msAgo).toISOString();
  const hash = (pw) => bcrypt.hashSync(pw, 10);

  tables[T('Users')] = [
    { email: 'admin@freshshield.com', name: 'Admin', role: 'admin', passwordHash: hash('admin123'), active: true, createdAt: iso(0) },
    { email: 'transporter@freshshield.com', name: 'Ravi Transporter', role: 'transporter', passwordHash: hash('transport123'), active: true, createdAt: iso(0) },
    { email: 'retailer@freshshield.com', name: 'Sita Retailer', role: 'retailer', passwordHash: hash('retail123'), active: true, createdAt: iso(0) }
  ];

  tables[T('Devices')] = [
    { deviceId: 'ESP32-001', model: 'ESP32', sensors: ['DHT11', 'ADXL345', 'KY-025', 'MQ-3 (ethylene proxy)'], registeredAt: iso(0), registeredBy: 'seed' },
    { deviceId: 'ESP32-002', model: 'ESP32', sensors: ['DHT11', 'ADXL345', 'KY-025', 'MQ-3 (ethylene proxy)'], registeredAt: iso(0), registeredBy: 'seed' }
  ];

  // Shipment 1: in transit Hyderabad -> Vijayawada with telemetry history.
  const { defaultThresholds } = require('../domain/fruits');
  const hyd = { lat: 17.3850, lng: 78.4867 };
  const vij = { lat: 16.5062, lng: 80.6480 };
  const ship1 = {
    shipmentId: 'SHIP-1001', foodType: 'Mango',
    crateIds: ['CRATE-A1', 'CRATE-A2'], deviceId: 'ESP32-001',
    vehicleNumber: 'TS09AB1234', driverName: 'K. Ramesh', driverPhone: '+91 90000 00001',
    transporterName: 'FreshMove Logistics', transporterEmail: 'transporter@freshshield.com',
    retailerEmail: 'retailer@freshshield.com',
    source: 'Hyderabad', destination: 'Vijayawada', sourceCoords: hyd, destCoords: vij,
    expectedDispatch: iso(2 * 3600e3), expectedArrival: iso(-6 * 3600e3),
    baseWeightKg: 18.5, thresholds: defaultThresholds('Mango'),
    status: 'IN_TRANSIT', actualDispatch: iso(1 * 3600e3),
    createdAt: iso(2 * 3600e3), createdBy: 'seed', updatedAt: iso(1 * 3600e3)
  };
  const ship2 = {
    shipmentId: 'SHIP-1002', foodType: 'Banana',
    crateIds: ['CRATE-B1'], deviceId: 'ESP32-002',
    vehicleNumber: 'KA01CD5678', driverName: 'M. Suresh', driverPhone: '+91 90000 00002',
    transporterName: 'FreshMove Logistics', transporterEmail: 'transporter@freshshield.com',
    retailerEmail: 'retailer@freshshield.com',
    source: 'Bengaluru', destination: 'Chennai',
    sourceCoords: { lat: 12.9716, lng: 77.5946 }, destCoords: { lat: 13.0827, lng: 80.2707 },
    expectedDispatch: iso(-1 * 3600e3), expectedArrival: iso(-9 * 3600e3),
    baseWeightKg: 22, thresholds: defaultThresholds('Banana'),
    status: 'CREATED', createdAt: iso(0.5 * 3600e3), createdBy: 'seed', updatedAt: iso(0.5 * 3600e3)
  };
  tables[T('Shipments')] = [ship1, ship2];

  // One hour of telemetry for SHIP-1001 (every 3 min, truck ~40% of the way).
  const telemetry = [];
  const N = 20;
  for (let i = 0; i < N; i++) {
    const frac = (i / (N - 1)) * 0.4;
    const msAgo = (N - 1 - i) * 3 * 60e3;
    telemetry.push({
      shipmentId: 'SHIP-1001', crateId: 'CRATE-A1', deviceId: 'ESP32-001',
      timestamp: iso(msAgo), foodType: 'Mango', source: 'seed',
      temperature: +(10.5 + Math.sin(i / 3) * 1.2).toFixed(2),
      humidity: +(84 + Math.cos(i / 4) * 3).toFixed(1),
      vibration: +(0.08 + Math.abs(Math.sin(i / 2)) * 0.06).toFixed(3),
      shockMagnitude: +(0.3 + Math.abs(Math.cos(i / 3)) * 0.4).toFixed(2),
      weight: +(18.5 - i * 0.005).toFixed(3),
      ethylene: +(1.8 + i * 0.05).toFixed(2),
      latitude: +(hyd.lat + (vij.lat - hyd.lat) * frac).toFixed(5),
      longitude: +(hyd.lng + (vij.lng - hyd.lng) * frac).toFixed(5),
      crateStatus: 'CLOSED', alertStatus: 'NORMAL'
    });
  }
  tables[T('Telemetry')] = telemetry;
  tables[T('Predictions')] = [];
  tables[T('Alerts')] = [];
  tables[T('Events')] = [
    { shipmentId: 'SHIP-1001', sortKey: `${ship1.createdAt}#seed1`, type: 'SHIPMENT_CREATED', timestamp: ship1.createdAt, createdAt: ship1.createdAt, detail: 'Created by seed' },
    { shipmentId: 'SHIP-1002', sortKey: `${ship2.createdAt}#seed2`, type: 'SHIPMENT_CREATED', timestamp: ship2.createdAt, createdAt: ship2.createdAt, detail: 'Created by seed' }
  ];
  scheduleSave();
  console.log('[localdb] seeded demo data (login: admin@freshshield.com / admin123)');
}

function createLocalClient(tablePrefix) {
  const existed = load();
  if (!existed) seed(tablePrefix);
  console.log(`[localdb] using local JSON database at ${DATA_FILE}`);
  return {
    send: async (cmd) => execute(cmd.constructor.name, cmd.input)
  };
}

module.exports = { createLocalClient };
