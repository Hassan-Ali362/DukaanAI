import { randomUUID } from 'node:crypto';
import { config } from './config.ts';
import { initDb, db, closeDb, withTransaction } from './db.ts';

await initDb();
try {
  await withTransaction(async (client) => {
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO businesses(id,name,currency,timezone,preferred_language,default_payment_type)
       VALUES($1,$2,'PKR',$3,$4,$5) ON CONFLICT(id) DO NOTHING RETURNING id`,
      [config.ADMIN_BUSINESS_ID, config.BUSINESS_NAME, config.BUSINESS_TIMEZONE, config.BUSINESS_PREFERRED_LANGUAGE, config.BUSINESS_DEFAULT_PAYMENT_TYPE]
    );
    if (!inserted.rows[0]) {
      const existing = await client.query<{ name: string }>('SELECT name FROM businesses WHERE id=$1', [config.ADMIN_BUSINESS_ID]);
      if (!existing.rows[0]) throw new Error('Business setup did not create or find the requested business.');
      console.log(`Business ${config.ADMIN_BUSINESS_ID} already exists (${existing.rows[0].name}); no data was changed.`);
      return;
    }
    const userId = randomUUID();
    await client.query('INSERT INTO users(id,display_name) VALUES($1,$2)', [userId, config.BUSINESS_NAME]);
    await client.query("INSERT INTO business_memberships(business_id,user_id,role) VALUES($1,$2,'owner')", [config.ADMIN_BUSINESS_ID, userId]);
    console.log(`Created business ${config.ADMIN_BUSINESS_ID} (${config.BUSINESS_NAME}) with an owner membership.`);
  });
  const business = await db().query('SELECT id FROM businesses WHERE id=$1', [config.ADMIN_BUSINESS_ID]);
  if (!business.rows[0]) throw new Error('Business setup failed.');
} finally {
  await closeDb();
}
