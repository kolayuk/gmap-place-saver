#!/usr/bin/env node
// CLI over attachNotes: node scripts/notes-batch.js "<list name>" <notes.tsv>   (each line: <place name>\t<note>)
// Prints <place>\t<status> per place; exits 1 unless every note is attached.
import fs from 'node:fs';
import { attachNotes } from '../src/maps/notes-batch.js';

const [listName, notesFile] = process.argv.slice(2);
if (!listName || !notesFile) {
  console.error('Usage: node scripts/notes-batch.js "<list name>" <notes.tsv>');
  process.exit(2);
}
const items = fs.readFileSync(notesFile, 'utf8').split('\n').filter((l) => l.includes('\t'))
  .map((l) => { const [name, ...rest] = l.split('\t'); return { expectedName: name.trim(), noteText: rest.join('\t').trim() }; });
const results = await attachNotes({ listName, items });
console.log(results.map((r) => `${r.expectedName}\t${r.status}`).join('\n'));
if (results.some((r) => r.status !== 'attached')) process.exit(1);
