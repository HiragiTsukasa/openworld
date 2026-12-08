// MUGEN CITY — sandbox object inspector (module `sandbox`): tap any entity (inspect mode) →
// panel with name, health, owner, speed and actions: freeze, delete, clone, set on fire,
// make huge / tiny, attach balloons, launch. Balloons lift bodies and hold people / animals
// in the air for 22 s (≤ 6 at a time), then pop.

import * as THREE from 'three';
import { G, reportError } from '../core/game.js';

const _imp = { x: 0, y: 0, z: 0 };
const _v = new THREE.Vector3();
const MAX_BALLOONS = 6;

const TYPE_LABEL = { vehicle: '乗り物', npc: '人', animal: '動物', prop: '物', structure: '構造物', pickup: 'アイテム', player: 'プレイヤー', fire: '火' };
const FACTION_LABEL = { civilian: '一般市民', police: '警察', medic: '救急', fire: '消防', army: '軍', gang_a: 'ギャング(赤)', gang_b: 'ギャング(青)', worker: '作業員', animal: '野生', friend: '仲間' };

function nameOf(e) {
  if (!e) return '';
  if (e.type === 'vehicle' && e.def) return e.def.name;
  return e.displayName || e.name || e.jp || (e.def && e.def.name) || (e.kind ? String(e.kind) : TYPE_LABEL[e.type] || '物体');
}

function ownerOf(e) {
  const p = G.player;
  if (e.type === 'vehicle') {
    if (e.driver === p) return 'あなた';
    if (e.driver) return nameOf(e.driver) + '(運転中)';
    return e.sbxKind ? 'あなた(スポーン)' : e.parked ? '路上駐車' : 'なし';
  }
  if (e.sandbox || e.sbxKind) return 'あなた(スポーン)';
  if (e.hired || e.friendly) return 'あなたの仲間';
  if (e.owner) return nameOf(e.owner);
  if (e.faction) return FACTION_LABEL[e.faction] || e.faction;
  if (e.type === 'prop') return '公共物';
  return '—';
}

function bodyOf(e) {
  const b = e && (e.body || (e.rag && e.rag.body));
  return b && typeof b.isDynamic === 'function' ? b : null;
}

function visualOf(e) {
  return (e.character && e.character.group) || (e.model && e.model.group) || e.group || e.obj || (e.rig && e.rig.group) || null;
}

// ---- balloons ---------------------------------------------------------------------------------------

let balloonGeo = null;
let stringGeo = null;
const balloonMats = [];
function balloonCluster() {
  if (!balloonGeo) {
    balloonGeo = new THREE.SphereGeometry(0.55, 18, 14);
    balloonGeo.scale(1, 1.18, 1);
    stringGeo = new THREE.CylinderGeometry(0.008, 0.008, 2.2, 4).translate(0, -1.1, 0);
    for (const c of [0xff3d71, 0x2de2e6, 0xffd23f, 0x9b6bff]) balloonMats.push(new THREE.MeshStandardMaterial({ color: c, roughness: 0.25, metalness: 0.05, emissive: c, emissiveIntensity: 0.12 }));
    balloonMats.push(new THREE.MeshBasicMaterial({ color: 0xeeeeee }));
  }
  const g = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const b = new THREE.Mesh(balloonGeo, balloonMats[(Math.random() * 4) | 0]);
    const a = (i / 3) * Math.PI * 2;
    b.position.set(Math.cos(a) * 0.5, 2.2 + i * 0.25, Math.sin(a) * 0.5);
    const s = new THREE.Mesh(stringGeo, balloonMats[4]);
    s.position.copy(b.position);
    s.position.y -= 0.6;
    s.rotation.z = -Math.cos(a) * 0.2;
    s.rotation.x = Math.sin(a) * 0.2;
    g.add(b, s);
  }
  return g;
}

