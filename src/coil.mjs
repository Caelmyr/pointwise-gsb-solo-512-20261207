import { air, enthalpy, saturationRatio } from './air.mjs';

export function cool(inlet, target) {
  if (!Number.isFinite(target) || target > inlet.temperature) throw new Error('A cooling coil cannot heat the arriving air.');
  const vapor = Math.min(inlet.vapor, saturationRatio(target, inlet.pressure));
  const outlet = air(inlet.dryKg, target, vapor, inlet.pressure);
  const waterKg = inlet.dryKg * (inlet.vapor - vapor);
  const liquidHeat = 4.186 * target * waterKg;
  const extracted = inlet.dryKg * (enthalpy(inlet) - enthalpy(outlet)) - liquidHeat;
  return { inlet, outlet, waterKg, liquidHeat, heat: extracted };
}

export function bypass(inlet) {
  return { inlet, outlet: inlet, waterKg: 0, liquidHeat: 0, heat: 0 };
}

export function reheat(inlet, target) {
  if (!Number.isFinite(target) || target < inlet.temperature) throw new Error('The reheater cannot cool its inlet.');
  const outlet = air(inlet.dryKg, target, inlet.vapor, inlet.pressure);
  return { ...bypass(inlet), outlet, heat: inlet.dryKg * (enthalpy(outlet) - enthalpy(inlet)) };
}
