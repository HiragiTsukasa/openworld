// MUGEN CITY — 'fly' player state for the flight / noclip cheats (module `sandbox`).
// Stick = horizontal move relative to the camera, jump = up, crouch = down, sprint = fast.
// With the noclip cheat the capsule moves straight through everything (kinematic body set
// directly); otherwise it slides along walls through player.move().

import { G } from '../core/game.js';

let off = 0; // capsule centre height above the feet
const _t = { x: 0, y: 0, z: 0 };

function damp(a, b, k, dt) {
  return a + (b - a) * (1 - Math.exp(-k * dt));
}

export const flyState = {
  canInterrupt: true,
  enter(params, prev, p) {
    const m = p.motion;
    if (m) {
      m.vy = Math.max(0, m.vy || 0);
    }
    if (p.body) off = p.body.translation().y - p.pos.y;
    if (p.character) p.character.setState('swimIdle');
    if (G.input && G.input.setActionLabel) {
      G.input.setActionLabel('jump', { label: '上昇', icon: 'arrow_up' });
      G.input.setActionLabel('crouch', { label: '下降', icon: 'arrow_down' });
    }
    p._flyAnim = '';
  },
  exit(next, p) {
    const m = p.motion;
    if (m) {
      if ('fallSpeed' in m) m.fallSpeed = 0;
      if ('fallStartY' in m) m.fallStartY = p.pos.y;
      if ('fallGrace' in m) m.fallGrace = 2.5;
    }
    if (G.input && G.input.setActionLabel) {
      G.input.setActionLabel('jump', null);
      G.input.setActionLabel('crouch', null);
    }
    // leaving flight in mid-air: the cheat follows the state
    const sb = G.sandbox;
    if (sb && sb.cheats && sb.cheats.flight && next !== 'vehicle' && next !== 'dead' && next !== 'ragdoll' && next !== 'busted' && next !== 'cutscene' && next !== 'drone') {
      /* setState('foot') from elsewhere (teleport, respawn) — enforce() brings flight back */
    }
  },
  fixedUpdate(dt, p) {
    const input = G.input;
    const m = p.motion;
    const can = p.controlEnabled !== false && input.context !== 'menu';
    let mx = can ? input.move.x : 0;
    let my = can ? input.move.y : 0;
    const mag = Math.min(1, Math.hypot(mx, my));
    const camYaw = G.cameraRig ? G.cameraRig.yaw : p.yaw;
    const fx = Math.sin(camYaw);
    const fz = Math.cos(camYaw);
    const sc = p.scale || 1;
    const fast = can && input.btn('sprint').down;
    const sp = (fast ? 46 : 17) * Math.sqrt(sc);
    const wx = (fx * my - fz * mx) * sp;
    const wz = (fz * my + fx * mx) * sp;
    const up = can && input.btn('jump').down ? 1 : 0;
    const down = can && input.btn('crouch').down ? 1 : 0;
    const wy = (up - down) * (fast ? 26 : 11);
    m.vx = damp(m.vx || 0, wx, 4, dt);
    m.vz = damp(m.vz || 0, wz, 4, dt);
    m.vy = damp(m.vy || 0, wy, 5, dt);
    if (mag > 0.15) {
      const want = Math.atan2(m.vx, m.vz);
      let d = want - p.yaw;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      p.yaw += d * Math.min(1, dt * 8);
    }
    const sb = G.sandbox;
    const noclip = !!(sb && sb.cheats && sb.cheats.noclip);
    if (noclip && p.body) {
      const L = 8160;
      p.pos.x = Math.max(-L, Math.min(L, p.pos.x + m.vx * dt));
      p.pos.y = Math.max(-60, Math.min(3000, p.pos.y + m.vy * dt));
      p.pos.z = Math.max(-L, Math.min(L, p.pos.z + m.vz * dt));
      _t.x = p.pos.x;
      _t.y = p.pos.y + off;
      _t.z = p.pos.z;
      p.body.setNextKinematicTranslation(_t);
      p.velocity.set(m.vx, m.vy, m.vz);
      p.grounded = false;
    } else {
      p.move(m.vx * dt, m.vy * dt, m.vz * dt, dt);
      // landed while pushing down → stand (flight stays armed: lift off again with jump)
    }
    if ('fallSpeed' in m) m.fallSpeed = 0;
    if ('fallStartY' in m) m.fallStartY = p.pos.y;
  },
  update(dt, p) {
    const ch = p.character;
    if (!ch) return;
    const m = p.motion;
    const hs = Math.hypot(m.vx || 0, m.vz || 0);
    const want = hs > 9 ? 'skydive' : hs > 1.5 ? 'swim' : 'swimIdle';
    if (want !== p._flyAnim) {
      p._flyAnim = want;
      ch.setState(want);
    }
    ch.setParams({ speed: Math.min(hs, 6), lean: 0 });
    // pitch the body into the direction of travel
    const g = ch.group;
    if (g) g.rotation.x = want === 'skydive' ? 0 : -Math.min(0.5, hs * 0.03);
  },
};
