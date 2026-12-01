// Gamepad API -> standart düğme dizisi.
// mapping === 'standard' masaüstü Chrome.
// mapping boşsa Tesla / Linux ham düzeni (Chromium DualSense ve XInput eşlemesi).

export function detectControllerKind(id = '') {
  const s = String(id || '').toLowerCase();
  if (/dualsense|0ce6|0df2|playstation 5|ps5/.test(s)) return 'dualsense';
  if (/dualshock|05c4|09cc|playstation 4|ps4|wireless controller/.test(s)) return 'ds4';
  if (/xbox series|0b12|0b13|series x|series s/.test(s)) return 'xbox-series';
  if (/xbox one|02ea|02d1|02ff|02fd|0b20/.test(s)) return 'xbox-one';
  if (/xbox|x-box|xinput|045e|hid-compliant game controller/.test(s)) return 'xbox-360';
  return 'generic';
}

function buttonValue(buttons, index) {
  const item = buttons?.[index];
  if (typeof item === 'number') return clamp01(item);
  if (typeof item === 'boolean') return item ? 1 : 0;
  if (item && typeof item === 'object') {
    const value = Number(item.value);
    if (Number.isFinite(value)) return clamp01(value);
    return item.pressed ? 1 : 0;
  }
  return 0;
}

function axisValue(axes, index, fallback = 0) {
  const value = Number(axes?.[index]);
  if (!Number.isFinite(value)) return fallback;
  return Math.max(-1, Math.min(1, value));
}

