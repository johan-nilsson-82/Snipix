import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import {
  addObject,
  createDoc,
  moveObject,
  newId,
  placeImage,
  removeObject,
  reorder,
  viewRect,
} from "../core/doc";
import { arrange, combine, isTable, toText } from "../core/layout";
import { drawShadowed, type ImageSource, renderDoc, shadowMargin } from "../core/render";
import type { Doc, Point, Rect } from "../core/types";
import { emptyWorkspace, imagesOf, isUnsaved, type Tab, workspaceReducer } from "../core/workspace";
import {
  api,
  type Capabilities,
  type CaptureMode,
  errorMessage,
  on,
  type SavedCapture,
  type Settings,
  type TextLanguage,
} from "../platform/api";
import { createCanvas, fromFile, fromPixels, images, type Pixels } from "../platform/images";
import { Canvas } from "./Canvas";
import { watchShift } from "./DeleteButton";
import { Dialog } from "./Dialog";
import { CAPTURE_DRAG, Filmstrip } from "./Filmstrip";
import { Gallery } from "./Gallery";
import { HelpDialog } from "./HelpDialog";
import { Icon } from "./Icon";
import { Properties } from "./Properties";
import { RenameDialog } from "./RenameDialog";
import { SettingsDialog } from "./SettingsDialog";
import { displayShortcut } from "./shortcut";
import { TextDialog } from "./TextDialog";
import { DEFAULT_STYLE, type Style, TOOLS, type Tool, textLanguage } from "./tools";
import { VideoDialog } from "./VideoDialog";

type Notice = { text: string; error?: boolean };

/** Colors and sizes are remembered between sessions. */
const STYLE_KEY = "annotation-style";
function loadStyle(): Style {
  try {
    return { ...DEFAULT_STYLE, ...JSON.parse(localStorage.getItem(STYLE_KEY) ?? "{}") };
  } catch {
    return DEFAULT_STYLE;
  }
}

function exportDoc(doc: Doc): [HTMLCanvasElement, () => Pixels] {
  const { width, height } = viewRect(doc);
  const [canvas, ctx] = createCanvas(width, height);
  renderDoc(ctx, doc, images);
  return [canvas, () => ctx.getImageData(0, 0, width, height)];
}

