// Mobile OGD client. Storage, Ed25519 and transport are supplied by the host.
export const publicKey = 'MCowBQYDK2VwAyEApbCgajpP3u2OlcmqvqBVu4hR6kXmlCKiey9PzgDJiqM=';
const hex = /^[0-9a-f]{64}$/;
const keyPattern = /^OGD-(?:[A-F0-9]{8}-){4}[A-F0-9]{8}$/;
const hour = 3600000;

export function manager({platform, terms, read, write, post, random, hash, verify, now = Date.now}) {
  if (!['android','ios'].includes(platform)) throw Error('Unsupported mobile platform.');
  const agreement = hash('dlp:' + terms);
  let challenge, grant, status = {usable:false}, validUntil = 0;
  let operation = Promise.resolve();

  function proof(envelope, state, nonce) {
    const {payload,signature} = envelope;
    if (!payload || payload.length > 4096 || !verify(payload,signature)) throw Error('Invalid OGD signature.');
    const r = JSON.parse(atob(payload.replaceAll('-','+').replaceAll('_','/')));
    if (r.v !== 1 || r.app !== 'dlp' || r.platform !== platform || r.installation !== state.installation ||
        r.credential !== hash(state.token) || r.nonce !== nonce ||
        !Number.isSafeInteger(r.checkedAt) || !Number.isSafeInteger(r.expiresAt) ||
        r.graceUntil !== r.expiresAt + 30*hour) throw Error('License does not match this device.');
    return r;
  }

  async function check(state) {
    const nonce = random();
    let envelope;
    try {
      envelope = await post('license',{nonce,installation:state.installation},state.token);
    } catch (error) {
      if (/OGD (401|403)/.test(error.message)) {
        throw Error('License unavailable. Sign in again or contact lenlugroups@gmail.com.');
      }
      throw error;
    }
    const r = proof(JSON.parse(envelope),state,nonce);
    const remaining = r.expiresAt-r.checkedAt;
    if (r.status !== 'active' || remaining <= 0) {
      throw Error('License ' + r.status + '. Renew or contact lenlugroups@gmail.com.');
    }
    await write(state);
    validUntil = performance.now() + Math.min(remaining,6*60000);
    return status = {accepted:true,usable:true,expiresAt:r.expiresAt,reminder:remaining < 48*hour};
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
    const token = value => {
      if (!hex.test(value)) throw Error('OGD returned an invalid credential.');
      return value;
    };
    if (action==='logout') {
      challenge=grant=undefined;
      validUntil=0;
      delete state.token;
      await write(state);
      return status={accepted:true,usable:false};
    }
    if (action==='password') {
      grant=challenge=undefined;
      grant=token(await post('request',{action:'password',username:data.username,password:data.password,license:'1'}));
      return {step:'key'};
    }
    if (action==='reset') {
      grant=challenge=undefined;
      challenge=token(await post('request',{action:'reset',username:data.username,license:'1'}));
      return {step:'code'};
    }
    if (action === 'request') {
      grant = challenge = undefined;
      challenge = token(await post('request',{action:data.name ? 'register':'login', username:data.username,
        email:data.email, name:data.name || '',...(data.name&&{password:data.password||''}),license:'1'}));
      return {step:'code'};
    }
    if (action === 'activate') {
      if (!challenge || !/^\d{6}$/.test(data.code)) throw Error('Request a six-digit sign-in code.');
      grant = token(await post('verify',{id:challenge,code:data.code,...(data.password&&{password:data.password}),license:'1'}));
      challenge = undefined;
      return {step:'key'};
    }
    if (action === 'renew') {
      const code = data.key.trim().toUpperCase();
      if (!keyPattern.test(code)) throw Error('Enter the complete OGD license key.');
      if (!grant) throw Error('Verify your account first.');
      const device = token(await post('renew',{code,installation:state.installation},grant));
      const linked = await check({...state,token:device});
      grant = undefined;
      return linked;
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
