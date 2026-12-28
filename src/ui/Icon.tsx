const PATHS = {
  select: "M5 3l14 8-6 2-3 6z",
  arrow: "M5 19L18 6M9 6h9v9",
  line: "M5 19L19 5",
  rect: "M4 6h16v12H4z",
  text: "M5 7V5h14v2M12 5v14M9 19h6",
  step: "M12 3a9 9 0 100 18 9 9 0 000-18M10 9.500l2.500-1.500v8",
  pen: "M4 20l1-4L16 5l3 3L8 19z",
  highlight: "M4 20h16M7 15l8-10 4 3-8 9H7z",
  redact: "M4 4h16v16H4zM4 12h16M12 4v16M4 4l8 8M12 12l8 8",
  crop: "M7 2v15h15M2 7h15v15",
  ocr: "M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8 9V8h8v1M12 8v8M10.500 16h3",
  undo: "M9 7L4 12l5 5M4 12h10a6 6 0 016 6",
  redo: "M15 7l5 5-5 5M20 12H10a6 6 0 00-6 6",
  settings: "M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4",
  help: "M8.500 9a3.500 3.500 0 115 3.200c-1 .5-1.500 1.200-1.500 2.300M12 18.500v.5",
  gallery: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  close: "M6 6l12 12M18 6L6 18",
  folder: "M3 19V5h6l2 3h10v11z",
  rename: "M4 20h4L19 9l-4-4L4 16zM13 7l4 4",
  delete: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
  front: "M4 4h11v11H4zM19 9v10H9",
  back: "M9 9h11v11H9zM15 5H5v10",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg viewBox="0 0 24 24" className="icon" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
