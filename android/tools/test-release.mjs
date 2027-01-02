import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./release.mjs', import.meta.url));
const gradle = [
  '/* versionCode 99 */',
  'applicationId "cc.eu.xhxh.suk"',
  'versionCode 2 // 已发布版本加一',
  "versionName = '1.1.0'",
].join('\r\n');
const apk = 'Suk-Blog-1.1.0.apk';

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'reader-release-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const android = join(cwd, 'android');
  const build = join(android, 'app', 'build.gradle');
  const notes = join(android, 'release-notes.txt');
  const dist = join(android, 'dist');
  mkdirSync(join(android, 'app'), { recursive: true });
  writeFileSync(build, gradle);

  function run(command, expectedError) {
    const result = spawnSync(process.execPath, [script, command], { cwd, encoding: 'utf8' });
    assert.ifError(result.error);
    assert.equal(result.status, expectedError ? 1 : 0, result.stderr || command);
    if (expectedError) assert.match(result.stderr, expectedError);
    return result.stdout;
  }
  return { run, build, notes, dist, file: join(dist, apk), manifest: join(dist, 'reader-update.json') };
}

test('info 仅需 Gradle，输出单行 JSON，接受版本号上下限', t => {
  const { run, build } = fixture(t);
  for (const versionCode of [1, 2100000000]) {
    writeFileSync(build, gradle.replace('versionCode 2', 'versionCode ' + versionCode));
    const info = run('info');
    assert.match(info, /^\{[^\r\n]*\}\r?\n$/);
    assert.deepEqual(JSON.parse(info), {
      packageName: 'cc.eu.xhxh.suk', versionCode, versionName: '1.1.0', tag: 'reader-v1.1.0', apk,
    });
  }
  run('publish', /info\|prepare/);
});

test('拒绝错包名、缺失或重复的配置项、非整数和不安全的版本名', t => {
  const { run, build } = fixture(t);
  for (const value of ['0', '01', '-1', '2.5', '1e2', '2100000001', '2 + 1', '"2"']) {
    writeFileSync(build, gradle.replace('versionCode 2', 'versionCode ' + value));
    run('info', /versionCode/);
  }
  for (const value of ['v1.1.0', '1.1', '../1.1.0', '1.1.0-beta', '1x1x0']) {
    writeFileSync(build, gradle.replace('1.1.0', value));
    run('info', /versionName/);
  }
  writeFileSync(build, gradle.replace('xhxh.suk', 'xhxh.admin'));
  run('info', /applicationId/);
  writeFileSync(build, gradle.replace('versionCode 2', '// versionCode 2'));
  run('info', /versionCode/);
  writeFileSync(build, gradle + '\nversionName "1.1.1"');
  run('info', /versionName/);
  rmSync(build);
  run('info', /build\.gradle/);
});

test('prepare 对 APK 原始字节计算 SHA-256，生成无 BOM 清单和标准校验文件', t => {
  const { run, dist, notes, file, manifest } = fixture(t);
  mkdirSync(dist);
  writeFileSync(notes, '\uFEFF修复显示问题。\r\n支持检查更新。\r\n');
  writeFileSync(file, 'abc');
  run('prepare');
  const sha256 = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
  assert.deepEqual(JSON.parse(readFileSync(manifest, 'utf8')), {
    schema: 1, packageName: 'cc.eu.xhxh.suk', versionCode: 2, versionName: '1.1.0',
    size: 3, sha256, notes: '修复显示问题。\n支持检查更新。',
  });
  assert.equal(readFileSync(file + '.sha256', 'utf8'), sha256 + '  ' + apk + '\n');
});

test('说明缺失、空白、超长、包含链接或 APK 缺失、为空、超大时不生成文件', t => {
  const { run, dist, notes, file, manifest } = fixture(t);
  mkdirSync(dist);
  run('prepare', /release-notes\.txt/);
  for (const value of [' \r\n', '字'.repeat(601), '下载 https://example.org/', '//example.org']) {
    writeFileSync(notes, value);
    run('prepare', /release-notes\.txt/);
  }
  writeFileSync(notes, '优化启动体验。');
  run('prepare', /Suk-Blog-1\.1\.0\.apk/);
  writeFileSync(file, '');
  run('prepare', /APK/);
  truncateSync(file, 64 * 1024 * 1024 + 1);
  run('prepare', /64 MiB/);
  assert.equal(existsSync(manifest), false);
  assert.equal(existsSync(file + '.sha256'), false);
});

test('接受 600 字说明及 APK 大小上下限', t => {
  const { run, dist, notes, file, manifest } = fixture(t);
  mkdirSync(dist);
  writeFileSync(notes, '新'.repeat(600));
  writeFileSync(file, Buffer.from([0xff]));
  for (const size of [1, 64 * 1024 * 1024]) {
    truncateSync(file, size);
    run('prepare');
    assert.equal(JSON.parse(readFileSync(manifest, 'utf8')).size, size);
  }
});
