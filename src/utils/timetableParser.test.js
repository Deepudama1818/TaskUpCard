import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import { parseTimetableCell, parseTimetableFile } from './timetableParser.js';

test('parses valid one-letter two-digit slot labels', () => {
  assert.equal(parseTimetableCell('a12\nClass ID: 123').slotSection, 'A12');
});

test('does not treat short or malformed strings as slot labels', () => {
  assert.equal(parseTimetableCell('A1\nClass ID: 123'), null);
  assert.equal(parseTimetableCell('AA12\nClass ID: 123'), null);
});

test('skips invalid spreadsheet slots and reports their count', async () => {
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([
    ['Day / Time', '08:30 - 10:00'],
    ['Monday', 'A1\nClass ID: 123'],
    ['Tuesday', 'A12\nClass ID: 124'],
  ]);
  XLSX.utils.book_append_sheet(workbook, sheet, 'DAA-T01 Trainer');
  const buffer = Buffer.from(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }));
  const file = {
    name: 'slots.xlsx',
    arrayBuffer: async () => buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength),
  };

  const result = await parseTimetableFile(file);
  assert.equal(result.ignoredSlotCells, 1);
  assert.deepEqual(result.trainers.flatMap((trainer) => trainer.sessions.map((session) => session.slotSection)), ['A12']);
});