function clamp01(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function triggerFromAxis(value) {
  return clamp01((value + 1) / 2);
}

function hatButtons(axes, xIndex, yIndex) {
  const x = axisValue(axes, xIndex, 0);
  const y = axisValue(axes, yIndex, 0);
  return {
    up: y < -0.5 ? 1 : 0,
    down: y > 0.5 ? 1 : 0,
    left: x < -0.5 ? 1 : 0,
    right: x > 0.5 ? 1 : 0,
  };
}

function blankButtons() {
  return Array(18).fill(0);
}

function fromStandard(pad, kind) {
  const buttons = blankButtons();
  for (let i = 0; i < 18; i += 1) buttons[i] = buttonValue(pad.buttons, i);
  const axes = [
    axisValue(pad.axes, 0),
    axisValue(pad.axes, 1),
    axisValue(pad.axes, 2),
    axisValue(pad.axes, 3),
  ];
  let lt = buttons[6];
  let rt = buttons[7];
  // Tesla bazen standard der, tetikleri ise yalnızca eksende bırakır.
  if ((kind === 'dualsense' || kind === 'ds4') && lt < 0.02 && rt < 0.02 && (pad.axes?.length || 0) >= 5) {
    const altLt = triggerFromAxis(axisValue(pad.axes, 3, -1));
    const altRt = triggerFromAxis(axisValue(pad.axes, 4, -1));
    if (altLt > 0.04 || altRt > 0.04) {
      lt = altLt;
      rt = altRt;
      buttons[6] = lt;
      buttons[7] = rt;
    }
  }
  return finish(kind, 'standard', buttons, axes, lt, rt, pad);
}

function fromPlayStationRaw(pad, kind) {
  const buttons = blankButtons();
  buttons[0] = buttonValue(pad.buttons, 1);
  buttons[1] = buttonValue(pad.buttons, 2);
  buttons[2] = buttonValue(pad.buttons, 0);
  buttons[3] = buttonValue(pad.buttons, 3);
  buttons[4] = buttonValue(pad.buttons, 4);
  buttons[5] = buttonValue(pad.buttons, 5);
  const lt = triggerFromAxis(axisValue(pad.axes, 3, -1));
  const rt = triggerFromAxis(axisValue(pad.axes, 4, -1));
  buttons[6] = lt;
  buttons[7] = rt;
  buttons[8] = buttonValue(pad.buttons, 8);
  buttons[9] = buttonValue(pad.buttons, 9);
  buttons[10] = buttonValue(pad.buttons, 10);
  buttons[11] = buttonValue(pad.buttons, 11);
  const hat = hatButtons(pad.axes, 6, 7);
  buttons[12] = hat.up;
  buttons[13] = hat.down;
  buttons[14] = hat.left;
  buttons[15] = hat.right;
  buttons[16] = buttonValue(pad.buttons, 12);
  buttons[17] = buttonValue(pad.buttons, 13);
  const axes = [
    axisValue(pad.axes, 0),
    axisValue(pad.axes, 1),
    axisValue(pad.axes, 2),
    axisValue(pad.axes, 5),
  ];
  return finish(kind, 'tesla-playstation', buttons, axes, lt, rt, pad);
}

function fromXInputRaw(pad, kind) {
  const buttons = blankButtons();
  buttons[0] = buttonValue(pad.buttons, 0);
  buttons[1] = buttonValue(pad.buttons, 1);
  buttons[2] = buttonValue(pad.buttons, 2);
  buttons[3] = buttonValue(pad.buttons, 3);
  buttons[4] = buttonValue(pad.buttons, 4);
  buttons[5] = buttonValue(pad.buttons, 5);
  const lt = triggerFromAxis(axisValue(pad.axes, 2, -1));
  const rt = triggerFromAxis(axisValue(pad.axes, 5, -1));
  buttons[6] = lt;
  buttons[7] = rt;
  buttons[8] = buttonValue(pad.buttons, 6);
  buttons[9] = buttonValue(pad.buttons, 7);
  buttons[10] = buttonValue(pad.buttons, 9);
  buttons[11] = buttonValue(pad.buttons, 10);
  const hat = hatButtons(pad.axes, 6, 7);
  buttons[12] = hat.up;
  buttons[13] = hat.down;
  buttons[14] = hat.left;
  buttons[15] = hat.right;
  buttons[16] = buttonValue(pad.buttons, 8);
  const axes = [
    axisValue(pad.axes, 0),
    axisValue(pad.axes, 1),
    axisValue(pad.axes, 3),
    axisValue(pad.axes, 4),
  ];
  return finish(kind, 'xinput-raw', buttons, axes, lt, rt, pad);
}

function finish(kind, mapping, buttons, axes, lt, rt, pad) {
  return {
    kind,
    mapping,
    buttons,
    axes,
    triggers: [lt, rt],
    gyro: Array.isArray(pad.gyro) ? pad.gyro.slice(0, 3).map(Number) : null,
    accel: Array.isArray(pad.accel) ? pad.accel.slice(0, 3).map(Number) : null,
    touch: Array.isArray(pad.touch) ? pad.touch : null,
  };
}

export function normalizeGamepad(pad) {
  if (!pad) {
    return finish('generic', 'empty', blankButtons(), [0, 0, 0, 0], 0, 0, {});
  }
  const kind = pad.kind || detectControllerKind(pad.id);
  const mapping = pad.mapping || '';
  if (mapping === 'standard') return fromStandard(pad, kind);
  if (kind === 'dualsense' || kind === 'ds4') return fromPlayStationRaw(pad, kind);
  return fromXInputRaw(pad, kind === 'generic' ? 'xbox-360' : kind);
}

export function hintFaces(kind) {
  if (kind === 'dualsense' || kind === 'ds4') {
    return [
      { id: 'cross', text: '✕', label: 'Seç' },
      { id: 'square', text: '□', label: 'Ayarlar' },
      { id: 'triangle', text: '△', label: 'Yenile' },
      { id: 'circle', text: '○', label: 'Geri' },
    ];
  }
  return [
    { id: 'a', text: 'A', label: 'Seç' },
    { id: 'x', text: 'X', label: 'Ayarlar' },
    { id: 'y', text: 'Y', label: 'Yenile' },
    { id: 'b', text: 'B', label: 'Geri' },
  ];
}

export function controllerLabel(kind) {
  switch (kind) {
    case 'dualsense': return 'DualSense';
    case 'ds4': return 'DualShock 4';
    case 'xbox-one': return 'Xbox One';
    case 'xbox-series': return 'Xbox Series';
    case 'xbox-360': return 'Xbox 360';
    default: return 'Oyun kolu';
  }
}
