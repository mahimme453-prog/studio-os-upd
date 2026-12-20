export function storeFor(db, namespace) {
  if (!db) throw new Error('Missing STUDIO_DB D1 binding');
  async function getWithMetadata(key, {type} = {}) {
    const row=await db.prepare('SELECT value, version FROM studio_store WHERE namespace=? AND key=?').bind(namespace,key).first();
    if (!row) return null;
    return {data:type==='json'?JSON.parse(row.value):row.value,etag:row.version};
  }
  async function set(key,value,options={}) {
    const version=crypto.randomUUID();
    let query;
    if (options.onlyIfMatch) {
      query=db.prepare('UPDATE studio_store SET value=?, version=? WHERE namespace=? AND key=? AND version=?').bind(value,version,namespace,key,options.onlyIfMatch);
    } else if (options.onlyIfNew) {
      query=db.prepare('INSERT INTO studio_store (namespace,key,value,version) VALUES (?,?,?,?) ON CONFLICT(namespace,key) DO NOTHING').bind(namespace,key,value,version);
    } else {
      query=db.prepare('INSERT INTO studio_store (namespace,key,value,version) VALUES (?,?,?,?) ON CONFLICT(namespace,key) DO UPDATE SET value=excluded.value,version=excluded.version').bind(namespace,key,value,version);
    }
    const result=await query.run();
    return {modified:result.meta.changes>0};
  }
  return {
    getWithMetadata,
    async get(key,options) {return (await getWithMetadata(key,options))?.data??null;},
    set,
    setJSON(key,value,options) {return set(key,JSON.stringify(value),options);},
    async delete(key) {await db.prepare('DELETE FROM studio_store WHERE namespace=? AND key=?').bind(namespace,key).run();},
    async *list() {
      let cursor='';
      for (;;) {
        const {results}=await db.prepare('SELECT key FROM studio_store WHERE namespace=? AND key>? ORDER BY key LIMIT 500').bind(namespace,cursor).all();
        yield {blobs:results};
        if(results.length<500) return;
        cursor=results[results.length-1].key;
      }
    }
  };
}
