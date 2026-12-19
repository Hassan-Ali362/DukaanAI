import { readFile, readdir } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { initDb, db, closeDb, withTransaction } from './db.ts';

await initDb();
try {
  await db().query(`CREATE TABLE IF NOT EXISTS schema_migrations(
    name text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);
  const directory=resolve('db/migrations');
  const migrations=(await readdir(directory)).filter((name)=>/^\d+_[a-z0-9_-]+\.sql$/i.test(name)).sort();
  for(const name of migrations){
    const existing=await db().query('SELECT 1 FROM schema_migrations WHERE name=$1',[name]);
    if(existing.rows.length)continue;
    const sql=await readFile(resolve(directory,basename(name)),'utf8');
    await withTransaction(async(client)=>{
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations(name) VALUES($1)',[name]);
    });
    console.log(`Database migration ${name} applied.`);
  }
} finally {
  await closeDb();
}
