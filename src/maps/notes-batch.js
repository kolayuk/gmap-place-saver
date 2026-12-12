// Attach many notes in ONE browser session: open the saved list once, scroll it to the end so every place is
// loaded, write each note into its exact place's note field (nearest-ancestor targeting, as attachNote) and
// verify all of them from a freshly opened list. Statuses: attached | not_verified | not_found | has_other_note | error: …
import { chromium } from 'playwright';
import { loadConfig } from '../config.js';
import { openSavedList, noteVerified } from './note.js';
import { NOTE_TEXTAREA, MAPS_LOCALE, selectExactNoteTextarea } from './maps-ui.js';

export const ATTACH_NOTES_MAX = 100;

// overwritePrefix: an existing note that starts with it was written by us and may be replaced; any other
// existing note is left alone (has_other_note).
export async function attachNotes({ listName, items = [], overwritePrefix = '' } = {}, { config = loadConfig() } = {}) {
  if (!config.profile) throw new Error('GOOGLE_MAPS_PROFILE not set');
  if (!listName) throw new Error('attach_notes requires listName');
  if (!Array.isArray(items) || items.length === 0) throw new Error('items must be a non-empty array');
  if (items.length > ATTACH_NOTES_MAX) throw new Error(`at most ${ATTACH_NOTES_MAX} items per call, got ${items.length}`);
  const noteOf = Object.fromEntries(items.map((x) => [x.expectedName, x.noteText]));

  const ctx = await chromium.launchPersistentContext(config.profile, {
    headless: config.headless, viewport: { width: 1400, height: 1100 }, locale: MAPS_LOCALE,
    args: ['--no-sandbox', '--disable-dev-shm-usage', `--lang=${MAPS_LOCALE}`, '--window-size=1400,1100'],
  });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  // The list pane loads places in pages of ~20 as it scrolls; scroll to the end until it stops growing.
  const openFullList = async () => {
    await openSavedList(page, listName);
    let last = -1; let stable = 0;
    while (stable < 3) {
      const height = await page.evaluate(() => {
        for (let p = document.querySelector('textarea'); p; p = p.parentElement) {
          if (p.scrollHeight > p.clientHeight && /(auto|scroll)/.test(getComputedStyle(p).overflowY)) {
            p.scrollTo(0, p.scrollHeight);
            return p.scrollHeight;
          }
        }
        return -1;
      });
      await page.waitForTimeout(900);
      stable = height === last ? stable + 1 : 0;
      last = height;
    }
  };
  // A place with no note hides its field behind an "Add note" button. Open the one whose shallowest
  // ancestor names the place (same rule as note.js clickPlaceAddNoteButton): never a sibling's.
  const clickAddNote = (name) => page.evaluate((nm) => {
    const txt = (n) => (n?.innerText || n?.textContent || '').trim();
    let best = null; let bestDepth = Infinity;
    for (const b of document.querySelectorAll('button')) {
      if (!/新增附註|附註|Add note|Note/i.test(`${b.getAttribute('aria-label') || ''} ${txt(b)}`)) continue;
      for (let p = b, d = 0; p && d <= 8; d++, p = p.parentElement) {
        if (txt(p).includes(nm)) { if (d < bestDepth) { bestDepth = d; best = b; } break; }
      }
    }
    if (best) { best.scrollIntoView({ block: 'center' }); best.click(); return true; }
    return false;
  }, name);
  const find = async (name) => {
    const criteria = { expectedName: name, targetList: listName, threshold: 8 };
    let sel = await selectExactNoteTextarea(page, criteria);
    if (!sel.best?.accepted && await clickAddNote(name)) {
      await page.waitForTimeout(800);
      sel = await selectExactNoteTextarea(page, criteria);
    }
    return sel.best?.accepted ? sel.best : null;
  };

  const status = {};
  try {
    await openFullList();
    for (const { expectedName: name, noteText: note } of items) {
      try {
        const best = await find(name);
        if (!best) status[name] = 'not_found';
        else if (best.value && best.value.trim() !== note && !(overwritePrefix && best.value.trim().startsWith(overwritePrefix))) status[name] = 'has_other_note';
        else {
          if ((best.value || '').trim() !== note) {
            await page.locator(NOTE_TEXTAREA).nth(best.i).click({ force: true });
            await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
            await page.keyboard.insertText(note);
            await page.keyboard.press('Tab');
            await page.waitForTimeout(1200);
          }
          status[name] = 'written';
        }
      } catch (error) {
        status[name] = `error: ${error.message.split('\n')[0]}`;
      }
    }

    await openFullList();
    for (const name of Object.keys(status).filter((n) => status[n] === 'written')) {
      const best = await find(name).catch(() => null);
      status[name] = best && noteVerified(best.value, noteOf[name].split('\n')[0].slice(0, 20)) ? 'attached' : 'not_verified';
    }
  } finally {
    await ctx.close();
  }
  return items.map(({ expectedName }) => ({ expectedName, status: status[expectedName] || 'not_found' }));
}
