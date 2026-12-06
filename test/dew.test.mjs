import assert from 'node:assert/strict';
import test from 'node:test';
import { air, dewPoint, enthalpy, makeup, saturationPressure, saturationRatio, sourceAir, sourcePressure } from '../src/air.mjs';
import { bypass, cool, reheat } from '../src/coil.mjs';
import { mix, passStage, replayRoute, routesFrom, startRoute, stages, summarize } from '../src/route.mjs';
import { openStation, readPlate, verdict, witness } from '../src/receiver.mjs';
import { pack, sealRoute, unpack } from '../src/archive.mjs';
import { plateCsv, routeCsv, thermalImage } from '../src/evidence.mjs';

const near = (actual, expected, tolerance = 1e-9) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} differs from ${expected}`);
const wet = passStage(startRoute('wet'));
const dry = passStage(startRoute('dry'));
const complete = replayRoute('wet', [null, 12, null, null, null]);
const seal = sealRoute(complete);
const caps = { electric: 32, dew: 17 };
const inspected = station => readPlate(readPlate(openStation(seal, station)));

test('air preserves distinct vapor contents at the same actual temperature', () => {
  assert.equal(sourceAir('wet').temperature, sourceAir('dry').temperature);
  near(sourceAir('wet').vapor, .018);
  near(sourceAir('dry').vapor, .011);
  assert.throws(() => sourceAir('invalid'));
});
test('air inverts the working saturation relation at known temperatures', () => {
  for (const t of [7, 15, 23, 30]) near(dewPoint(air(1, t, saturationRatio(t, sourcePressure))), t);
  near(saturationPressure(0), .61094);
});
test('air raises the dew point of a fixed vapor ratio at higher pressure', () => {
  const outlet = complete.steps.at(-1).outlet;
  near(dewPoint(outlet), 14.605950431600707);
  near(dewPoint({ ...outlet, pressure: 115 }), 16.582872333055306);
});
test('air expresses specific enthalpy on the dry-mass basis', () => {
  near(enthalpy(air(2, 23, .014)), 1.006 * 23 + .014 * (2501 + 1.86 * 23));
  assert.equal(enthalpy(air(1, 23, .014)), enthalpy(air(3, 23, .014)));
});
test('air rejects invalid working pressure and mass', () => {
  assert.throws(() => air(0, 30, .011));
  assert.throws(() => air(1, 30, .011, 0));
  assert.throws(() => air(1, NaN, .011));
});

test('coil removes saturated water and leaves its liquid enthalpy outside the extracted heat', () => {
  const sample = wet.steps[0].outlet;
  const result = cool(sample, 18);
  near(result.waterKg, .005094799715871174);
  near(result.heat, 18.765665014889716);
  near(sample.dryKg * (enthalpy(sample) - enthalpy(result.outlet)), result.heat + result.liquidHeat);
});
test('coil returns actual zero for the genuinely dry plate witness', () => {
  assert.equal(cool(dry.steps[0].outlet, 18).waterKg, 0);
  assert.ok(cool(dry.steps[0].outlet, 18).heat > 0);
});
test('coil keeps separated condensate out of the reheater', () => {
  const early = cool(wet.steps[0].outlet, 12);
  const final = reheat(early.outlet, 24);
  assert.equal(final.outlet.vapor, early.outlet.vapor);
  assert.equal(final.waterKg, 0);
  near(dewPoint(final.outlet), 12);
});
test('coil bypass leaves all real state and measurements unchanged', () => {
  const before = wet.steps[0].outlet;
  assert.deepEqual(bypass(before), { inlet: before, outlet: before, waterKg: 0, liquidHeat: 0, heat: 0 });
});
test('coil never lets a cooling setpoint warm the entering stream', () => {
  assert.throws(() => cool(complete.steps[2].outlet, 16), /cannot heat/);
  assert.throws(() => reheat(wet.steps[0].outlet, 20), /cannot cool/);
});

test('route computes makeup temperature from dry-air and enthalpy conservation', () => {
  const early = complete.steps[1].outlet;
  const result = mix(early, makeup).outlet;
  near(result.temperature, 15.43636958705028);
  near(result.dryKg * result.vapor, early.dryKg * early.vapor + makeup.dryKg * makeup.vapor);
  near(result.dryKg * enthalpy(result), early.dryKg * enthalpy(early) + makeup.dryKg * enthalpy(makeup));
});
test('route only offers feasible coils at their actual arrival temperatures', () => {
  const result = routesFrom(wet, caps);
  assert.equal(result.available, 23);
  assert.equal(result.allowed, 6);
  assert.throws(() => replayRoute('wet', [null, 9, null, 16]), /cannot heat/);
});
test('route gives all four undominated continuations for the original prefix', () => {
  const frontier = routesFrom(wet, caps).frontier;
  assert.deepEqual(frontier.map(item => item.settings), [[15, null, null, null], [15, null, 16, null], [12, null, null, null], [9, null, null, null]]);
  near(frontier[0].electric, 19.832517474917882);
  near(frontier[1].electric, 23.913068648809862);
  near(frontier[2].dew, 14.605950431600707);
  near(frontier[3].dew, 12.901461902837637);
});
test('route cannot combine independent tight energy and dew limits', () => {
  assert.deepEqual(routesFrom(wet, { electric: 26, dew: 13 }).frontier, []);
  assert.equal(wet.steps.length, 1);
});
test('route checks every stage independently and conserves water globally', () => {
  const result = summarize(complete);
  near(result.last.dryKg * result.last.vapor + result.waterKg, .018 + makeup.dryKg * makeup.vapor);
  assert.equal(result.last.temperature, 24);
  assert.equal(result.last.vapor, complete.steps[3].outlet.vapor);
  assert.notEqual(complete.steps[0].heat, 0);
  assert.equal(complete.steps[0].electric, 0);
});

test('receiver independently changes its condensate reading with real station pressure', () => {
  const standard = inspected('standard');
  const high = inspected('pressure');
  assert.equal(standard.seal.id, high.seal.id);
  assert.deepEqual(standard.samples.map(read => read.waterKg), [0, 0]);
  assert.equal(high.samples[0].waterKg, 0);
  near(high.samples[1].waterKg, .0002023351639886893);
  assert.equal(verdict(standard), 'Accepted');
  assert.equal(verdict(high), 'Rejected');
});
test('receiver leaves a covered sample unmeasured after a true zero reading', () => {
  const hood = inspected('hood');
  assert.equal(hood.samples[0].waterKg, 0);
  assert.equal(hood.samples[1].waterKg, null);
  assert.equal(verdict(hood), 'Pending');
});
test('receiver takes exactly one independent small air portion per read', () => {
  const station = readPlate(openStation(seal, 'pressure'));
  assert.equal(station.samples.length, 1);
  assert.equal(station.samples[0].inlet.dryKg, .20);
  assert.equal(verdict(station), 'Pending');
  assert.equal(station.samples[0].inlet.vapor, readPlate(station).samples[1].inlet.vapor);
});
test('receiver compares physically distinct equal-temperature samples on its native plate', () => {
  assert.equal(wet.steps[0].outlet.temperature, dry.steps[0].outlet.temperature);
  near(witness(wet.steps[0].outlet, 18).waterKg, .005094799715871174);
  assert.equal(witness(dry.steps[0].outlet, 18).waterKg, 0);
});
test('receiver rejects invalid stations and reads past the actual second plate', () => {
  assert.throws(() => openStation(seal, 'odd'));
  assert.throws(() => readPlate(inspected('standard')), /Both/);
});

test('archive reopens the same measured precool and actual selected continuation', () => {
  const ticket = { settings: [12, null, null, null], caps };
  const opened = unpack(pack('source', { run: wet, ticket })).data;
  assert.deepEqual(opened, { run: wet, ticket });
  const formed = opened.ticket.settings.reduce((run, setting) => passStage(run, setting), opened.run);
  assert.deepEqual(formed, complete);
});
test('archive retains an actually used coil and the remaining unchanged work order', () => {
  const route = passStage(wet, 15);
  const ticket = { settings: [null, 16, null], caps };
  const opened = unpack(pack('source', { run: route, ticket })).data;
  assert.deepEqual(opened.run, route);
  assert.deepEqual(opened.ticket, ticket);
});
test('archive rejects false original material and under-specified seals', () => {
  const altered = structuredClone(complete);
  altered.steps[0].outlet.vapor = .02;
  assert.throws(() => unpack(pack('seal', { id: seal.id, run: altered })), /mass and energy/);
  assert.throws(() => sealRoute(wet), /Finish/);
});
test('archive resumes its original pressure sample and rejects station substitutions', () => {
  const half = readPlate(openStation(seal, 'standard'));
  const back = unpack(pack('station', half)).data;
  assert.deepEqual(readPlate(back), inspected('standard'));
  assert.throws(() => unpack(pack('station', { ...half, station: 'pressure' })), /different sample/);
  const forged = inspected('pressure');
  forged.samples[1].waterKg = 0;
  assert.throws(() => unpack(pack('station', forged)), /false condensate/);
});
test('archive checks the saved route against its real work-order limits', () => {
  assert.throws(() => unpack(pack('source', { run: wet, ticket: { settings: [9, null, null, null], caps: { electric: 26, dew: 13 } } })), /eligible/);
  assert.deepEqual(unpack(pack('seal', seal)).data, seal);
});

test('evidence paints identical old images for equal measured dry temperatures', () => {
  const a = thermalImage(wet.steps[0].outlet.temperature, 128, 72);
  const b = thermalImage(dry.steps[0].outlet.temperature, 128, 72);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, thermalImage(18, 128, 72));
});
test('evidence retains physical canvas dimensions and unclipped interior contrast', () => {
  const image = thermalImage(24, 128, 72);
  assert.equal(image.length, 128 * 72 * 4);
  assert.deepEqual([...image.slice(0, 4)], [26, 34, 45, 255]);
  assert.deepEqual([...image.slice((128 * 8 + 8) * 4, (128 * 8 + 9) * 4)], [194, 144, 109, 255]);
});
test('evidence exports actual dry mass, vapor and liquid enthalpy balances', () => {
  const text = routeCsv(complete).trim().split('\n');
  assert.equal(text.length, 6);
  const early = text[2].split(',');
  near(Number(early[13]), .009285767066781492);
  near(Number(early[14]), Number(early[13]) * 4.186 * 12);
  const mixing = text[3].split(',');
  assert.equal(mixing[3], '0.45');
  assert.equal(mixing[4], '1.45');
});
test('evidence separates real zero from never measured in receiving CSV', () => {
  const rows = plateCsv(inspected('hood')).trim().split('\n').slice(1).map(line => line.split(','));
  assert.deepEqual(rows.map(row => row.slice(8)), [['0', 'measured'], ['', 'unmeasured']]);
  assert.ok(rows.every(row => row[0] === seal.id));
});
test('evidence only exports physically recorded stages from an open archive', () => {
  assert.equal(routeCsv(wet).trim().split('\n').length, 2);
  assert.equal(plateCsv(openStation(seal, 'standard')).trim().split('\n').length, 1);
});

test('route keeps the main drying line on the genuinely precooled wet original', () => {
  const dryPrecooled = passStage(startRoute('dry'));
  assert.equal(dryPrecooled.steps[0].stage, 'prime');
  assert.throws(() => passStage(dryPrecooled, null), /18 g\/kg wet/);
  assert.throws(() => passStage(dryPrecooled, 12), /18 g\/kg wet/);
  assert.throws(() => routesFrom(dryPrecooled, caps), /18 g\/kg wet/);
  // the dry original still exists for its own independent 18 C witness plate
  assert.equal(witness(dryPrecooled.steps[0].outlet, 18).waterKg, 0);
});

test('route shares one 24 C thermal card between equal masses of two distinct originals', () => {
  const wet24 = wet.steps[0].outlet;
  const dry24 = dry.steps[0].outlet;
  assert.equal(wet24.temperature, dry24.temperature);
  assert.equal(wet24.dryKg, dry24.dryKg);
  assert.notEqual(wet24.vapor, dry24.vapor);
  assert.deepEqual(thermalImage(wet24.temperature, 64, 48), thermalImage(dry24.temperature, 64, 48));
  const wetWitness = witness(wet24, 18);
  const dryWitness = witness(dry24, 18);
  assert.equal(wetWitness.inlet.dryKg, dryWitness.inlet.dryKg);
  near(wetWitness.waterKg, .005094799715871174);
  assert.equal(dryWitness.waterKg, 0);
});

test('route keeps one independent drain bottle per coil and dry mass on the air path', () => {
  assert.equal(wet.steps[0].waterKg, 0);
  assert.equal(dry.steps[0].waterKg, 0);
  const early = passStage(wet, 12);
  assert.equal(early.steps[0].waterKg, 0);
  assert.equal(early.steps[1].outlet.dryKg, wet.steps[0].outlet.dryKg);
  near(early.steps[1].waterKg, .009285767066781492);
  const mixed = passStage(early, null);
  assert.equal(mixed.steps[2].waterKg, 0);
  assert.equal(mixed.steps[2].outlet.dryKg, 1.45);
});

test('archive resumes a narrow-screen partial order without changing the real first stage', () => {
  const partial = passStage(wet, 12);
  const ticket = { settings: [null, null, null], caps };
  const reopened = unpack(pack('source', { run: partial, ticket })).data;
  assert.deepEqual(reopened.run, partial);
  assert.deepEqual(reopened.ticket, ticket);
  const finished = reopened.ticket.settings.reduce((part, setting) => passStage(part, setting), reopened.run);
  assert.equal(finished.steps.length, stages.length);
  assert.deepEqual(finished.steps[0], partial.steps[0]);
  assert.equal(sealRoute(finished).id, seal.id);
});

test('archive rejects pressure edits and a small sample borrowed from another station', () => {
  const standard = readPlate(openStation(seal, 'standard'));
  const highPressure = inspected('pressure');
  const swapped = { ...standard, samples: [highPressure.samples[0]] };
  assert.throws(() => unpack(pack('station', swapped)), /different sample/);
  assert.throws(() => unpack(pack('station', { ...standard, station: 'pressure' })), /different sample/);
});

test('archive stores the covered station after its first true zero and resumes into the blind plate', () => {
  const hood = readPlate(openStation(seal, 'hood'));
  assert.equal(hood.samples[0].waterKg, 0);
  const reopened = unpack(pack('station', hood)).data;
  const finished = readPlate(reopened);
  assert.equal(finished.samples[1].waterKg, null);
  assert.equal(verdict(finished), 'Pending');
});

test('route records the tight 26 kJ / 13 C no-solution while keeping the real precool', () => {
  assert.deepEqual(routesFrom(wet, { electric: 26, dew: 13 }).frontier, []);
  assert.equal(wet.steps.length, 1);
  assert.ok(wet.steps[0].heat > 0);
  assert.equal(wet.steps[0].electric, 0);
});
