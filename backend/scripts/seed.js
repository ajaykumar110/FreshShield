/**
 * Seeds an admin user (real AWS mode only — with USE_LOCAL_DB=1 the local
 * store seeds itself on first run).
 * Usage: npm run seed [-- email password name]
 */
require('dotenv').config();
const bcrypt = require('bcryptjs');
const { ddb, T, PutCommand } = require('../src/aws/dynamo');

const [email = 'admin@freshshield.com', password = 'admin123', name = 'Admin'] = process.argv.slice(2);

(async () => {
  await ddb.send(new PutCommand({
    TableName: T('Users'),
    Item: {
      email: email.toLowerCase(), name, role: 'admin',
      passwordHash: await bcrypt.hash(password, 10),
      active: true, createdAt: new Date().toISOString()
    }
  }));
  console.log(`seeded admin user: ${email}`);
})().catch((e) => { console.error(e.message); process.exit(1); });
