export const sourcePressure = 101.325;
export const sourceVapor = { wet: .018, dry: .011 };
export const makeup = { dryKg: .45, temperature: 23, vapor: .014, pressure: sourcePressure };
export const firstOutlet = 24;
export const receiverDryKg = .20;
export const earlySettings = [null, 18, 15, 12, 9];
export const lateSettings = [null, 16, 13, 10, 7];
export const receiving = {
  standard: { pressure: sourcePressure, targets: [19, 15], blind: [] },
  pressure: { pressure: 115, targets: [19, 15], blind: [] },
  hood: { pressure: sourcePressure, targets: [19, 15], blind: [1] }
};

export function air(dryKg, temperature, vapor, pressure = sourcePressure) {
  if (![dryKg, temperature, vapor, pressure].every(Number.isFinite) || dryKg <= 0 || vapor <= 0 ||
      temperature <= 0 || temperature > 50 || pressure < 80 || pressure > 140) {
    throw new Error('Air needs a positive dry mass, temperature, vapor ratio, and working pressure.');
  }
  return { dryKg, temperature, vapor, pressure };
}

export function saturationPressure(temperature) {
  return 0.61094 * Math.exp(17.625 * temperature / (temperature + 243.04));
}

export function saturationRatio(temperature, pressure) {
  const partial = saturationPressure(temperature);
  return 0.621945 * partial / (pressure - partial);
}

export function dewPoint(state) {
  const vaporPressure = state.pressure * state.vapor / (0.621945 + state.vapor);
  const ratio = Math.log(vaporPressure / 0.61094);
  return 243.04 * ratio / (17.625 - ratio);
}

export function enthalpy(state) {
  const { temperature, vapor } = state;
  return 1.006 * temperature + vapor * (2501 + 1.86 * temperature);
}

export function sourceAir(source) {
  if (!Object.hasOwn(sourceVapor, source)) throw new Error('Choose either inlet sample.');
  return air(1, 30, sourceVapor[source]);
}
