import { dewPoint, enthalpy } from './air.mjs';

export function thermalImage(temperature, width, height) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const inside = x >= 5 && x < width - 5 && y >= 4 && y < height - 4;
    const cursor = (y * width + x) * 4;
    const pattern = (x % 8 === 0 || y % 8 === 0) ? 12 : 0;
    pixels.set(inside ? [38 + temperature * 6 + pattern, 72 + temperature * 3, 181 - temperature * 3, 255] : [26, 34, 45, 255], cursor);
  }
  return pixels;
}

export function routeCsv(run) {
  const columns = 'stage,setting_c,dry_in_kg,added_dry_kg,dry_out_kg,source_c,outlet_c,in_vapor_ratio,added_vapor_ratio,outlet_vapor_ratio,in_h_kj_per_kg,added_h_kj_per_kg,outlet_h_kj_per_kg,water_kg,liquid_enthalpy_kj,cooled_or_heated_kj,incremental_electric_kj,outlet_dew_c';
  const rows = run.steps.map(step => [step.stage, step.setting ?? '', step.inlet.dryKg, step.addition?.dryKg ?? '',
    step.outlet.dryKg, step.inlet.temperature, step.outlet.temperature, step.inlet.vapor, step.addition?.vapor ?? '',
    step.outlet.vapor, enthalpy(step.inlet), step.addition ? enthalpy(step.addition) : '', enthalpy(step.outlet),
    step.waterKg, step.liquidHeat, step.heat, step.electric, dewPoint(step.outlet)].join(','));
  return [columns, ...rows].join('\n') + '\n';
}

export function plateCsv(log) {
  const rows = log.samples.map(read => [log.seal.id, log.station, read.index + 1, read.target, read.pressure, read.inlet?.dryKg ?? '',
    read.inlet?.vapor ?? '', read.dew ?? '', read.waterKg === null ? '' : read.waterKg * 1000, read.waterKg === null ? 'unmeasured' : 'measured'].join(','));
  return ['seal,station,plate,target_c,pressure_kpa,dry_kg,vapor_ratio,dew_c,condensate_g,state', ...rows].join('\n') + '\n';
}
