const http = require('http');
const express = require('express');
const cors = require('cors');
const { Server } = require('socket.io');
const config = require('./config');
const { startIotSubscriber } = require('./aws/iot');
const ingestService = require('./services/ingest');

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

// Routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/overview', require('./routes/overview'));
app.use('/api/shipments', require('./routes/shipments'));
app.use('/api/fleet', require('./routes/fleet'));
app.use('/api/alerts', require('./routes/alerts'));
app.use('/api/analytics', require('./routes/analytics'));
app.use('/api/reports', require('./routes/reports'));
app.use('/api/users', require('./routes/users'));
app.use('/api/devices', require('./routes/devices'));
app.use('/api/ingest', require('./routes/ingest'));

app.get('/api/health', (req, res) => res.json({
  ok: true,
  service: 'freshshield-backend',
  iotConfigured: Boolean(config.iot.endpoint),
  time: new Date().toISOString()
}));

// 404 + error handling
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  console.error('[api] error:', err);
  const msg = err.name === 'ResourceNotFoundException'
    ? 'DynamoDB table missing — run: npm run create-tables'
    : err.message || 'Internal server error';
  res.status(500).json({ error: msg });
});

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });
ingestService.setSocket(io);

io.on('connection', (socket) => {
  console.log(`[ws] dashboard client connected (${io.engine.clientsCount} total)`);
  socket.on('disconnect', () => console.log('[ws] client disconnected'));
});

startIotSubscriber();

// Missing-telemetry watchdog
setInterval(() => {
  ingestService.checkMissingTelemetry(config.staleAfterSeconds)
    .catch((e) => console.error('[watchdog]', e.message));
}, 30 * 1000);

server.listen(config.port, () => {
  console.log(`FreshShield backend listening on :${config.port} (region ${config.awsRegion})`);
});
