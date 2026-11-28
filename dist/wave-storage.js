/** Local, private Wave persistence. Large worlds use IndexedDB without truncating history. */
export const WAVE_STORAGE_DATABASE = 'raffle-lab-wave-sessions';
export const WAVE_STORAGE_STORE = 'sessions';
export const WAVE_LOCAL_LIMIT_BYTES = 512 * 1024;
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const namedError = (name, message) => Object.assign(new Error(message), { name });
export function waveStorageErrorReason(error) {
  if (['QuotaExceededError', 'NS_ERROR_DOM_QUOTA_REACHED'].includes(error?.name) || [22, 1014].includes(error?.code)) return 'quota';
  if (['SecurityError', 'NotAllowedError', 'BlockedError'].includes(error?.name)) return 'blocked';
  if (['NotSupportedError', 'UnavailableError'].includes(error?.name)) return 'unavailable';
  return 'unknown';
}
function browserValue(name) {
  try { return { value: globalThis[name], error: null }; }
  catch (error) { return { value: null, error }; }
}

/**
 * Small healthy localStorage writes commit synchronously; save still returns Promise<boolean>.
 * With IndexedDB available, await load() before save. A failed database read blocks writes
 * until load() succeeds, so an unseen newer record cannot be overwritten by an empty world.
 */
