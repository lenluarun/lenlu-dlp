// Compare the version reported by the installed native package, including on devices
// that still have a cached copy of the web view. Reject prereleases and aliases.
export function isNewer(candidate,installed) {
  const valid = v => typeof v==='string' && /^(?:0|[1-9]\d{0,4})(?:\.(?:0|[1-9]\d{0,4})){2}$/.test(v);
  if(!valid(candidate)||!valid(installed))throw Error('Invalid update version.');
  const local=installed.split('.').map(Number);
  const next=candidate.split('.').map(Number);
  const i=local.findIndex((v,i)=>v!==next[i]);
  return i>=0 && next[i]>local[i];
}

export function appleDestination(value) {
  try {
    if (typeof value!=='string' || !value.startsWith('https://')) return false;
    const url=new URL(value);
    return !url.username && !url.password && (
      (url.host==='apps.apple.com' && /^\/(?:[a-z]{2}\/)?app\/(?:[^/]+\/)?id[1-9]\d*\/?$/.test(url.pathname)) ||
      (url.host==='testflight.apple.com' && /^\/join\/[a-zA-Z0-9]+\/?$/.test(url.pathname))
    );
  } catch {return false}
}

export function validateUpdate(candidate,platform,installed) {
  if(candidate.kind!=='lenlu-dlp-update-v1' || candidate.platform!==platform)
    throw Error('Wrong update channel.');
  if(platform==='ios'){
    if(!appleDestination(candidate.url))throw Error('Invalid distribution link.');
  }else if(platform!=='android'||!Number.isSafeInteger(candidate.size)||candidate.size<=0||
    candidate.size>2147483647||typeof candidate.sha256!=='string'||!/^[a-f0-9]{64}$/.test(candidate.sha256)){
    throw Error('Invalid package details.');
  }
  return isNewer(candidate.version,installed);
}
