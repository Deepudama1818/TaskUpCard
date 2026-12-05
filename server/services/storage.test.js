import assert from 'node:assert/strict';
import test from 'node:test';
import { allowAnyFileType } from './storage.js';

test('allows HTML, CSV, and other file types as task attachments', async () => {
  const files = [
    { originalname: 'report.html', mimetype: 'text/html' },
    { originalname: 'data.csv', mimetype: 'text/csv' },
    { originalname: 'archive.custom', mimetype: 'application/x-custom' },
  ];

  for (const file of files) {
    await new Promise((resolve, reject) => {
      allowAnyFileType({}, file, (error, accepted) => {
        if (error) {
          reject(error);
          return;
        }
        assert.equal(accepted, true);
        resolve();
      });
    });
  }
});
