import { air, dewPoint, receiverDryKg, receiving } from './air.mjs';
import { cool } from './coil.mjs';

export function witness(inlet, target, dryKg = inlet.dryKg, pressure = inlet.pressure) {
  const loaded = air(dryKg, inlet.temperature, inlet.vapor, pressure);
  return { target, pressure, dew: dewPoint(loaded), ...cool(loaded, target) };
}

export function openStation(seal, station) {
  if (!Object.hasOwn(receiving, station)) throw new Error('Choose an installed receiving station.');
  return { seal, station, samples: [] };
}

export function readPlate(stationLog) {
  const { seal, station, samples } = stationLog;
  const config = receiving[station];
  const index = samples.length;
  if (index >= config.targets.length) throw new Error('Both witness plates have been checked.');
  const target = config.targets[index];
  const result = config.blind.includes(index) ? { target, pressure: config.pressure, waterKg: null }
    : witness(seal.run.steps.at(-1).outlet, target, receiverDryKg, config.pressure);
  return { ...stationLog, samples: [...samples, { index, ...result }] };
}

export function verdict(log) {
  if (log.samples.length !== 2 || log.samples.some(sample => sample.waterKg === null)) return 'Pending';
  return log.samples.every(sample => sample.waterKg <= .00015) ? 'Accepted' : 'Rejected';
}
