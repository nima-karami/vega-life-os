export const matchKey = (raw: string): string => raw.trim().toLowerCase();

export const isSameCategory = (a: string, b: string): boolean => matchKey(a) === matchKey(b);
