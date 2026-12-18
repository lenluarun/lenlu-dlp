import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, existsSync, readFileSync, renameSync, chmodSync } from 'node:fs';
import path from 'node:path';

const sha256 = {
  'yt-dlp': '64dc23fcd1838b1c085d20b4e60c63add7d8847f93348f58f28dc91ddf9a07cf',
  'yt-dlp.exe': '4ecf269cf8d492df9a1e5c8b52658a2b531bb18cb7739045229707fa3d8c76b6',
  'yt-dlp_linux': '57fb976d662123be366065e364f0f4a8924007c2988c7b1ca3b309201333cc7a',
  'yt-dlp_macos': '1f5896e8d8f6a29c97ce1b9831923284cbe852d086a52b9d7286065e5bbed619'
};

export function extractor(name, file) {
  const matches = f => existsSync(f) && createHash('sha256').update(readFileSync(f)).digest('hex') === sha256[name];
  if (!matches(file)) {
    mkdirSync(path.dirname(file), {recursive:true});
    execFileSync('curl', ['-fLsS', '--retry', '3', '--proto', '=https', '-o', file+'.part',
      'https://github.com/yt-dlp/yt-dlp/releases/download/2026.12.12/'+name], {stdio:'inherit'});
    if (!matches(file+'.part')) throw Error('yt-dlp checksum mismatch');
    renameSync(file+'.part', file);
  }
  chmodSync(file, 0o755);
}
