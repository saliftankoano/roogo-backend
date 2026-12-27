/**
 * Whether a storage path sent by a client stays inside that user's own folder.
 * "Starts with my id" is not enough: `me/../someone-else/file` also starts
 * with it. Anything that could climb out, in any spelling, is refused.
 */
export function isOwnStoragePath(path: unknown, userId: string): path is string {
  if (typeof path !== "string" || !userId) return false;
  const prefix = `${userId}/`;
  if (!path.startsWith(prefix) || path.length === prefix.length) return false;
  if (/[\\%\u0000-\u001f]/.test(path)) return false;
  return path.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}
