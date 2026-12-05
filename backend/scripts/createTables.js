/**
 * Creates the DynamoDB tables (real AWS mode only — with USE_LOCAL_DB=1 the
 * local JSON store needs no setup). Requires AWS credentials.
 */
require('dotenv').config();
const { DynamoDBClient, CreateTableCommand, ListTablesCommand } = require('@aws-sdk/client-dynamodb');

const region = process.env.AWS_REGION || 'ap-south-1';
const prefix = process.env.TABLE_PREFIX || 'FreshShield';
const client = new DynamoDBClient({ region });

const TABLES = [
  { name: 'Users', pk: ['email', 'S'] },
  { name: 'Shipments', pk: ['shipmentId', 'S'] },
  { name: 'Devices', pk: ['deviceId', 'S'] },
  { name: 'Telemetry', pk: ['shipmentId', 'S'], sk: ['timestamp', 'S'] },
  { name: 'Predictions', pk: ['shipmentId', 'S'], sk: ['timestamp', 'S'] },
  { name: 'Alerts', pk: ['shipmentId', 'S'], sk: ['sortKey', 'S'] },
  { name: 'Events', pk: ['shipmentId', 'S'], sk: ['sortKey', 'S'] }
];

(async () => {
  const existing = (await client.send(new ListTablesCommand({}))).TableNames || [];
  for (const t of TABLES) {
    const TableName = `${prefix}-${t.name}`;
    if (existing.includes(TableName)) { console.log(`exists: ${TableName}`); continue; }
    const attrs = [{ AttributeName: t.pk[0], AttributeType: t.pk[1] }];
    const keys = [{ AttributeName: t.pk[0], KeyType: 'HASH' }];
    if (t.sk) {
      attrs.push({ AttributeName: t.sk[0], AttributeType: t.sk[1] });
      keys.push({ AttributeName: t.sk[0], KeyType: 'RANGE' });
    }
    await client.send(new CreateTableCommand({
      TableName, AttributeDefinitions: attrs, KeySchema: keys, BillingMode: 'PAY_PER_REQUEST'
    }));
    console.log(`created: ${TableName}`);
  }
  console.log('done');
})().catch((e) => { console.error(e.message); process.exit(1); });
