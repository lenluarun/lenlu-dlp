// Common OGD client. Storage, Ed25519 and transport are supplied by the host.
export const publicKey = 'MCowBQYDK2VwAyEApbCgajpP3u2OlcmqvqBVu4hR6kXmlCKiey9PzgDJiqM=';
const hex = /^[0-9a-f]{64}$/;
const keyPattern = /^OGD-(?:[A-F0-9]{8}-){4}[A-F0-9]{8}$/;
const hour = 3600000;

export function manager({platform, terms, read, write, credentialFile, post, random, hash, verify, now = Date.now}) {
  const mobile = ['android','ios'].includes(platform);
  const agreement = hash('dlp:' + terms);
  let challenge, grant, status = {usable:false}, validUntil = 0;
  let operation = Promise.resolve();

  function proof(envelope, state, nonce) {
    const {payload,signature} = envelope;
    if (!payload || payload.length > 4096 || !verify(payload,signature)) throw Error('Invalid OGD signature.');
    const r = JSON.parse(atob(payload.replaceAll('-','+').replaceAll('_','/')));
    if (r.v !== 1 || r.app !== 'dlp' || r.platform !== platform || r.installation !== state.installation ||
        r.credential !== hash(state.token) || (nonce && r.nonce !== nonce) ||
        !Number.isSafeInteger(r.checkedAt) || !Number.isSafeInteger(r.expiresAt) ||
        r.graceUntil !== r.expiresAt + 30*hour) throw Error('License does not match this device.');
    return r;
  }

  async function check(state, linking = false) {
    const nonce = random();
    let envelope, online = true;
    try {
      envelope = await post('license',{nonce,installation:state.installation},state.token);
    } catch (error) {
      if (/OGD (401|403)/.test(error.message)) {
        if (!linking) await write({...state, receipt:null});
        throw Error('License unavailable. Sign in again or contact ogd@lenlu.me.');
      }
      if (mobile || linking || !state.receipt) throw error;
      online = false;
    }
    const receipt = online ? JSON.parse(envelope) : state.receipt;
    const r = proof(receipt,state,online ? nonce : null);
    const clock = online ? r.checkedAt : Math.max(state.high,now(),r.checkedAt);
    if (!online && (!Number.isFinite(clock) || now() < clock-300000)) throw Error('Check your device clock and reconnect.');
    const deadline = mobile ? r.expiresAt : r.graceUntil;
    if (!['active','grace'].includes(r.status) || clock >= deadline || (mobile && r.status !== 'active')) {
      if (!linking) await write({...state, receipt:null});
      throw Error('License ' + r.status + '. Renew or contact ogd@lenlu.me.');
    }
    await write({...state,receipt: mobile ? null : receipt,high:clock});
    validUntil = performance.now() + Math.min(deadline-clock, mobile ? 6*60000 : 16*60000);
    return status = {accepted:true,usable:true,online,expiresAt:r.expiresAt,graceUntil:r.graceUntil,
      reminder:r.expiresAt-clock < 48*hour,grace:clock>=r.expiresAt};
  }

  async function perform(action, data) {
    const state = await read();
    if (action === 'accept' && data.agreed === true) {
      state.agreement = agreement;
      state.acceptedAt = now();
      await write(state);
    }
    if (state.agreement !== agreement) return status = {accepted:false,usable:false};
    if (!hex.test(state.installation)) {
      state.installation = random();
      await write(state);
    }
    if (!mobile && credentialFile) {
      const token = await credentialFile();
      if (hex.test(token) && hash(token) !== state.imported) {
        const linked = {...state,token,imported:hash(token),receipt:null};
        return check(linked,true);
      }
    }
    const token = value => {
      if (!hex.test(value)) throw Error('OGD returned an invalid credential.');
      return value;
    };
    if (action === 'request') {
      grant = challenge = undefined;
      challenge = token(await post('request',{action:data.name ? 'register':'login', username:data.username,
        email:data.email, name:data.name || '',license:'1'}));
      return {step:'code'};
    }
    if (action === 'activate') {
      if (!challenge || !/^\d{6}$/.test(data.code)) throw Error('Request a six-digit sign-in code.');
      grant = token(await post('verify',{id:challenge,code:data.code,license:'1'}));
      challenge = undefined;
      if (mobile) return {step:'key'};
      const device = token(await post('enroll',{license:'1',updates:'0'},grant));
      return check({...state,token:device},true);
    }
    if (action === 'renew') {
      const code = data.key.trim().toUpperCase();
      if (!keyPattern.test(code)) throw Error('Enter the complete OGD license key.');
      if (mobile && !grant) throw Error('Verify your account first.');
      const device = token(await post('renew',{code,installation:state.installation},mobile ? grant : undefined));
      return check({...state,token:device},true);
    }
    if (!state.token) return status = {accepted:true,usable:false};
    return check(state);
  }

  return {
    status: () => ({...status,usable:status.usable && performance.now()<validUntil}),
    run(action='check',data={}) {
      const result = operation.then(()=>perform(action,data));
      operation = result.catch(()=>{
        if (action === 'check' || action === 'accept') status = {accepted:true,usable:false};
      });
      return result;
    }
  };
}
