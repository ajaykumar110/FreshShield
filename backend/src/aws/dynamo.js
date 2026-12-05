const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const {
  DynamoDBDocumentClient, PutCommand, GetCommand, QueryCommand,
  ScanCommand, UpdateCommand, DeleteCommand
} = require('@aws-sdk/lib-dynamodb');
const config = require('../config');

// USE_LOCAL_DB=1 swaps DynamoDB for a local JSON-file store (no AWS needed).
let ddb;
if (process.env.USE_LOCAL_DB === '1') {
  const { createLocalClient } = require('./localdb');
  ddb = createLocalClient(config.tablePrefix);
} else {
  const client = new DynamoDBClient({ region: config.awsRegion });
  ddb = DynamoDBDocumentClient.from(client, {
    marshallOptions: { removeUndefinedValues: true }
  });
}

// Table name helper: T('Shipments') -> 'FreshShield-Shipments'
const T = (name) => `${config.tablePrefix}-${name}`;

module.exports = {
  ddb, T,
  PutCommand, GetCommand, QueryCommand, ScanCommand, UpdateCommand, DeleteCommand
};
