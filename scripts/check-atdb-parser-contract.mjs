#!/usr/bin/env node

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import initSqlJs from 'sql.js';
import { createAtdbScriptHarness, withQuietProjectLogs } from './atdb-test-harness.mjs';

const projectRoot = process.cwd();
const mapping = JSON.parse(fs.readFileSync(path.join(projectRoot, 'lib/atdb/mapping.json'), 'utf8'));

function safeLog(message) {
  console.log(`[safe-atdb-parser-contract] ${message}`);
}

function runScenario(label, assertion) {
  try {
    assertion();
    safeLog(`scenario ${label}: success`);
  } catch {
    throw new Error(`scenario ${label}: failure`);
  }
}

function execStatements(db, statements) {
  for (const statement of statements) {
    db.run(statement);
  }
}

function insertRows(db, sql, rows) {
  for (const row of rows) {
    db.run(sql, row);
  }
}

function createSyntheticDatabase(SQL, roleIds) {
  const db = new SQL.Database();
  const tableCodes = mapping.tableCodes;
  const fields = mapping.fields;
  const eventTypes = mapping.eventTypes;

  execStatements(db, [
    'CREATE TABLE Global (id INTEGER PRIMARY KEY, version INTEGER, guid TEXT, srcguid TEXT, mainlang TEXT, params TEXT)',
    'CREATE TABLE Persons (id INTEGER PRIMARY KEY, sex INTEGER)',
    'CREATE TABLE Families (id INTEGER PRIMARY KEY, color INTEGER)',
    'CREATE TABLE Events (id INTEGER PRIMARY KEY, et_id INTEGER NOT NULL)',
    'CREATE TABLE EventDetails (id INTEGER PRIMARY KEY, p_id INTEGER NOT NULL, e_id INTEGER NOT NULL, er_id INTEGER NOT NULL, e_ord INTEGER, p_ord INTEGER)',
    'CREATE TABLE EventTypes (id INTEGER PRIMARY KEY, ord INTEGER NOT NULL)',
    'CREATE TABLE EventRoles (id INTEGER PRIMARY KEY, et_id INTEGER, maxcount INTEGER, ord INTEGER, roletype INTEGER, ismain INTEGER)',
    'CREATE TABLE Fields (id INTEGER PRIMARY KEY, tablecode INTEGER NOT NULL, datatype INTEGER, area TEXT, defval INTEGER, noautofill INTEGER, et_id INTEGER, et_ord INTEGER)',
    'CREATE TABLE ValuesDates (id INTEGER PRIMARY KEY, f_id INTEGER NOT NULL, rec_table INTEGER NOT NULL, rec_id INTEGER NOT NULL, y INTEGER, m INTEGER, d INTEGER, d2 INTEGER, m2 INTEGER, y2 INTEGER, calendar INTEGER, calendar2 INTEGER, type INTEGER, sorty INTEGER, sortm INTEGER, sortd INTEGER, sorty2 INTEGER, sortm2 INTEGER, sortd2 INTEGER, lconf INTEGER, ltrust INTEGER)',
    'CREATE TABLE ValuesLinks (id INTEGER PRIMARY KEY, f_id INTEGER NOT NULL, rec_table INTEGER NOT NULL, rec_id INTEGER NOT NULL, vlink_table INTEGER NOT NULL, vlink_id INTEGER NOT NULL)',
    'CREATE TABLE Places (id INTEGER PRIMARY KEY, parent_id INTEGER)',
    'CREATE TABLE ValuesStr (id INTEGER PRIMARY KEY, f_id INTEGER NOT NULL, rec_table INTEGER NOT NULL, rec_id INTEGER NOT NULL, vstr TEXT)',
  ]);

  insertRows(db, 'INSERT INTO Global (id, version, mainlang) VALUES (?, ?, ?)', [[1, 6, 'synthetic']]);
  insertRows(db, 'INSERT INTO EventTypes (id, ord) VALUES (?, ?)', [
    [eventTypes.birth.id, 1],
    [eventTypes.death.id, 2],
    [eventTypes.immigration.id, 3],
  ]);
  insertRows(db, 'INSERT INTO EventRoles (id, et_id, maxcount, ord, roletype, ismain) VALUES (?, ?, ?, ?, ?, ?)', [
    [roleIds.born, eventTypes.birth.id, 1, 1, 1, 1],
    [roleIds.father, eventTypes.birth.id, 1, 2, 2, 0],
    [roleIds.mother, eventTypes.birth.id, 1, 3, 2, 0],
    [roleIds.birthSecondary, eventTypes.birth.id, 0, 4, 3, 0],
    [roleIds.deceased, eventTypes.death.id, 1, 1, 1, 1],
  ]);

  insertRows(db, 'INSERT INTO Fields (id, tablecode, datatype, area, defval, noautofill, et_id, et_ord) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
    [fields.eventDate.id, tableCodes.events.code, fields.eventDate.datatype, null, null, null, eventTypes.birth.id, 1],
    [fields.eventPlaceLink.id, tableCodes.events.code, fields.eventPlaceLink.datatype, null, null, null, eventTypes.birth.id, 1],
    [fields.eventOriginPlaceLink.id, tableCodes.events.code, fields.eventOriginPlaceLink.datatype, null, null, null, eventTypes.immigration.id, 2],
    [fields.personResidencePlaceLink.id, tableCodes.persons.code, fields.personResidencePlaceLink.datatype, null, null, null, null, null],
    [fields.placeName.id, tableCodes.places.code, fields.placeName.datatype, null, null, null, null, null],
    [fields.placeNamingDate.id, tableCodes.places.code, fields.placeNamingDate.datatype, null, null, null, null, null],
    [fields.personBirthLastName.id, tableCodes.persons.code, fields.personBirthLastName.datatype, null, null, null, null, null],
    [fields.personFirstName.id, tableCodes.persons.code, fields.personFirstName.datatype, null, null, null, null, null],
    [fields.personLastName.id, tableCodes.persons.code, fields.personLastName.datatype, null, null, null, null, null],
  ]);

  insertRows(db, 'INSERT INTO Persons (id, sex) VALUES (?, ?)', [
    [10, 1],
    [20, 1],
    [30, 2],
    [40, 0],
    [50, 2],
    [60, 1],
  ]);
  insertRows(db, 'INSERT INTO Families (id, color) VALUES (?, ?)', [[90, 3]]);
  insertRows(db, 'INSERT INTO Places (id, parent_id) VALUES (?, ?)', [[100, null], [200, 100]]);
  insertRows(db, 'INSERT INTO Events (id, et_id) VALUES (?, ?)', [
    [500, eventTypes.immigration.id],
    [1000, eventTypes.birth.id],
    [2000, eventTypes.death.id],
    [3000, eventTypes.birth.id],
    [4000, eventTypes.immigration.id],
  ]);
  insertRows(db, 'INSERT INTO EventDetails (id, p_id, e_id, er_id, e_ord, p_ord) VALUES (?, ?, ?, ?, ?, ?)', [
    [-4, 10, 500, roleIds.born, 1, 1],
    [-3, 60, 500, roleIds.father, 1, 2],
    [-2, 40, 4000, roleIds.born, 1, 1],
    [-1, 50, 4000, roleIds.deceased, 1, 2],
    [1, 10, 1000, roleIds.born, 1, 1],
    [2, 20, 1000, roleIds.father, 1, 2],
    [3, 30, 1000, roleIds.mother, 1, 3],
    [4, 40, 1000, roleIds.birthSecondary, 1, 4],
    [5, 50, 2000, roleIds.deceased, 1, 1],
    [6, 60, 3000, roleIds.born, 1, 1],
  ]);
  insertRows(db, 'INSERT INTO ValuesDates (id, f_id, rec_table, rec_id, y, m, d, d2, m2, y2, calendar, calendar2, type, sorty, sortm, sortd, sorty2, sortm2, sortd2, lconf, ltrust) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
    [1, fields.eventDate.id, tableCodes.events.code, 1000, 1901, 2, 3, null, null, null, null, null, 0, null, null, null, null, null, null, null, null],
    [2, fields.eventDate.id, tableCodes.events.code, 2000, 1950, 0, 0, null, null, null, null, null, 0, null, null, null, null, null, null, null, null],
    [3, fields.placeNamingDate.id, tableCodes.places.code, 100, 1800, 0, 0, null, null, null, null, null, 0, null, null, null, null, null, null, null, null],
    [4, fields.eventDate.id, tableCodes.events.code, 3000, null, null, null, null, null, null, null, null, 3, null, null, null, null, null, null, null, null],
    [5, fields.eventDate.id, tableCodes.events.code, 500, 1805, 0, 0, null, null, null, null, null, 0, null, null, null, null, null, null, null, null],
  ]);
  insertRows(db, 'INSERT INTO ValuesLinks (id, f_id, rec_table, rec_id, vlink_table, vlink_id) VALUES (?, ?, ?, ?, ?, ?)', [
    [1, fields.eventPlaceLink.id, tableCodes.events.code, 1000, tableCodes.places.code, 100],
    [2, fields.eventPlaceLink.id, tableCodes.events.code, 2000, tableCodes.places.code, 200],
    [3, fields.eventOriginPlaceLink.id, tableCodes.events.code, 3000, tableCodes.places.code, 200],
    [4, fields.eventOriginPlaceLink.id, tableCodes.events.code, 4000, tableCodes.places.code, 100],
    [5, fields.eventPlaceLink.id, tableCodes.events.code, 4000, tableCodes.places.code, 200],
    [6, fields.personResidencePlaceLink.id, tableCodes.persons.code, 50, tableCodes.places.code, 200],
    [7, fields.eventPlaceLink.id, tableCodes.events.code, 500, tableCodes.places.code, 200],
  ]);
  insertRows(db, 'INSERT INTO ValuesStr (id, f_id, rec_table, rec_id, vstr) VALUES (?, ?, ?, ?, ?)', [
    [1, fields.placeName.id, tableCodes.places.code, 100, 'SyntheticBirthPlace'],
    [2, fields.placeName.id, tableCodes.places.code, 200, 'SyntheticDeathPlace'],
    [3, fields.personFirstName.id, tableCodes.persons.code, 10, 'SyntheticChild'],
    [4, fields.personLastName.id, tableCodes.persons.code, 10, 'SyntheticLine'],
    [5, fields.personBirthLastName.id, tableCodes.persons.code, 10, 'SyntheticBirthLine'],
  ]);

  return db;
}

