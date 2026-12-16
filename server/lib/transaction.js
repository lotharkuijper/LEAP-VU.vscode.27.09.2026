/** Alles of niets: BEGIN, `work(client)`, COMMIT; bij een fout ROLLBACK. */
export async function withTransaction(pgPool, work) {
  const client = await pgPool.connect();
  try {
    await client.query('BEGIN');
    const out = await work(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
