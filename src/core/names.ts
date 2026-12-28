/** File name without folder and extension. */
export const fileTitle = (path: string) => path.replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "");

/** The date and time at the end of a name that Snipix gave; empty for other names. */
export const stampOf = (title: string) =>
  title.match(/^(?:image|video|text)\d+ (\d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d)$/i)?.[1] ?? "";
