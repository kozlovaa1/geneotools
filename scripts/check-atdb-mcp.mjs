import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, rmdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import initSqlJs from 'sql.js';
import { getFixtureRegistry } from './atdb-fixtures.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const cli = createRequire(import.meta.url).resolve('tsx/cli');
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const mapping = JSON.parse(await readFile(join(root, 'lib/atdb/mapping.json'), 'utf8'));
const SQLite = await initSqlJs();

function findExample(bytes) {
  const database = new SQLite.Database(bytes);
  try {
    const statement = database.prepare(`
      SELECT child.p_id, event.id, dates.y, parent.p_id
      FROM Events AS event
      JOIN EventDetails AS child ON child.e_id = event.id
      JOIN EventRoles AS born ON born.id = child.er_id AND born.et_id = event.et_id AND born.roletype = 1 AND born.ord = 1
      JOIN EventDetails AS parent ON parent.e_id = event.id
      JOIN EventRoles AS father ON father.id = parent.er_id AND father.et_id = event.et_id AND father.roletype = 2 AND father.ord = 2
      JOIN ValuesDates AS dates ON dates.rec_id = event.id AND dates.rec_table = ? AND dates.f_id = ?
      JOIN ValuesLinks AS places ON places.rec_id = event.id AND places.rec_table = dates.rec_table AND places.f_id = ?
      JOIN ValuesStr AS names ON names.rec_id = child.p_id AND names.rec_table = ? AND names.f_id = ?
      WHERE event.et_id = ? AND dates.y BETWEEN 1 AND 9999 AND child.p_id <> parent.p_id AND length(trim(names.vstr)) > 0
      ORDER BY child.p_id
      LIMIT 1
    `);
    try {
      statement.bind([
        mapping.tableCodes.events.code, mapping.fields.eventDate.id, mapping.fields.eventPlaceLink.id,
        mapping.tableCodes.persons.code, mapping.fields.personLastName.id, mapping.eventTypes.birth.id,
      ]);
      assert.ok(statement.step(), 'fixture did not supply an example of birth and parenthood');
      return statement.get();
    } finally {
      statement.free();
    }
  } finally {
    database.close();
  }
}

async function checkEdits(client, call, path, personId) {
  const changes = [{ entityType: 'person', id: personId, fields: [{ field: 'firstName', value: 'MCP synthetic edit' }] }];
  const preview = await call('preview_changes', { changes });
  assert.equal(preview.changes[0].after, 'MCP synthetic edit', 'preview value mismatch');
  assert.deepEqual(await readdir(dirname(path)), [basename(path)], 'preview created a file');
  const occupied = join(dirname(path), 'occupied.atdb');
  await writeFile(occupied, 'existing file', { flag: 'wx' });

  for (const args of [
    { previewId: randomUUID(), fileName: 'result.atdb' },
    { previewId: preview.previewId, fileName: basename(path) },
    { previewId: preview.previewId, fileName: basename(occupied) },
    { previewId: preview.previewId, fileName: '../result.atdb' },
  ]) {
    const rejected = await client.callTool({ name: 'export_atdb_copy', arguments: args });
    assert.equal(rejected.isError, true, 'unsafe export was accepted');
  }
  assert.equal(await readFile(occupied, 'utf8'), 'existing file', 'existing file was replaced');

  const exported = await call('export_atdb_copy', { previewId: preview.previewId, fileName: 'result.atdb' });
  assert.equal(exported.path, join(dirname(path), 'result.atdb'), 'unexpected copy destination');
  const db = new SQLite.Database(await readFile(exported.path));
  try {
    const found = db.exec('SELECT vstr FROM ValuesStr WHERE rec_table = ? AND rec_id = ? AND f_id = ?', [
      mapping.tableCodes.persons.code, personId, mapping.fields.personFirstName.id,
    ])[0]?.values.flat();
    assert.ok(found?.includes('MCP synthetic edit'), 'exported database does not contain the edit');
  } finally {
    db.close();
  }
}

async function connectToAtdb(path, onConfirmation) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [cli, join(root, 'mcp/server.ts'), path],
    cwd: tmpdir(),
    stderr: 'pipe',
  });
  const client = new Client({ name: 'geneotools-atdb-check', version: '0.1.0' },
    onConfirmation ? { capabilities: { elicitation: { form: {} } } } : undefined);
  if (onConfirmation) client.setRequestHandler(ElicitRequestSchema, onConfirmation);
  await client.connect(transport);
  return client;
}

async function call(client, name, args) {
  const response = await client.callTool({ name, arguments: args }, undefined, { timeout: 120_000 });
  const code = response.structuredContent?.code ?? response.content[0]?.text?.match(/^atdb\.[a-z.-]+/)?.[0];
  assert.ok(!response.isError && response.structuredContent, `invalid MCP result (${name}${code ? ', ' + code : ''})`);
  return response.structuredContent;
}

