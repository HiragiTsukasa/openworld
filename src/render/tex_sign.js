export const SIGNS = {};
export const SIGN_STYLES = { shop: { w: 256, h: 64, bg: 0xffffff, fg: 0 } };
export function drawSignTo(ctx, x, y, w, h) { ctx.fillStyle = '#fff'; ctx.fillRect(x, y, w, h); }
export function drawPlate() { return 'x'; }
export function shopName() { return 'ミナト食堂'; }
export function slogan() { return 'x'; }
export const brandNames = [];
