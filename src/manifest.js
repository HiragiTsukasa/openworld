// MUGEN CITY — system manifest. One `import './path.js';` line per system module.
// Every module self-registers with registerSystem(); init order comes from each system's
// `order`, not from the order of these lines. This file is union-merged (.gitattributes):
// only ever ADD lines, one import per line, no other code.
import './render/renderer.js';
import './render/textures.js';
import './render/materials.js';
import './ui/theme.js';
import './ui/hud.js';
import './ui/touch.js';
import './world/_testscene.js';
import './entities/character.js';
import './entities/vehicles/models.js';
import './entities/vehicles/vehicle.js';
import './entities/vehicles/car.js';
import './entities/vehicles/bike.js';
import './entities/vehicles/boat.js';
import './entities/vehicles/heli.js';
import './entities/vehicles/plane.js';
import './entities/vehicles/tank.js';
import './entities/player.js';
import './render/camerarig.js';
import './entities/interaction.js';
import './entities/police.js';
import './gameplay/combat.js';
import './gameplay/weapons.js';
import './gameplay/inventory.js';
import './gameplay/economy.js';
import './gameplay/stats.js';