async function checkCreations(client, path, confirmation) {
  const birth = await call(client, 'get_event_types', { typeId: mapping.eventTypes.birth.id });
  const bornRole = birth.roles.find(({ isMain, order }) => isMain && order === 1).id;
  const cycle = await client.callTool({
    name: 'preview_creations',
    arguments: {
      people: [{ ref: 'a', firstName: 'Synthetic A' }, { ref: 'b', firstName: 'Synthetic B' }],
      relationships: [
        { kind: 'parent', child: 'a', parent: 'b', role: 'father' },
        { kind: 'parent', child: 'b', parent: 'a', role: 'father' },
      ],
    },
  });
  assert.ok(cycle.isError && cycle.content[0]?.text?.startsWith('atdb.ancestry-cycle'), 'ancestry cycle was accepted');

  const preview = await call(client, 'preview_creations', {
    places: [
      { ref: 'village', name: 'Synthetic village', parentId: 'district' },
      { ref: 'district', name: 'Synthetic district' },
    ],
    people: [
      { ref: 'father', firstName: 'Synthetic Father', gender: 'M' },
      { ref: 'mother', firstName: 'Synthetic Mother', gender: 'F' },
      { ref: 'child', firstName: 'Synthetic Child' },
      { ref: 'sibling', firstName: 'Synthetic Sibling' },
    ],
    events: [{ typeId: birth.id, date: '1900-02-00', placeId: 'village', participants: [{ person: 'child', roleId: bornRole }] }],
    relationships: [
      { kind: 'parent', child: 'child', parent: 'father', role: 'father' },
      { kind: 'parent', child: 'child', parent: 'mother', role: 'mother' },
      { kind: 'parent', child: 'sibling', parent: 'father', role: 'father' },
      { kind: 'spouses', husband: 'father', wife: 'mother', date: '1899-02-01' },
    ],
  });
  const personIds = Object.fromEntries(preview.people.map(({ ref, id }) => [ref, id]));
  const [village, district] = preview.places;
  assert.equal(village.parentId, district.id, 'preview lost the newly created parent place');
  assert.equal(preview.events[0].placeId, village.id, 'preview lost the newly created event place');
  assert.equal(preview.events.length, 3, 'preview omitted an explicit or implicit event');
  assert.equal(preview.events[0].participants.length, 3, 'preview omitted newly linked parents');
  assert.equal(preview.relationships.length, 4, 'preview omitted a relationship');
  assert.ok(!(await readdir(dirname(path))).includes('creations.atdb'), 'creation preview wrote a file');
  const directory = dirname(path);
  const args = { previewId: preview.previewId, fileName: 'creations.atdb', copyAttachments: true };
  const missing = await client.callTool({ name: 'export_atdb_copy', arguments: args });
  assert.ok(missing.isError && missing.content[0]?.text?.startsWith('atdb.attachments-missing'), 'missing attachment folder was accepted');

  const source = join(directory, 'snapshot.files', 'photos');
  await mkdir(join(directory, 'snapshot.files'));
  await mkdir(source);
  const attachment = Buffer.from([0, 17, 128, 255]);
  await writeFile(join(source, 'фото.jpg'), attachment);
  const occupiedFolder = join(directory, 'creations.files');
  await mkdir(occupiedFolder);
  const occupied = await client.callTool({ name: 'export_atdb_copy', arguments: args });
  assert.ok(occupied.isError && occupied.content[0]?.text?.startsWith('atdb.attachments-exist'), 'existing attachment folder was accepted');
  await rmdir(occupiedFolder);
  for (const answer of [{ action: 'decline' }, { action: 'cancel' }, { action: 'accept', content: { confirm: false } }]) {
    confirmation.answer = answer;
    const denied = await client.callTool({ name: 'export_atdb_copy', arguments: args });
    assert.ok(denied.isError && denied.content[0]?.text?.startsWith('atdb.copy-declined'), 'copy without confirmation was accepted');
    assert.ok(!(await readdir(directory)).some((name) => name.startsWith('creations.')), 'unconfirmed export created files');
  }
  confirmation.answer = { action: 'accept', content: { confirm: true } };
  const exported = await call(client, 'export_atdb_copy', args);
  assert.equal(confirmation.requests, 4, 'confirmation request count mismatch');
  assert.equal(exported.path, join(directory, 'creations.atdb'), 'unexpected creation copy destination');
  assert.equal(exported.attachmentsPath, join(directory, 'creations.files'), 'unexpected attachment copy destination');
  assert.deepEqual(await readFile(join(exported.attachmentsPath, 'photos', 'фото.jpg')), attachment, 'copied attachment changed');
  assert.deepEqual(await readFile(join(source, 'фото.jpg')), attachment, 'original attachment changed');

  const db = new SQLite.Database(await readFile(exported.path));
  try {
    assert.equal(db.exec('PRAGMA foreign_key_check').length, 0, 'foreign keys failed in creation copy');
    const date = db.exec('SELECT m, d, type, sort, sort2 FROM ValuesDates WHERE rec_table = ? AND rec_id = ?', [
      mapping.tableCodes.events.code, preview.events[0].id,
    ])[0]?.values[0];
    assert.deepEqual(date, [2, null, 0, 190002001, 190002001], 'native partial date representation mismatch');
  } finally {
    db.close();
  }
  const reopened = await connectToAtdb(exported.path);
  try {
    const card = await call(reopened, 'get_person', { personId: personIds.child });
    assert.equal(card.person.birthDate, '1900-02-00', 'created birth date is not visible');
    assert.equal(card.person.motherId, personIds.mother, 'created parent is not visible');
    const place = await call(reopened, 'get_place', { placeId: village.id });
    assert.equal(place.ancestors[0]?.id, district.id, 'created place hierarchy did not survive export');
    assert.ok(place.references.items.some(({ kind, id }) => kind === 'event' && id === preview.events[0].id),
      'created event does not reference its place');
    const relation = await call(reopened, 'find_relationship', { fromId: personIds.child, toId: personIds.sibling });
    assert.equal(relation.steps.length, 2, 'siblings are not linked through the parent');
    const spouses = await call(reopened, 'find_relationship', {
      fromId: personIds.father, toId: personIds.mother, includeSpouses: true,
    });
    assert.equal(spouses.steps[0]?.relationship, 'spouse', 'created marriage is not visible');
  } finally {
    await reopened.close();
  }
}

