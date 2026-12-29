export const TITLE_MAX = 120;
export const LABEL_MAX = 500;
export function boundedText(value: unknown, max: number): string { if (typeof value !== 'string') throw new Error('Expected text'); const text = value.trim(); if (text.length > max) throw new Error(`Text exceeds ${max} characters`); return text; }
export function safeHttpUrl(value: string): string { const url = new URL(value); if (!['http:','https:'].includes(url.protocol)) throw new Error('Only HTTP(S) links are allowed'); return url.toString(); }
