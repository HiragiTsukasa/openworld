// MUGEN CITY — 3D world markers, speech bubbles, floating text (G.markers, ARCHITECTURE §18).
//
// FOUNDATION STUB — to be replaced by the `ui` module (keep the API). The working basic
// implementation lives in hud.js (`G.ui.marker.add / remove`, `G.ui.speechBubble`,
// `G.ui.floatText`: DOM nodes projected every frame). This system is the module's future home
// and adds the small conveniences gameplay code tends to need:
//
//   G.markers.add(marker) / remove(id) / clear(prefix?)      same as G.ui.marker.*
//   G.markers.waypoint                                         marker that follows the map waypoint
//   G.markers.destination(pos | null, {label, color, radius})  the one mission destination marker
//       (world beam + minimap blip + cleared together)

import { G, registerSystem } from '../core/game.js';
import { ui } from './theme.js';

const WAYPOINT_ID = 'waypoint';
const DEST_ID = 'destination';

export const markers = registerSystem({
  name: 'markers',
  order: 29.5,
  stub: true,

  /** false hides the automatic waypoint marker */
  waypoint: true,

  /** add({id, pos | entity, icon, color, label, beam, radius}) → id */
  add(marker) {
    return ui.marker && ui.marker.add ? ui.marker.add(marker) : '';
  },

  /** remove(id) */
  remove(id) {
    if (ui.marker && ui.marker.remove) ui.marker.remove(id);
  },

  /** clear(prefix?) — removes every marker (or those whose id starts with `prefix`). */
  clear(prefix) {
    const table = ui.marker && ui.marker.markers;
    if (!table) return;
    for (const id of Array.from(table.keys())) {
      if (prefix === undefined || String(id).indexOf(prefix) === 0) ui.marker.remove(id);
    }
  },

  /**
   * destination(pos | null, {label, color, radius, icon}) — sets / clears the single
   * destination marker (world beam + minimap blip).
   */
  destination(pos, opts) {
    this.remove(DEST_ID);
    if (ui.minimap) ui.minimap.removeBlip(DEST_ID);
    if (!pos) return;
    const o = opts || {};
    const color = o.color || '#ffd24a';
    this.add({ id: DEST_ID, pos, icon: o.icon || 'flag', color, label: o.label || '', beam: true, radius: o.radius || 2 });
    if (ui.minimap) ui.minimap.addBlip({ id: DEST_ID, pos, color, label: o.label || '', edge: true });
  },

  init() {
    G.events.on('ui:waypoint', (w) => {
      this.remove(WAYPOINT_ID);
      if (!this.waypoint || !w || w.x === null || w.x === undefined) return;
      let y = 0;
      const world = G.world;
      if (world && world.groundAt) {
        const gy = world.groundAt(w.x, w.z);
        if (Number.isFinite(gy)) y = gy;
      }
      this.add({ id: WAYPOINT_ID, pos: { x: w.x, y, z: w.z }, icon: 'pin', color: '#ff4fa3', label: '目的地', beam: true, radius: 2.5 });
    });
  },
});

export default markers;