async function checkFamilyPlaceCreation(client, path, parentId) {
  const cycle = await client.callTool({ name: 'preview_creations', arguments: {
    places: [{ ref: 'a', name: 'Cycle A', parentId: 'b' }, { ref: 'b', name: 'Cycle B', parentId: 'a' }],
  } });
  assert.ok(cycle.isError && cycle.content[0]?.text?.startsWith('atdb.place-cycle'), 'a place cycle was accepted');

  const preview = await call(client, 'preview_creations', {
    places: [
      { ref: 'district', name: 'Synthetic MCP district', shortName: 'MCP district', parentId },
      { ref: 'village', name: 'Synthetic MCP village', comment: 'Synthetic comment', parentId: 'district' },
    ],
  });
  const [district, village] = preview.places;
  const copy = await call(client, 'export_atdb_copy', { previewId: preview.previewId, fileName: 'place-creation.atdb' });
  assert.equal(copy.path, join(dirname(path), 'place-creation.atdb'), 'wrong place copy destination');
  const db = new SQLite.Database(await readFile(copy.path));
  try {
    const rows = db.exec(`SELECT p.parent_id, p.maskfull, p.maskshort FROM Places p JOIN Recs r
      ON r.rec_id = p.id AND r.rec_table = ? WHERE p.id IN (?, ?) ORDER BY p.id`,
    [mapping.tableCodes.places.code, district.id, village.id])[0]?.values ?? [];
    assert.ok(rows.length === 2 && rows[0][0] === parentId && rows[1][0] === district.id,
      'new places or native registry rows were not exported correctly');
    assert.ok(rows[0][2] === 1 && rows[1][1] === rows[0][1] * 2 + 1, 'new place masks do not follow the hierarchy');
    assert.equal(db.exec('PRAGMA foreign_key_check').length, 0, 'foreign keys failed in the family copy');
  } finally {
    db.close();
  }
  console.log('[atdb-mcp] family: place creation, parent links, cycles, and copy — ok');
}

