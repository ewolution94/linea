// What Folio's runner needs to know about Linea (folio/e2e/README.md). From development/:
//   node folio/e2e/run.mjs linea [--grep words]
// The drags and the phone's press-and-hold are in run.mjs beside it, Linea's own from before.
import assert from 'node:assert/strict';

const DESK = { viewport: { width: 1280, height: 800 } };
const JSON_BODY = { 'content-type': 'application/json' };
const day = Math.floor(Date.now() / 86_400_000);
const doc = {
  name: 'E2E plan',
  lanes: [{ id: 'laneA', name: 'Build', colour: 0 }, { id: 'laneB', name: 'Ship', colour: 3 }],
  items: [
    { id: 'barA', lane: 'laneA', name: 'Platform', start: day, end: day + 14, kind: 'bar', colour: null, note: '' },
    { id: 'msB', lane: 'laneB', name: 'Launch', start: day + 21, end: day + 28, kind: 'ms', colour: null, note: '' },
  ],
};
const bar = (page) => page.locator('.it[data-id="barA"]').first();
const middle = async (locator) => {
  const box = await locator.boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

export default {
  start: { env: ({ data }) => ({ LINEA_DATA: data }) },
  async setup({ base }) {
    const make = async () => (await fetch(`${base}/api/new`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ doc }) })).json();
    const ops = async (key, list, cid = 'someone') => (await fetch(`${base}/api/t/${key}/ops`, { method: 'POST', headers: JSON_BODY, body: JSON.stringify({ cid, b: Math.random().toString(36).slice(2, 10), ops: list }) })).status;
    const load = async (key) => (await (await fetch(`${base}/api/t/${key}`)).json()).doc;
    return { a: await make(), b: await make(), make, ops, load };
  },
  align: ['header.top', 'main'],
  pages: [
    { name: 'home', path: '/', ready: '.home h1' },
    { name: 'edit link', align: 'the timeline fills the screen', path: (d) => `/e/${d.a.edit}`, ready: '.it[data-id="barA"]' },
    { name: 'view link', align: 'the timeline fills the screen', path: (d) => `/v/${d.b.view}`, ready: '.it[data-id="barA"]' },
  ],
  storage: [
    {
      key: 'linea:recent',
      value: ({ a, b } = {}) => [{ view: a?.view ?? 'v', edit: a?.edit ?? 'e', name: 'E2E plan', at: 1 }, { view: b?.view ?? 'w', edit: b?.edit ?? 'f', name: 'E2E plan', at: 2 }],
      id: (r) => r?.view,
      told: '.unkept',
      precious: true, // the edit link is the only way back to a timeline
      save: async (page, t) => {
        await page.goto(`${t.base}/v/${t.data.b.view}`);
        await page.locator('.it[data-id="barA"]').waitFor();
        await page.goto(t.base);
        await page.locator('.home h1').waitFor();
      },
    },
    { key: 'linea:prefs', value: { language: 'en', week: 'monday', name: 'Alex' } },
  ],
  sheets: [
    { name: 'settings', opener: (page) => page.locator('ewo-settings-button button').first() },
    { name: 'share', page: 'edit link', opener: (page) => page.getByRole('button', { name: 'Share' }) },
  ],

  tests: {
    'two tabs: a new timeline in one stays on the list when the other saves': async (t) => {
      const one = await t.page(DESK);
      await one.goto(t.base);
      const two = await one.context().newPage();
      await two.goto(t.base);
      const { edit, view } = await t.data.make();
      const other = await t.data.make();
      await two.goto(`${t.base}/e/${edit}`);
      await bar(two).waitFor();
      // The first tab has had the list in memory since before.
      await one.evaluate((path) => (history.pushState(null, '', path), dispatchEvent(new PopStateEvent('popstate'))), `/v/${other.view}`);
      await bar(one).waitFor();
      await one.waitForTimeout(200);
      const list = await one.evaluate(() => JSON.parse(localStorage.getItem('linea:recent')));
      assert.ok(list.some((r) => r.view === view && r.edit === edit), 'the edit link of the other tab is gone');
      assert.equal(list.length, 2);
    },
    'a browser that keeps nothing: the edit link says so, with the link to copy': async (t) => {
      const page = await t.page(DESK);
      await page.addInitScript(() => {
        Object.defineProperty(window, 'localStorage', { get: () => { throw new DOMException('no', 'SecurityError'); } });
        Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text) => void (window.copied = text) } });
      });
      const { edit, view } = await t.data.make();
      await page.goto(`${t.base}/e/${edit}`);
      await page.getByRole('button', { name: 'Copy the link' }).click();
      await t.until(() => page.evaluate(() => window.copied).then((url) => url === `${t.base}/e/${edit}`), 'the edit link copied');
      await page.goto(`${t.base}/v/${view}`);
      await bar(page).waitFor();
      assert.equal(await page.getByRole('button', { name: 'Copy the link' }).count(), 0, 'a view link is somebody else’s to keep');
    },
    'the list keeps every edit link, also past sixty and with a storage full of copies': async (t) => {
      const old = Array.from({ length: 70 }, (_, i) => ({ view: `view${String(i).padStart(18, '0')}`, edit: `edit${String(i).padStart(18, '0')}`, name: `Plan ${i}`, at: 1_700_000_000_000 - i }));
      const page = await t.page({ ...DESK, storage: { 'linea:recent': JSON.stringify(old) } });
      await page.goto(t.base);
      // Copies up to the last kilobyte.
      await page.evaluate(() => {
        for (let size = 1_000_000, i = 0; size > 200; ) {
          try {
            localStorage.setItem(`linea:copy:view${String(i).padStart(18, '0')}`, 'x'.repeat(size));
            i++;
          } catch {
            size = Math.floor(size / 2);
          }
        }
      });
      const { edit } = await t.data.make();
      await page.goto(`${t.base}/e/${edit}`);
      await bar(page).waitFor();
      await page.waitForTimeout(200);
      const list = await page.evaluate(() => JSON.parse(localStorage.getItem('linea:recent')));
      assert.ok(list.some((r) => r.edit === edit), "the new timeline's edit link isn't kept");
      assert.equal(list.filter((r) => r.edit).length, 71, 'older edit links are dropped');
    },
    'changes made without a connection are there after the page was closed': async (t) => {
      t.quiet(/ops|ERR_FAILED|Load failed|access control/);
      const { edit } = await t.data.make();
      const page = await t.page(DESK);
      await page.goto(`${t.base}/e/${edit}`);
      await bar(page).waitFor();
      await page.route('**/ops', (r) => r.abort());
      const title = page.getByRole('textbox', { name: 'Timeline name' });
      await title.fill('Written in a tunnel');
      await title.press('Enter');
      await page.waitForTimeout(150);
      await page.unroute('**/ops');
      await page.goto('about:blank');
      assert.equal((await t.data.load(edit)).name, 'E2E plan');
      await page.goto(`${t.base}/e/${edit}`);
      await t.until(async () => (await t.data.load(edit)).name === 'Written in a tunnel', 'the change to arrive', 5000);
      await t.until(() => page.evaluate(() => !Object.keys(localStorage).some((k) => k.startsWith('linea:unsent'))), 'nothing left to send');
    },
    'a change followed by a quick way home is still saved': async (t) => {
      const { edit } = await t.data.make();
      const page = await t.page(DESK);
      await page.goto(`${t.base}/e/${edit}`);
      await bar(page).waitFor();
      await page.route('**/ops', async (r) => (await new Promise((go) => setTimeout(go, 300)), r.continue()));
      await bar(page).click();
      for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
      await page.getByRole('link', { name: 'Your timelines' }).click();
      await page.locator('.home h1').waitFor();
      await t.until(async () => (await t.data.load(edit)).items.find((i) => i.id === 'barA').start === day + 4, 'all four days', 5000);
    },
    "somebody's connection that is open twice breaks nobody's page": async (t) => {
      const { edit } = await t.data.make();
      const page = await t.page(DESK);
      await page.goto(`${t.base}/e/${edit}`);
      await bar(page).waitFor();
      const stop = new AbortController();
      const twice = [];
      for (let i = 0; i < 2; i++) twice.push(await fetch(`${t.base}/api/t/${edit}/live?since=0&cid=roaming1&name=Roaming`, { signal: stop.signal }));
      await page.locator('.faces').click();
      const roaming = page.locator('.pop li').filter({ hasText: 'Roaming' });
      await roaming.first().waitFor();
      await page.waitForTimeout(300);
      assert.equal(await roaming.count(), 1);
      assert.equal(twice.length, 2);
      stop.abort();
      await t.until(async () => (await page.locator('.pop li').count()) === 1, 'Roaming to leave');
    },
    'someone deletes the bar you are dragging': async (t) => {
      const { edit } = await t.data.make();
      const page = await t.page(DESK);
      await page.goto(`${t.base}/e/${edit}`);
      await bar(page).waitFor();
      const at = await middle(bar(page));
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      await page.mouse.move(at.x + 60, at.y, { steps: 5 });
      await t.data.ops(edit, [{ op: 'item-', id: 'barA' }]);
      await t.until(async () => (await page.locator('.its .it[data-id="barA"]').count()) === 0, 'the bar to go').catch(() => {});
      await page.mouse.move(at.x + 90, at.y, { steps: 5 });
      await page.mouse.up();
      await page.waitForTimeout(150);
      assert.equal(await page.locator('.dtag').count(), 0, 'the dragged copy stays on screen');
    },
    'a drag keeps its place when the drawing grows to the left meanwhile': async (t) => {
      const { edit } = await t.data.make();
      const page = await t.page(DESK);
      await page.goto(`${t.base}/e/${edit}`);
      await bar(page).waitFor();
      const at = await middle(bar(page));
      const width = (await bar(page).boundingBox()).width / 14;
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      await page.mouse.move(at.x + width * 5, at.y, { steps: 5 });
      await t.data.ops(edit, [{ op: 'item+', item: { id: 'early1', lane: 'laneB', name: 'Early', start: day - 200, end: day - 190, kind: 'bar', colour: null, note: '' } }]);
      await page.waitForTimeout(400);
      await page.mouse.move(at.x + width * 5 + 1, at.y, { steps: 2 });
      await page.mouse.up();
      const moved = await t.until(async () => {
        const item = (await t.data.load(edit)).items.find((i) => i.id === 'barA');
        return item.start !== day && item;
      }, 'the move');
      assert.equal(moved.start - day, 5);
    },
    'Escape drops what was typed, in the name of the timeline, a lane and a bar': async (t) => {
      const { edit } = await t.data.make();
      const page = await t.page(DESK);
      await page.goto(`${t.base}/e/${edit}`);
      await bar(page).waitFor();
      const title = page.getByRole('textbox', { name: 'Timeline name' });
      await title.fill('Not this');
      await title.press('Escape');
      await page.locator('.ln-n', { hasText: 'Build' }).dblclick();
      await page.locator('.ln-in').fill('Nor this');
      await page.keyboard.press('Escape');
      await bar(page).dblclick();
      await page.locator('.it-in').fill('Nor that');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
      const doc = await t.data.load(edit);
      assert.deepEqual([doc.name, doc.lanes[0].name, doc.items[0].name], ['E2E plan', 'Build', 'Platform']);
      assert.equal(await title.inputValue(), 'E2E plan');
    },
    'Enter on a button presses the button, also with a bar selected': async (t) => {
      const { edit } = await t.data.make();
      const page = await t.page(DESK);
      await page.goto(`${t.base}/e/${edit}`);
      await bar(page).click();
      await page.getByRole('button', { name: 'Share' }).focus();
      await page.keyboard.press('Enter');
      await page.locator('ewo-sheet[open]').waitFor({ timeout: 2000 }).catch(() => assert.fail('Share stays closed'));
    },
    'undo puts back a date that moved along': async (t) => {
      const { edit } = await t.data.make();
      const page = await t.page(DESK);
      await page.goto(`${t.base}/e/${edit}`);
      await bar(page).click();
      await page.keyboard.press('ArrowRight');
      await t.until(async () => (await t.data.load(edit)).items[0].start === day + 1, 'the nudge');
      // Without a connection there's nothing to undo to, and the step must stay for later.
      await page.keyboard.press('ControlOrMeta+z');
      await t.until(async () => (await t.data.load(edit)).items[0].start === day, 'the undo');
      await page.keyboard.press('ControlOrMeta+Shift+z');
      await t.until(async () => (await t.data.load(edit)).items[0].start === day + 1, 'the redo');
    },
    'a page left open over midnight moves Today': async (t) => {
      const { edit } = await t.data.make();
      const page = await t.page(DESK);
      const evening = new Date();
      evening.setHours(23, 58, 0, 0);
      await page.clock.install({ time: evening });
      await page.goto(`${t.base}/e/${edit}`);
      await bar(page).waitFor();
      const before = await page.locator('.today-l').evaluate((e) => parseFloat(e.style.left));
      await page.clock.runFor(4 * 60_000);
      await page.waitForTimeout(200);
      assert.ok((await page.locator('.today-l').evaluate((e) => parseFloat(e.style.left))) > before + 1, 'the line stays on yesterday');
    },
    'new links right after a change leave one entry on the list': async (t) => {
      const { edit } = await t.data.make();
      const page = await t.page(DESK);
      await page.goto(`${t.base}/e/${edit}`);
      await bar(page).click();
      await page.keyboard.press('ArrowRight');
      await page.getByRole('button', { name: 'Share' }).click();
      await page.locator('.new').click();
      await page.locator('.confirm .solid').click();
      await page.waitForURL((url) => !url.pathname.endsWith(edit));
      await bar(page).waitFor();
      await page.waitForTimeout(1800);
      const list = await page.evaluate(() => JSON.parse(localStorage.getItem('linea:recent')));
      assert.equal(list.length, 1, `the list holds ${list.length} entries, one of them dead`);
      assert.equal((await t.data.load(list[0].edit)).items[0].start, day + 1);
    },
    'offline, a timeline opens from its last copy, also a damaged one': async (t) => {
      t.quiet(/api|ERR_FAILED|Load failed|access control/);
      const { edit, view } = await t.data.make();
      const page = await t.page(DESK);
      await page.goto(`${t.base}/e/${edit}`);
      await bar(page).waitFor();
      await page.waitForTimeout(100);
      await page.route('**/api/t/**', (r) => r.abort());
      await page.reload();
      await bar(page).waitFor();
      for (const copy of ['{"doc":{"lanes":[]},"seq":1}', '{"doc":{"lanes":[null],"items":[null]},"seq":"x"}', '{"doc":{"name":4,"lanes":[{"id":"a"}],"items":[{"id":"b","lane":"a"}]}}']) {
        await page.evaluate(([k, v]) => localStorage.setItem(k, v), [`linea:copy:${view}`, copy]);
        await page.reload();
        await page.locator('.hd').waitFor({ timeout: 3000 }).catch(() => assert.fail(`the page stays empty with ${copy}`));
        await page.waitForTimeout(150);
      }
    },
    'five people in German on a tablet: every button is on the screen': async (t) => {
      const { edit } = await t.data.make();
      const stop = new AbortController();
      // Held on to, or they're collected and hang up.
      const people = [];
      for (let i = 0; i < 5; i++) people.push(await fetch(`${t.base}/api/t/${edit}/live?since=0&cid=person${i}x&name=Person${i}`, { signal: stop.signal }));
      for (const width of [700, 768, 920, 1180]) {
        const page = await t.page({ lang: 'de', viewport: { width, height: 900 } });
        await page.goto(`${t.base}/e/${edit}`);
        await bar(page).waitFor();
        await page.locator('.faces .more').waitFor();
        const right = await page.evaluate(() => Math.max(...[...document.querySelectorAll('.hrow > *')].map((e) => e.getBoundingClientRect().right)));
        assert.ok(right <= width - 8, `at ${width} px the header ends at ${Math.round(right)} px`);
      }
      assert.equal(people.length, 5);
      stop.abort();
    },
    'server: a name with dollar signs is the title as it is': {
      only: 'chromium',
      run: async (t) => {
        const { edit } = await t.data.make();
        await t.data.ops(edit, [{ op: 'name', name: "Budget $& $$ $1 $` $'" }]);
        const html = await (await fetch(`${t.base}/e/${edit}`)).text();
        assert.match(html, /<title>Budget \$&amp; \$\$ \$1 \$` \$&#39; · Linea<\/title>/);
        assert.equal(html.match(/<title>/g).length, 1);
      },
    },
  },
};
