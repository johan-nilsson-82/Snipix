# Progress

Milestones refer to the [implementation plan](https://github.com/johan-nilsson-82/personal-runbooks/blob/main/screenshot-tool/implementation-plan.md).

| Milestone | State |
| --- | --- |
| M0 Feasibility | Windows 11 done. macOS works on one Mac. **Ubuntu GNOME Wayland not started, so the release gate is not met** |
| M1 Foundation | Done on Windows. Checks run on GitHub for Windows and Linux |
| M2 Capture | Done on Windows |
| M3 Editor | Done on Windows |
| M4 Releases | The Windows installer installs, upgrades and uninstalls. Not tried on a clean machine. A version tag builds Windows, macOS and Linux files on GitHub into a draft release. No signing |
| M5 Extras | Window capture, gallery with deleting, hiding private parts and copying text and silent video done on Windows. No scrolling capture |

The first release is 0.1.0 (2026-12-28). Other numbers, here and in the commits, are builds made during development before it.

## Tested on Windows 11 (build 26300), 2026-12-27

Displays: 3840×2160 at 150% (primary) and 3440×1440 at 100%, side by side. Release build, driven
through the WebView2 debugging port.

- Overlays cover both displays exactly, about 0.7 s after pressing the button.
- 100% display: a copied region, read back by another program, equals a separate GDI screen grab
  at every sampled pixel (15,251).
- 150% display: 3,557 of 3,712 sampled pixels of the raw frame equal a GDI grab made just before.
  The mismatches inspected were in a title bar that changes with focus.
- Selection by dragging, one-pixel nudging, moving either edge, magnifier and size readout.
- Global shortcut opens the overlays; pressing it again cancels. An invalid shortcut is refused.
- Mouse pointer capture.
- Editor: arrow and endpoint editing, box, steps 1-2-3, highlight, pen, text, inserting, moving
  and resizing an image, paste as layer, undo, copy.
- Quick capture: releasing the mouse saves `image1.png`, `image2.png`… at the exact size, also for
  very fast drags, and opens each in a new tab without a dialog. A plain click saves nothing.
- `Ctrl+A` and full display capture save the same way. Saving an edited capture updates its file.
- The optional adjust step before saving. Close to tray, and a second launch reopening the first window.

- Changing a step number and its digit size, continuing from a changed number, and double-click editing.
- Number styles (shadow, white ring, raised, flat) on light and dark, on screen and in the saved PNG.
- A separate color for the digits, back to automatic, with undo, and in the saved PNG. The options bar wraps onto
  two rows in windows up to 1600 px wide; at the smallest width (720 px) the number options need scrolling.
- Resizing a number by its corners, right-click menu, and dragging a thumbnail onto the picture.
- Inserted images and drawings that stick out enlarge the picture; the saved PNG is transparent there.
- Arrow heads chosen separately for each end, head size and swapping ends.
- Highlighter as freehand marker, straight with Shift, and switching a highlight between marker and box.
- Speech bubbles: both shapes, growing while typing, moving the tail and the whole bubble,
  fill and outline colors.
- Text font, bold, italic and underline.
- Copying with a shadow: the clipboard held a transparent PNG and a bitmap on white (read back with
  Windows Forms, not pasted into other programs).
- Selecting a window or a part of it: exact sizes for a test window on a 150% display, and parts
  inside a page in Edge. Other programs were not checked one by one.
- Gallery with 400 pictures. Deleting three of eight put them in the Recycle Bin; the open one without
  changes closed, the edited one stayed open and was saved under a new number.
- Text with columns, nine drawn pictures of tables, forms, code and prose plus a 4K one: every column was right
  except in a table of only digits, where one row of four was found,
  two prose columns were read one after the other, and indents became tabs. 293 of 300 cells of the 4K table
  were exact; the others were dates that lost signs. Opening, correcting and reopening the saved text.
- Copying text: five lines of English, Swedish and code at 16 to 24 px, dark on light and light on dark,
  with at most one or two wrong characters per picture. A hidden line gave no text.
- Hiding: pixelate, blur and black out drawn over text, one of them dragged, then saved. The PNG read back
  from disk held no readable text there.
- Video of an animated page in Edge, which kept running under the frame: one minute gave 59.70 s of video for
  59.66 s on the clock, and the page's own clock advanced exactly 50 s between 5 s and 55 s. Private memory
  stayed near 110 MB. A 3840×2088 recording played 91 frames in 3 s.
- Video colors equal a screenshot of the same area within 1 step of 255, with the encoder in the graphics card
  and with the one in Windows (used for sizes the card refuses, such as 64×64).
- Video sizes 750×150 (from 751×151), 64×64, 700×70, and 300×200 on the 100% display; 40×40 is refused. 26 short
  recordings in a row, stopped by the bar and by starting a capture. Quitting while recording left a finished file.
- Separate shortcuts for captures and videos, set in Settings and pressed as real keys. Equal shortcuts and one
  held by another program are refused, and the previous ones keep working.
- Playing in Snipix, thumbnails, and Copy file (the clipboard held the file).
- Installer, run silently with a renamed test build: install, start from the Start menu, upgrade from
  0.1.0 to 0.2.0 while running, uninstall. Settings survived; files, shortcuts and login entry were removed.
- Thumbnail strip: lists saved captures newest first, opens or switches to them without duplicates,
  updates after saving, and drops files deleted elsewhere.
- Hidden start (`--hidden`): no window, and the shortcut captures and saves from there. The login entry is
  written on start and removed when the setting is turned off. An actual sign-out and sign-in was not tried.

Automated tests cover numbering, geometry, undo, selection at five scale factors, exact export
pixels and layer order.

## Game shortcut (0.6.0, 2026-12-28)

Tried with a Direct3D 11 test program that enters fullscreen and presses the real shortcut:

- With Windows' fullscreen optimizations: three pictures, all four test colors exact, and the program stayed in
  fullscreen and in front. This was before Desktop Duplication was added.
- With these optimizations off (exclusive fullscreen): GDI and Graphics Capture both returned the desktop behind the
  program. Desktop Duplication was added for this.
- The user took a picture in Resident Evil 6, which appears to use exclusive fullscreen, and reported that it worked.

## Shortcut list (0.6.1, 2026-12-28)

In the release build with a hidden window: opens with `?`, `F1` and the button, closes with Esc and Close, shows the
shortcuts from Settings, leads to Settings, and scrolls at the smallest window size.

## Same area (0.7.0, 2026-12-28)

In headless Edge with a stand-in for the native side, 1920×1080 at 150%: first box, moving, resizing by corners and
arrows in 16:9, 4:3 and free, a click outside, drawing a new box also on another display, saving, cancelling, and the
box returning to the saved place. Choosing the display and its fallback are unit tested. Ordinary captures still work there.

## Every capture is copied and saved (0.7.2, 2026-12-28)

An ignored test, run by hand, saved a picture as a file and read it back from the real Windows clipboard. The whole
way from the shortcut to the clipboard has not been run in the program.

## Deleting from the gallery (2026-12-28)

The user ran an early build on a Mac: it worked, except that pictures in the gallery could not be deleted. Snipix no longer asks
Finder to delete, listens for the delete key of a Mac, and has a delete button on every picture. The buttons and keys
were tested in headless Edge with a stand-in for the native side. Deleting has not been tried on a Mac again.

## Deleting from the strip, and for good (2026-12-28)

Tested in headless Edge with a stand-in for the native side: the red cross in the strip and the gallery, with and without
Shift, and double clicks. The button is now a trash can that becomes a cross while Shift is held. Deleting files for good is unit tested. Not clicked in the real program.

## Only in the menu bar on a Mac (2026-12-28)

The Dock icon is there only while the window is open. **Type-checked, not run on a Mac**: check closing and opening the
window, starting at login, opening Snipix again from Applications, and a capture while the window is closed.

## Which program a window belongs to (2026-12-28)

On the user's computer all 10 open windows gave a program and its file name (an ignored test, run by hand). The box by
the pointer was tested in headless Edge with a stand-in for the native side, as were the + and - keys. The user reported that + and - do
nothing while the wheel works, so the capture window lacked the keyboard. It now asks for it more firmly and again when
the mouse moves. On a separate invisible desktop, a test copy gets the keyboard on both displays; the refusal by Windows
could not be reproduced there. The user confirmed that the keys work now. The program name was not seen in the real program, and not tried with Store apps or programs run as administrator.

## Gallery by date (2026-12-28)

Dates and grouping are unit tested. Zooming with Ctrl+wheel and the buttons, keeping the place, and clicking a month or
year were tested in headless Edge with 150 made-up pictures. Not seen in the real program or on a Mac.

## Renaming (2026-12-28)

Unit tests rename real files on Windows: accents, only a change of case, refused names, a name that is taken, and
files of other programs. The pencil, right-click and F2 were tested in headless Edge with a stand-in for the native
side. Not seen in the real program or on a Mac.

## Date and time in file names (2026-12-28)

Unit tested on Windows with real files, together with captures from before. The local time comes from the `chrono` library.
The installed program made such files on Windows. How full names look in the tab, strip and gallery was checked in
headless Edge. Not seen on a Mac or on Linux.

## Show in folder for pictures (2026-12-28)

The button was tested in headless Edge with a stand-in for the native side. On a Mac and on Linux the existing button for
videos and texts did nothing; it now runs `open -R` or `xdg-open`. That is only type-checked for the Mac, and not tried on
either.

## macOS disk image (2026-12-28)

The background, sizes and positions were checked on Windows with a drawn preview and against Tauri's configuration
schema and source. **The Finder window has not been seen on a Mac**: check the layout, the names in light and dark mode,
scroll bars, and dragging Snipix to Applications.

## Version 0.1.0 on a Mac (2026-12-28)

The user installed the disk image built by GitHub on a Mac and reported that Snipix works well there. Installing took some
extra steps because of the security warning. Which features were tried was not recorded one by one.

## Version 0.1.1: only in the tray, and settings in boxes (2026-12-29)

The setting that also keeps the open window out of the taskbar and the Dock: the box in Settings was tested in headless
Edge with a stand-in for the native side. **The taskbar and the Dock themselves have not been looked at.** The
boxes in Settings and the start page were also only checked there.

## Not tested

- Same area in the real program: the shortcut, the tray menu, two real displays, and the stored file.

- Desktop Duplication with region captures, which use it too. Other games, HDR, turned displays, and displays on another graphics card.

- Video: clicking through the frame, recordings longer than a minute, other graphics cards, HDR displays,
  a full disk, the tray menu item, Show in folder, and other video players.
- Deleting from a drive without a Recycle Bin, where Windows should ask first.
- Copying text from photos, handwriting, or tables in real programs. Pasting the copied columns into Excel.
- Clicking through the installer's windows, SmartScreen warnings, and a machine without WebView2.
- Linux: built by GitHub, never run. macOS: used on one Mac only, without a list of what was tried.
- Displays left of or above the primary one (only unit tested), and changing displays mid-capture.
- Tray menu clicks, the quit warning, capture delay, and the crop tool in the running app.
- Choosing the folder and Save as through their Windows dialogs, and recording Print Screen as shortcut.
- Copying a picture with transparent parts to other apps.
- Pasting into common apps such as Word, Slack or a browser.

## Known limitations

- Windows does not find lone digits in a table that has little else, and lines with only a bracket.
- A selection cannot span two displays.
- Videos have no sound and no pause, and cannot be trimmed.
- The number of open Windows handles was about 830 after 3 recordings and 1,760 after 26. Memory did not
  grow with it. Not investigated.
- Wayland: no global shortcut, and overlay placement depends on the compositor.
- On a display with a color profile, WebView2 color-manages the preview, so saturated colors may
  look slightly different on screen. Captured and exported pixels are not affected.
