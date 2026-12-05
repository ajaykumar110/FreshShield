require('dotenv').config();

module.exports = {
  port: parseInt(process.env.PORT || '5000', 10),
  jwtSecret: process.env.JWT_SECRET || 'freshshield-dev-secret',
  ingestApiKey: process.env.INGEST_API_KEY || 'freshshield-dev-key',
  awsRegion: process.env.AWS_REGION || 'ap-south-1',
  tablePrefix: process.env.TABLE_PREFIX || 'FreshShield',
  mlUrl: process.env.ML_URL || 'http://localhost:8000',
  iot: {
    endpoint: process.env.IOT_ENDPOINT || '',
    topic: process.env.IOT_TOPIC || 'freshshield/telemetry/#',
    commandPrefix: process.env.IOT_COMMAND_PREFIX || 'freshshield/command',
    clientId: process.env.IOT_CLIENT_ID || 'freshshield-backend',
    certPath: process.env.IOT_CERT || './certs/backend.pem.crt',
    keyPath: process.env.IOT_KEY || './certs/backend.private.key',
    caPath: process.env.IOT_CA || './certs/AmazonRootCA1.pem'
  },
  // Telemetry considered stale after this many seconds -> MISSING_TELEMETRY alert
  staleAfterSeconds: 90
};
