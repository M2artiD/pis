const CH = Object.freeze({
  providersList: 'providers.list', providersImport: 'providers.import', providersActivate: 'providers.activate',
  providersStackGet: 'providers.stack.get', providersStackSet: 'providers.stack.set', providersProbe: 'providers.probe',
  providersRestore: 'providers.restore', routesList: 'routes.list', routesPreview: 'routes.preview', routesApply: 'routes.apply',
  runsStart: 'runs.start', runsPause: 'runs.pause', runsResume: 'runs.resume', runsCancel: 'runs.cancel', runsList: 'runs.list',
  runsDetail: 'runs.detail', evidenceInfo: 'evidence.info', approvalList: 'approval.list', approvalDecide: 'approval.decide',
  settingsGet: 'settings.get', settingsPaths: 'settings.paths', settingsBackups: 'settings.backups.open',
  diagnosticsDoctor: 'diagnostics.doctor', diagnosticsLogs: 'diagnostics.logs', diagnosticsPi: 'diagnostics.pi.detect',
});

const state = {
  page: 'overview', projectDir: localStorage.getItem('pis.projectDir') || '',
  providers: null, routes: null, runs: [], selectedRun: null, evidence: null,
  settings: null, paths: null, backups: null, pi: null, doctor: null, logs: null,
  notice: '', error: '', busy: false, importDialogOpen: false,
};

const PAGE_META = {
  overview: ['Overview', 'A quiet control surface for providers, routes, and durable runs.'],
  providers: ['Providers', 'Manage masked provider profiles and the active stack.'],
  routes: ['Agent Routes', 'Preview model assignments before writing project-scoped overrides.'],
  runs: ['Runs', 'Start, observe, pause, resume, cancel, and approve workflow attempts.'],
  evidence: ['Evidence', 'Read-only view of verifier verdicts and workflow evidence.'],
  settings: ['Settings', 'Inspect data locations, backups, and restore points.'],
  diagnostics: ['Diagnostics', 'Check Pi availability and inspect sanitized service logs.'],
};

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

function status(value) {
  const name = value || 'idle';
  return `<span class="status ${esc(name)}">${esc(name)}</span>`;
}

function fmtPath(value) { return `<span class="mono path" title="${esc(value)}">${esc(value || '(not selected)')}</span>`; }
function setNotice(message) { state.notice = message; state.error = ''; }
function setError(error) { state.error = String(error?.message ?? error); state.notice = ''; }

async function invoke(channel, payload = {}) {
  const response = await window.pis.invoke(channel, payload);
  if (!response?.ok) throw new Error(response?.error?.message || 'IPC request failed');
  return response.result;
}

async function loadPage(page = state.page, quiet = false) {
  state.page = page;
  if (!quiet) { state.busy = true; render(); }
  try {
    if (page === 'overview') {
      [state.providers, state.runs, state.pi] = await Promise.all([
        invoke(CH.providersList), invoke(CH.runsList).then((result) => result.runs || []), invoke(CH.diagnosticsPi),
      ]);
    } else if (page === 'providers') {
      state.providers = await invoke(CH.providersList);
    } else if (page === 'routes') {
      state.providers ??= await invoke(CH.providersList);
      state.routes = state.projectDir ? await invoke(CH.routesList, { projectDir: state.projectDir }) : null;
    } else if (page === 'runs') {
      state.runs = (await invoke(CH.runsList)).runs || [];
      if (state.selectedRun) {
        try { state.selectedRun = await invoke(CH.runsDetail, { runId: state.selectedRun.runId }); } catch { state.selectedRun = null; }
      }
    } else if (page === 'evidence') {
      state.evidence = state.projectDir ? await invoke(CH.evidenceInfo, { projectDir: state.projectDir }) : null;
    } else if (page === 'settings') {
      [state.settings, state.paths, state.backups] = await Promise.all([
        invoke(CH.settingsGet), invoke(CH.settingsPaths), invoke(CH.settingsBackups),
      ]);
    } else if (page === 'diagnostics') {
      state.pi = await invoke(CH.diagnosticsPi);
    }
    state.error = '';
  } catch (error) { setError(error); }
  state.busy = false;
  render();
}

