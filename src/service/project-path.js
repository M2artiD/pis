import { lstatSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';

export class ProjectPathError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.name = 'ProjectPathError';
    this.code = code;
  }
}

/** Resolve only a real project directory with a real `.pi` directory. */
/** @param {string} value @returns {string} */
function foldPath(value) {
  return process.platform === 'win32' ? value.toLowerCase() : value;
}

/**
 * @param {string | undefined} projectDir
 * @param {{ requireManifest?: boolean; workspaceRoot?: string | null }} [options]
 * @returns {string}
 */
export function requireProjectDir(projectDir, { requireManifest = false, workspaceRoot = null } = {}) {
  if (typeof projectDir !== 'string' || !projectDir.trim()) {
    throw new ProjectPathError('INVALID_PROJECT', 'projectDir must be a non-empty string');
  }
  const resolved = resolve(projectDir);
  let root;
  let piDir;
  let workflowDir;
  try {
    root = lstatSync(resolved);
    piDir = lstatSync(join(resolved, '.pi'));
    try { workflowDir = lstatSync(join(resolved, '.pi', 'workflow')); } catch (error) {
      if (/** @type {{ code?: string }} */ (error)?.code !== 'ENOENT') throw error;
    }
  } catch {
    throw new ProjectPathError('INVALID_PROJECT', requireManifest
      ? 'projectDir 缺少 .pi/workflow.json'
      : 'projectDir and .pi must exist');
  }
  if (!root.isDirectory() || root.isSymbolicLink()) {
    throw new ProjectPathError('INVALID_PROJECT', 'projectDir must be a regular directory');
  }
  if (!piDir.isDirectory() || piDir.isSymbolicLink()) {
    throw new ProjectPathError('INVALID_PROJECT', '.pi must be a regular directory');
  }
  if (workflowDir && (!workflowDir.isDirectory() || workflowDir.isSymbolicLink())) {
    throw new ProjectPathError('INVALID_PROJECT', '.pi/workflow must be a regular directory');
  }
  if (requireManifest) {
    try {
      const manifest = lstatSync(join(resolved, '.pi', 'workflow.json'));
      if (!manifest.isFile() || manifest.isSymbolicLink()) throw new Error('manifest');
    } catch {
      throw new ProjectPathError('INVALID_PROJECT', '.pi/workflow.json must be a regular file');
    }
  }
  try {
    const realProject = realpathSync(resolved);
    if (workflowDir) {
      const realWorkflow = realpathSync(join(realProject, '.pi', 'workflow'));
      const anchoredProject = `${realProject}${process.platform === 'win32' ? '\\' : '/'}`;
      const realWorkflowFold = foldPath(`${realWorkflow}${process.platform === 'win32' ? '\\' : '/'}`);
      if (!realWorkflowFold.startsWith(foldPath(anchoredProject))) {
        throw new ProjectPathError('PROJECT_OUTSIDE_WORKSPACE', '.pi/workflow must stay inside projectDir');
      }
    }
    if (workspaceRoot !== null && workspaceRoot !== undefined) {
      if (typeof workspaceRoot !== 'string' || !workspaceRoot.trim()) {
        throw new ProjectPathError('INVALID_WORKSPACE', 'workspaceRoot must be a non-empty path');
      }
      const workspaceResolved = resolve(workspaceRoot);
      const workspaceStat = lstatSync(workspaceResolved);
      if (!workspaceStat.isDirectory() || workspaceStat.isSymbolicLink()) {
        throw new ProjectPathError('INVALID_WORKSPACE', 'workspaceRoot must be a regular directory');
      }
      const realWorkspace = realpathSync(workspaceResolved);
      const separator = process.platform === 'win32' ? '\\' : '/';
      const anchored = realWorkspace.endsWith(separator) ? realWorkspace : `${realWorkspace}${separator}`;
      if (foldPath(realProject) !== foldPath(realWorkspace)
        && !foldPath(`${realProject}${separator}`).startsWith(foldPath(anchored))) {
        throw new ProjectPathError('PROJECT_OUTSIDE_WORKSPACE', 'projectDir must be inside workspaceRoot');
      }
    }
    return realProject;
  } catch (error) {
    if (error instanceof ProjectPathError) throw error;
    throw new ProjectPathError('INVALID_PROJECT', 'projectDir cannot be resolved');
  }
}
