/** How numbers and times are written on the pages. */

const date = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" });
const whole = new Intl.NumberFormat("en");

export const formatDate = (iso: string) => date.format(new Date(iso));
export const formatNumber = (value: number) => whole.format(value);

/** Ratings start at 0 and move by a few points, so the first decimal matters. */
export function formatRating(rating: number): string {
  const text = rating.toFixed(1);
  return text === "-0.0" ? "0.0" : text.replace("-", "−");
}

export function formatRatingChange(before: number, after: number): string {
  // The difference of what is shown, so that the numbers on the page add up.
  const change = Number(after.toFixed(1)) - Number(before.toFixed(1));
  return change > 0.05 ? `+${formatRating(change)}` : formatRating(change);
}

export function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