function shellMarkup() {
  const [title, subtitle] = PAGE_META[state.page] || PAGE_META.overview;
  const nav = Object.entries(PAGE_META).map(([key, value]) => `<button class="${key === state.page ? 'active' : ''}" data-page="${key}">${esc(value[0])}</button>`).join('');
  const notice = state.error ? `<div class="notice error">${esc(state.error)}</div>` : state.notice ? `<div class="notice">${esc(state.notice)}</div>` : '';
  return `<div class="app-shell">
    <aside class="sidebar"><div class="brand"><strong>pis desktop</strong><small>Pi control plane</small></div><nav class="nav">${nav}</nav><div class="sidebar-foot">No telemetry. Provider secrets stay in the service boundary and are never rendered.</div></aside>
    <section class="workspace"><header class="topbar"><div><h1>${esc(title)}</h1><p>${esc(subtitle)}</p></div><div class="top-actions"><span class="small">${state.pi?.found ? `Pi ${esc(state.pi.version)}` : 'Pi not checked'}</span><button class="button subtle" data-action="refresh" title="Refresh current view">Refresh</button></div></header>
    <main class="content">${notice}<div id="page-content">${renderPage()}</div></main>
    <footer class="footer"><span>${state.projectDir ? `Project: ${esc(state.projectDir)}` : 'Choose a project to inspect workflow state'}</span><span>${state.busy ? 'Loading...' : 'Local service'}</span></footer></section>${renderImportDialog()}</div>`;
}

function renderImportDialog() {
  if (!state.importDialogOpen) return '';
  return `<div class="modal-backdrop" data-import-dialog role="presentation">
    <section class="modal" role="dialog" aria-modal="true" aria-labelledby="provider-import-title">
      <div class="split"><h2 id="provider-import-title">Import from cc-switch</h2><button class="button subtle" data-action="provider-import-cancel" type="button" aria-label="Close">Close</button></div>
      <p>Select the cc-switch application profile to import. The database is read-only.</p>
      <div class="field"><label for="provider-import-type">Application type</label><select class="select" id="provider-import-type"><option value="codex" selected>Codex</option><option value="claude">Claude</option></select></div>
      <div class="modal-actions"><button class="button" data-action="provider-import-cancel" type="button">Cancel</button><button class="button primary" data-action="provider-import-confirm" type="button">Import</button></div>
    </section>
  </div>`;
}

function renderPage() {
  if (state.page === 'providers') return renderProviders();
  if (state.page === 'routes') return renderRoutes();
  if (state.page === 'runs') return renderRuns();
  if (state.page === 'evidence') return renderEvidence();
  if (state.page === 'settings') return renderSettings();
  if (state.page === 'diagnostics') return renderDiagnostics();
  return renderOverview();
}

function renderOverview() {
  const profiles = state.providers?.profiles || [];
  const runs = state.runs || [];
  const counts = runs.reduce((map, run) => { map[run.status] = (map[run.status] || 0) + 1; return map; }, {});
  return `<div class="toolbar"><button class="button primary" data-action="choose-project">Choose project</button><button class="button" data-action="open-runs">Open runs</button><span>${fmtPath(state.projectDir)}</span></div>
    <div class="grid grid-3"><section class="panel"><div class="metric"><span>Providers</span><strong>${profiles.length}</strong></div><p>${esc(state.providers?.active ? `Active: ${state.providers.active}` : 'No active provider')}</p></section>
    <section class="panel"><div class="metric"><span>Workflow runs</span><strong>${runs.length}</strong></div><p>${esc(Object.entries(counts).map(([key, value]) => `${key}: ${value}`).join(' | ') || 'No persisted runs')}</p></section>
    <section class="panel"><div class="metric"><span>Pi</span><strong>${state.pi?.found ? 'OK' : '?'}</strong></div><p>${esc(state.pi?.found ? state.pi.version : 'Run Diagnostics to detect Pi')}</p></section></div>
    <div class="grid grid-2" style="margin-top:14px"><section class="panel"><h2>Active stack</h2>${renderStackSummary()}</section><section class="panel"><h2>Recent runs</h2>${renderRunSummary(runs.slice(0, 5))}</section></div>`;
}

