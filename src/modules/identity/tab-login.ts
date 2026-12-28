/** Which login a browser tab is for. Shared by the server and the browser. See server/staff-login.ts. */
export const LOGIN_HEADER = "x-hims-login";
export const LOGIN_COOKIE = "hims_login";
export const LOGIN_KEY = "hims-login";
export const LOGIN_TIMING = "login";

declare global {
  interface Window { himsTab?: true }
}

/**
 * Runs before anything else on every page. `served` is the login the server used for this page. The tab
 * remembers its own login; when the two differ, the page is hidden and opened again as the right one.
 * It is sent as text, so it uses nothing from outside itself.
 */
function bindTab(served: string, key: string, header: string, cookie: string) {
  if (window.himsTab) return;
  window.himsTab = true;
  const store = window.sessionStorage;
  const say = (value: string, seconds: number) => {
    document.cookie = `${cookie}=${value}; path=/; max-age=${value ? seconds : 0}; samesite=strict${location.protocol === "https:" ? "; secure" : ""}`;
  };
  if (store.getItem(key) === null) store.setItem(key, served);
  const mine = store.getItem(key) ?? "";
  if (mine !== served) {
    document.documentElement.style.visibility = "hidden";
    const tries = Number(store.getItem(`${key}-tries`) ?? 0) + 1;
    store.setItem(`${key}-tries`, String(tries));
    if (tries <= 8) {
      // Spread out, so that several tabs opening at once do not keep taking each other's cookie.
      setTimeout(() => {
        say(mine, 10);
        location.reload();
      }, Math.random() * 150 * (tries - 1));
    } else {
      store.removeItem(`${key}-tries`);
      const tell = () => {
        document.body.textContent = "This tab could not be opened with its own login. Close it and open the login again.";
        document.documentElement.style.visibility = "";
      };
      if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", tell);
      else tell();
    }
  } else {
    store.removeItem(`${key}-tries`);
    say("", 0);
  }
  const plain = window.fetch;
  window.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (!mine || url.origin !== location.origin) return plain(input, init);
    const sent = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    sent.set(header, mine);
    return plain(input, { ...init, headers: sent });
  };
  // The next page, file or new tab opened from here is for the same login.
  const next = () => say(mine, 10);
  window.addEventListener("beforeunload", next);
  for (const kind of ["click", "auxclick", "submit"]) document.addEventListener(kind, next, true);
}

/** For the head of every page. */
export const tabScript = (served: string): string =>
  `(${bindTab})(${[served, LOGIN_KEY, LOGIN_HEADER, LOGIN_COOKIE].map((v) => JSON.stringify(v).replace(/</g, "\\u003c")).join(",")})`;

/**
 * For pages that come without our head, such as "not found": Next.js sends a bare shell for those. The
 * server's answer is then read from the response's Server-Timing header, which src/proxy.ts sets.
 */
export function bindBareTab() {
  const [page] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  const served = page?.serverTiming?.find((t) => t.name === LOGIN_TIMING)?.description;
  bindTab(served ?? "", LOGIN_KEY, LOGIN_HEADER, LOGIN_COOKIE);
}
