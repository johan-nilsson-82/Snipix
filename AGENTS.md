# Working on Snipix

- `src/core`: pure model, geometry, undo and rendering. No DOM lookups, React or Tauri; test it with `bun test`.
- `src/platform`: the only place that calls Tauri. `src/ui`: React.
- `src-tauri/src`: capture, overlay session, clipboard, files, shortcut, tray. Keep it small.
- All annotation drawing goes through `src/core/render.ts`, so the screen and the export stay identical.
- Documents are immutable. Change them through functions in `src/core/doc.ts`.
- Coordinates are image or physical pixels. Convert to CSS pixels only for placement.
- Never add network access, telemetry, or logging of image or clipboard content.
- Before finishing: `bun run lint`, `bun run typecheck`, `bun run test`, and `cargo test` in `src-tauri`.
- Record real test evidence in `docs/PROGRESS.md`. Compiling or mocking does not count as platform support.
