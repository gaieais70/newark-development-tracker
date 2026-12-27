// Scans data files for personal data that public records often carry: owner names, email addresses, and phone numbers.

import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const CHECKS = [
  ['an owner field', /"(?:owner|owner_?name|own_?name|grantee|grantor)"\s*:|^(?:[^\n]*,)?(?:owner|owner_name)(?:,|\r?\n)/i],
  ['an email address', /[\w.%+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/i],
  ['a phone number', /(?<![\d.-])(?:\(\d{3}\)\s?|\d{3}[-.\s])\d{3}[-.]\d{4}(?![\d-])/],
];

/** Returns the kinds of personal data found in one file's text. */
export const personalData = (text) => CHECKS.filter(([, pattern]) => pattern.test(text)).map(([kind]) => kind);

/** Returns one message per file and kind of personal data found under `dir`. */
export async function privacyIssues(dir) {
  const files = (await readdir(dir, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile());
  const found = await Promise.all(files.map(async (entry) => {
    const path = join(entry.parentPath, entry.name);
    return personalData(await readFile(path, 'utf8')).map((kind) => `${path} contains ${kind}`);
  }));
  return found.flat();
}
