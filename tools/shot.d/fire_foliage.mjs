// Close-range foliage shots (fire-combat package: leaf-card quality).
//
//   FOL_OUT=/abs/dir FOL_TAG=high node tools/shot.mjs --q high --out /abs/dir/x.png \
//     --script tools/shot.d/fire_foliage.mjs
//
// Three viewpoints, each a player-height look at vegetation a few metres away:
//   street — a street tree against the sky (QA s3_01), sakura — a cherry in a park (QA s5_10),
//   beach — dune shrubs and palms (QA s5_20). Prints `FOL <tag> <name> {...}`.
const OUT = process.env.FOL_OUT || '/tmp';
const TAG = process.env.FOL_TAG || 'q';
const ONLY = (process.env.FOL_ONLY || 'street,sakura,beach,forest').split(',');

export default async (page, h) => {
  for (const name of ONLY) {
    const info = await h.evalG(
      (G, name) => {
        const V = G.vegetation;
        G.debug.camRelease();
        G.debug.setTime(14);
        G.debug.setWeather('clear');
        const spot = V.find(name === 'beach' ? 'beach' : name) || V.find('forest');
        if (!spot) return null;
        G.debug.teleport(spot.x, spot.z);
        G.debug.settle(20000);
        // nearest tree of the wanted kind (any tree when none)
        const list = V.treesNear({ x: spot.x, y: 0, z: spot.z }, 60, []);
        let best = null;
        let bd = 1e9;
        const want = { street: /street|broad/, sakura: /sakura/, beach: /palm/, forest: /broad|cedar|maple/ }[name];
        for (const t of list) {
          if (t.broken || t.burnt || t.height < 3) continue;
          const d = Math.hypot(t.x - spot.x, t.z - spot.z) + (want.test(t.species) ? 0 : 200);
          if (d < bd) {
            bd = d;
            best = { x: t.x, y: t.y, z: t.z, h: t.height, sp: t.species };
          }
        }
        if (!best) return { spot, none: true };
        window.__fol = best;
        return { spot: { x: Math.round(spot.x), z: Math.round(spot.z) }, tree: best.sp, h: +best.h.toFixed(1), veg: V.stats().near };
      },
      name
    );
    if (!info || info.none) {
      console.log('FOL ' + TAG + ' ' + name + ' no spot');
      continue;
    }
    // two distances: the QA framing (~9 m) and a close look into the crown (~4 m)
    for (const [suffix, dist, up] of [['far', 9, 0.55], ['near', 4.2, 0.8]]) {
      await h.evalG(
        (G, a) => {
          const t = window.__fol;
          const yaw = 0.9;
          const gx = t.x + Math.sin(yaw) * a.dist;
          const gz = t.z + Math.cos(yaw) * a.dist;
          const gy = G.world.groundAt(gx, gz) + 1.7;
          G.debug.cam(gx, gy, gz, t.x, t.y + t.h * a.up, t.z);
          G.debug.advance(0.5);
          G.debug.settle(8000);
        },
        { dist, up }
      );
      await h.shot(OUT + '/fol_' + TAG + '_' + name + '_' + suffix + '.png');
    }
    console.log('FOL ' + TAG + ' ' + name + ' ' + JSON.stringify(info));
  }
  await h.evalG((G) => G.debug.camRelease());
};