function findById(rows, id) {
  const row = rows.find((entry) => entry.id === id);
  assert.ok(row, 'synthetic record missing');
  return row;
}

function assertParsedContract(parsed, diagnostics) {
  const child = findById(parsed.persons, 10);
  const secondary = findById(parsed.persons, 40);
  const deceased = findById(parsed.persons, 50);
  const nonSimpleDatePerson = findById(parsed.persons, 60);
  const birthEvent = findById(parsed.events, 1000);
  const deathEvent = findById(parsed.events, 2000);
  const immigration = findById(parsed.events, 4000);
  const birthPlace = findById(parsed.places, 100);
  const deathPlace = findById(parsed.places, 200);

  assert.equal(child.fatherId, 20, 'father role mismatch');
  assert.equal(child.motherId, 30, 'mother role mismatch');
  assert.equal(child.birthLastName, 'SyntheticBirthLine', 'birth last name mismatch');
  assert.equal(child.birthEventId, 1000, 'birth event id mismatch');
  assert.equal(child.parentEventId, 1000, 'parent event id mismatch');
  assert.equal(deceased.deathEventId, 2000, 'death event id mismatch');
  assert.equal(child.birthDate, '1901-02-03', 'birth date mismatch');
  assert.equal(child.birthDateInfo?.isSimple, true, 'birth date null secondary metadata mismatch');
  assert.equal(child.birthPlaceId, 100, 'birth place mismatch');
  assert.equal(secondary.birthDate, undefined, 'secondary participant date mismatch');
  assert.equal(secondary.birthPlaceId, undefined, 'secondary participant place mismatch');
  assert.equal(secondary.birthEventId, undefined, 'role from a different event type was used as evidence');
  assert.equal(findById(parsed.events, 500).participants, undefined, 'incompatible roles appeared in the event');
  assert.ok(diagnostics.some(({ code, details }) => code === 'events.roles.type-mismatch' && details?.count === 4),
    'incompatible roles were not counted');
  assert.equal(deceased.deathDate, '1950-00-00', 'death date mismatch');
  assert.equal(deceased.deathDateInfo?.isSimple, true, 'death date null secondary metadata mismatch');
  assert.equal(deceased.deathPlaceId, 200, 'death place mismatch');
  assert.equal(nonSimpleDatePerson.birthEventId, 3000, 'non-simple date event id mismatch');
  assert.equal(nonSimpleDatePerson.birthDate, undefined, 'non-simple date value mismatch');
  assert.equal(nonSimpleDatePerson.birthDateInfo?.isSimple, false, 'non-simple date metadata mismatch');
  assert.deepEqual(birthEvent.personIds, [10, 20, 30, 40], 'birth participants mismatch');
  assert.deepEqual(birthEvent.participants.map(({ isMain }) => isMain), [true, false, false, false], 'main role flags mismatch');
  assert.equal(birthEvent.date, '1901-02-03', 'event birth date mismatch');
  assert.equal(birthEvent.placeId, 100, 'event birth place id mismatch');
  assert.equal(birthEvent.place, 'SyntheticBirthPlace (1800-00-00)', 'event birth place mismatch');
  assert.equal(deathEvent.date, '1950-00-00', 'event death date mismatch');
  assert.equal(deathEvent.placeId, 200, 'event death place id mismatch');
  assert.equal(immigration.placeId, 200, 'immigration destination mismatch');
  assert.equal(immigration.originPlaceId, 100, 'immigration origin mismatch');
  assert.equal(findById(parsed.events, 3000).originPlaceId, undefined, 'origin escaped its event type');
  assert.equal(nonSimpleDatePerson.birthPlaceId, undefined, 'origin was incorrectly treated as a birth place');
  assert.deepEqual(deceased.residences, [{ placeId: 200, place: 'SyntheticDeathPlace, SyntheticBirthPlace (1800-00-00)' }],
    'person residence was not parsed');
  assert.equal(deathEvent.place, 'SyntheticDeathPlace, SyntheticBirthPlace (1800-00-00)', 'event death place mismatch');
  assert.equal(birthPlace.placeNamingDate, '1800-00-00', 'place naming date mismatch');
  assert.equal(birthPlace.placeNamingDateInfo?.isSimple, true, 'place naming date null secondary metadata mismatch');
  assert.equal(deathPlace.parentId, 100, 'place parent id mismatch');
  assert.equal(deathPlace.parentPath, 'SyntheticBirthPlace (1800-00-00)', 'place parent path mismatch');

  for (const fieldName of ['eventDate', 'eventPlaceLink', 'placeName', 'placeNamingDate', 'personBirthLastName']) {
    assert.ok(
      diagnostics.some(
        (diagnostic) =>
          diagnostic.code === 'mapping.rule.resolved' &&
          diagnostic.details?.kind === 'field' &&
          diagnostic.details?.name === fieldName,
      ),
      `field rule did not resolve: ${fieldName}`,
    );
  }
}

