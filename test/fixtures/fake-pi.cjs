// 假 Pi 子进程(测试用)。经 PI_BIN='node' argv=[本脚本] 由 runs 领域 spawn。
// 行为由 env.FAKE_PI_MODE 控制;cwd 即 projectDir(有 .pi/workflow.json)。
// 每种模式都写 gate-marker.txt(内容 = PI_WORKFLOW_ALLOW_GATES ?? ''),供断言 allowGates 注入。
const fs = require('node:fs');
const path = require('node:path');

const mode = process.env.PI_WORKFLOW_TEST_MODE || process.env.FAKE_PI_MODE || 'run';
const wfDir = path.join(process.cwd(), '.pi', 'workflow');
fs.mkdirSync(wfDir, { recursive: true });
fs.writeFileSync(path.join(process.cwd(), 'gate-marker.txt'), process.env.PI_WORKFLOW_ALLOW_GATES ?? '');

const statePath = path.join(wfDir, 'state.json');
const workflowRunId = process.env.PI_WORKFLOW_RUN_ID || `pi-${process.pid}`;
const writeState = (status) => fs.writeFileSync(statePath, JSON.stringify({ status, runId: workflowRunId }));

const GATE_BLOCK_MARKER = 'Project completion commands are blocked in headless mode. Set PI_WORKFLOW_ALLOW_GATES=1 only for a trusted project.';

if (mode === 'done') {
  writeState('DONE');
  fs.writeFileSync(path.join(wfDir, 'completion.json'), JSON.stringify({ verdict: 'PASS', runId: workflowRunId }));
  process.exit(0);
}
if (mode === 'blocked') {
  writeState('BLOCKED');
  process.exit(0);
}
if (mode === 'gate-block') {
  writeState('RUNNING');
  process.stderr.write(`${GATE_BLOCK_MARKER}\n`);
  process.exit(1);
}
if (mode === 'crash') {
  writeState('RUNNING');
  process.exit(1);
}
if (mode === 'big-stderr') {
  process.stderr.write(`${GATE_BLOCK_MARKER}\n`);
  process.stderr.write('x'.repeat(5 * 1024 * 1024));
  process.exit(0);
}
// run:保持存活足够久,供 cancel/崩溃探测
writeState('RUNNING');
setTimeout(() => process.exit(0), 5000);
