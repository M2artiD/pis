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
