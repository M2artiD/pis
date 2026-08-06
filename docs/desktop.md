# Desktop Consumer

The Electron consumer keeps the service and provider secrets in the main process. The renderer receives masked profiles and sanitized evidence only. Project Agent overrides are written to `.pi/agent-route.json`; bundled Agent frontmatter is read-only.

## Development

```powershell
npm run desktop:dev
npm run desktop:smoke
```

## Windows package

```powershell
npm run build:desktop
```

The command produces `dist\\pis-desktop.exe` plus the ignored Electron runtime files. The workflow completion manifest checks this large artifact with a bounded size/existence command rather than reading the binary into verifier memory.

## Install local shortcuts

After a successful build, run:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/install-desktop-shortcut.ps1
```

The script copies the complete verified Electron runtime (including `resources/`, DLLs, locales, and pak files) to `%LOCALAPPDATA%\\pis-desktop\\`, creates a Desktop shortcut and a Start Menu shortcut, and assigns `Ctrl+Alt+P` to the Desktop shortcut. Installed files and `.lnk` files are local machine artifacts and are not committed.
