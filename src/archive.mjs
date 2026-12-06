import { replayRoute, routesFrom, stages } from './route.mjs';
import { openStation, readPlate } from './receiver.mjs';

function checksum(data) {
  let hash = 2166136261;
  for (const char of JSON.stringify(data)) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return (hash >>> 0).toString(16).padStart(8, '0').toUpperCase();
}

function verifyRun(run) {
  const actual = replayRoute(run.source, run.steps.map(step => step.setting));
  if (JSON.stringify(actual) !== JSON.stringify(run)) throw new Error('The recorded route disagrees with the original mass and energy balances.');
  return actual;
}

export function sealRoute(run) {
  if (run.steps.length !== stages.length) throw new Error('Finish all five stages before sealing the sample.');
  return { id: `DL-${checksum(run)}`, run };
}

function verifySeal(data) {
  const actual = sealRoute(verifyRun(data.run));
  if (actual.id !== data.id) throw new Error('The seal ID differs from the recorded source.');
  return actual;
}

function verifyStation(data) {
  let actual = openStation(verifySeal(data.seal), data.station);
  for (let index = 0; index < data.samples.length; index++) actual = readPlate(actual);
  if (JSON.stringify(actual.samples) !== JSON.stringify(data.samples)) throw new Error('The station file contains a different sample or false condensate reading.');
  return actual;
}

function verifySource(data) {
  const run = verifyRun(data.run);
  if (data.ticket !== null) {
    const expected = JSON.stringify(data.ticket.settings);
    if (!routesFrom(run, data.ticket.caps).frontier.some(candidate => JSON.stringify(candidate.settings) === expected)) {
      throw new Error('The saved work order is no longer eligible for these actual stages and limits.');
    }
  }
  return { run, ticket: data.ticket };
}

const validate = { source: verifySource, seal: verifySeal, station: verifyStation };

export function pack(kind, data) {
  return JSON.stringify({ version: 1, kind, data, checksum: checksum({ kind, data }) });
}

export function unpack(text) {
  const { version, kind, data, checksum: expected } = JSON.parse(text);
  if (version !== 1 || !Object.hasOwn(validate, kind) || checksum({ kind, data }) !== expected) {
    throw new Error('The selected archive is damaged or belongs to another instrument.');
  }
  return { kind, data: validate[kind](data) };
}
