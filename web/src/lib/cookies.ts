/**
 * Choices about the page itself, such as its theme. Each `barndog ui` listens
 * on a new port, which starts with empty local storage but shares the host's
 * cookies, so a cookie is what the next run still sees.
 */
const YEAR_IN_SECONDS = 365 * 24 * 60 * 60;

export function readCookie(name: string): string | null {
  const entry = document.cookie
    .split("; ")
    .find((cookie) => cookie.startsWith(`${name}=`));

  return entry ? entry.slice(name.length + 1) : null;
}

export function writeCookie(name: string, value: string) {
  document.cookie = `${name}=${value}; path=/; max-age=${YEAR_IN_SECONDS}; samesite=strict`;
}
