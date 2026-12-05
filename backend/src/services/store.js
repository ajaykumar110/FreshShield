/** DynamoDB persistence helpers for the ingest pipeline and routes. */
const { v4: uuid } = require('uuid');
const { ddb, T, PutCommand, GetCommand, QueryCommand, ScanCommand, UpdateCommand } = require('../aws/dynamo');

// ---- Shipments (30s cache for the hot ingest path) ----
const shipmentCache = new Map(); // id -> { item, ts }

async function getShipment(shipmentId, { fresh = false } = {}) {
  const cached = shipmentCache.get(shipmentId);
  if (!fresh && cached && Date.now() - cached.ts < 30000) return cached.item;
  const res = await ddb.send(new GetCommand({ TableName: T('Shipments'), Key: { shipmentId } }));
  if (res.Item) shipmentCache.set(shipmentId, { item: res.Item, ts: Date.now() });
  return res.Item || null;
}

function invalidateShipment(shipmentId) { shipmentCache.delete(shipmentId); }

async function listShipments() {
  const res = await ddb.send(new ScanCommand({ TableName: T('Shipments') }));
  return (res.Items || []).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
}

async function putShipment(item) {
  await ddb.send(new PutCommand({ TableName: T('Shipments'), Item: item }));
  shipmentCache.set(item.shipmentId, { item, ts: Date.now() });
}

async function updateShipmentStatus(shipmentId, status, extra = {}) {
  const names = { '#s': 'status' };
  const values = { ':s': status, ':u': new Date().toISOString() };
  let expr = 'SET #s = :s, updatedAt = :u';
  for (const [k, v] of Object.entries(extra)) {
    names[`#${k}`] = k; values[`:${k}`] = v; expr += `, #${k} = :${k}`;
  }
  await ddb.send(new UpdateCommand({
    TableName: T('Shipments'), Key: { shipmentId },
    UpdateExpression: expr, ExpressionAttributeNames: names, ExpressionAttributeValues: values
  }));
  invalidateShipment(shipmentId);
}

// ---- Telemetry ----
async function putTelemetry(item) {
  await ddb.send(new PutCommand({ TableName: T('Telemetry'), Item: item }));
}

async function queryTelemetry(shipmentId, { limit = 200, since } = {}) {
  const params = {
    TableName: T('Telemetry'),
    KeyConditionExpression: since ? 'shipmentId = :s AND #ts >= :since' : 'shipmentId = :s',
    ExpressionAttributeValues: since ? { ':s': shipmentId, ':since': since } : { ':s': shipmentId },
    ScanIndexForward: false,
    Limit: Math.min(limit, 1000)
  };
  if (since) params.ExpressionAttributeNames = { '#ts': 'timestamp' };
  const res = await ddb.send(new QueryCommand(params));
  return (res.Items || []).reverse(); // chronological
}

async function latestTelemetry(shipmentId) {
  const res = await ddb.send(new QueryCommand({
    TableName: T('Telemetry'),
    KeyConditionExpression: 'shipmentId = :s',
    ExpressionAttributeValues: { ':s': shipmentId },
    ScanIndexForward: false, Limit: 1
  }));
  return (res.Items || [])[0] || null;
}

// ---- Predictions ----
async function putPrediction(item) {
  await ddb.send(new PutCommand({ TableName: T('Predictions'), Item: item }));
}

async function queryPredictions(shipmentId, limit = 100) {
  const res = await ddb.send(new QueryCommand({
    TableName: T('Predictions'),
    KeyConditionExpression: 'shipmentId = :s',
    ExpressionAttributeValues: { ':s': shipmentId },
    ScanIndexForward: false, Limit: Math.min(limit, 500)
  }));
  return (res.Items || []).reverse();
}

// ---- Alerts ----
async function putAlert(alert) {
  const item = {
    alertId: alert.alertId || uuid(),
    createdAt: alert.createdAt || new Date().toISOString(),
    acknowledged: false,
    ...alert
  };
  await ddb.send(new PutCommand({ TableName: T('Alerts'), Item: item }));
  return item;
}

async function listAlerts({ shipmentId, limit = 300 } = {}) {
  if (shipmentId) {
    const res = await ddb.send(new QueryCommand({
      TableName: T('Alerts'),
      KeyConditionExpression: 'shipmentId = :s',
      ExpressionAttributeValues: { ':s': shipmentId },
      ScanIndexForward: false, Limit: limit
    }));
    return res.Items || [];
  }
  const res = await ddb.send(new ScanCommand({ TableName: T('Alerts'), Limit: 1000 }));
  return (res.Items || []).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')).slice(0, limit);
}

async function acknowledgeAlert(shipmentId, sortKey, user) {
  await ddb.send(new UpdateCommand({
    TableName: T('Alerts'),
    Key: { shipmentId, sortKey },
    UpdateExpression: 'SET acknowledged = :a, acknowledgedBy = :b, acknowledgedAt = :t',
    ExpressionAttributeValues: { ':a': true, ':b': user, ':t': new Date().toISOString() }
  }));
}

// ---- Events (crate security + audit trail) ----
async function putEvent(event) {
  await ddb.send(new PutCommand({
    TableName: T('Events'),
    Item: { createdAt: new Date().toISOString(), ...event, sortKey: event.sortKey || `${event.timestamp || new Date().toISOString()}#${uuid().slice(0, 8)}` }
  }));
}

async function listEvents({ shipmentId, limit = 200 } = {}) {
  if (shipmentId) {
    const res = await ddb.send(new QueryCommand({
      TableName: T('Events'),
      KeyConditionExpression: 'shipmentId = :s',
      ExpressionAttributeValues: { ':s': shipmentId },
      ScanIndexForward: false, Limit: limit
    }));
    return res.Items || [];
  }
  const res = await ddb.send(new ScanCommand({ TableName: T('Events'), Limit: 1000 }));
  return (res.Items || []).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')).slice(0, limit);
}

module.exports = {
  getShipment, invalidateShipment, listShipments, putShipment, updateShipmentStatus,
  putTelemetry, queryTelemetry, latestTelemetry,
  putPrediction, queryPredictions,
  putAlert, listAlerts, acknowledgeAlert,
  putEvent, listEvents
};
