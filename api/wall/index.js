// Public surface of the wall backend. The Worker entry needs exactly these two: see INTEGRATION.md.
export { handleWallRequest, WALL_ROUTE_PREFIX } from './handler.js';
export { WallRoom } from './room.js';