async function checkSources(client, bytes, path) {
  const db = new SQLite.Database(new Uint8Array(bytes));
  try {
    const { code } = mapping.tableCodes.sources;
    const urlField = mapping.fields.sourceUrl.id;
    const [a, b] = db.exec(`SELECT id FROM Sources s WHERE NOT EXISTS
      (SELECT 1 FROM ValuesStr WHERE rec_table=? AND rec_id=s.id AND f_id=?) ORDER BY id LIMIT 2`,
    [code, urlField])[0].values.flat();
    const card = (session, sourceId) => call(session, 'get_source', { sourceId });
    const first = await card(client, a);
    const second = await card(client, b);
    const name = 'preview_source_changes';
    const note = 'Новая архивная помета';
    const title = 'Тестовый источник';
    const url = 'https://example.org/archive';
    const append = { sourceId: a, appendNote: note, expected: { description: first.description } };
    for (const changes of [
      [append, append], [{ ...append, description: 'Замена' }], [{ sourceId: a, title: null }],
      [{ sourceId: a, url: 'javascript:void(0)' }], [{ sourceId: a, title: first.title }],
      [{ sourceId: a, appendNote: first.description }], [{ sourceId: a, sourceType: 1 }],
      [append, { sourceId: b, title, expected: { title: 'Несовпадение' } }],
      [{ sourceId: 999999999, title }], [{ sourceId: b }],
    ]) assert.ok((await client.callTool({ name, arguments: { changes } })).isError, 'unsafe source edit accepted');
    const preview = await call(client, name, { changes: [
      append, { sourceId: b, title, url, description: null },
    ] });
    assert.equal(preview.changes.length, 4);
    const description = first.description + '\r\n\r\n' + note;
    assert.ok(preview.changes[0].before === first.description && preview.changes[0].after === description,
      'source preview mismatch');
    assert.ok((await card(client, a)).description === first.description, 'preview changed source');
    await call(client, 'export_atdb_copy', { previewId: preview.previewId, fileName: 'sources.atdb' });
    const target = join(dirname(path), 'sources.atdb');
    const reopened = await connectToAtdb(target);
    try {
      const updated = await card(reopened, a);
      const replaced = await card(reopened, b);
      assert.ok(updated.description === description && updated.title === first.title && updated.url === first.url);
      assert.ok(replaced.title === title && replaced.url === url && replaced.description === null
        && replaced.sourceType === second.sourceType);
      const next = await call(reopened, name, { changes: [{ sourceId: b, description: note, url: null }] });
      assert.equal(next.changes.length, 2);
    } finally { await reopened.close(); }
    const copy = new SQLite.Database(await readFile(target));
    try {
      for (const table of ['Sources', 'SourceDetails', 'Events', 'EventDetails', 'ValuesDates', 'ValuesLinks', 'DocumentDetails']) {
        const sql = 'SELECT * FROM ' + table + ' ORDER BY id';
        assert.ok(JSON.stringify(db.exec(sql)) === JSON.stringify(copy.exec(sql)), 'unexpected change in ' + table);
      }
      const sql = 'SELECT * FROM ValuesStr WHERE NOT (rec_table=? AND rec_id=?) ORDER BY id';
      db.run('UPDATE ValuesStr SET vstr=? WHERE rec_table=? AND rec_id=? AND f_id=?',
        [description, code, a, mapping.fields.sourceDescription.id]);
      assert.ok(JSON.stringify(db.exec(sql, [code, b])) === JSON.stringify(copy.exec(sql, [code, b])),
        'append changed unrelated text or metadata');
    } finally { copy.close(); }
  } finally { db.close(); }
  console.log('[atdb-mcp] sources: read, append, update, clear, export and unchanged links — ok');
}

async function checkEventDates(bytes, directory, personId, eventId) {
  const db = new SQLite.Database(new Uint8Array(bytes));
  const target = join(directory, 'dates.atdb');
  const keys = [mapping.tableCodes.events.code, mapping.fields.eventDate.id];
  const where = 'rec_table=? AND f_id=?';
  const event = (id, value) => ({ entityType: 'event', id, fields: [{ field: 'date', value }] });
  const person = { entityType: 'person', id: personId, fields: [{ field: 'birthDate', value: '1900-02-29' }] };
  const [other, modern, interval] = db.exec(`SELECT DISTINCT rec_id FROM ValuesDates
    WHERE ${where} AND rec_id<>? LIMIT 3`, [...keys, eventId])[0].values.flat();
  try {
    for (const id of [eventId, other, modern, interval]) {
      const calendar = id === modern ? 0 : 1;
      db.run(`UPDATE ValuesDates SET y=1901,m=1,d=1,calendar=?,calendar2=?,type=?,y2=NULL,m2=NULL,d2=NULL,
        sort3=NULL,sort4=NULL WHERE ${where} AND rec_id=?`, [calendar, calendar, id === interval ? 10 : 0, ...keys, id]);
    }
    await writeFile(target, db.export(), { flag: 'wx' });
  } finally { db.close(); }
  const client = await connectToAtdb(target);
  try {
    for (const changes of [
      [event(modern, '1900-02-29')], [event(interval, '1901-02-01')], [event(other, '1901-02-29')],
      [event(other, '1900-02-00')], [event(other, null)], [person, event(eventId, '1900-03-01')],
    ]) assert.ok((await client.callTool({ name: 'preview_changes', arguments: { changes } })).isError,
      'invalid event date accepted');
    const preview = await call(client, 'preview_changes', { changes: [
      person, event(other, '1827-07-30'), event(modern, '2000-02-29'),
      { entityType: 'event', id: eventId, fields: [{ field: 'placeId', value: null }] },
    ] });
    assert.equal(preview.changes[0].field, 'placeId');
    assert.deepEqual(preview.changes.slice(1).map((c) => c.calendar), ['julian', 'julian', 'gregorian']);
    await call(client, 'export_atdb_copy', { previewId: preview.previewId, fileName: 'dated.atdb' });
    const copy = new SQLite.Database(await readFile(join(directory, 'dated.atdb')));
    const original = new SQLite.Database(await readFile(target));
    try {
      const expected = new Map([[eventId, [1900, 2, 29, 190003131]], [other, [1827, 7, 30, 182708111]],
        [modern, [2000, 2, 29, 200002291]]]);
      for (const [id, [y, m, d, sort]] of expected) {
        original.run(`UPDATE ValuesDates SET y=?,m=?,d=?,sort=?,sort2=? WHERE ${where} AND rec_id=?`,
          [y, m, d, sort, sort, ...keys, id]);
      }
      const sql = 'SELECT * FROM ValuesDates ORDER BY id';
      assert.ok(JSON.stringify(copy.exec(sql)) === JSON.stringify(original.exec(sql)), 'date or metadata mismatch');
    } finally { copy.close(); original.close(); }
  } finally { await client.close(); }
  console.log('[atdb-mcp] event dates: Julian and Gregorian calendars, sorting and metadata — ok');
}

