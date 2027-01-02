import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const binary = (home, name) => join(home, 'bin', process.platform === 'win32' ? name + '.exe' : name);

test('离线验证 Android 更新清单、下载地址、写入进度、长度和 SHA-256', t => {
  const jdk = [process.env.JAVA_HOME, join(root, '.shots/android-sdk/jdk-17')]
    .find(home => home && ['java', 'javac'].every(name => existsSync(binary(home, name))));
  assert.ok(jdk, '请将 JAVA_HOME 指向 JDK 17，或使用 .shots/android-sdk/jdk-17');

  const cwd = mkdtempSync(join(tmpdir(), 'reader-feed-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const options = { cwd, stdio: 'inherit' };
  execFileSync(binary(jdk, 'javac'), [
    '--release', '8', '-encoding', 'UTF-8', '-d', cwd,
    join(root, 'android/app/src/main/java/cc/eu/xhxh/suk/UpdateFeed.java'),
    join(root, 'android/tools/UpdateFeedTest.java'),
  ], options);
  execFileSync(binary(jdk, 'java'), ['-ea', '-cp', cwd, 'cc.eu.xhxh.suk.UpdateFeedTest'], options);
});
