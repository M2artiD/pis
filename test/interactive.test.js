import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { interactiveHome } from '../src/interactive.js';
import { addProfile, loadStore, saveStore } from '../src/store.js';

const KEY = 'sk-testtesttest1234';

function freshEnv() {
  const dir = mkdtempSync(join(tmpdir(), 'pis-interactive-'));
  return { PIS_HOME: join(dir, '.pis'), PI_CODING_AGENT_DIR: join(dir, 'agent') };
}

function seedProfiles(env) {
  const store = loadStore(env);
  addProfile(store, {
    name: 'fast', baseUrl: 'https://fast.example.com', apiKey: KEY,
    api: 'anthropic', models: ['fast-model'],
  });
  addProfile(store, {
    name: 'strong', baseUrl: 'https://strong.example.com/v1', apiKey: KEY,
    api: 'openai', models: ['strong-model'],
  });
  saveStore(store, env);
}

function scriptedPrompts({ selects, checks = [], confirms }) {
  const calls = { select: [], checkbox: [], confirm: [] };
  const next = (answers, type) => {
    assert.ok(answers.length, `unexpected ${type} prompt`);
    return answers.shift();
  };
  class Separator {}
  return {
    calls,
    api: {
      Separator,
      select: async (config) => {
        calls.select.push(config);
        return next(selects, 'select');
      },
      checkbox: async (config) => {
        calls.checkbox.push(config);
        return next(checks, 'checkbox');
      },
      confirm: async (config) => {
        calls.confirm.push(config);
        return next(confirms, 'confirm');
      },
      input: async () => { throw new Error('unexpected input prompt'); },
      password: async () => { throw new Error('unexpected password prompt'); },
    },
  };
}

test('TUI stack:多选 profile、指定默认项并挂载', async () => {
  const env = freshEnv();
  seedProfiles(env);
  const prompts = scriptedPrompts({
    selects: [{ t: 'stack' }, 'strong'],
    checks: [['fast', 'strong']],
    confirms: [true],
  });

  const code = await interactiveHome(env, prompts.api);
  assert.equal(code, 0);
  assert.ok(prompts.calls.select[0].choices.some((choice) => choice?.value?.t === 'stack'));
  assert.equal(prompts.calls.checkbox[0].required, true);
  assert.deepEqual(prompts.calls.checkbox[0].choices.map((choice) => choice.checked), [false, false]);
  assert.equal(prompts.calls.select[1].default, 'fast');

  const store = loadStore(env);
  assert.equal(store.active, 'strong');
  assert.deepEqual(store.managedProviders, ['fast', 'strong']);
  const models = JSON.parse(readFileSync(join(env.PI_CODING_AGENT_DIR, 'models.json'), 'utf8'));
  assert.deepEqual(Object.keys(models.providers).sort(), ['fast', 'strong']);
  const settings = JSON.parse(readFileSync(join(env.PI_CODING_AGENT_DIR, 'settings.json'), 'utf8'));
  assert.equal(settings.defaultProvider, 'strong');
  assert.equal(settings.defaultModel, 'strong-model');
});

test('TUI use:原有单 profile 切换流程保持独立', async () => {
  const env = freshEnv();
  seedProfiles(env);
  const prompts = scriptedPrompts({
    selects: [{ t: 'use', n: 'fast' }],
    confirms: [true],
  });

  const code = await interactiveHome(env, prompts.api);
  assert.equal(code, 0);
  assert.equal(prompts.calls.checkbox.length, 0);
  const store = loadStore(env);
  assert.equal(store.active, 'fast');
  assert.deepEqual(store.managedProviders, ['fast']);
  const models = JSON.parse(readFileSync(join(env.PI_CODING_AGENT_DIR, 'models.json'), 'utf8'));
  assert.deepEqual(Object.keys(models.providers), ['fast']);
});
