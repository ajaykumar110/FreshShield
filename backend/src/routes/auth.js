const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const config = require('../config');
const { ddb, T, GetCommand } = require('../aws/dynamo');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.post('/login', async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) return res.status(400).json({ error: 'email and password are required' });
    const out = await ddb.send(new GetCommand({ TableName: T('Users'), Key: { email: String(email).toLowerCase() } }));
    const user = out.Item;
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }
    if (user.active === false) return res.status(403).json({ error: 'Account disabled' });
    const token = jwt.sign(
      { email: user.email, name: user.name, role: user.role },
      config.jwtSecret, { expiresIn: '12h' }
    );
    res.json({ token, user: { email: user.email, name: user.name, role: user.role } });
  } catch (err) { next(err); }
});

router.get('/me', requireAuth, (req, res) => res.json({ user: req.user }));

module.exports = router;
