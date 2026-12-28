import type { Doc } from "./types";

const LIMIT = 200;

/** One open image with its undo history. */
export interface Tab {
  id: string;
  name: string;
  /** File that saving updates; null until the image is saved. */
  path: string | null;
  doc: Doc;
  past: Doc[];
  future: Doc[];
  /** The version last saved or copied. */
  saved: Doc | null;
  /** Consecutive commits with the same key become one undo step. */
  mergeKey: string | null;
}

export interface Workspace {
  tabs: Tab[];
  activeId: string | null;
}

export type WorkspaceAction =
  | { type: "open"; id: string; name: string; doc: Doc; path?: string }
  | { type: "close"; id: string }
  | { type: "activate"; id: string }
  | { type: "commit"; id: string; change: (doc: Doc) => Doc; mergeKey?: string }
  | { type: "settle" }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "detach"; id: string }
  | { type: "renamed"; from: string; to: string }
  | { type: "saved"; id: string; doc: Doc; path?: string };

export const emptyWorkspace: Workspace = { tabs: [], activeId: null };

export const isUnsaved = (tab: Tab) => tab.doc !== tab.saved;

/** Every image a tab may still need, including through undo and redo. */
export function imagesOf(tab: Tab): Set<string> {
  const ids = new Set<string>();
  for (const doc of [...tab.past, tab.doc, ...tab.future]) {
    ids.add(doc.imageId);
    for (const o of doc.objects) if (o.type === "image") ids.add(o.imageId);
  }
  return ids;
}

/** File name without folder and extension. */
const fileTitle = (path: string) => path.replace(/^.*[\\/]/, "").replace(/\.png$/i, "");

const mapTab = (state: Workspace, id: string | null, change: (tab: Tab) => Tab): Workspace => ({
  ...state,
  tabs: state.tabs.map((t) => (t.id === id ? change(t) : t)),
});

function commit(tab: Tab, doc: Doc, mergeKey: string | null): Tab {
  if (doc === tab.doc) return tab;
  const merge = mergeKey !== null && mergeKey === tab.mergeKey;
  return {
    ...tab,
    doc,
    past: merge ? tab.past : [...tab.past, tab.doc].slice(-LIMIT),
    future: [],
    mergeKey,
  };
}

export function workspaceReducer(state: Workspace, action: WorkspaceAction): Workspace {
  switch (action.type) {
    case "open": {
      const { id, name, doc, path = null } = action;
      const tab: Tab = {
        id,
        name: path ? fileTitle(path) : name,
        path,
        doc,
        past: [],
        future: [],
        saved: path ? doc : null,
        mergeKey: null,
      };
      return { tabs: [...state.tabs, tab], activeId: id };
    }
    case "close": {
      const index = state.tabs.findIndex((t) => t.id === action.id);
      const tabs = state.tabs.filter((t) => t.id !== action.id);
      const neighbor = tabs[Math.min(index, tabs.length - 1)]?.id ?? null;
      return { tabs, activeId: state.activeId === action.id ? neighbor : state.activeId };
    }
    case "activate":
      return { ...state, activeId: action.id };
    case "commit":
      return mapTab(state, action.id, (t) =>
        commit(t, action.change(t.doc), action.mergeKey ?? null),
      );
    case "settle":
      return mapTab(state, state.activeId, (t) => (t.mergeKey ? { ...t, mergeKey: null } : t));
    case "undo":
      return mapTab(state, state.activeId, (t) => {
        const doc = t.past.at(-1);
        if (!doc) return t;
        return {
          ...t,
          doc,
          past: t.past.slice(0, -1),
          future: [t.doc, ...t.future],
          mergeKey: null,
        };
      });
    case "redo":
      return mapTab(state, state.activeId, (t) => {
        const [doc, ...future] = t.future;
        if (!doc) return t;
        return { ...t, doc, past: [...t.past, t.doc], future, mergeKey: null };
      });
    // Its file was deleted, so saving must make a new one.
    case "detach":
      return mapTab(state, action.id, (t) => ({ ...t, path: null, saved: null }));
    case "renamed":
      return {
        ...state,
        tabs: state.tabs.map((t) =>
          t.path === action.from ? { ...t, path: action.to, name: fileTitle(action.to) } : t,
        ),
      };
    case "saved":
      return mapTab(state, action.id, (t) => ({
        ...t,
        saved: action.doc,
        ...(action.path && { path: action.path, name: fileTitle(action.path) }),
      }));
  }
}