export function createWaveStorage(eventId, options = {}) {
  const localSource = own(options, 'localStorage') ? {value:options.localStorage} : browserValue('localStorage');
  const dbSource = own(options, 'indexedDB') ? {value:options.indexedDB} : browserValue('indexedDB');
  const local = localSource.value, factory = dbSource.value;
  const hasDatabase = typeof factory?.open === 'function';
  const key = 'raffle-wave-v1:' + eventId;
  let legacyReadable = false;
  let ready = !hasDatabase, backend = 'local', status = {state:hasDatabase?'loading':'saved',backend:null,reason:null,errorName:null};
  let database = null, opening = null, loading = null, sequence = 0, last = null, pending = null, writing = false;
  const timeoutMs = options.timeoutMs ?? 5000;
  const emit = value => {
    status = {reason:null,errorName:null,...value};
    // Persistence must not be turned into a failed write by a presentation callback.
    try { options.onStatus?.({...status}); } catch {}
  };
  const failed = (error, target = backend, reason = waveStorageErrorReason(error)) => {
    emit({state:'error',backend:target,reason,errorName:error?.name || 'Error'});
  };
  const localFailure = () => localSource.error || namedError('UnavailableError', 'Browser local storage is unavailable.');
  function readLocal() {
    try {
      if (!local?.getItem) throw localFailure();
      const raw = local.getItem(key);
      const data = raw === null ? null : JSON.parse(raw);
      legacyReadable = true;
      return data;
    } catch (error) {
      legacyReadable = false;
      failed(error, 'local', error?.name === 'SyntaxError' ? 'serialization' : waveStorageErrorReason(error));
      if (error?.name === 'SyntaxError') { ready=false; throw error; }
      return null;
    }
  }
  function openDatabase() {
    if (database) return Promise.resolve(database);
    if (opening) return opening;
    opening = new Promise((resolve, reject) => {
      if (!hasDatabase) { reject(dbSource.error || namedError('UnavailableError','IndexedDB is unavailable.')); return; }
      let settled = false, request;
      const finish = (error, value) => {
        if (settled) { if (value) value.close(); return; }
        settled = true; clearTimeout(timer);
        if (error) reject(error); else resolve(value);
      };
      const timer = setTimeout(() => finish(namedError('BlockedError','Opening Wave storage timed out.')), timeoutMs);
      try {
        request = factory.open(WAVE_STORAGE_DATABASE, 1);
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains(WAVE_STORAGE_STORE)) request.result.createObjectStore(WAVE_STORAGE_STORE);
        };
        request.onerror = () => finish(request.error || namedError('Error','Could not open Wave storage.'));
        request.onblocked = () => finish(namedError('BlockedError','Wave storage is blocked by another page.'));
        request.onsuccess = () => {
          const db = request.result;
          if (settled) { db.close(); return; }
          database = db;
          db.onversionchange = () => { db.close(); if (database === db) database = null; };
          db.onclose = () => { if (database === db) database = null; };
          finish(null,db);
        };
      } catch (error) { finish(error); }
    }).finally(() => { opening = null; });
    return opening;
  }
  async function transaction(mode, operation) {
    const db = await openDatabase();
    return new Promise((resolve,reject) => {
      let tx, result, request, done = false;
      const finish = (error) => {
        if (done) return;
        done = true; clearTimeout(timer);
        if (error) reject(error); else resolve(result);
      };
      const timer = setTimeout(() => {
        try { tx?.abort(); } catch {}
        finish(namedError('BlockedError','Wave storage transaction timed out.'));
      },timeoutMs);
      try {
        tx = db.transaction(WAVE_STORAGE_STORE,mode);
        request = operation(tx.objectStore(WAVE_STORAGE_STORE));
        request.onsuccess = () => { result=request.result; };
        tx.oncomplete = () => finish();
        tx.onabort = () => finish(tx.error || request.error || namedError('AbortError','Wave storage transaction aborted.'));
        tx.onerror = () => { /* The abort event retains the transaction's actual error. */ };
      } catch(error) { try { tx?.abort(); } catch {} finish(error); }
    });
  }
  function load() {
    if (loading) return loading;
    if (!hasDatabase) {
      ready = true;
      try {
        const value = readLocal();
        if (status.state !== 'error') emit({state:'saved',backend:value ? 'local' : null});
        return Promise.resolve(value);
      } catch (error) { ready=false; return Promise.reject(error); }
    }
    ready = false; emit({state:'loading',backend:null});
    loading = (async () => {
      try {
        const record = await transaction('readonly',store => store.get(eventId));
        let value;
        if (record !== undefined) {
          if (record?.version !== 1 || typeof record.serialized !== 'string') throw namedError('DataError','Invalid saved Wave record.');
          try { value = JSON.parse(record.serialized); }
          catch { throw namedError('DataError','Unreadable saved Wave record.'); }
          backend = 'indexeddb';
          // An authoritative database copy does not require deleting an unreadable legacy copy.
          try { const raw=local?.getItem(key); if(raw !== null && raw !== undefined) JSON.parse(raw); legacyReadable=!!local?.getItem; }
          catch { legacyReadable=false; }
        } else {
          value = readLocal();
          // If localStorage cannot be read, later new progress can still use the database.
          backend = status.state === 'error' ? 'indexeddb' : 'local';
        }
        ready = true;
        if (status.state !== 'error') emit({state:'saved',backend:record !== undefined ? 'indexeddb' : value ? 'local' : null});
        return value;
      } catch(error) {
        ready = false;
        failed(error,error?.name === 'SyntaxError' ? 'local' : 'indexeddb',['DataError','SyntaxError'].includes(error?.name) ? 'serialization' : waveStorageErrorReason(error));
        throw error;
      } finally { loading = null; }
    })();
    return loading;
  }
  function queue(serialized, id) {
    return new Promise(resolve => {
      if (pending) { pending.serialized=serialized; pending.id=id; pending.waiters.push(resolve); }
      else pending={serialized,id,waiters:[resolve]};
      void drain();
    });
  }
  async function drain() {
    if (writing) return;
    writing=true;
    while(pending) {
      const task=pending; pending=null;
      let success=false;
      try {
        await transaction('readwrite',store => store.put({version:1,serialized:task.serialized},eventId));
        success=true;
        // Only this event's old copy is removed, and only after the durable commit.
        if (legacyReadable) { try { local?.removeItem(key); } catch {} }
        if (task.id === sequence) emit({state:'saved',backend:'indexeddb'});
      } catch(error) { if (task.id === sequence) failed(error,'indexeddb'); }
      task.waiters.forEach(resolve => resolve(success));
    }
    writing=false;
  }
  function save(data) {
    if (!ready) {
      // Preserve the initial load failure instead of replacing it with an invented quota error.
      if (status.state !== 'error') emit({state:'loading',backend:null});
      return Promise.resolve(false);
    }
    let serialized;
    try {
      serialized=JSON.stringify(data);
      if (typeof serialized !== 'string') throw new TypeError('Wave data cannot be serialized.');
    } catch(error) { sequence++; last=null; failed(error,backend,'serialization'); return Promise.resolve(false); }
    const id=++sequence; last={serialized,id};
    if (backend !== 'indexeddb' && (!hasDatabase || serialized.length*2 <= WAVE_LOCAL_LIMIT_BYTES)) {
      try {
        if (!local?.setItem) throw localFailure();
        local.setItem(key,serialized);
        emit({state:'saved',backend:'local'});
        return Promise.resolve(true);
      } catch(error) {
        if (!hasDatabase) { failed(error,'local'); return Promise.resolve(false); }
      }
    }
    backend='indexeddb'; emit({state:'saving',backend:'indexeddb'});
    return queue(serialized,id);
  }
  function retry() {
    if (!ready || !last) return Promise.resolve(false);
    // Preserve a failed snapshot exactly; do not read mutable live objects again.
    return save(JSON.parse(last.serialized));
  }
  return {readLocal,load,save,retry,get status(){return {...status};},get ready(){return ready;},get hasDatabase(){return hasDatabase;}};
}
