/* Operator walkthrough mirroring the Dew Ledger handoff story. */
import { dewPoint, enthalpy, firstOutlet, receiving, sourceAir, sourceVapor } from '../src/air.mjs';
import { cool } from '../src/coil.mjs';
import { mix, passStage, replayRoute, routesFrom, stageNames, stages, startRoute, summarize } from '../src/route.mjs';
import { openStation, readPlate, verdict, witness } from '../src/receiver.mjs';
import { pack, sealRoute, unpack } from '../src/archive.mjs';
import { plateCsv, routeCsv } from '../src/evidence.mjs';

const line = () => console.log('-'.repeat(96));
const f3 = x => Number(x).toFixed(6);
line();

// 1. Both feeds genuinely precooled 30 -> 24 C, equal 1 kg dry portions, same thermal card
const wetPrime = passStage(startRoute('wet'));
const dryPrime = passStage(startRoute('dry'));
for (const [name, r] of [['wet 18 g/kg', wetPrime], ['dry 11 g/kg', dryPrime]]) {
  const s = r.steps[0];
  console.log(`${name}: ${s.inlet.temperature}->${s.outlet.temperature} C, w=${f3(s.outlet.vapor * 1000)} g/kg, ` +
    `bottle drain=${f3(s.waterKg * 1000)} g (true zero ${s.waterKg === 0}), Q=${f3(s.heat)} kJ, electric=${s.electric}`);
}

// 2. 18 C witness plates on separate samples from each real precooled original
line();
for (const [name, r] of [['wet', wetPrime], ['dry', dryPrime]]) {
  const w = witness(r.steps[0].outlet, 18);
  console.log(`18 C witness ${name}: w_out=${f3(w.outlet.vapor * 1000)} g/kg, drain=${f3(w.waterKg * 1000)} g ` +
    `(true zero ${w.waterKg === 0}), Q=${f3(w.heat)} kJ, dew=${f3(dewPoint(w.outlet))} C`);
}

// 3. Main drying line guard: dry original cannot continue past its own precool
line();
try { passStage(dryPrime, 12); throw new Error('guard missing'); }
catch (e) { console.log(`dry continuation blocked: ${e.message}`); }
try { routesFrom(dryPrime, { electric: 32, dew: 17 }); throw new Error('guard missing'); }
catch (e) { console.log(`dry work-order panel blocked: ${e.message}`); }

// 4. Frontier work orders under default caps 32 kJ / 17 C, then tight caps 26 / 13
line();
const caps = { electric: 32, dew: 17 };
const proposed = routesFrom(wetPrime, caps);
console.log(`caps 32 kJ / 17 C: ${proposed.allowed} eligible of ${proposed.available} feasible, ${proposed.frontier.length} undominated orders`);
for (const o of proposed.frontier) {
  console.log(`  early=${o.settings[0] ?? 'bypass'} late=${o.settings[2] ?? 'bypass'}  E=${f3(o.electric)} kJ  dew=${f3(o.dew)} C`);
}
const tight = routesFrom(wetPrime, { electric: 26, dew: 13 });
console.log(`caps 26 kJ / 13 C: eligible=${tight.allowed}, frontier=${tight.frontier.length} (verifiable no-solution); ` +
  `precool still real: steps=${wetPrime.steps.length}, prime Q=${f3(wetPrime.steps[0].heat)} kJ`);

// 5. Pick the 12 C early / late-bypass order; walk it with a narrow-screen save/reload after the early coil
line();
let run = passStage(wetPrime, 12);
let ticket = { settings: [null, null, null], caps };
const archive = pack('source', { run, ticket });           // save on the narrow screen
let reopened = unpack(archive).data;                        // reopen on another screen
console.log(`reopened after early coil: stages=${reopened.run.steps.length}, prime unchanged=${
  JSON.stringify(reopened.run.steps[0]) === JSON.stringify(wetPrime.steps[0])}`);
run = reopened.run;
for (const setting of reopened.ticket.settings) run = passStage(run, setting);
console.log(`remaining stages walked: ${run.steps.map(s => stageNames[s.stage]).join(' -> ')}`);
const seal = sealRoute(run);
console.log(`sealed: ${seal.id}`);

// 6. Per-stage ledger: temperature, dry mass, vapor, enthalpy, heat/cold, bottle water, electric
line();
console.log('stage            T in->out      dry kg   w g/kg in->out        h in->out kJ/kg        drain g      heat kJ     electric kJ');
for (const s of run.steps) {
  console.log(
    s.stage.padEnd(16),
    `${f3(s.inlet.temperature)}->${f3(s.outlet.temperature)}`.padEnd(14),
    f3(s.outlet.dryKg).padEnd(8),
    `${f3(s.inlet.vapor * 1000)}->${f3(s.outlet.vapor * 1000)}`.padEnd(21),
    `${f3(enthalpy(s.inlet))}->${f3(enthalpy(s.outlet))}`.padEnd(23),
    f3(s.waterKg * 1000).padEnd(12),
    f3(s.heat).padEnd(12),
    f3(s.electric));
}
const totals = summarize(run);
console.log(`totals: electric since precool end=${f3(totals.electric)} kJ, dew=${f3(totals.dew)} C, ` +
  `drained=${f3(totals.waterKg * 1000)} g`);
const waterIn = sourceVapor.wet + 0.45 * 0.014;
console.log(`water balance: in=${f3(waterIn * 1000)} g, drains+vapor out=${f3((totals.waterKg + totals.last.dryKg * totals.last.vapor) * 1000)} g`);

// 7. Receiving stations on the sealed gas, two independent 0.20 kg dry samples each
line();
for (const station of ['standard', 'pressure', 'hood']) {
  let log = openStation(seal, station);
  log = readPlate(log);                          // plate 1 really read
  const saved = pack('station', log);            // archive after first plate
  log = readPlate(unpack(saved).data);           // resume on another narrow screen
  for (const sample of log.samples) {
    console.log(`${station.padEnd(9)} plate ${sample.index + 1} T=${sample.target} C P=${sample.pressure} kPa ` +
      `condensate=${sample.waterKg === null ? 'unmeasured (blind)' : f3(sample.waterKg * 1000) + ' g'}`);
  }
  console.log(`${station.padEnd(9)} verdict: ${verdict(log)}`);
}

// 8. Forged archives must be rejected
line();
const good = readPlate(openStation(seal, 'standard'));
const forgedPressure = { ...good, station: 'pressure' };
const pressureLog = readPlate(readPlate(openStation(seal, 'pressure')));
const borrowed = { ...good, samples: [pressureLog.samples[0]] };
for (const [label, fake] of [['station pressure swapped', forgedPressure], ['sample borrowed from 115 kPa bench', borrowed]]) {
  try { unpack(pack('station', fake)); console.log(`${label}: NOT BLOCKED (failure)`); }
  catch (e) { console.log(`${label} blocked: ${e.message}`); }
}

// 9. Each station result is independently downloadable
line();
console.log('station CSV sample:');
console.log(plateCsv(readStation(seal, 'hood')).trim());
function readStation(s, st) { return readPlate(readPlate(openStation(s, st))); }
console.log('\nroute CSV header + early coil row:');
console.log(routeCsv(run).trim().split('\n').slice(0, 3).join('\n'));