async function checkPlaceHistory(client, bytes, path) {
  const db = new SQLite.Database(bytes);
  const { code } = mapping.tableCodes.places;
  const { id: field } = mapping.fields.placeNamingDate;
  let a, b, c, existing;
  try {
    [a, b, c] = db.exec(`SELECT id FROM Places p WHERE group_id IS NULL AND NOT EXISTS
      (SELECT 1 FROM ValuesDates WHERE rec_table=? AND rec_id=p.id AND f_id=?) LIMIT 3`, [code, field])[0].values.flat();
    existing = db.exec(`SELECT rec_id FROM ValuesDates WHERE rec_table=? AND f_id=? AND type=10
      AND lconf IS NULL AND ltrust IS NULL LIMIT 1`, [code, field])[0].values[0][0];
  } finally { db.close(); }
  const name = 'preview_place_history';
  const date = (value) => ({ date: value });
  for (const args of [
    { groups: [[a, b], [a]] },
    { periods: [{ placeId: a, period: { start: date('1900-02-29') } }] },
    { periods: [{ placeId: a, period: { start: date('1901-00-00'), end: date('1900-00-00') } }] },
  ]) assert.ok((await client.callTool({ name, arguments: args })).isError, 'invalid history accepted');
  const preview = await call(client, name, {
    periods: [
      { placeId: a, period: { start: { date: '1917-09-01', calendar: 'julian' }, end: date('1920-03-00') } },
      { placeId: b, period: { end: date('1918-00-00') } },
      { placeId: c, period: { start: date('2000-02-29') } },
      { placeId: existing, period: null },
    ],
    groups: [[a, b, c]],
  });
  assert.equal(preview.periodChanges.length, 4);
  assert.equal(preview.groupChanges.length, 3);
  assert.ok(!(await readdir(dirname(path))).includes('history.atdb'));
  await call(client, 'export_atdb_copy', { previewId: preview.previewId, fileName: 'history.atdb' });
  const target = join(dirname(path), 'history.atdb');
  const copy = new SQLite.Database(await readFile(target));
  try {
    const keys = (id) => copy.exec('SELECT sort,sort2 FROM ValuesDates WHERE rec_table=? AND f_id=? AND rec_id=?',
      [code, field, id])[0]?.values[0];
    assert.deepEqual(keys(a), [191709142, 192003990]);
    assert.deepEqual(keys(b), [2, 191899990]);
    assert.deepEqual(keys(c), [200002292, 999999990]);
    assert.equal(keys(existing), undefined);
  } finally { copy.close(); }
  const reopened = await connectToAtdb(target);
  try {
    const card = await call(reopened, 'get_place', { placeId: a });
    assert.equal(card.historicalNames.length, 2);
    assert.equal(card.place.namingDateInfo.metadata.y2, 1920);
    const incomplete = await reopened.callTool({ name, arguments: { groups: [[a, b]] } });
    assert.ok(incomplete.isError && incomplete.structuredContent.missingIds.includes(c), 'partial group accepted');
    const split = await call(reopened, name, {
      groups: [[a, b], [c]], periods: [{ placeId: a, period: { start: date('1918-00-00') } }],
    });
    assert.equal(split.groupChanges.find((x) => x.placeId === c)?.after, null);
    assert.equal(split.periodChanges[0].after.calendar, 1);
  } finally { await reopened.close(); }
}

