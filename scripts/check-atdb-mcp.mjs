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

async function checkFamilyPlaces(client, bytes) {
  const db = new SQLite.Database(bytes);
  let residence, migration;
  try {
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
      'export_atdb_copy', 'find_relationship', 'get_change_log', 'get_event_types', 'get_evidence', 'get_person', 'get_place',
      'preview_changes', 'preview_creations', 'search_people', 'search_places',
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
      await checkEdits(client, query, path, personId);
      await checkCreations(client, path, confirmation);
    }
    if (label === 'family') {
      await checkFamilyPlaces(client, bytes);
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
        await Promise.all(['snapshot.atdb', 'result.atdb', 'occupied.atdb', 'creations.atdb', 'place-creation.atdb']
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
