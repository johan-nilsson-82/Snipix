import type { ReactNode } from "react";
import type { Capabilities, Settings } from "../platform/api";
import { Dialog } from "./Dialog";
import { displayShortcut } from "./shortcut";
import type { TOOLS } from "./tools";

type Entry = [keys: string, action: string];

const EDITOR: Entry[] = [
  ["Ctrl+C", "Copy the picture"],
  ["Ctrl+S", "Save in the same file"],
  ["Ctrl+Alt+S", "Save as a new file"],
  ["Ctrl+Z", "Undo"],
  ["Ctrl+Y", "Redo"],
  ["Ctrl+V", "Paste a picture on top"],
  ["Ctrl+O", "Insert a picture from a file"],
  ["Ctrl+W", "Close the picture"],
  ["G", "Open the gallery"],
  ["Arrows", "Move the selected item (Shift: 10 pixels)"],
  ["Delete", "Remove the selected item"],
  ["] or [", "Move it forward or backward"],
  ["Shift", "Straight lines, or switch the locked proportions"],
  ["Ctrl+wheel", "Zoom"],
  ["Middle button", "Move the view"],
  ["Right-click", "Options for an item, such as another number"],
];

const selecting = (parts: boolean): Entry[] => [
  ...(parts
    ? ([
        ["Click", "Take the marked window or part"],
        ["Wheel", "Mark a larger or smaller part"],
      ] satisfies Entry[])
    : []),
  ["Drag", "Take any area"],
  ["Ctrl+A", "Take the whole display"],
  ["Arrows", "Move the pointer one pixel"],
  ["Space, Enter", "Start and finish an area without the mouse"],
  ["+ or -", "Magnify more or less in the small view by the pointer"],
  ["Esc", "Cancel"],
];

const GALLERY: Entry[] = [
  ["Ctrl+wheel", "Show days, months or years"],
  ["Shift+click", "Tick several in a row"],
  ["Ctrl+A", "Tick all"],
  ["Delete", "Move the ticked ones to the Recycle Bin or Trash"],
  ["F2 or right-click", "Rename a picture, also in the strip and the editor"],
  ["Folder button", "Show the file in its folder, also in the strip"],
  ["Shift+red button", "Delete a picture for good, also in the strip below"],
];

export function HelpDialog(props: {
  settings: Settings;
  capabilities: Capabilities;
  tools: typeof TOOLS;
  onSettings: () => void;
  onClose: () => void;
}) {
  const { settings, capabilities } = props;
  const keys = (shortcut: string) =>
    shortcut && capabilities.globalShortcut ? displayShortcut(shortcut, capabilities.os) : "Off";
  const anywhere: Entry[] = [
    [keys(settings.shortcut), "Take a picture of a window or an area"],
    [keys(settings.sameShortcut), "Take the same area as last time, in the shape of a slide"],
    [keys(settings.gameShortcut), "Save the whole screen at once, also in games"],
  ];
  if (capabilities.video) {
    anywhere.push([keys(settings.videoShortcut), "Record a video. Press again to stop"]);
  }
  return (
    <Dialog title="Keyboard shortcuts" className="help-dialog" onClose={props.onClose}>
      <div className="help-columns">
        <div>
          <Section title="In any program" entries={anywhere}>
            <button type="button" onClick={props.onSettings}>
              Change these…
            </button>
          </Section>
          <Section
            title="While selecting an area"
            entries={selecting(capabilities.os === "windows")}
          />
        </div>
        <div>
          <Section title="Tools" entries={props.tools.map((t) => [t.key.toUpperCase(), t.label])} />
          <Section title="In the gallery" entries={GALLERY} />
        </div>
        <div>
          <Section title="In the editor" entries={EDITOR} />
        </div>
      </div>
      <div className="buttons">
        <span className="hint">Press ? or F1 to open this list.</span>
        <button type="button" className="primary" onClick={props.onClose}>
          Close
        </button>
      </div>
    </Dialog>
  );
}

function Section(props: { title: string; entries: Entry[]; children?: ReactNode }) {
  return (
    <section>
      <h3>{props.title}</h3>
      <dl>
        {props.entries.map(([keys, action]) => (
          <div key={action}>
            <dt>
              <kbd>{keys}</kbd>
            </dt>
            <dd>{action}</dd>
          </div>
        ))}
      </dl>
      {props.children}
    </section>
  );
}
