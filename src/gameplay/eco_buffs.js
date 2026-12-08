// MUGEN CITY — temporary food / drink effects (helper of economy.js → G.economy.buffs).
//
// buffs.add(name, {duration, rate, label, icon})   name: 'regen' (rate hp/s), 'stamina' (infinite
//   stamina), 'drunk' (amount 0..1.5 per drink, decays), 'luck' (casino), 'calm' (police notice)
// buffs.has(name), level(name), list() → [{name, label, icon, left}], clear(name), reset()
// Drunk: camera roll / yaw sway applied after the camera rig (lateUpdate), a little post blur,
// stumbles when very drunk. Event `buff:change {name, active}`.

import { G } from '../core/game.js';
import { toast } from './eco_util.js';

const LABELS = {
  regen: { label: '回復', icon: 'heart' },
  stamina: { label: 'スタミナ無限', icon: 'bolt' },
  drunk: { label: 'ほろ酔い', icon: 'glass' },
  luck: { label: '幸運', icon: 'star' },
  calm: { label: '落ち着き', icon: 'eye_off' },
};

const active = new Map(); // name → {until, rate, amount, label, icon, owned}
const ev = { name: '', active: false };
const drunk = { level: 0, t: 0, blurSet: 0, stumbleT: 0 };

function now() {
  return G.time ? G.time.game : 0;
}

function emitChange(name, on) {
  ev.name = name;
  ev.active = on;
  G.events.emit('buff:change', ev);
}

export const buffs = {
  /**
   * add(name, {duration (s), rate, amount, label, icon, silent}) → true. Re-adding extends the
   * duration (the longer one wins); 'drunk' stacks its amount.
   */
  add(name, opts) {
    const o = opts || {};
    if (name === 'drunk') {
      const before = drunk.level;
      drunk.level = Math.min(1.6, drunk.level + (o.amount > 0 ? o.amount : 0.35));
      if (before <= 0.01) {
        emitChange('drunk', true);
        if (!o.silent) toast('酔いがまわってきた…', 'info', 'glass');
      }
      return true;
    }
    const dur = Math.max(1, Number(o.duration) || 60);
    const meta = LABELS[name] || { label: o.label || name, icon: o.icon || 'star' };
    const cur = active.get(name);
    const until = now() + dur;
    if (cur) {
      cur.until = Math.max(cur.until, until);
      if (o.rate > cur.rate) cur.rate = o.rate;
      return true;
    }
    const rec = { until, rate: Number(o.rate) || 0, label: o.label || meta.label, icon: o.icon || meta.icon, owned: false };
    if (name === 'stamina' && G.player && G.player.setAbility) {
      const ab = G.player.abilities || {};
      if (!ab.infiniteStamina) {
        G.player.setAbility('infiniteStamina', true);
        rec.owned = true;
      }
    }
    active.set(name, rec);
    emitChange(name, true);
    if (!o.silent) toast(rec.label + '(' + Math.round(dur) + '秒)', 'good', rec.icon);
    return true;
  },

  /** has(name) → bool */
  has(name) {
    return name === 'drunk' ? drunk.level > 0.01 : active.has(name);
  },

  /** level(name) → drunk level (0..1.6) / seconds left for others */
  level(name) {
    if (name === 'drunk') return drunk.level;
    const r = active.get(name);
    return r ? Math.max(0, r.until - now()) : 0;
  },

  /** list() → [{name, label, icon, left}] */
  list() {
    const out = [];
    const t = now();
    for (const [name, r] of active) out.push({ name, label: r.label, icon: r.icon, left: Math.max(0, Math.round(r.until - t)) });
    if (drunk.level > 0.01) out.push({ name: 'drunk', label: drunk.level > 1 ? '泥酔' : 'ほろ酔い', icon: 'glass', left: Math.round(drunk.level / 0.012) });
    return out;
  },

  /** clear(name) */
  clear(name) {
    if (name === 'drunk') {
      if (drunk.level > 0) {
        drunk.level = 0;
        this._endDrunk();
      }
      return;
    }
    const r = active.get(name);
    if (!r) return;
    active.delete(name);
    if (name === 'stamina' && r.owned && G.player && G.player.setAbility) G.player.setAbility('infiniteStamina', false);
    emitChange(name, false);
  },

  reset() {
    for (const name of Array.from(active.keys())) this.clear(name);
    this.clear('drunk');
  },

  _endDrunk() {
    const post = G.renderer && G.renderer.post;
    if (post && drunk.blurSet > 0) {
      post.set('blur', 0);
      drunk.blurSet = 0;
    }
    emitChange('drunk', false);
  },

  init() {
    G.events.on('player:died', () => this.reset());
    G.events.on('player:busted', () => this.clear('drunk'));
  },

  update(dt) {
    const p = G.player;
    if (active.size) {
      const t = now();
      for (const [name, r] of active) {
        if (t >= r.until) {
          this.clear(name);
          continue;
        }
        if (name === 'regen' && p && p.health > 0 && p.health < p.maxHealth && p.heal) p.heal(r.rate * dt);
      }
    }
    if (drunk.level > 0) {
      drunk.level = Math.max(0, drunk.level - dt * 0.012);
      drunk.t += dt;
      const post = G.renderer && G.renderer.post;
      if (post) {
        const want = Math.round(Math.min(1, drunk.level) * 0.45 * 100) / 100;
        if (want !== drunk.blurSet) {
          post.set('blur', want);
          drunk.blurSet = want;
        }
      }
      // very drunk: the odd stumble on foot
      if (drunk.level > 1.25 && p && p.state === 'foot' && p.ragdoll) {
        drunk.stumbleT += dt;
        if (drunk.stumbleT > 9) {
          drunk.stumbleT = 0;
          if (Math.random() < 0.35) p.ragdoll({ duration: 1.2 });
        }
      }
      if (drunk.level <= 0) this._endDrunk();
    }
  },

  lateUpdate() {
    if (drunk.level <= 0.01) return;
    const cam = G.camera;
    const rig = G.cameraRig;
    if (!cam || (rig && rig.mode && !/^(follow|aim|first|vehicle)$/.test(rig.mode))) return;
    const a = Math.min(1, drunk.level);
    const t = drunk.t;
    cam.rotateZ(Math.sin(t * 0.9) * 0.07 * a + Math.sin(t * 2.3) * 0.015 * a);
    cam.rotateY(Math.sin(t * 0.63 + 1.3) * 0.035 * a);
    cam.rotateX(Math.sin(t * 0.77 + 0.4) * 0.02 * a);
  },

  save() {
    const t = now();
    const out = { drunk: Math.round(drunk.level * 100) / 100, list: {} };
    for (const [name, r] of active) out.list[name] = { left: Math.max(0, r.until - t), rate: r.rate };
    return out;
  },

  load(d) {
    this.reset();
    if (!d) return;
    if (d.list) for (const name in d.list) {
      const r = d.list[name];
      if (r && r.left > 1) this.add(name, { duration: r.left, rate: r.rate, silent: true });
    }
    if (d.drunk > 0) this.add('drunk', { amount: Math.min(1.6, d.drunk), silent: true });
  },
};