/** The shadow is only added to copies; in a saved file it would add up when edited again. */
function shadowed(picture: HTMLCanvasElement): Pixels {
  const { left, top, right, bottom } = shadowMargin;
  const [canvas, ctx] = createCanvas(picture.width + left + right, picture.height + top + bottom);
  drawShadowed(ctx, picture);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

const savedNotice = (path: string, copyError: unknown) =>
  copyError
    ? { text: `Saved to ${path}, but not copied. ${errorMessage(copyError)}`, error: true }
    : { text: `Copied, and saved to ${path}` };

export function App() {
  const [workspace, dispatch] = useReducer(workspaceReducer, emptyWorkspace);
  const [tool, setTool] = useState<Tool>("arrow");
  const [style, setStyle] = useState<Style>(loadStyle);
  useEffect(() => localStorage.setItem(STYLE_KEY, JSON.stringify(style)), [style]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [lockAspect, setLockAspect] = useState(true);
  const [captures, setCaptures] = useState<SavedCapture[]>([]);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [renaming, setRenaming] = useState<SavedCapture | null>(null);
  const [closing, setClosing] = useState<Tab | null>(null);
  const [quitting, setQuitting] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [showGallery, setShowGallery] = useState(false);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null);
  const [languages, setLanguages] = useState<TextLanguage[]>([]);
  const [video, setVideo] = useState<SavedCapture | null>(null);
  const [text, setText] = useState<{ item: SavedCapture; message: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const counter = useRef(0);

  const tools = TOOLS.filter((t) => t.id !== "ocr" || languages.length > 0);
  const tab = workspace.tabs.find((t) => t.id === workspace.activeId);
  const doc = tab?.doc;
  const selected = doc?.objects.find((o) => o.id === selectedId);

  const attempt = useCallback(async (run: () => Promise<unknown>) => {
    try {
      await run();
    } catch (e) {
      setNotice({ text: errorMessage(e), error: true });
    }
  }, []);

  useEffect(watchShift, []);

  useEffect(() => {
    if (!notice || notice.error) return;
    const timer = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const openImage = useCallback((image: ImageSource, path?: string) => {
    const imageId = newId();
    images.set(imageId, image);
    counter.current += 1;
    dispatch({
      type: "open",
      id: newId(),
      name: `Untitled ${counter.current}`,
      path,
      doc: createDoc(imageId, image.width, image.height),
    });
    setSelectedId(null);
  }, []);

  const insertImage = useCallback(
    (image: ImageSource, center?: Point) => {
      if (!tab) return openImage(image);
      const imageId = newId();
      images.set(imageId, image);
      const layer = placeImage(tab.doc, imageId, image, center);
      dispatch({
        type: "commit",
        id: tab.id,
        change: (d) => addObject(d, layer),
      });
      setTool("select");
      setSelectedId(layer.id);
    },
    [tab, openImage],
  );

  const commit = useCallback(
    (change: (doc: Doc) => Doc, mergeKey?: string) => {
      if (tab) dispatch({ type: "commit", id: tab.id, change, mergeKey });
    },
    [tab],
  );

  const refreshCaptures = useCallback(
    () => attempt(async () => setCaptures(await api.listCaptures())),
    [attempt],
  );
  useEffect(() => {
    void refreshCaptures();
    // Files may have been changed or deleted in another program.
    window.addEventListener("focus", refreshCaptures);
    return () => window.removeEventListener("focus", refreshCaptures);
  }, [refreshCaptures]);

  const openCapture = (capture: SavedCapture) =>
    attempt(async () => {
      if (capture.kind === "video") return setVideo(capture);
      if (capture.kind === "text") return setText({ item: capture, message: "" });
      const open = workspace.tabs.find((t) => t.path === capture.path);
      if (open) {
        dispatch({ type: "activate", id: open.id });
        setSelectedId(null);
        return;
      }
      const pixels = await api.openCapture(capture.name);
      openImage(fromPixels(pixels), pixels.path);
    });

  /** Insert as a layer, including changes that are not saved yet if it is open. */
  const dropCapture = (name: string, at: Point) =>
    attempt(async () => {
      const path = captures.find((c) => c.name === name)?.path;
      const open = workspace.tabs.find((t) => path && t.path === path);
      insertImage(open ? exportDoc(open.doc)[0] : fromPixels(await api.openCapture(name)), at);
    });

  /** Every capture is copied too, unless there is a `copyError`. */
  const receiveCapture = useCallback(
    async (copyError?: unknown) => {
      const pixels = await api.takeCapture();
      if (!pixels) return;
      setShowGallery(false);
      openImage(fromPixels(pixels), pixels.path);
      if (pixels.path) setNotice(savedNotice(pixels.path, copyError));
      else if (copyError) setNotice({ text: errorMessage(copyError), error: true });
      void refreshCaptures();
    },
    [openImage, refreshCaptures],
  );

  useEffect(() => {
    void attempt(async () => {
      setCapabilities(await api.capabilities());
      setSettings(await api.settings());
      setLanguages(await api.textLanguages());
      const problem = await api.startupError();
      await receiveCapture();
      if (problem) setNotice({ text: errorMessage(problem), error: true });
    });
    const stops = [
      on("capture-ready", (copyError) => void attempt(() => receiveCapture(copyError))),
      on<string>(
        "video-ready",
        (path) =>
          void attempt(async () => {
            const list = await api.listCaptures();
            setCaptures(list);
            setShowGallery(false);
            setVideo(list.find((c) => c.path === path) ?? null);
          }),
      ),
      on<[string, unknown]>("capture-saved", ([path, copyError]) => {
        setNotice(savedNotice(path, copyError));
        void refreshCaptures();
      }),
      on("app-error", (e) => setNotice({ text: errorMessage(e), error: true })),
      on("quit-requested", () => setQuitting(true)),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, [attempt, receiveCapture, refreshCaptures]);

  const unsaved = workspace.tabs.some(isUnsaved);
  useEffect(() => void api.setUnsaved(unsaved), [unsaved]);

  const capture = (mode: CaptureMode) => attempt(() => api.startCapture(mode));

  const output = (kind: "copy" | "save" | "saveAs") =>
    attempt(async () => {
      if (!tab) return;
      const { id, doc } = tab;
      const [canvas, read] = exportDoc(doc);
      if (kind === "copy") {
        await api.copyImage(style.shadow ? shadowed(canvas) : read());
        dispatch({ type: "saved", id, doc });
        setNotice({ text: "Copied to the clipboard." });
        return;
      }
      const pixels = read();
      const path =
        kind === "saveAs"
          ? await api.saveImageAs(pixels)
          : await api.saveImage({
              width: pixels.width,
              height: pixels.height,
              data: pixels.data,
              path: tab.path ?? undefined,
            });
      if (!path) return;
      dispatch({ type: "saved", id, doc, path });
      void refreshCaptures();
      setNotice({ text: `Saved to ${path}` });
    });

  /** Reads what is visible, so hidden parts stay hidden here too. */
  const copyText = (area?: Rect) =>
    attempt(async () => {
      if (!tab) return;
      const pixels = exportDoc(area ? { ...tab.doc, crop: area } : tab.doc)[1]();
      setNotice({ text: "Reading the text…" });
      const words = combine(await api.readText(pixels, textLanguage(style, languages)));
      const grid = arrange(words);
      if (grid.length === 0) return setNotice({ text: "No text was found there." });
      const path = await api.saveText(toText(grid));
      const list = await api.listCaptures();
      setCaptures(list);
      const item = list.find((c) => c.path === path);
      const paste = isTable(grid) ? " Paste it into Excel to get the same columns." : "";
      const message = await api.copyText(toText(grid)).then(
        () => `Copied, and saved in the gallery.${paste}`,
        (e) => `Saved in the gallery. ${errorMessage(e)}`,
      );
      setNotice(null);
      if (item) setText({ item, message });
    });

  const paste = () => attempt(async () => insertImage(fromPixels(await api.pasteImage())));

  const importFiles = (files: Iterable<File>) =>
    attempt(async () => {
      for (const file of files) insertImage(await fromFile(file));
    });

  const closeTab = (target: Tab) => {
    const others = new Set(
      workspace.tabs.filter((t) => t.id !== target.id).flatMap((t) => [...imagesOf(t)]),
    );
    for (const id of imagesOf(target)) if (!others.has(id)) images.delete(id);
    dispatch({ type: "close", id: target.id });
    setClosing(null);
    setSelectedId(null);
  };

  const deleteCaptures = async (targets: SavedCapture[], forGood: boolean): Promise<Notice> => {
    try {
      await api.deleteCaptures(
        targets.map((c) => c.name),
        forGood,
      );
      const left = await api.listCaptures();
      setCaptures(left);
      const gone = targets.filter((c) => !left.some((l) => l.path === c.path));
      for (const t of workspace.tabs) {
        if (!gone.some((c) => c.path === t.path)) continue;
        if (isUnsaved(t)) dispatch({ type: "detach", id: t.id });
        else closeTab(t);
      }
      const count = gone.length === 1 ? "1 file" : `${gone.length} files`;
      const kept = targets.length - gone.length;
      const how = forGood ? " for good" : "";
      const failed = kept > 0 ? `, ${kept} could not be deleted` : "";
      return { text: `Deleted ${count}${how}${failed}.`, error: kept > 0 };
    } catch (e) {
      return { text: errorMessage(e), error: true };
    }
  };

  const showInFolder = async (capture: SavedCapture) => {
    try {
      await api.showInFolder(capture.name);
      return "";
    } catch (e) {
      return errorMessage(e);
    }
  };

  const renameCapture = async (capture: SavedCapture, title: string) => {
    const to = await api.renameCapture(capture.name, title);
    dispatch({ type: "renamed", from: capture.path, to });
    await refreshCaptures();
  };

  const pickTool = (next: Tool) => {
    setTool(next);
    if (next !== "select") setSelectedId(null);
  };

  const deleteSelected = () => {
    if (!selected) return;
    commit((d) => removeObject(d, selected.id));
    setSelectedId(null);
  };

  const openGallery = () => {
    void refreshCaptures();
    setShowGallery(true);
  };

  const onKey = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement;
    if (document.querySelector("dialog[open]")) return;
    if (target.matches("textarea, select, input:not([type=range], [type=checkbox])")) return;
    const key = e.key.toLowerCase();
    const run = (action: () => unknown) => {
      e.preventDefault();
      action();
    };
    if (e.ctrlKey || e.metaKey) {
      if (key === "v") run(paste);
      else if (key === "o") run(() => fileInput.current?.click());
      else if (!tab) return;
      else if (key === "z") run(() => dispatch({ type: e.shiftKey ? "redo" : "undo" }));
      else if (key === "y") run(() => dispatch({ type: "redo" }));
      else if (key === "c") run(() => output("copy"));
      else if (key === "s") run(() => output(e.altKey ? "saveAs" : "save"));
      else if (key === "w") run(() => (isUnsaved(tab) ? setClosing(tab) : closeTab(tab)));
      return;
    }
    if (e.altKey) return;
    if (key === "?" || key === "f1") return run(() => setShowHelp(true));
    if (key === "g" && captures.length > 0) return run(openGallery);
    if (!tab) return;
    if (key === "f2") {
      const capture = captures.find((c) => c.path === tab.path);
      return run(() => capture && setRenaming(capture));
    }
    const step = e.shiftKey ? 10 : 1;
    const arrows: Record<string, [number, number]> = {
      arrowleft: [-step, 0],
      arrowright: [step, 0],
      arrowup: [0, -step],
      arrowdown: [0, step],
    };
    const nudge = arrows[key];
    if (nudge && target.matches("input[type=range]")) return;
    if (selected && nudge) {
      run(() => commit((d) => moveObject(d, selected.id, ...nudge), `nudge:${selected.id}`));
    } else if (selected && (key === "delete" || key === "backspace")) run(deleteSelected);
    else if (selected && key === "]") run(() => commit((d) => reorder(d, selected.id, "forward")));
    else if (selected && key === "[") run(() => commit((d) => reorder(d, selected.id, "backward")));
    else if (key === "escape") run(() => (selectedId ? setSelectedId(null) : setTool("select")));
    else {
      const match = tools.find((t) => t.key === key);
      if (match) run(() => pickTool(match.id));
    }
  };
  const latestKeyHandler = useRef(onKey);
  latestKeyHandler.current = onKey;
  useEffect(() => {
    const keydown = (e: KeyboardEvent) => latestKeyHandler.current(e);
    // Releasing a key or slider ends the current merged undo step.
    const settle = () => dispatch({ type: "settle" });
    window.addEventListener("keydown", keydown);
    window.addEventListener("keyup", settle);
    window.addEventListener("pointerup", settle);
    return () => {
      window.removeEventListener("keydown", keydown);
      window.removeEventListener("keyup", settle);
      window.removeEventListener("pointerup", settle);
    };
  }, []);

  const shown = (keys?: string) =>
    keys && capabilities?.globalShortcut ? displayShortcut(keys, capabilities.os) : null;
  const shortcut = shown(settings?.shortcut);
  const gameShortcut = shown(settings?.gameShortcut);
  const videoShortcut = capabilities?.video ? shown(settings?.videoShortcut) : null;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: drop target; Insert offers the same by keyboard
    <div
      className="app"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const dragged = e.dataTransfer.getData(CAPTURE_DRAG);
        const capture = captures.find((c) => c.name === dragged);
        if (capture && !tab) void openCapture(capture);
        void importFiles([...e.dataTransfer.files]);
      }}
    >
      <header>
        <button
          type="button"
          className="primary"
          title="Click a window or a part of it, or drag over any area"
          onClick={() => capture("region")}
        >
          Capture
        </button>
        <button
          type="button"
          title="Open a box in the shape of a slide, where it was the last time"
          onClick={() => capture("same")}
        >
          Same area
        </button>
        <button type="button" onClick={() => capture("display")}>
          Full display
        </button>
        {capabilities?.video && (
          <button
            type="button"
            title="Record a window or a part of the screen as a video"
            onClick={() => capture("video")}
          >
            Record
          </button>
        )}
        <InsertMenu
          others={workspace.tabs.filter((t) => t.id !== tab?.id)}
          canInsert={tab !== undefined}
          onFile={() => fileInput.current?.click()}
          onPaste={paste}
          onTab={(t) => insertImage(exportDoc(t.doc)[0])}
        />
        {tab && (
          <>
            <button
              type="button"
              aria-label="Undo"
              title="Undo (Ctrl+Z)"
              disabled={tab.past.length === 0}
              onClick={() => dispatch({ type: "undo" })}
            >
              <Icon name="undo" />
            </button>
            <button
              type="button"
              aria-label="Redo"
              title="Redo (Ctrl+Y)"
              disabled={tab.future.length === 0}
              onClick={() => dispatch({ type: "redo" })}
            >
              <Icon name="redo" />
            </button>
          </>
        )}
        <span className="spacer" />
        {tab && (
          <>
            <label className="toggle" title="Add a shadow around the picture when it is copied">
              <input
                type="checkbox"
                checked={style.shadow}
                onChange={(e) => setStyle((s) => ({ ...s, shadow: e.target.checked }))}
              />
              Shadow
            </label>
            <button type="button" title="Copy image (Ctrl+C)" onClick={() => output("copy")}>
              Copy
            </button>
            <button
              type="button"
              title="Save (Ctrl+S). Save as: Ctrl+Alt+S"
              onClick={() => output("save")}
            >
              Save
            </button>
          </>
        )}
        <button
          type="button"
          aria-label="Keyboard shortcuts"
          title="Keyboard shortcuts (?)"
          disabled={!settings || !capabilities}
          onClick={() => setShowHelp(true)}
        >
          <Icon name="help" />
        </button>
        <button
          type="button"
          aria-label="Settings"
          title="Settings"
          disabled={!settings || !capabilities}
          onClick={() => setShowSettings(true)}
        >
          <Icon name="settings" />
        </button>
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            void importFiles([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
      </header>

      {workspace.tabs.length > 0 && (
        <nav className="tabs" aria-label="Open images">
          {workspace.tabs.map((t) => (
            <div key={t.id} className={t === tab ? "tab active" : "tab"}>
              <button
                type="button"
                aria-current={t === tab}
                onClick={() => {
                  dispatch({ type: "activate", id: t.id });
                  setSelectedId(null);
                }}
              >
                {t.name}
                {isUnsaved(t) && <span title="Not saved or copied"> •</span>}
              </button>
              <button
                type="button"
                aria-label={`Close ${t.name}`}
                onClick={() => (isUnsaved(t) ? setClosing(t) : closeTab(t))}
              >
                <Icon name="close" />
              </button>
            </div>
          ))}
        </nav>
      )}

      {tab && doc ? (
        <main className="editor">
          <div className="tools" role="toolbar" aria-label="Tools">
            {tools.map((t) => (
              <button
                type="button"
                key={t.id}
                aria-label={t.label}
                aria-pressed={tool === t.id}
                title={`${t.label} (${t.key.toUpperCase()})`}
                onClick={() => pickTool(t.id)}
              >
                <Icon name={t.id} />
              </button>
            ))}
          </div>
          <Properties
            doc={doc}
            tool={tool}
            style={style}
            selected={selected}
            lockAspect={lockAspect}
            onStyle={(change) => setStyle((s) => ({ ...s, ...change }))}
            onLockAspect={setLockAspect}
            onCommit={commit}
            languages={languages}
            onDelete={deleteSelected}
            onReadAll={() => copyText()}
          />
          <Canvas
            key={tab.id}
            doc={doc}
            tool={tool}
            style={style}
            selectedId={selectedId}
            lockAspect={lockAspect}
            onSelect={setSelectedId}
            onCommit={commit}
            onStyle={(change) => setStyle((s) => ({ ...s, ...change }))}
            onDropCapture={dropCapture}
            onReadText={copyText}
            onToolDone={() => setTool("select")}
            onEditNumber={() => document.getElementById("step-number")?.focus()}
          />
        </main>
      ) : (
        <main className="start">
          <h1>Take a screenshot</h1>
          <p>
            {shortcut ? (
              <>
                Press <kbd>{shortcut}</kbd> anywhere
                {videoShortcut && (
                  <>
                    , <kbd>{videoShortcut}</kbd> to record a video
                  </>
                )}
                {gameShortcut && (
                  <>
                    , <kbd>{gameShortcut}</kbd> to save the whole screen in a game
                  </>
                )}
                , or use the buttons above.
              </>
            ) : (
              "Use the buttons above or the tray icon."
            )}{" "}
            You can also paste or drop an image here.
          </p>
          {settings && !settings.onboarded && (
            <section>
              <p>
                Closing this window keeps Snipix running in the tray. Your images stay on this
                computer.
              </p>
              {capabilities?.note && <p>{capabilities.note}</p>}
              <button
                type="button"
                onClick={() =>
                  attempt(async () =>
                    setSettings(await api.saveSettings({ ...settings, onboarded: true })),
                  )
                }
              >
                Got it
              </button>
            </section>
          )}
        </main>
      )}

      <Filmstrip
        captures={captures}
        activePath={tab?.path ?? null}
        unsavedPaths={new Set(workspace.tabs.filter(isUnsaved).map((t) => t.path))}
        onOpen={openCapture}
        onDelete={async (capture, forGood) => setNotice(await deleteCaptures([capture], forGood))}
        onRename={setRenaming}
        onShow={async (capture) => {
          const problem = await showInFolder(capture);
          if (problem) setNotice({ text: problem, error: true });
        }}
        onGallery={openGallery}
      />

      {showGallery && (
        <Gallery
          captures={captures}
          activePath={tab?.path ?? null}
          onOpen={(capture) => {
            setShowGallery(false);
            void openCapture(capture);
          }}
          onDelete={async (targets, forGood) => (await deleteCaptures(targets, forGood)).text}
          onRename={setRenaming}
          onShow={showInFolder}
          onClose={() => setShowGallery(false)}
        />
      )}

      {renaming && (
        <RenameDialog
          key={renaming.path}
          capture={renaming}
          onRename={(title) => renameCapture(renaming, title)}
          onClose={() => setRenaming(null)}
        />
      )}

      {notice && (
        <div className={notice.error ? "notice error" : "notice"} role="status">
          {notice.text}
          <button type="button" aria-label="Dismiss" onClick={() => setNotice(null)}>
            <Icon name="close" />
          </button>
        </div>
      )}

      {video && <VideoDialog key={video.path} video={video} onClose={() => setVideo(null)} />}

      {text && (
        <TextDialog
          key={text.item.path}
          item={text.item}
          message={text.message}
          onSaved={refreshCaptures}
          onClose={() => setText(null)}
        />
      )}

      {closing && (
        <Dialog title={`Close ${closing.name}?`} onClose={() => setClosing(null)}>
          <p>It has changes that were not saved or copied.</p>
          <div className="buttons">
            <button type="button" onClick={() => setClosing(null)}>
              Keep open
            </button>
            <button type="button" className="primary" onClick={() => closeTab(closing)}>
              Discard and close
            </button>
          </div>
        </Dialog>
      )}
      {quitting && (
        <Dialog title="Quit Snipix?" onClose={() => setQuitting(false)}>
          <p>Some open images were not saved or copied. Quitting discards them.</p>
          <div className="buttons">
            <button type="button" onClick={() => setQuitting(false)}>
              Keep working
            </button>
            <button type="button" className="primary" onClick={() => void api.quit()}>
              Discard and quit
            </button>
          </div>
        </Dialog>
      )}
      {showHelp && settings && capabilities && (
        <HelpDialog
          settings={settings}
          capabilities={capabilities}
          tools={tools}
          onSettings={() => {
            setShowHelp(false);
            setShowSettings(true);
          }}
          onClose={() => setShowHelp(false)}
        />
      )}
      {showSettings && settings && capabilities && (
        <SettingsDialog
          settings={settings}
          capabilities={capabilities}
          onSaved={(saved) => {
            setSettings(saved);
            void refreshCaptures();
          }}
          onClose={() => setShowSettings(false)}
        />
      )}
    </div>
  );
}

function InsertMenu(props: {
  others: Tab[];
  canInsert: boolean;
  onFile: () => void;
  onPaste: () => void;
  onTab: (tab: Tab) => void;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const close = () => {
    if (ref.current) ref.current.open = false;
  };
  const item = (label: string, action: () => void, key = label) => (
    <button
      type="button"
      key={key}
      onClick={() => {
        close();
        action();
      }}
    >
      {label}
    </button>
  );
  return (
    <details
      ref={ref}
      className="menu"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) close();
      }}
      onKeyDown={(e) => e.key === "Escape" && close()}
    >
      <summary>{props.canInsert ? "Insert image" : "Open image"}</summary>
      <div>
        {item("From file…", props.onFile)}
        {item("From clipboard", props.onPaste)}
        {props.canInsert && props.others.map((t) => item(t.name, () => props.onTab(t), t.id))}
      </div>
    </details>
  );
}