export const inspector = {
  target: null,
  handle: null,
  balloons: [],
  frozen: new Set(),
  _refresh: 0,
  _sig: '',

  open(e) {
    if (!e || !G.ui || !G.ui.listPanel) return false;
    this.target = e;
    this._sig = '';
    const items = this._items(e);
    try {
      this.handle = G.ui.listPanel({
        title: nameOf(e),
        sub: (TYPE_LABEL[e.type] || '物体') + '・調べる',
        icon: e.type === 'vehicle' ? 'car' : e.type === 'npc' ? 'person' : e.type === 'animal' ? 'paw' : 'search',
        items,
        detail: false,
        onClose: () => {
          this.handle = null;
          this.target = null;
        },
      });
    } catch (err) {
      reportError(err, 'sandbox', 'inspector.open');
      return false;
    }
    if (G.audio) G.audio.play('ui_open', { volume: 0.5 });
    return true;
  },

  close() {
    if (this.handle && this.handle.close) this.handle.close();
    this.handle = null;
    this.target = null;
  },

  _info(e) {
    const hp = Number.isFinite(e.health) ? Math.max(0, Math.round(e.health)) + (Number.isFinite(e.maxHealth) ? ' / ' + Math.round(e.maxHealth) : '') : '—';
    const v = e.velocity;
    const sp = v ? Math.round(Math.hypot(v.x, v.y, v.z) * 3.6) : e.speed ? Math.round(Math.abs(e.speed) * 3.6) : 0;
    const dist = G.player ? Math.round(e.pos.distanceTo(G.player.pos)) : 0;
    return [
      { label: '名前', value: nameOf(e), icon: 'tag', detail: false },
      { label: '体力', value: e.alive === false ? '破壊/死亡' : hp, icon: 'heart', detail: false },
      { label: '持ち主', value: ownerOf(e), icon: 'person', detail: false },
      { label: '速度', value: sp + ' km/h', icon: 'speed', detail: false },
      { label: '距離', value: dist + ' m', icon: 'nav', detail: false },
    ];
  },

  _items(e) {
    const frozen = !!e.sbxFrozen;
    const out = this._info(e);
    const A = (id, label, ic, sub) => ({ id, label, icon: ic, sub, iconColor: '#2DE2E6', chevron: true, detail: false, action: () => this.act(id, e) });
    out.push(A(frozen ? 'unfreeze' : 'freeze', frozen ? '凍結を解除' : '凍結する', 'freeze', 'その場で止める'));
    out.push(A('clone', '複製する', 'clone', 'すぐ隣にもう一つ'));
    out.push(A('fire', '火をつける', 'fire'));
    out.push(A('huge', '巨大化', 'scale_up', '2倍'));
    out.push(A('tiny', '縮小', 'scale_down', '半分'));
    out.push(A('balloon', '風船をつける', 'balloon', '空へ浮かぶ'));
    out.push(A('launch', '打ち上げる', 'launch'));
    out.push(A('delete', '削除する', 'trash'));
    return out;
  },

  /** act(action, e) → bool */
  act(action, e) {
    if (!e || !e.pos) return false;
    let ok = false;
    try {
      switch (action) {
        case 'freeze':
          ok = this.freeze(e, true);
          break;
        case 'unfreeze':
          ok = this.freeze(e, false);
          break;
        case 'delete':
          ok = G.sandbox ? G.sandbox.remove(e) : false;
          if (ok) this.close();
          break;
        case 'clone':
          ok = !!this.clone(e);
          break;
        case 'fire':
          if (G.fire && G.fire.ignite) ok = !!G.fire.ignite(e, { size: 1.6, instigator: G.player || null });
          if (!ok && e.ignite) {
            e.ignite({ instigator: G.player || null });
            ok = true;
          }
          break;
        case 'huge':
          ok = this.resize(e, 2);
          break;
        case 'tiny':
          ok = this.resize(e, 0.5);
          break;
        case 'balloon':
          ok = this.balloon(e);
          break;
        case 'launch':
          ok = this.launch(e);
          break;
        default:
          return false;
      }
    } catch (err) {
      reportError(err, 'sandbox', 'inspector.' + action);
      ok = false;
    }
    if (G.audio) G.audio.play(ok ? 'ui_tap' : 'ui_error', { volume: 0.5 });
    if (this.handle && this.target === e && action !== 'delete') this.handle.setItems(this._items(e));
    return ok;
  },

  freeze(e, on) {
    const R = G.physics && G.physics.RAPIER;
    if (on === !!e.sbxFrozen) return true;
    if (e.type === 'vehicle' && e.setMode) {
      e.setMode(on ? 'frozen' : 'physics');
    } else if ((e.type === 'npc' || e.type === 'animal') && e.alive !== false) {
      if (e.type === 'npc' && e.setBehavior) e.setBehavior(on ? 'scripted' : 'wander', { react: false });
      else if (e.setState) e.setState(on ? 'idle' : 'wander', on ? 9999 : 2);
      const ch = e.character;
      if (ch && ch.setState && on) ch.setState('idle');
    } else {
      const b = bodyOf(e);
      if (!b || !R) return false;
      if (on) {
        e.sbxBodyType = b.bodyType();
        b.setBodyType(R.RigidBodyType.Fixed, true);
      } else {
        b.setBodyType(e.sbxBodyType !== undefined ? e.sbxBodyType : R.RigidBodyType.Dynamic, true);
        b.wakeUp();
      }
    }
    e.sbxFrozen = on;
    if (on) this.frozen.add(e);
    else this.frozen.delete(e);
    if (G.particles) G.particles.emit('snow_puff', e.pos, { count: 12, scale: 1.4 });
    return true;
  },

  clone(e) {
    const sb = G.sandbox;
    if (!sb) return null;
    const side = (e.radius || 1.5) * 2 + 1;
    const yaw = Number.isFinite(e.yaw) ? e.yaw : 0;
    const pos = { x: e.pos.x + Math.cos(yaw) * side, y: NaN, z: e.pos.z - Math.sin(yaw) * side };
    if (e.type === 'vehicle' && e.def) return sb.spawn('vehicle', e.def.id, { pos, yaw });
    if (e.type === 'npc') return sb.spawn('npc', e.preset || 'civilian', { pos, yaw, mode: e.sbxMode || 'friendly' });
    if (e.type === 'animal') return sb.spawn('animal', e.kind || 'dog', { pos, yaw });
    if (e.sandbox && e.piece) return sb.build.place(e.piece, { x: pos.x, y: e.pos.y, z: pos.z }, e.yaw, e.scale);
    if (e.type === 'prop' && e.kind) return sb.spawn('prop', e.kind, { pos, yaw });
    if (e.kind === 'kaiju') return null;
    return null;
  },

  resize(e, f) {
    if (e.sandbox && e.piece && G.sandbox) {
      const pc = G.sandbox.pieces;
      const s = Math.max(0.5, Math.min(3, e.scale * f));
      if (Math.abs(s - e.scale) < 0.01) return false;
      const np = pc.add(e.piece, e.pos.x, e.pos.y, e.pos.z, e.yaw, s);
      pc.remove(e);
      if (this.target === e) this.target = np;
      return !!np;
    }
    const vis = visualOf(e);
    if (!vis) return false;
    const cur = e.sbxScale || 1;
    const next = Math.max(0.25, Math.min(4, cur * f));
    if (Math.abs(next - cur) < 0.01) return false;
    e.sbxScale = next;
    vis.scale.multiplyScalar(next / cur);
    if (G.particles) G.particles.emit('spark', e.pos, { count: 10 });
    return true;
  },

  balloon(e) {
    if (this.balloons.length >= MAX_BALLOONS) {
      const old = this.balloons.shift();
      this._pop(old);
    }
    for (const b of this.balloons) if (b.e === e) return false;
    const g = balloonCluster();
    if (G.scene) G.scene.add(g);
    const rec = { e, g, t: 0, dur: 22, baseY: e.pos.y };
    this.balloons.push(rec);
    if (e.type === 'npc' || e.type === 'animal') {
      if (e.ragdoll) e.ragdoll({ impulse: { x: 0, y: 30, z: 0 }, duration: 4 });
      if (e.say) e.say('えっ、浮いてる!?', { force: true, duration: 2 });
    }
    if (e.type === 'vehicle' && e.setMode && e.mode !== 'physics') e.setMode('physics');
    return true;
  },

  _pop(rec) {
    if (!rec) return;
    if (rec.g.parent) rec.g.parent.remove(rec.g);
    if (G.audio) G.audio.play('tire_pop', { pos: rec.g.position, volume: 0.6, pitch: 1.6 });
    if (G.particles) G.particles.emit('confetti', rec.g.position, { count: 12 });
  },

  launch(e) {
    const b = bodyOf(e);
    if (e.type === 'vehicle' && e.setMode && e.mode !== 'physics') e.setMode('physics');
    if ((e.type === 'npc' || e.type === 'animal') && e.ragdoll && e.alive !== false) {
      e.ragdoll({ impulse: { x: (Math.random() - 0.5) * 200, y: 1300, z: (Math.random() - 0.5) * 200 }, duration: 4 });
    } else if (b && b.isDynamic()) {
      const lv = b.linvel();
      _imp.x = lv.x + (Math.random() - 0.5) * 4;
      _imp.y = 26;
      _imp.z = lv.z + (Math.random() - 0.5) * 4;
      b.setLinvel(_imp, true);
      _imp.x = (Math.random() - 0.5) * 3;
      _imp.y = (Math.random() - 0.5) * 2;
      _imp.z = (Math.random() - 0.5) * 3;
      b.setAngvel(_imp, true);
    } else return false;
    if (G.particles) G.particles.emit('dust', e.pos, { count: 18, scale: 2 });
    if (G.audio) G.audio.play('whoosh', { pos: e.pos, volume: 0.9, pitch: 0.7 });
    return true;
  },

  fixedUpdate(dt) {
    const gs = G.physics ? G.physics.gravityScale : 1;
    for (let i = this.balloons.length - 1; i >= 0; i--) {
      const r = this.balloons[i];
      const e = r.e;
      r.t += dt;
      const gone = !e || e.alive === false && e.type !== 'npc' && e.type !== 'animal';
      if (gone || r.t > r.dur || (e.pos && e.pos.y > r.baseY + 60)) {
        this.balloons.splice(i, 1);
        this._pop(r);
        continue;
      }
      const b = bodyOf(e);
      if (b && b.isDynamic()) {
        const m = b.mass();
        const lv = b.linvel();
        _imp.x = -lv.x * 0.02 * m;
        _imp.y = (14.7 * gs * 1.12 + (lv.y < 2.5 ? 3 : -2)) * m * dt;
        _imp.z = -lv.z * 0.02 * m;
        b.applyImpulse(_imp, true);
      } else if (e.type === 'npc' || e.type === 'animal') {
        e.pos.y += Math.min(2.2, 0.4 + r.t * 0.25) * dt;
        if (e.ragdoll && Math.random() < dt * 0.6) e.ragdoll({ duration: 4 });
      }
    }
    // frozen dynamic things stay put; frozen people stay idle
    if (this.frozen.size) {
      this.frozen.forEach((e) => {
        if (!e || e.alive === false || (e.type === 'vehicle' && G.vehicles && G.vehicles.list.indexOf(e) < 0)) this.frozen.delete(e);
      });
    }
  },

  update(dt) {
    for (const r of this.balloons) {
      const e = r.e;
      if (!e || !e.pos) continue;
      const h = e.type === 'vehicle' ? (e.height || 1.5) : e.type === 'npc' ? 1.4 : 0.6;
      r.g.position.set(e.pos.x, e.pos.y + h, e.pos.z);
      r.g.rotation.y += dt * 0.4;
    }
    // live info refresh while the panel is up
    if (this.handle && this.target) {
      this._refresh -= dt;
      if (this._refresh <= 0) {
        this._refresh = 0.5;
        const info = this._info(this.target);
        const sig = info.map((i) => i.value).join('|');
        if (sig !== this._sig) {
          this._sig = sig;
          this.handle.setItems(this._items(this.target));
        }
      }
    }
    void _v;
  },

  clear() {
    for (const r of this.balloons) this._pop(r);
    this.balloons.length = 0;
    this.frozen.forEach((e) => {
      try {
        this.freeze(e, false);
      } catch (_) {
        /* ignore */
      }
    });
    this.frozen.clear();
  },

  stats() {
    return { open: !!this.handle, balloons: this.balloons.length, frozen: this.frozen.size };
  },
};
