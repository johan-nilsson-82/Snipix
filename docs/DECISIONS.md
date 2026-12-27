# Decisions

1. **Capture, then select.** Every display is captured first; each overlay shows its frozen frame.
   The magnifier and the export use the same pixels, and overlays can never appear in a capture.
   A selection cannot span two displays.
2. **xcap for capture.** Maintained, covers all three systems, and sits behind `CaptureProvider`.
   Our own native code is limited to drawing the Windows pointer and the macOS permission check.
3. **Konva for interaction, our own drawing.** Konva handles hit testing and dragging. Shapes are
   drawn by `core/render.ts`, which also makes the export, always at full image resolution.
4. **Raw pixels over IPC.** Images cross as width, height and RGBA, avoiding PNG encoding before
   the overlay can open.
5. **Steps renumber themselves.** Deleting a step closes the gap, changing a number shifts the
   others, and layer order has no effect. "New sequence" restarts at 1.
6. **Nothing is lost silently.** A capture taken while editing asks whether to insert or open it.
   If a direct save is cancelled or a copy fails, the capture opens in the editor.
7. **Minimal permissions.** The web UI may only use events and Snipix's own commands. The
   installer is per user and needs no administrator rights.
