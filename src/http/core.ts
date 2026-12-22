// Loads the business layer on first request, so `next build` needs no secrets or database.
async function load() {
  const [{ config }, database, business, worker, providers, intent] = await Promise.all([
    import('../config.ts'), import('../db.ts'), import('../business.ts'),
    import('../worker.ts'), import('../providers.ts'), import('../ai/intent.ts')
  ]);
  await database.initDb();
  const found = await database.db().query('SELECT id FROM businesses WHERE id=$1', [config.ADMIN_BUSINESS_ID]);
  if (!found.rows[0]) throw new Error(`Business ${config.ADMIN_BUSINESS_ID} was not found. Run the migrations and seed first.`);
  if (config.WHATSAPP_PROVIDER === 'meta-cloud-api' && config.WHATSAPP_PHONE_NUMBER_ID) {
    await database.db().query(`INSERT INTO whatsapp_integrations(business_id,phone_number_id,provider,active) VALUES($1,$2,'meta-cloud-api',true)
      ON CONFLICT(phone_number_id) DO UPDATE SET business_id=EXCLUDED.business_id,active=true`, [config.ADMIN_BUSINESS_ID, config.WHATSAPP_PHONE_NUMBER_ID]);
  }
  return {
    config, db: database.db, databaseReady: database.databaseReady,
    ...business, ...worker, validateIntent: intent.validateIntent,
    whatsapp: providers.createWhatsAppProvider(), speech: providers.createSpeechProvider()
  };
}

let loading: ReturnType<typeof load> | undefined;
export function core() {
  loading ??= load().catch((error) => { loading = undefined; throw error; });
  return loading;
}

export async function drainQueue(): Promise<void> {
  const { processQueueOnce } = await core();
  for (let i = 0; i < 10; i++) if (!(await processQueueOnce())) break;
}
