// Reads cell values from an .xlsx workbook: a zip archive of XML parts. Formulas return their cached value.

import { inflateRawSync } from 'node:zlib';

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (text) => text.replace(/&(?:#x([\da-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi, (_, hex, dec, name) => (name ? ENTITIES[name] : String.fromCodePoint(hex ? parseInt(hex, 16) : Number(dec))));
const attribute = (tag, name) => decode(new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag)?.[1] ?? '');
const textRuns = (xml) => [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((match) => decode(match[1])).join('');

function archive(buffer) {
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (end < 0) throw new Error('not a zip archive');
  const parts = new Map();
  let at = buffer.readUInt32LE(end + 16);
  for (let count = buffer.readUInt16LE(end + 10); count > 0; count -= 1) {
    const nameLength = buffer.readUInt16LE(at + 28);
    parts.set(buffer.toString('utf8', at + 46, at + 46 + nameLength), { method: buffer.readUInt16LE(at + 10), size: buffer.readUInt32LE(at + 20), start: buffer.readUInt32LE(at + 42) });
    at += 46 + nameLength + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
  }
  return (name) => {
    const part = parts.get(name);
    if (!part) return null;
    const start = part.start + 30 + buffer.readUInt16LE(part.start + 26) + buffer.readUInt16LE(part.start + 28);
    const bytes = buffer.subarray(start, start + part.size);
    return (part.method === 8 ? inflateRawSync(bytes) : bytes).toString('utf8');
  };
}

const columnIndex = (reference) => [...reference.replace(/\d+$/, '')].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;

/** Returns the rows of one sheet as arrays; an empty cell is null. */
export function readSheet(buffer, sheetName) {
  const read = archive(buffer);
  const sheet = [...read('xl/workbook.xml').matchAll(/<sheet\s[^>]*>/g)].map(([tag]) => tag).find((tag) => attribute(tag, 'name') === sheetName);
  if (!sheet) throw new Error(`the workbook has no sheet named ${sheetName}`);
  const relation = [...read('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\s[^>]*>/g)].map(([tag]) => tag).find((tag) => attribute(tag, 'Id') === attribute(sheet, 'r:id'));
  const target = attribute(relation, 'Target');
  const strings = [...(read('xl/sharedStrings.xml') ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((match) => textRuns(match[1]));
  return [...read(target.startsWith('/') ? target.slice(1) : `xl/${target}`).matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)].map(([, body = '']) => {
    const row = [];
    for (const [, tag, content = ''] of body.matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const type = attribute(tag, 't');
      const raw = /<v[^>]*>([\s\S]*?)<\/v>/.exec(content)?.[1];
      const value = type === 'inlineStr' ? textRuns(content) : raw == null ? null : type === 's' ? strings[Number(raw)] : type === 'str' || type === 'e' ? decode(raw) : Number(raw);
      row[columnIndex(attribute(tag, 'r'))] = value === '' ? null : value;
    }
    return Array.from(row, (value) => value ?? null);
  });
}
