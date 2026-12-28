/** File name without folder and extension. */
export const fileTitle = (path: string) => path.replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "");

/** The same for display: the date in a name that Snipix gave is shown apart from it. */
export const shortTitle = (path: string) =>
  fileTitle(path).replace(/^((?:image|video|text)\d+) \d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d$/i, "$1");
