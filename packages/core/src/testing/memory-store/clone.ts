/** Every read and write copies, so tests can't change stored state behind the store's back. */
export const clone = <T>(value: T): T => structuredClone(value);
export const key = (...parts: Array<string | number>) => parts.join('/');
