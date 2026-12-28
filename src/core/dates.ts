/** How the gallery is divided, from close by to far away. */
export const LEVELS = ["days", "months", "years"] as const;
export type Level = (typeof LEVELS)[number];

const startOf = (time: number, level: Level): Date => {
  const date = new Date(time);
  return new Date(
    date.getFullYear(),
    level === "years" ? 0 : date.getMonth(),
    level === "days" ? date.getDate() : 1,
  );
};

/** Divides items, which are already in order of time, by local date. */
export function groupByDate<T extends { created: number }>(
  items: T[],
  level: Level,
): { start: Date; items: T[] }[] {
  const groups: { start: Date; items: T[] }[] = [];
  for (const item of items) {
    const start = startOf(item.created, level);
    const last = groups.at(-1);
    if (last?.start.getTime() === start.getTime()) last.items.push(item);
    else groups.push({ start, items: [item] });
  }
  return groups;
}

/** Such as "Today", "Monday, December 28, 2026", "December 2026" or "2026". */
export function dateTitle(start: Date, level: Level, now: Date, locale?: string): string {
  let title: string;
  // Rounded, because a day can have 23 or 25 hours.
  const daysAgo = Math.round((startOf(now.getTime(), "days").getTime() - start.getTime()) / 864e5);
  if (level === "days" && (daysAgo === 0 || daysAgo === 1)) {
    title = new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(-daysAgo, "day");
  } else {
    title = new Intl.DateTimeFormat(locale, {
      year: "numeric",
      month: level === "years" ? undefined : "long",
      day: level === "days" ? "numeric" : undefined,
      weekday: level === "days" ? "long" : undefined,
    }).format(start);
  }
  return title.charAt(0).toLocaleUpperCase(locale) + title.slice(1);
}

/** One level closer (1) or further away (-1), or the same at the end. */
export const zoomLevel = (level: Level, direction: 1 | -1): Level =>
  LEVELS[LEVELS.indexOf(level) - direction] ?? level;
