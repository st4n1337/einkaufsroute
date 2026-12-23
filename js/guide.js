// Turn-by-turn hints derived from grid paths. Screen coordinates: x to the right, y down.
import { simplifyPath } from './router.js';

export function vec(a, b) {
  return [b[0] - a[0], b[1] - a[1]];
}

function len(v) {
  return Math.hypot(v[0], v[1]);
}

// Direction of travel at the end of a path (smoothed over the last few cells).
export function arrivalHeading(path) {
  if (!path || path.length < 2) return null;
  const end = path[path.length - 1];
  const from = path[Math.max(0, path.length - 4)];
  const v = vec(from, end);
  return len(v) ? v : null;
}

export function relativeTurn(heading, v) {
  if (!heading || !len(v)) return 'straight';
  const dot = heading[0] * v[0] + heading[1] * v[1];
  const cross = heading[0] * v[1] - heading[1] * v[0];
  const ang = Math.abs(Math.atan2(cross, dot)) * 180 / Math.PI;
  if (ang < 35) return 'straight';
  if (ang > 145) return 'back';
  return cross > 0 ? 'right' : 'left';
}

const TURN_TEXT = { straight: 'Geradeaus', left: 'Links abbiegen', right: 'Rechts abbiegen', back: 'Umdrehen' };
const THEN_TEXT = { straight: 'dann geradeaus', left: 'dann links', right: 'dann rechts', back: 'dann zurück' };

// Which side the zone lies on when you arrive, relative to the arrival heading.
export function sideOf(heading, anchor, rect) {
  if (!heading || !rect) return null;
  const cx = (rect[0] + rect[2]) / 2, cy = (rect[1] + rect[3]) / 2;
  const v = [cx - (anchor[0] + 0.5), cy - (anchor[1] + 0.5)];
  const cross = heading[0] * v[1] - heading[1] * v[0];
  const dot = heading[0] * v[0] + heading[1] * v[1];
  if (Math.abs(cross) < 0.8) return dot >= 0 ? 'ahead' : 'behind';
  return cross > 0 ? 'right' : 'left';
}

const SIDE_TEXT = { left: 'links', right: 'rechts', ahead: 'vor dir', behind: 'hinter dir' };

// heading: current direction (null = unknown). path: cells from current position to target.
export function hint(heading, path, zone) {
  const simple = simplifyPath(path);
  const meters = Math.max(1, Math.round(pathLength(path)));
  if (simple.length < 2) {
    return { turn: 'straight', title: 'Du bist schon da', detail: zone ? zone.label : '', meters: 0 };
  }
  // Skip tiny first segments (< 2 m) so the first instruction is meaningful.
  let i = 1;
  while (i < simple.length - 1 && len(vec(simple[0], simple[i])) < 2) i++;
  const first = vec(simple[0], simple[i]);
  const h = heading || [0, -1];
  const turn = relativeTurn(h, first);
  let thenTurn = null;
  if (i < simple.length - 1) {
    const second = vec(simple[i], simple[i + 1]);
    if (len(second) >= 2) thenTurn = relativeTurn(first, second);
  }
  let title = TURN_TEXT[turn];
  if (thenTurn && thenTurn !== 'back') title += ', ' + THEN_TEXT[thenTurn];
  const arrive = arrivalHeading(path);
  const side = zone ? sideOf(arrive, zone.anchor, zone.rect) : null;
  const detail = zone ? zone.label + (side ? ', ' + SIDE_TEXT[side] : '') : '';
  return { turn, thenTurn, title, detail, side, meters, headingKnown: !!heading };
}

export function pathLength(path) {
  let m = 0;
  for (let k = 1; k < (path || []).length; k++) m += len(vec(path[k - 1], path[k]));
  return m;
}
