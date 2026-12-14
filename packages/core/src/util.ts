/** A prefixed random id, e.g. `crt_3f9c…`. */
export function newId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, "")}`;
}

export const nowIso = (): string => new Date().toISOString();

let imagesOrigin = "";

/**
 * Where product photos are served from: the R2 bucket's own host, e.g. https://img.plantmeatree.net. Unset, photos are
 * a path on the site itself (/images/<key>, answered by the Worker), which is what local development uses.
 * The Worker sets this on every request, from its vars.
 */
export function setImagesOrigin(origin: string | undefined): void {
  imagesOrigin = (origin ?? "").replace(/\/+$/, "");
}

export function imageUrl(imageKey: string | null): string | null {
  if (!imageKey) return null;
  return imagesOrigin ? `${imagesOrigin}/${imageKey}` : `/images/${imageKey}`;
}

/** Cursors are opaque to clients: base64url of `occurred|id`. */
export function encodeCursor(a: string, b: string): string {
  return btoa(`${a}|${b}`).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function decodeCursor(cursor: string): [string, string] | null {
  try {
    const padded = cursor.replace(/-/g, "+").replace(/_/g, "/");
    const [a, b] = atob(padded).split("|");
    return a && b ? [a, b] : null;
  } catch {
    return null;
  }
}
