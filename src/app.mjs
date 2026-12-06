import { dewPoint, enthalpy, firstOutlet, receiving, sourceAir } from './air.mjs';
import { passStage, routesFrom, stageNames, stages, startRoute, summarize } from './route.mjs';
import { openStation, readPlate, verdict, witness } from './receiver.mjs';
import { pack, sealRoute, unpack } from './archive.mjs';
import { plateCsv, routeCsv, thermalImage } from './evidence.mjs';

const get = id => document.getElementById(id);
const fmt = (value, digits = 3) => value.toFixed(digits);
const mode = setting => setting === null ? 'bypass' : `${setting}°C`;
let run = startRoute('wet');
let ticket = null;
let seal = null;
let receiver = null;
let measured = null;

function notice(message, error = false) {
  const status = get('notice');
  status.textContent = message;
  status.dataset.error = error;
}

function safely(action) {
  return async event => {
    try {
      await action(event);
    } catch (error) {
      notice(error.message, true);
    }
  };
}

function download(name, data, type) {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

function save(name, kind, data) {
  download(`${name}.json`, pack(kind, data), 'application/json');
}

function row(tbody, cells) {
  const tr = tbody.insertRow();
  for (const data of cells) tr.insertCell().textContent = data;
}

function limits() {
  return { electric: get('energy').valueAsNumber, dew: get('dew').valueAsNumber };
}

function renderInlet() {
  const inlet = run.steps[0]?.outlet ?? sourceAir(run.source);
  const canvas = get('thermal');
  const pixels = thermalImage(inlet.temperature, canvas.width, canvas.height);
  canvas.getContext('2d').putImageData(new ImageData(pixels, canvas.width, canvas.height), 0, 0);
  get('temperature').textContent = `${fmt(inlet.temperature, 1)} °C`;
  get('witness-result').textContent = measured ? `${fmt(measured.waterKg * 1000, 6)} g collected` : '';
  get('inlet-read').textContent = run.steps.length ? `Precool recorded · ${fmt(inlet.vapor * 1000)} g/kg vapor · ${fmt(dewPoint(inlet))}°C dew point` : 'Inlet loaded at 30°C.';
  get('witness').disabled = get('png').disabled = !run.steps.length;
  get('prime').disabled = Boolean(run.steps.length);
}

function renderOrders() {
  const panel = get('orders');
  const next = get('next');
  const status = get('plan-status');
  panel.replaceChildren();
  next.textContent = '';
  get('advance').disabled = !ticket || !run.steps.length || run.steps.length === stages.length;
  if (!run.steps.length || run.steps.length === stages.length) {
    status.textContent = run.steps.length ? 'The seal is ready for the receiving station.' : 'Run the inlet precool to make a work order.';
    return;
  }
  let proposed;
  try {
    proposed = routesFrom(run, limits());
  } catch (error) {
    status.textContent = error.message;
    return;
  }
  status.textContent = `${proposed.allowed} of ${proposed.available} routes meet both limits.${proposed.allowed ? '' : ' No eligible work order.'}`;
  if (ticket) {
    const stage = stages[run.steps.length];
    const nextMode = stage === 'early' || stage === 'late' ? ` · ${mode(ticket.settings[0])}` : '';
    next.textContent = `Next: ${stageNames[stage]}${nextMode}`;
  }
  for (const proposal of proposed.frontier) {
    const line = document.createElement('div');
    line.className = 'order';
    const description = document.createElement('span');
    const settings = document.createElement('strong');
    settings.textContent = `${fmt(proposal.electric)} kJ · ${fmt(proposal.dew)}°C dew point`;
    const actions = proposal.settings.map((setting, index) => {
      const stage = stages[run.steps.length + index];
      return stage === 'early' || stage === 'late' ? `${stageNames[stage]} ${mode(setting)}` : stageNames[stage];
    }).join(' → ');
    description.append(settings, actions);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary';
    button.dataset.electric = fmt(proposal.electric);
    button.dataset.dew = fmt(proposal.dew);
    button.textContent = 'Use this route';
    button.onclick = () => {
      ticket = { settings: proposal.settings, caps: limits() };
      renderOrders();
      notice('Work order selected. Advance its next stage to record it.');
    };
    line.append(description, button);
    panel.append(line);
  }
}

function renderRun() {
  const steps = get('steps');
  steps.replaceChildren();
  for (const step of run.steps) {
    const name = ['early', 'late'].includes(step.stage) ? `${stageNames[step.stage]} · ${mode(step.setting)}` : stageNames[step.stage];
    row(steps, [name, `${fmt(step.inlet.temperature)} → ${fmt(step.outlet.temperature)}`, fmt(step.outlet.dryKg), fmt(step.outlet.vapor * 1000),
      `${fmt(enthalpy(step.inlet))} → ${fmt(enthalpy(step.outlet))}`,
      fmt(step.waterKg * 1000), fmt(step.heat), fmt(step.electric)]);
  }
  const stats = get('stats');
  stats.replaceChildren();
  if (run.steps.length) {
    const totals = summarize(run);
    for (const text of [`${fmt(totals.electric)} kJ since precool`, `${fmt(totals.dew)}°C dew point`, `${fmt(totals.waterKg * 1000)} g drained`]) {
      const stat = document.createElement('span');
      stat.className = 'stat';
      stat.textContent = text;
      stats.append(stat);
    }
  }
  get('save-source').disabled = get('export-route').disabled = !run.steps.length;
  get('save-seal').disabled = !seal;
  renderInlet();
  renderOrders();
}

function renderStation() {
  const table = get('reads');
  table.replaceChildren();
  get('attach').disabled = !seal;
  get('read').disabled = !receiver || receiver.samples.length === 2;
  get('save-station').disabled = get('export-station').disabled = !receiver?.samples.length;
  get('verdict').textContent = receiver ? verdict(receiver) : '';
  get('receiver-label').textContent = receiver ? `${seal.id} · ${receiving[receiver.station].pressure} kPa · ${receiver.samples.length} of 2 plates checked`
    : seal ? `${seal.id} ready to inspect.` : 'Open a sealed sample or finish a work order.';
  receiver?.samples.forEach(sample => row(table, [sample.index + 1, `${sample.target}°C`, `${sample.pressure} kPa`,
    sample.waterKg === null ? 'Unmeasured' : `${fmt(sample.waterKg * 1000, 6)} g`]));
}

function render() {
  renderRun();
  renderStation();
}

get('reset').onclick = () => {
  run = startRoute(get('source').value);
  seal = receiver = ticket = measured = null;
  render();
  notice('A new inlet sample is loaded.');
};
get('prime').onclick = safely(() => {
  run = passStage(run);
  render();
  notice(`Precool recorded at ${firstOutlet}°C.`);
});
get('witness').onclick = safely(() => {
  measured = witness(run.steps[0].outlet, 18);
  renderInlet();
  notice('The witness plate weighed a separate inlet sample.');
});
get('png').onclick = () => get('thermal').toBlob(blob => download('inlet-thermal.png', blob, 'image/png'));
get('advance').onclick = safely(() => {
  const { settings, caps } = ticket;
  run = passStage(run, settings[0]);
  ticket = settings.length > 1 ? { settings: settings.slice(1), caps } : null;
  if (run.steps.length === stages.length) seal = sealRoute(run);
  render();
  notice(`${stageNames[run.steps.at(-1).stage]} recorded.`);
});
for (const id of ['energy', 'dew']) get(id).oninput = () => {
  if (ticket) {
    const caps = limits();
    let permitted = false;
    try {
      permitted = routesFrom(run, caps).frontier.some(item => JSON.stringify(item.settings) === JSON.stringify(ticket.settings));
    } catch {
      // The order panel shows any input error.
    }
    if (permitted) ticket = { ...ticket, caps };
    else {
      ticket = null;
      notice('Changed limits cleared the chosen order. Recorded stages remain on the bench.');
    }
  }
  renderOrders();
};
get('save-source').onclick = () => save(`dew-${run.steps.length}-stages`, 'source', { run, ticket });
get('export-route').onclick = () => download('dew-balance.csv', routeCsv(run), 'text/csv');
get('save-seal').onclick = () => save(seal.id, 'seal', seal);
get('attach').onclick = safely(() => {
  receiver = openStation(seal, get('station').value);
  renderStation();
  notice(`This station is ready for ${seal.id}.`);
});
get('read').onclick = safely(() => {
  receiver = readPlate(receiver);
  renderStation();
  notice(`Plate ${receiver.samples.length} checked.`);
});
get('save-station').onclick = () => save(`${seal.id}-${receiver.station}-${receiver.samples.length}`, 'station', receiver);
get('export-station').onclick = () => download(`${seal.id}-${receiver.station}.csv`, plateCsv(receiver), 'text/csv');
get('open').onchange = safely(async () => {
  const input = get('open');
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  const opened = unpack(await file.text());
  receiver = ticket = measured = null;
  if (opened.kind === 'source') {
    ({ run, ticket } = opened.data);
    seal = run.steps.length === stages.length ? sealRoute(run) : null;
    if (ticket) {
      get('energy').value = ticket.caps.electric;
      get('dew').value = ticket.caps.dew;
    }
  } else {
    receiver = opened.kind === 'station' ? opened.data : null;
    seal = receiver?.seal ?? opened.data;
    run = seal.run;
    if (receiver) get('station').value = receiver.station;
  }
  get('source').value = run.source;
  render();
  notice(`Opened ${opened.kind} file from ${file.name}.`);
});
render();