async function parseSynthetic(SQL, parseAtdb, roleIds) {
  const db = createSyntheticDatabase(SQL, roleIds);
  const buffer = db.export();
  db.close();
  const diagnostics = [];
  const parsed = await withQuietProjectLogs(() => parseAtdb(buffer, { logger: (diagnostic) => diagnostics.push(diagnostic) }));
  return { parsed, diagnostics };
}

const harness = createAtdbScriptHarness({ tempPrefix: 'geneotools-atdb-parser-contract-' });

try {
  safeLog('status: start');
  harness.compileLib();
  const { parseAtdb } = harness.requireCompiled('lib/sqlProcessor.js');
  const { createAtdbQueries } = harness.requireCompiled('lib/atdbQueries.js');
  const SQL = await initSqlJs({ locateFile: (file) => path.join(projectRoot, 'node_modules/sql.js/dist', file) });

  const primary = await parseSynthetic(SQL, parseAtdb, {
    born: 101,
    father: 202,
    mother: 303,
    birthSecondary: 404,
    deceased: 505,
  });
  runScenario('primary-life-event-contract', () => assertParsedContract(primary.parsed, primary.diagnostics));

  const remapped = await parseSynthetic(SQL, parseAtdb, {
    born: 7001,
    father: 7002,
    mother: 7003,
    birthSecondary: 7004,
    deceased: 7005,
  });
  runScenario('remapped-role-ids', () => assertParsedContract(remapped.parsed, remapped.diagnostics));

  runScenario('mcp-queries', () => {
    const queries = createAtdbQueries(remapped.parsed);
    const found = queries.searchPeople({ name: 'syntheticbirthline SYNTHETICCHILD', year: 1901, place: 'SyntheticBirthPlace', limit: 5 });
    assert.deepEqual(found.people.map(({ id }) => id), [10], 'combined query did not find the expected person');
    assert.equal(queries.searchPeople({ year: 1902, limit: 5 }).total, 0, 'birth year did not filter the results');
    const card = queries.getPerson(40, 0, 1);
    assert.equal(card.events[0].roles[0].roleId, 7004, 'event role ID did not follow the catalog');
    assert.equal(card.events[0].roles[0].isMain, false, 'secondary participant was marked as main');
    assert.equal(queries.getPerson(40, 1, 1).events.length, 0, 'event pagination did not advance');
    assert.deepEqual(queries.findRelationship(20, 30).steps, [
      { fromId: 20, toId: 10, relationship: 'child', eventId: 1000 },
      { fromId: 10, toId: 30, relationship: 'mother', eventId: 1000 },
    ], 'parent chain did not retain event IDs');
    assert.equal(queries.findRelationship(20, 40).found, false, 'unrelated event participant was treated as family');
    assert.equal(queries.findRelationship(10, 60).found, false, 'incompatible role created a false parent');
    assert.equal(queries.findRelationship(10, 10).steps.length, 0, 'identity path was not empty');
  });

  safeLog(`counts: persons=${primary.parsed.persons.length},events=${primary.parsed.events.length},places=${primary.parsed.places.length}`);
  safeLog('status: success');
} catch (error) {
  safeLog('status: failure');
  safeLog(`error: ${error instanceof Error ? error.message : 'unknown'}`);
  process.exitCode = 1;
} finally {
  harness.cleanup();
}
