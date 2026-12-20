// Only a fresh publication of the current candidate can trigger remediation.
// Network, workflow, version and JSON errors must never edit release history.
import {readFileSync,appendFileSync} from 'node:fs';
import {join} from 'node:path';
import {reviewTag,verifyDraft,verifyRelease} from './release.mjs';

const read=path=>JSON.parse(readFileSync(path,'utf8'));
const release=read(join(process.env.RUNNER_TEMP,'release.json'));
const version=read('package.json').version;
if(process.env.GITHUB_EVENT_NAME==='workflow_dispatch'){
  if(process.env.REVIEW_TAG) reviewTag(process.env.REVIEW_TAG,release);
  else verifyDraft(release);
}else{
  if(release.tag_name!=='v'+version) throw Error('Release does not match the current candidate. Review manually.');
  const {release:event,action}=read(process.env.GITHUB_EVENT_PATH);
  if(process.env.GITHUB_EVENT_NAME!=='release'||!['published','released'].includes(action)||
    event.id!==release.id||event.tag_name!==release.tag_name||event.updated_at!==release.updated_at||
    release.prerelease!==false||release.draft!==false||!Array.isArray(release.assets))
    throw Error('Release has changed. Review manually.');
  try {verifyRelease(release)}
  catch(error){
    appendFileSync(process.env.GITHUB_OUTPUT,'incomplete=true\n');
    throw error;
  }
}
console.log('Distribution inventory verified for',release.tag_name);