async function checkFamilyPlaces(client, bytes, path) {
  const db = new SQLite.Database(bytes);
  let residence, migration, historical;
  try {
    historical = db.exec(`SELECT a.id,b.id,d.y2 FROM Places a JOIN Places b ON a.group_id=b.group_id AND a.id<>b.id
      JOIN ValuesDates d ON d.rec_id=a.id AND d.rec_table=? AND d.f_id=? WHERE d.y2 IS NOT NULL LIMIT 1`,
    [mapping.tableCodes.places.code, mapping.fields.placeNamingDate.id])[0]?.values[0];
    residence = db.exec(`SELECT v.rec_id, p.id, p.parent_id FROM ValuesLinks v
      JOIN Places p ON p.id = v.vlink_id JOIN ValuesStr s ON s.rec_id = p.id AND s.rec_table = v.vlink_table
      WHERE v.rec_table = ? AND v.f_id = ? AND v.vlink_table = ? AND s.f_id = ? AND length(trim(s.vstr)) > 0
        AND p.parent_id IS NOT NULL ORDER BY v.id LIMIT 1`,
    [mapping.tableCodes.persons.code, mapping.fields.personResidencePlaceLink.id,
      mapping.tableCodes.places.code, mapping.fields.placeName.id])[0]?.values[0];
    migration = db.exec(`SELECT e.id, d.p_id, v.vlink_id FROM Events e JOIN EventDetails d ON d.e_id = e.id
      JOIN ValuesLinks v ON v.rec_id = e.id AND v.rec_table = ? AND v.f_id = ? AND v.vlink_table = ?
      WHERE e.et_id = ? AND NOT EXISTS (SELECT 1 FROM ValuesLinks w WHERE w.rec_id = e.id
        AND w.rec_table = v.rec_table AND w.f_id = ? AND w.vlink_table = v.vlink_table)
      ORDER BY e.id, d.id LIMIT 1`,
    [mapping.tableCodes.events.code, mapping.fields.eventOriginPlaceLink.id, mapping.tableCodes.places.code,
      mapping.eventTypes.immigration.id, mapping.fields.eventPlaceLink.id])[0]?.values[0];
  } finally {
    db.close();
  }
  assert.ok(residence && migration, 'family fixture lacks residence or origin-only example');
  const [personId, placeId, parentId] = residence;
  const history = await call(client, 'get_place', { placeId: historical[0] });
  assert.ok(history.historicalNames.some((p) => p.id === historical[1]), 'missing historical name');
  assert.equal(history.place.namingDateInfo.metadata.y2, historical[2], 'lost end year');
  const audit = await call(client, 'audit_place_periods', { limit: 1 });
  assert.ok(audit.checked > 0 && audit.total > 0 && audit.items.length === 1, 'period audit failed');
  const bad = await client.callTool({ name: 'preview_place_merge', arguments: { sourceId: placeId, targetId: placeId } });
  assert.ok(bad.isError, 'self merge accepted');
  const move = await call(client, 'preview_place_merge', {
    sourceId: placeId, targetId: parentId, references: [{ kind: 'residence', id: personId }],
  });
  assert.ok(move.sourceRetained && move.total === 1 && move.counts.residence === 1, 'selective transfer failed');
  await call(client, 'export_atdb_copy', { previewId: move.previewId, fileName: 'transfer.atdb' });
  const copy = new SQLite.Database(await readFile(join(dirname(path), 'transfer.atdb')));
  try {
    assert.equal(copy.exec('SELECT vlink_id FROM ValuesLinks WHERE id=?', [move.sample[0].linkId])[0].values[0][0],
      parentId, 'exported link mismatch');
  } finally { copy.close(); }
  const place = await call(client, 'get_place', { placeId });
  assert.equal(place.ancestors[0]?.id, parentId, 'place ancestor mismatch');
  const matches = await call(client, 'search_places', { query: place.place.name, parentId, limit: 100 });
  assert.ok(matches.places.some(({ id }) => id === placeId), 'place search did not return the expected record');
  const residents = await call(client, 'search_people', { place: place.place.fullName, placeScope: 'residence', limit: 100 });
  assert.ok(residents.people.some(({ id, residences }) => id === personId && residences.some((r) => r.placeId === placeId)),
    'residence search did not return the expected person');
  const [eventId, participantId, originId] = migration;
  const card = await call(client, 'get_person', { personId: participantId, limit: 100 });
  const event = card.events.find(({ id }) => id === eventId);
  assert.ok(event?.originPlaceId === originId && event.placeId === undefined, 'origin was treated as the event destination');
  console.log('[atdb-mcp] family: residence, event origin, place catalog and ancestors — ok');
}

