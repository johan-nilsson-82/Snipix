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
5. **Steps number themselves but can be overridden.** A new step continues after the highest number.
   Any step can be given any number without affecting the others. Deleting a step closes the gap it
   leaves, and layer order has no effect. "New sequence" restarts at 1.
6. **The picture grows with its content.** The exported area is the base image plus everything
   inserted or drawn, including line width; uncovered parts are transparent. An explicit crop wins
   until an object is placed, moved or resized outside it.
7. **Shadow only on copies.** A shadow in the saved file would be doubled when that file is opened
   and copied again. On Windows the clipboard gets a transparent PNG and a bitmap on white, because
   programs without transparency would show the shadow as black.
8. **Saved on release.** Letting go of the mouse saves the capture as the next `imageN.png` and
   opens it in a new tab, with no dialog. Numbers count on from the highest one in the folder and
   files are never overwritten by a capture. If saving fails the capture still opens, unsaved.
   Fine adjustment after release is optional. This replaces the plan's "insert or open" question;
   **Insert image** lists every open capture instead.
9. **Minimal permissions.** The web UI may only use events and Snipix's own commands. The
   installer is per user and needs no administrator rights.
10. **Window parts through UI Automation.** Windows are listed when the screen is captured, so they
   match the frozen picture. Parts are looked up while pointing, with a time limit. A program that
   does not describe its contents still offers its whole window. The picture is cut from the screen,
   so anything covering the window is included. macOS and Linux only have dragging.
11. **Hiding replaces pixels.** Pixelate and blur are both made from averages of blocks of at least
   12 pixels, calculated from everything beneath, so the export holds nothing finer. Averages can
   still help someone guess short text in a known font, so the editor recommends Black out for
   passwords. The capture on disk stays as it was until the picture is saved.
12. **Deleting goes through the Recycle Bin** without a question, because it can be undone there. Only Shift with
   the red button deletes for good. The Delete key does not, because Shift is also held to tick a range.
   Windows asks first if a file would be gone for good. An open picture with changes stays open and
   loses its file name, so saving it cannot overwrite a newer capture with the same number.
13. **Text recognition is the one in Windows.** It is offline and adds nothing to the download, but
   only knows the languages installed in Windows. It reads the finished picture, so hidden parts
   cannot be read. It loses some lone digits and decimal signs depending on the size, so the picture is
   read at several sizes. Later readings may only add what the first one lost.
14. **Video with what Windows has.** Graphics Capture and Media Foundation make an MP4 without adding a
   video library. The encoder in the graphics card is tried on a few frames first, because some refuse
   a size only after they started. Colors are converted to BT.709 by us: Media Foundation uses BT.601,
   which players then show wrong. The frame and the bar are excluded from capture.
15. **Columns come from the places of the words.** Wide gaps divide a row, and columns must line up in at
   least two rows, so ordinary text is not taken for a table. The result is a tab-separated text file:
   Excel pastes it as cells, and any program can open it.
16. **Three ways to take a picture on Windows.** Desktop Duplication first, then Graphics Capture, then GDI.
   With a game in exclusive fullscreen the last two return the desktop behind it, without an error. The
   game shortcut opens no window, because that would make such a game minimize.
17. **The same area is a capture of its own.** It remembers only where its own box was used, so an ordinary capture
   in between does not move it. It is stored with its display, apart from the settings.
18. **The macOS disk image uses Tauri's own layout.** `dmg-background.png` is drawn from the SVG beside it at
   1320×800 and marked as 5672 pixels per meter (144 DPI), so that Finder shows it at 660×400. The window is 428
   high because that includes the title bar. Finder always writes the names in black, so they get light plates.
19. **Renaming renames the file.** Only files with a numbered name, or a name from the hidden list `.snipix.json` in the
   same folder, count as captures. So other files in a chosen folder are never shown or deleted. A file renamed in
   another program is no longer shown.
