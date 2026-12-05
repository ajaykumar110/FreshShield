const express = require('express');
const bcrypt = require('bcryptjs');
const { ddb, T, PutCommand, ScanCommand, GetCommand, UpdateCommand, DeleteCommand } = require('../aws/dynamo');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth, requireRole('admin'));

const ROLES = ['admin', 'transporter', 'retailer'];

router.get('/', async (req, res, next) => {
  try {
    const out = await ddb.send(new ScanCommand({ TableName: T('Users') }));
    res.json({ users: (out.Items || []).map(({ passwordHash, ...u }) => u) });
  } catch (err) { next(err); }
});

router.post('/', async (req, res, next) => {
  try {
    const { email, name, password, role } = req.body || {};
    if (!email || !name || !password || !ROLES.includes(role)) {
      return res.status(400).json({ error: `email, name, password and role (${ROLES.join('/')}) are required` });
    }
    const key = String(email).toLowerCase();
    const exists = await ddb.send(new GetCommand({ TableName: T('Users'), Key: { email: key } }));
    if (exists.Item) return res.status(409).json({ error: 'User already exists' });
    await ddb.send(new PutCommand({
      TableName: T('Users'),
      Item: { email: key, name, role, passwordHash: await bcrypt.hash(password, 10), active: true, createdAt: new Date().toISOString() }
    }));
    res.status(201).json({ ok: true });
  } catch (err) { next(err); }
});

router.patch('/:email', async (req, res, next) => {
  try {
    const { role, active } = req.body || {};
    const sets = [], values = {}, names = {};
    if (role && ROLES.includes(role)) { sets.push('#r = :r'); names['#r'] = 'role'; values[':r'] = role; }
    if (typeof active === 'boolean') { sets.push('active = :a'); values[':a'] = active; }
    if (!sets.length) return res.status(400).json({ error: 'Nothing to update' });
    await ddb.send(new UpdateCommand({
      TableName: T('Users'), Key: { email: req.params.email.toLowerCase() },
      UpdateExpression: `SET ${sets.join(', ')}`,
      ...(Object.keys(names).length ? { ExpressionAttributeNames: names } : {}),
      ExpressionAttributeValues: values
    }));
    res.json({ ok: true });
  } catch (err) { next(err); }
});

router.delete('/:email', async (req, res, next) => {
  try {
    if (req.params.email.toLowerCase() === req.user.email) {
      return res.status(400).json({ error: 'Cannot delete your own account' });
    }
    await ddb.send(new DeleteCommand({ TableName: T('Users'), Key: { email: req.params.email.toLowerCase() } }));
    res.json({ ok: true });
  } catch (err) { next(err); }
});

module.exports = router;