async function checkFamilyEvidence(client, path, bytes) {
  const db = new SQLite.Database(bytes);
  let citation, document;
  try {
    citation = db.exec(`SELECT a.rec_id, a.id, a.s_id, substr(p.vstr,1,2000), substr(q.vstr,1,2000)
      FROM SourceDetails a JOIN ValuesStr p ON p.rec_id = a.id AND p.rec_table = ? AND p.f_id = ?
      JOIN ValuesStr q ON q.rec_id = a.id AND q.rec_table = p.rec_table AND q.f_id = ?
      WHERE a.rec_table = ? AND p.lang IS NULL AND q.lang IS NULL AND p.vstr IS NOT NULL AND q.vstr IS NOT NULL
      ORDER BY a.id LIMIT 1`,
    [mapping.tableCodes.sourceDetails.code, mapping.fields.citationPosition.id, mapping.fields.citationQuote.id,
      mapping.tableCodes.events.code])[0]?.values[0];
    document = db.exec(`SELECT a.rec_id, a.id, d.id, d.path FROM DocumentDetails a JOIN Documents d ON d.id = a.d_id
      WHERE a.rec_table = ? AND length(d.path) > 4 AND d.path NOT GLOB '*[^a-zA-Z0-9._-]*'
        AND d.path LIKE '%.jpg' ORDER BY a.id LIMIT 1`, [mapping.tableCodes.persons.code])[0]?.values[0];
  } finally {
    db.close();
  }
  assert.ok(citation && document, 'family fixture lacks a citation or document example');
  const [eventId, linkId, sourceId, position, quote] = citation;
  const event = await call(client, 'get_evidence', { entityType: 'event', entityId: eventId, limit: 100 });
  const match = event.sources.items.find((item) => item.linkId === linkId);
  assert.ok(match?.sourceId === sourceId && match.position?.text === position && match.quote?.text === quote,
    'event citation was not returned with its position and quote');
  const emptyPage = await call(client, 'get_evidence', { entityType: 'event', entityId: eventId, offset: event.sources.total });
  assert.equal(emptyPage.sources.items.length, 0, 'citation pagination did not advance');

  const [personId, documentLinkId, documentId, fileName] = document;
  const input = { entityType: 'person', entityId: personId, limit: 100 };
  const before = await call(client, 'get_evidence', input);
  assert.ok(before.documents.items.some((item) => item.linkId === documentLinkId && item.originalStatus === 'missing'),
    'missing original was not reported');
  const folder = join(dirname(path), 'snapshot.files');
  await mkdir(folder);
  const attachment = join(folder, fileName);
  try {
    await writeFile(attachment, 'synthetic test document', { flag: 'wx' });
    const after = await call(client, 'get_evidence', input);
    const found = after.documents.items.find((item) => item.linkId === documentLinkId);
    assert.ok(found?.documentId === documentId && found.originalStatus === 'available' && !('path' in found),
      'available document was not reported without a filesystem path');
    assert.equal(await readFile(attachment, 'utf8'), 'synthetic test document', 'source attachment was changed');
  } finally {
    await rm(attachment, { force: true });
    await rmdir(folder);
  }
  console.log('[atdb-mcp] family: event citation, person document and attachment availability — ok');
}

async function checkFamilyChangeLog(client, bytes) {
  const recordTable = mapping.tableCodes.persons.code;
  const db = new SQLite.Database(bytes);
  let recordId, expected, deleted;
  try {
    recordId = db.exec(`SELECT l.rec_id FROM Log AS l JOIN Recs AS r
      ON r.rec_table = l.rec_table AND r.rec_id = l.rec_id
      WHERE l.rec_table = ? GROUP BY l.rec_id HAVING COUNT(*) > 1 ORDER BY l.rec_id LIMIT 1`,
    [recordTable])[0]?.values[0]?.[0];
    assert.ok(Number.isInteger(recordId), 'family fixture lacks a person with multiple log entries');
    expected = db.exec('SELECT id FROM Log WHERE rec_table = ? AND rec_id = ? ORDER BY moment DESC, id DESC',
      [recordTable, recordId])[0].values;
    deleted = db.exec(`SELECT l.rec_id FROM Log AS l WHERE l.rec_table = ? AND l.action = 2 AND NOT EXISTS (
      SELECT 1 FROM Recs AS r WHERE r.rec_table = l.rec_table AND r.rec_id = l.rec_id
    ) ORDER BY l.id LIMIT 1`, [recordTable])[0]?.values[0]?.[0];
  } finally {
    db.close();
  }
  assert.ok(Number.isInteger(deleted), 'family fixture lacks a deletion in the log');

  const input = { recordTable, recordId, limit: 1 };
  const latest = await call(client, 'get_change_log', input);
  assert.ok(latest.available && latest.total === expected.length && latest.entries.length === 1
    && latest.entries[0].id === expected[0][0] && latest.entries[0].recordExists === true,
    'record history differs from the ATDB log');
  const next = await call(client, 'get_change_log', { ...input, offset: 1 });
  assert.ok(next.entries[0]?.id === expected[1][0], 'log pagination did not advance');
  const removal = await call(client, 'get_change_log', { recordTable, recordId: deleted, actionCode: 2 });
  assert.ok(removal.entries[0]?.actionCode === 2 && removal.entries[0].recordExists === false
    && !('name' in removal.entries[0]), 'deletion was not returned without the stored name');
  const creation = await call(client, 'get_change_log', { recordTable, actionCode: null, limit: 1 });
  assert.ok(creation.entries[0]?.actionCode === null, 'SQL NULL action filter did not work');
  const imported = await call(client, 'get_change_log', { recordTable: 0, recordId: 0, actionCode: 4 });
  assert.ok(imported.entries[0]?.recordExists === null && !('name' in imported.entries[0]),
    'import marker was not returned without the stored path');
  console.log('[atdb-mcp] family: change log, pagination, deleted records and redaction — ok');
}

