import { test } from 'node:test';
import assert from 'node:assert/strict';
import { win32 } from 'node:path';
import { shouldIgnorePackagedPath, normalizePackageRelativePath } from '../scripts/desktop-package-filter.mjs';

test('desktop packaging filter normalizes Electron relative paths before applying boundaries', () => {
  const root = 'C:\\workspace\\pis';
  assert.equal(normalizePackageRelativePath('/node_modules/foo/index.js'), 'node_modules/foo/index.js');
  assert.equal(normalizePackageRelativePath('\\dist\\old\\resources\\app.asar'), 'dist/old/resources/app.asar');
  assert.equal(shouldIgnorePackagedPath('/dist/old/resources/app.asar', root), true);
  assert.equal(shouldIgnorePackagedPath('/node_modules/electron/index.js', root), true);
  assert.equal(shouldIgnorePackagedPath('/desktop/main/main.mjs', root), false);
  assert.equal(shouldIgnorePackagedPath(win32.join(root, 'dist', 'old', 'app.asar'), root), true);
  assert.equal(shouldIgnorePackagedPath(win32.join(root, 'desktop', 'renderer', 'index.html'), root), false);
  assert.equal(shouldIgnorePackagedPath('\\\\server\\share\\pis\\dist\\old\\app.asar', '\\\\server\\share\\pis'), true);
  assert.equal(shouldIgnorePackagedPath('/workspace/pis/dist/old/app.asar', '/workspace/pis'), true);
});
