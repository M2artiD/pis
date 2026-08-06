import { posix, win32 } from 'node:path';

export function normalizePackageRelativePath(filePath, root = '') {
  const raw = String(filePath ?? '');
  const slashPath = raw.replaceAll('\\', '/');
  const slashRoot = String(root ?? '').replaceAll('\\', '/').replace(/\/$/, '');
  const windowsAbsolute = /^[A-Za-z]:[\\/]/.test(raw) || /^[\\/]{2}[^\\/]/.test(raw);
  let rel = slashPath;
  if (root && windowsAbsolute && win32.isAbsolute(raw)) {
    rel = win32.relative(String(root), raw).replaceAll('\\', '/');
  } else if (slashRoot && posix.isAbsolute(slashPath) && posix.isAbsolute(slashRoot)
    && (slashPath === slashRoot || slashPath.startsWith(`${slashRoot}/`))) {
    rel = posix.relative(slashRoot, slashPath);
  } else {
    // Electron Packager reports project-relative paths with a leading slash.
    rel = slashPath.replace(/^\/+/, '');
  }
  return rel.replace(/^\.\//, '');
}

export function shouldIgnorePackagedPath(filePath, root) {
  const rel = normalizePackageRelativePath(filePath, root);
  return rel === 'dist' || rel.startsWith('dist/')
    || rel === 'node_modules/electron' || rel.startsWith('node_modules/electron/')
    || rel === 'node_modules/@electron' || rel.startsWith('node_modules/@electron/')
    || rel === 'node_modules/.cache' || rel.startsWith('node_modules/.cache/')
    || rel === '.git' || rel.startsWith('.git/')
    || rel === '.pi' || rel.startsWith('.pi/')
    || rel === 'test' || rel.startsWith('test/')
    || rel === 'docs' || rel.startsWith('docs/')
    || rel === 'memory' || rel.startsWith('memory/')
    || rel === 'AGENTS.md' || rel === 'CURRENT_CONTEXT.md';
}