async function checkFixture(path, bytes, edits, label) {
  const [personId, eventId, year, fatherId] = findExample(bytes);
  const confirmation = { requests: 0, answer: { action: 'cancel' } };
  const client = await connectToAtdb(path, edits ? async ({ params }) => {
    assert.equal(params.mode, 'form', 'expected a confirmation form');
    assert.ok(params.message.includes('snapshot.files') && params.message.includes('creations.files'), 'form omitted folder names');
    assert.ok(params.requestedSchema.required.includes('confirm'), 'form lacks an explicit confirmation field');
    assert.ok(!(await readdir(dirname(path))).some((name) => name.startsWith('creations.')), 'export began before confirmation');
    confirmation.requests++;
    return confirmation.answer;
  } : undefined);
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(({ name }) => name).sort(), [
      'audit_place_periods', 'export_atdb_copy', 'find_relationship', 'get_change_log', 'get_event_types', 'get_evidence', 'get_person', 'get_place', 'get_source',
      'preview_changes', 'preview_creations', 'preview_place_history', 'preview_place_merge', 'preview_source_changes', 'search_people', 'search_places',
    ]);
    assert.ok(tools.every(({ name, annotations }) => annotations?.readOnlyHint === (name !== 'export_atdb_copy')),
      'tool read-only annotation mismatch');
    const query = (name, args) => call(client, name, args);
    const card = await query('get_person', { personId, limit: 100 });
    assert.ok(card.person.id === personId && card.person.birthEventId === eventId, 'person or birth event mismatch');
    const birth = card.events.find(({ id }) => id === eventId);
    assert.ok(birth?.roles.some(({ isMain }) => isMain === true), 'birth event is missing the primary role');
    const search = await query('search_people', {
      name: card.person.lastName, year, place: card.person.birthPlace.split(',')[0].trim(), limit: 100,
    });
    assert.ok(search.people.some(({ id }) => id === personId), 'combined search did not find the expected person');
    const chain = await query('find_relationship', { fromId: personId, toId: fatherId });
    assert.ok(chain.found && chain.steps.length === 1 && chain.steps[0].eventId === eventId, 'parent step mismatch');
    const empty = await client.callTool({ name: 'search_people', arguments: {} });
    assert.equal(empty.isError, true, 'unfiltered search was accepted');
    if (edits) {
      const datesDir = await mkdtemp(join(tmpdir(), 'geneotools-dates-'));
      try {
        await checkEventDates(bytes, datesDir, personId, eventId);
      } finally {
        for (const name of ['dates.atdb', 'dated.atdb']) await rm(join(datesDir, name), { force: true });
        await rmdir(datesDir);
      }
      await checkEdits(client, query, path, personId);
      await checkSources(client, bytes, path);
      await checkCreations(client, path, confirmation);
    }
    if (label === 'family') {
      await checkFamilyPlaces(client, bytes, path);
      await checkPlaceHistory(client, bytes, path);
      await checkFamilyEvidence(client, path, bytes);
      await checkFamilyChangeLog(client, bytes);
      const { places } = await call(client, 'search_places', { parentId: null, limit: 1 });
      assert.ok(places.length > 0, 'family fixture lacks a root place');
      await checkFamilyPlaceCreation(client, path, places[0].id);
    }
  } finally {
    await client.close();
  }
  assert.ok(digest(await readFile(path)) === digest(bytes), 'fixture changed');
}

for (const { label, fileName, tracked } of getFixtureRegistry()) {
  try {
    const path = join(root, fileName);
    const bytes = await readFile(path).catch((error) => {
      if (!tracked && error.code === 'ENOENT') return null;
      throw error;
    });
    if (!bytes) {
      console.log(`[atdb-mcp] ${label}: skipped (local fixture unavailable)`);
      continue;
    }
    if (tracked || label === 'family') {
      const directory = await mkdtemp(join(tmpdir(), 'geneotools-mcp-'));
      const snapshot = join(directory, 'snapshot.atdb');
      try {
        await writeFile(snapshot, bytes, { flag: 'wx' });
        await checkFixture(snapshot, bytes, tracked, label);
      } finally {
        await Promise.all(['snapshot.atdb', 'sources.atdb', 'history.atdb', 'transfer.atdb', 'result.atdb', 'occupied.atdb', 'creations.atdb', 'place-creation.atdb']
          .map((file) => rm(join(directory, file), { force: true })));
        for (const name of ['snapshot.files', 'creations.files']) {
          const folder = join(directory, name);
          await rm(join(folder, 'photos', 'фото.jpg'), { force: true });
          await rmdir(join(folder, 'photos')).catch((error) => { if (error.code !== 'ENOENT') throw error; });
          await rmdir(folder).catch((error) => { if (error.code !== 'ENOENT') throw error; });
        }
        await rmdir(directory);
      }
      assert.ok(digest(await readFile(path)) === digest(bytes), 'fixture changed');
      if (tracked) console.log(`[atdb-mcp] ${label}: update, creation, attachment confirmation, and copy — ok`);
    } else {
      await checkFixture(path, bytes, false, label);
    }
    console.log(`[atdb-mcp] ${label}: search, card, relationship, unchanged file — ok`);
  } catch (error) {
    const detail = error?.code === 'ERR_ASSERTION' ? String(error.message).split('\n')[0] : 'fixture or MCP transport error';
    console.error(`[atdb-mcp] ${label}: failed (${detail})`);
    process.exitCode = 1;
  }
}
