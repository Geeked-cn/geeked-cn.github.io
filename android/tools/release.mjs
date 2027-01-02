// 在仓库根目录运行。只读取固定的 Gradle 字面量，不执行 Gradle 或访问网络。
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';

async function releaseInfo() {
  const gradle = await readFile('android/app/build.gradle', 'utf8');
  const lines = gradle.replace(/\/\*[\s\S]*?\*\//g, ' ').split(/\r?\n/)
    .map(line => line.replace(/\/\/.*$/, '').trim());

  function setting(name, pattern) {
    const key = new RegExp('^' + name + '\\b');
    const matches = lines.filter(line => key.test(line));
    const value = matches[0]?.slice(name.length).trim().replace(/^=\s*/, '').match(pattern);
    if (matches.length !== 1 || !value) throw new Error('请检查 build.gradle 中的 ' + name);
    return value.at(-1);
  }

  const packageName = setting('applicationId', /^(['"])(cc\.eu\.xhxh\.suk)\1$/);
  const versionName = setting('versionName', /^(['"])(\d{1,12}\.\d{1,12}\.\d{1,12})\1$/);
  const versionCode = Number(setting('versionCode', /^[1-9]\d*$/));
  if (versionCode > 2100000000) throw new Error('versionCode 不能超过 2100000000');
  return { packageName, versionCode, versionName, tag: 'reader-v' + versionName, apk: 'Suk-Blog-' + versionName + '.apk' };
}

async function prepare({ packageName, versionCode, versionName, apk }) {
  const text = await readFile('android/release-notes.txt');
  const notes = new TextDecoder('utf-8', { fatal: true }).decode(text).trim().replace(/\r\n?/g, '\n');
  if (!notes || notes.length > 600 || /\/\/|\bwww\./i.test(notes)) {
    throw new Error('release-notes.txt 应包含 1 至 600 字更新说明，不能包含远程链接');
  }

  const path = 'android/dist/' + apk;
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of createReadStream(path)) {
    size += chunk.length;
    if (size > 64 * 1024 * 1024) throw new Error('APK 不能超过 64 MiB');
    hash.update(chunk);
  }
  if (!size) throw new Error('APK 不能为空');
  const sha256 = hash.digest('hex');
  const manifest = { schema: 1, packageName, versionCode, versionName, size, sha256, notes };
  await writeFile(path + '.sha256', sha256 + '  ' + apk + '\n');
  await writeFile('android/dist/reader-update.json', JSON.stringify(manifest, null, 2) + '\n');
}

try {
  const [command, ...extra] = process.argv.slice(2);
  if (extra.length || !['info', 'prepare'].includes(command)) {
    throw new Error('用法 node android/tools/release.mjs info|prepare');
  }
  const info = await releaseInfo();
  if (command === 'info') console.log(JSON.stringify(info));
  else await prepare(info);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
