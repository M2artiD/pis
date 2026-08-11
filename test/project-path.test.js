import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProjectPathError, requireProjectDir } from '../src/service/project-path.js';

function project(root, name) {
  const dir = join(root, name);
  mkdirSync(join(dir, '.pi'), { recursive: true });
  writeFileSync(join(dir, '.pi', 'workflow.json'), JSON.stringify({ schemaVersion: 1 }));
  return dir;
}

test('projectDir can be confined to an explicit workspace root', () => {
  const root = mkdtempSync(join(tmpdir(), 'pis-workspace-'));
  const inside = project(root, 'inside');
  const outsideRoot = mkdtempSync(join(tmpdir(), 'pis-outside-workspace-'));
  const outside = project(outsideRoot, 'outside');
  assert.equal(requireProjectDir(inside, { requireManifest: true, workspaceRoot: root }), inside);
  assert.throws(
    () => requireProjectDir(outside, { requireManifest: true, workspaceRoot: root }),
    (error) => error instanceof ProjectPathError && error.code === 'PROJECT_OUTSIDE_WORKSPACE',
  );
});