function renderStackSummary() {
  const active = state.providers?.active;
  const mounted = state.providers?.managedProviders || [];
  if (!mounted.length) return '<div class="empty">No managed providers.</div>';
  return `<div class="chips">${mounted.map((name) => `<span class="chip">${esc(name)}${name === active ? ' (default)' : ''}</span>`).join('')}</div>`;
}

function renderRunSummary(runs) {
  if (!runs.length) return '<div class="empty">No runs yet. Select a project and start a workflow.</div>';
  return `<div class="grid">${runs.map((run) => `<div class="split"><div><strong>${esc(run.runId)}</strong><small>${fmtPath(run.projectDir)}</small></div>${status(run.status)}</div>`).join('')}</div>`;
}

function renderProviders() {
  const profiles = state.providers?.profiles || [];
  const rows = profiles.length ? profiles.map((p) => `<tr><td><strong>${esc(p.name)}</strong><small>${esc(p.source || 'manual')} / ${esc(p.key?.kind || 'literal')}</small></td><td>${p.active ? '<span class="chip">active</span>' : ''} ${p.managed ? '<span class="chip">stack</span>' : ''}</td><td class="mono">${esc(p.key?.masked || 'masked')}</td><td>${esc(p.baseUrl)}</td><td><div class="chips">${(p.models || []).map((m) => `<span class="chip">${esc(m)}</span>`).join('')}</div></td><td><button class="button subtle" data-action="provider-use" data-name="${esc(p.name)}" ${p.active ? 'disabled' : ''}>Use</button> <button class="button subtle" data-action="provider-ping" data-name="${esc(p.name)}">Ping</button></td></tr>`).join('') : '<tr><td colspan="6" class="empty">No provider profiles. Import from cc-switch to begin.</td></tr>';
  const checks = profiles.map((p) => `<label class="stack-row"><input class="check stack-check" type="checkbox" value="${esc(p.name)}" ${p.managed ? 'checked' : ''}><span>${esc(p.name)}</span><span class="small">${p.name === state.providers?.active ? 'default' : ''}</span></label>`).join('');
  const defaultOptions = profiles.map((p) => `<option value="${esc(p.name)}" ${p.name === state.providers?.active ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  return `<div class="toolbar"><button class="button primary" data-action="provider-import">Import cc-switch</button><button class="button" data-action="provider-restore">Restore latest models backup</button><button class="button subtle" data-action="provider-refresh">Refresh</button></div>
    <section class="panel"><h2>Profiles</h2><div class="table-wrap"><table><thead><tr><th>Name</th><th>Flags</th><th>Key</th><th>Base URL</th><th>Models</th><th>Actions</th></tr></thead><tbody>${rows}</tbody></table></div></section>
    <div class="grid grid-2" style="margin-top:14px"><section class="panel"><h2>Stack</h2>${checks || '<div class="empty">No profiles to mount.</div>'}<div class="field" style="margin-top:12px"><label for="stack-default">Default provider</label><select class="select" id="stack-default">${defaultOptions || '<option value="">No providers</option>'}</select></div><button class="button primary" data-action="provider-stack" ${profiles.length ? '' : 'disabled'}>Apply stack</button></section><section class="panel"><h2>Security boundary</h2><p>The UI receives only masked keys and metadata. Use the existing CLI for a new literal key; the service owns all secret-bearing writes.</p><p class="small">Import remains read-only until you explicitly apply a profile or stack.</p></section></div>`;
}

function renderRoutes() {
  if (!state.projectDir) return `<section class="panel"><h2>Choose a project</h2><p>Select a directory containing <span class="mono">.pi/workflow.json</span> before editing Agent routes.</p><button class="button primary" data-action="choose-project">Choose project</button></section>`;
  if (!state.routes) return '<section class="panel"><div class="empty">Loading routes...</div></section>';
  const models = (state.providers?.profiles || []).flatMap((p) => (p.models || []).map((model) => `${p.name}/${model}`));
  const rows = state.routes.agents?.map((agent) => {
    const options = [''].concat(models.filter((value) => value !== agent.defaultModel));
    const selected = agent.overrideModel || '';
    return `<tr><td><strong>${esc(agent.name)}</strong><small>${esc(agent.description)}</small></td><td class="mono">${esc(agent.defaultModel || '(none)')}</td><td><select class="select" data-route-agent="${esc(agent.name)}"><option value="">Use default</option>${options.filter(Boolean).map((value) => `<option value="${esc(value)}" ${value === selected ? 'selected' : ''}>${esc(value)}</option>`).join('')}</select></td><td>${agent.target?.exists ? '<span class="status DONE">available</span>' : `<span class="route-warning">${esc(agent.target?.warning || 'unavailable')}</span>`}</td><td>${(agent.target?.capabilities?.input || []).map((v) => `<span class="chip">${esc(v)}</span>`).join(' ')} ${agent.target?.capabilities?.reasoning ? '<span class="chip">reasoning</span>' : ''}</td></tr>`;
  }).join('') || '<tr><td colspan="5" class="empty">No bundled Agents were discovered.</td></tr>';
  const warning = state.routes.warnings?.length ? `<div class="notice">${state.routes.warnings.map((w) => esc(w)).join('<br>')}</div>` : '';
  return `${warning}<div class="toolbar"><button class="button primary" data-action="route-apply">Apply route overrides</button><button class="button" data-action="route-reset">Reload</button><span class="small">Only <span class="mono">.pi/agent-route.json</span> is written.</span></div><section class="panel"><h2>Agent to model</h2><div class="table-wrap"><table><thead><tr><th>Agent</th><th>Frontmatter default</th><th>Project override</th><th>Match</th><th>Capabilities</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

function renderRuns() {
  const rows = state.runs.length ? state.runs.map((run) => `<tr><td class="mono">${esc(run.runId)}</td><td>${fmtPath(run.projectDir)}</td><td>${status(run.status)}</td><td>${esc(run.createdAt || '')}</td><td><button class="button subtle" data-action="run-detail" data-run="${esc(run.runId)}">Details</button></td></tr>`).join('') : '<tr><td colspan="5" class="empty">No persisted runs.</td></tr>';
  const detail = state.selectedRun ? renderRunDetail(state.selectedRun) : '<div class="empty">Select a run to inspect attempts and approval history.</div>';
  return `<div class="toolbar"><button class="button primary" data-action="choose-project">Choose project</button><button class="button" data-action="run-start" ${state.projectDir ? '' : 'disabled'}>Start workflow</button><span>${fmtPath(state.projectDir)}</span></div><section class="panel"><h2>Run ledger</h2><div class="table-wrap"><table><thead><tr><th>Run</th><th>Project</th><th>Status</th><th>Created</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></section><section class="panel" style="margin-top:14px"><h2>Selected run</h2>${detail}</section>`;
}

function renderRunDetail(run) {
  const canResume = ['crashed', 'suspended', 'failed', 'waiting_approval'].includes(run.status);
  const canCancel = ['running', 'waiting_approval', 'suspended'].includes(run.status);
  const actions = run.status === 'waiting_approval' ? `<button class="button primary" data-action="approval-approve" data-run="${esc(run.runId)}">Approve once</button><button class="button danger" data-action="approval-reject" data-run="${esc(run.runId)}">Reject</button>` : `${canResume ? `<button class="button primary" data-action="run-resume" data-run="${esc(run.runId)}">Resume</button>` : ''}${canCancel ? `<button class="button danger" data-action="run-cancel" data-run="${esc(run.runId)}">Cancel</button>` : ''}`;
  const attempts = (run.attempts || []).map((a) => `<tr><td>${esc(a.attempt)}</td><td>${esc(a.startedAt || '')}</td><td>${esc(a.endedAt || 'active')}</td><td>${esc(a.exitCode ?? '')}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">No attempts.</td></tr>';
  const history = (run.approvalHistory || []).map((item) => `<li>${esc(item.action)} ${esc(item.requirementId || '')} ${esc(item.reason || '')} <span class="small">${esc(item.ts || '')}</span></li>`).join('') || '<li class="small">No approval events.</li>';
  return `<div class="toolbar">${status(run.status)} ${actions}</div><p>${fmtPath(run.projectDir)}<br><span class="small">session ${esc(run.sessionId || '(legacy)')}</span></p><div class="table-wrap"><table><thead><tr><th>Attempt</th><th>Started</th><th>Ended</th><th>Exit</th></tr></thead><tbody>${attempts}</tbody></table></div><h3 style="margin-top:16px">Approval history</h3><ul>${history}</ul>${run.failReason ? `<p class="route-warning">${esc(run.failReason)}</p>` : ''}`;
}

function renderEvidence() {
  if (!state.projectDir) return `<section class="panel"><h2>Choose a project</h2><p>Evidence is read from the selected project's <span class="mono">.pi/workflow</span> directory.</p><button class="button primary" data-action="choose-project">Choose project</button></section>`;
  if (!state.evidence) return '<section class="panel"><div class="empty">No workflow evidence found.</div></section>';
  const info = state.evidence;
  const requirements = info.manifest?.completion?.requirements || [];
  const verdict = info.verdict || info.failedVerdict;
  const reqRows = requirements.length ? requirements.map((r) => `<tr><td class="mono">${esc(r.id || '')}</td><td>${esc(r.type || '')}</td><td>${esc(r.description || '')}</td></tr>`).join('') : '<tr><td colspan="3" class="empty">No manifest requirements found.</td></tr>';
  return `<div class="grid grid-2"><section class="panel"><h2>Verifier verdict</h2>${verdict ? `<div class="metric"><strong>${esc(verdict.verdict || 'UNKNOWN')}</strong><span>${esc(verdict.completedAt || verdict.createdAt || '')}</span></div><p class="mono">run: ${esc(verdict.runId || '')}<br>manifest: ${esc(verdict.manifestSha256 || '')}</p>` : '<div class="empty">No completion verdict yet.</div>'}</section><section class="panel"><h2>Evidence ledger</h2>${info.evidence ? `<div class="metric"><strong>${esc(info.evidence.recordCount)}</strong><span>records</span></div><p>${esc(info.evidence.fileCount)} files; ${esc(info.evidence.firstTs || 'no timestamps')} to ${esc(info.evidence.lastTs || 'now')}</p>` : '<div class="empty">No evidence ledger found.</div>'}</section></div><section class="panel" style="margin-top:14px"><h2>Configured requirements</h2><div class="table-wrap"><table><thead><tr><th>ID</th><th>Type</th><th>Description</th></tr></thead><tbody>${reqRows}</tbody></table></div><p class="small">Model summaries are display-only; this page reads verifier files from disk.</p></section>`;
}

function renderSettings() {
  return `<div class="grid grid-2"><section class="panel"><h2>Data paths</h2><p>pis home<br>${fmtPath(state.settings?.home)}</p><p>store<br>${fmtPath(state.settings?.storePath)}</p><p>backup directory<br>${fmtPath(state.settings?.backupDir)}</p><button class="button" data-action="open-backups">Open backup folder</button></section><section class="panel"><h2>Pi paths</h2><p>agent directory<br>${fmtPath(state.paths?.agentDir)}</p><p>models.json<br>${fmtPath(state.paths?.modelsPath)}</p><p>settings.json<br>${fmtPath(state.paths?.settingsPath)}</p></section></div><section class="panel" style="margin-top:14px"><div class="split"><h2>Available backups</h2><span class="small">${esc(state.backups?.files?.length || 0)} files</span></div>${state.backups?.files?.length ? `<div class="chips">${state.backups.files.map((file) => `<span class="chip mono">${esc(file)}</span>`).join('')}</div>` : '<div class="empty">No backups have been created.</div>'}<div class="toolbar" style="margin-top:14px"><button class="button primary" data-action="provider-restore">Restore latest models backup</button></div></section>`;
}

function renderDiagnostics() {
  const checks = state.doctor?.checks || [];
  return `<div class="toolbar"><button class="button primary" data-action="doctor">Run doctor</button><button class="button" data-action="load-logs">Load logs</button></div><div class="grid grid-2"><section class="panel"><h2>Pi detection</h2>${state.pi ? `<div class="metric"><strong>${state.pi.found ? 'Found' : 'Missing'}</strong><span>${esc(state.pi.command || '')}</span></div><p>${esc(state.pi.version || 'Install Pi or set PI_BIN')}</p>` : '<div class="empty">Not checked.</div>'}</section><section class="panel"><h2>Doctor</h2>${checks.length ? `<div class="grid">${checks.map((c) => `<div class="split"><span>${esc(c.label)}</span><span class="chip">${c.pass ? 'pass' : 'attention'}</span></div>`).join('')}</div>` : '<div class="empty">Run doctor for environment checks.</div>'}</section></div><section class="panel" style="margin-top:14px"><h2>Sanitized logs</h2>${state.logs ? `<pre class="log">${esc((state.logs.lines || []).join('\n'))}</pre>` : '<div class="empty">Logs are loaded on demand.</div>'}</section>`;
}

function render() {
  document.getElementById('app').innerHTML = shellMarkup();
  bindActions();
}

function bindActions() {
  document.querySelectorAll('[data-page]').forEach((button) => button.addEventListener('click', () => loadPage(button.dataset.page)));
  document.querySelector('[data-action="refresh"]')?.addEventListener('click', () => loadPage(state.page));
  document.querySelector('[data-action="choose-project"]')?.addEventListener('click', chooseProject);
  document.querySelector('[data-action="open-runs"]')?.addEventListener('click', () => loadPage('runs'));
  document.querySelector('[data-action="provider-import"]')?.addEventListener('click', importProviders);
  document.querySelectorAll('[data-action="provider-import-cancel"]').forEach((button) => button.addEventListener('click', closeImportDialog));
  document.querySelector('[data-action="provider-import-confirm"]')?.addEventListener('click', confirmImportProviders);
  document.querySelector('[data-action="provider-refresh"]')?.addEventListener('click', () => loadPage('providers'));
  document.querySelector('[data-action="provider-restore"]')?.addEventListener('click', restoreProviders);
  document.querySelector('[data-action="provider-stack"]')?.addEventListener('click', applyStack);
  document.querySelectorAll('[data-action="provider-use"]').forEach((button) => button.addEventListener('click', () => useProvider(button.dataset.name)));
  document.querySelectorAll('[data-action="provider-ping"]').forEach((button) => button.addEventListener('click', () => pingProvider(button.dataset.name)));
  document.querySelector('[data-action="route-apply"]')?.addEventListener('click', applyRoutes);
  document.querySelector('[data-action="route-reset"]')?.addEventListener('click', () => loadPage('routes'));
  document.querySelector('[data-action="run-start"]')?.addEventListener('click', startRun);
  document.querySelectorAll('[data-action="run-detail"]').forEach((button) => button.addEventListener('click', () => showRun(button.dataset.run)));
  document.querySelectorAll('[data-action="run-resume"]').forEach((button) => button.addEventListener('click', () => resumeRun(button.dataset.run)));
  document.querySelectorAll('[data-action="run-cancel"]').forEach((button) => button.addEventListener('click', () => cancelRun(button.dataset.run)));
  document.querySelectorAll('[data-action="approval-approve"]').forEach((button) => button.addEventListener('click', () => decideApproval(button.dataset.run, true)));
  document.querySelectorAll('[data-action="approval-reject"]').forEach((button) => button.addEventListener('click', () => decideApproval(button.dataset.run, false)));
  document.querySelector('[data-action="open-backups"]')?.addEventListener('click', openBackups);
  document.querySelector('[data-action="doctor"]')?.addEventListener('click', runDoctor);
  document.querySelector('[data-action="load-logs"]')?.addEventListener('click', loadLogs);
}

async function chooseProject() {
  try { const result = await window.pis.chooseProject(); if (!result.canceled && result.path) { state.projectDir = result.path; localStorage.setItem('pis.projectDir', result.path); setNotice(`Selected project: ${result.path}`); await loadPage(state.page); } } catch (error) { setError(error); render(); }
}
function importProviders() {
  state.importDialogOpen = true;
  state.error = '';
  render();
  document.getElementById('provider-import-type')?.focus();
}
function closeImportDialog() {
  state.importDialogOpen = false;
  render();
}
async function confirmImportProviders() {
  const appType = document.getElementById('provider-import-type')?.value === 'claude' ? 'claude' : 'codex';
  state.importDialogOpen = false;
  render();
  try {
    await invoke(CH.providersImport, { opts: { appType, dryRun: false } });
    setNotice(`cc-switch ${appType} profiles imported.`);
    await loadPage('providers');
  } catch (error) { setError(error); render(); }
}
async function useProvider(name) { try { await invoke(CH.providersActivate, { name }); setNotice(`Activated ${name}.`); await loadPage('providers'); } catch (error) { setError(error); render(); } }
async function pingProvider(name) { try { const result = await invoke(CH.providersProbe, { name }); setNotice(`${name}: ${JSON.stringify(result.results?.[0]?.result || result)}`); render(); } catch (error) { setError(error); render(); } }
async function applyStack() { try { const names = [...document.querySelectorAll('.stack-check:checked')].map((input) => input.value); const defaultName = document.getElementById('stack-default')?.value || names[0]; await invoke(CH.providersStackSet, { names, default: defaultName }); setNotice('Provider stack applied.'); await loadPage('providers'); } catch (error) { setError(error); render(); } }
async function restoreProviders() { try { await invoke(CH.providersRestore); setNotice('Latest models backup restored.'); await loadPage(state.page); } catch (error) { setError(error); render(); } }
async function applyRoutes() { try { const routes = {}; document.querySelectorAll('[data-route-agent]').forEach((select) => { if (select.value) routes[select.dataset.routeAgent] = select.value; }); const preview = await invoke(CH.routesPreview, { projectDir: state.projectDir, routes }); if (preview.changes?.length && !window.confirm(`Apply ${preview.changes.length} route change(s)?`)) return; await invoke(CH.routesApply, { projectDir: state.projectDir, routes }); setNotice('Agent route overrides applied.'); await loadPage('routes'); } catch (error) { setError(error); render(); } }
async function startRun() { try { const result = await invoke(CH.runsStart, { projectDir: state.projectDir }); setNotice(`Started ${result.runId}.`); await loadPage('runs'); } catch (error) { setError(error); render(); } }
async function showRun(runId) { try { state.selectedRun = await invoke(CH.runsDetail, { runId }); render(); } catch (error) { setError(error); render(); } }
async function resumeRun(runId) { try { await invoke(CH.runsResume, { runId }); setNotice(`Resume requested for ${runId}.`); await loadPage('runs'); } catch (error) { setError(error); render(); } }
async function cancelRun(runId) { if (!window.confirm('Cancel this run?')) return; try { await invoke(CH.runsCancel, { runId }); setNotice(`Cancelled ${runId}.`); await loadPage('runs'); } catch (error) { setError(error); render(); } }
async function decideApproval(runId, approve) { try { await invoke(CH.approvalDecide, { runId, approve, requirementId: 'attempt', ...(approve ? {} : { reason: 'rejected in desktop UI' }) }); setNotice(approve ? 'One-shot approval recorded.' : 'Approval rejected.'); await loadPage('runs'); } catch (error) { setError(error); render(); } }
async function openBackups() { try { const result = await window.pis.openBackups(); setNotice(result.ok ? `Opened ${result.directory}` : result.error); render(); } catch (error) { setError(error); render(); } }
async function runDoctor() { try { state.doctor = await invoke(CH.diagnosticsDoctor, { opts: { net: false } }); setNotice('Doctor finished.'); render(); } catch (error) { setError(error); render(); } }
async function loadLogs() { try { state.logs = await invoke(CH.diagnosticsLogs, { lines: 300 }); render(); } catch (error) { setError(error); render(); } }

render();
loadPage('overview');
setInterval(() => { if (state.page === 'runs' || state.page === 'overview') loadPage(state.page, true); }, 3000);
