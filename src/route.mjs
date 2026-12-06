import { air, dewPoint, earlySettings, enthalpy, firstOutlet, lateSettings, makeup, saturationRatio, sourceAir } from './air.mjs';
import { bypass, cool, reheat } from './coil.mjs';

export const stages = ['prime', 'early', 'mix', 'late', 'reheat'];
export const stageNames = { prime: 'Inlet precool', early: 'Early coil', mix: 'Makeup mixer', late: 'Late coil', reheat: 'Reheater' };

export function startRoute(source) {
  sourceAir(source);
  return { source, steps: [] };
}

export function mix(inlet, addition) {
  if (inlet.pressure !== addition.pressure) throw new Error('Both inlet streams must share the mixing pressure.');
  const dryKg = inlet.dryKg + addition.dryKg;
  const vapor = (inlet.dryKg * inlet.vapor + addition.dryKg * addition.vapor) / dryKg;
  const specificHeat = (inlet.dryKg * enthalpy(inlet) + addition.dryKg * enthalpy(addition)) / dryKg;
  const temperature = (specificHeat - 2501 * vapor) / (1.006 + 1.86 * vapor);
  if (vapor > saturationRatio(temperature, inlet.pressure) + 1e-10) throw new Error('This makeup combination would produce fog before the outlet.');
  return { ...bypass(inlet), outlet: air(dryKg, temperature, vapor, inlet.pressure), addition };
}

export function passStage(run, setting = null) {
  const stage = stages[run.steps.length];
  if (stage !== 'prime' && run.source !== 'wet') {
    throw new Error('The main drying line continues only from the genuinely precooled 18 g/kg wet original.');
  }
  const inlet = run.steps.at(-1)?.outlet ?? sourceAir(run.source);
  let read;
  let electric = 0;
  switch (stage) {
    case 'prime':
      if (setting !== null) throw new Error('Precool uses its fixed setpoint.');
      read = cool(inlet, firstOutlet);
      break;
    case 'early':
    case 'late': {
      const early = stage === 'early';
      if (!(early ? earlySettings : lateSettings).includes(setting)) throw new Error('Choose a marked coil setting.');
      read = setting === null ? bypass(inlet) : cool(inlet, setting);
      electric = read.heat / (early ? 2.8 : 1.9);
      break;
    }
    case 'mix':
      if (setting !== null) throw new Error('The mixer uses its fixed makeup supply.');
      read = mix(inlet, makeup);
      break;
    case 'reheat':
      if (setting !== null) throw new Error('The heater uses its fixed setpoint.');
      read = reheat(inlet, firstOutlet);
      electric = read.heat / .97;
      break;
    default:
      throw new Error('All five stages have been recorded.');
  }
  return { ...run, steps: [...run.steps, { stage, setting, ...read, electric }] };
}

export function replayRoute(source, settings) {
  return settings.reduce((run, setting) => passStage(run, setting), startRoute(source));
}

export function summarize(run) {
  const last = run.steps.at(-1)?.outlet ?? sourceAir(run.source);
  return {
    electric: run.steps.reduce((amount, step) => amount + step.electric, 0),
    waterKg: run.steps.reduce((amount, step) => amount + step.waterKg, 0),
    dew: dewPoint(last), last
  };
}

function compare(a, b) {
  return Math.abs(a - b) < 1e-8 ? 0 : Math.sign(a - b);
}

function dominates(a, b) {
  const electricity = compare(a.electric, b.electric);
  const moisture = compare(a.dew, b.dew);
  return electricity <= 0 && moisture <= 0 && (electricity < 0 || moisture < 0);
}

export function routesFrom(run, caps) {
  if (!run.steps.length) throw new Error('Record the inlet precool before opening an order.');
  if (![caps.electric, caps.dew].every(Number.isFinite) || caps.electric < 0) throw new Error('Enter a nonnegative energy limit and a dew point.');
  const candidates = [];
  function extend(part) {
    const stage = stages[part.steps.length];
    if (!stage) {
      const settings = part.steps.slice(run.steps.length).map(step => step.setting);
      candidates.push({ settings, ...summarize(part) });
      return;
    }
    const currentTemperature = part.steps.at(-1).outlet.temperature;
    const settings = stage === 'early' ? earlySettings : stage === 'late' ? lateSettings : [null];
    for (const value of settings) if (value === null || value <= currentTemperature) extend(passStage(part, value));
  }
  extend(run);
  const eligible = candidates.filter(result => compare(result.electric, caps.electric) <= 0 && compare(result.dew, caps.dew) <= 0);
  const frontier = eligible.filter(result => !eligible.some(other => dominates(other, result)))
    .sort((a, b) => compare(a.electric, b.electric) || compare(a.dew, b.dew));
  return { available: candidates.length, allowed: eligible.length, frontier };
}
