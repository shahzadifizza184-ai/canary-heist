import { CanaryHeistGame } from './game.js';

const game = new CanaryHeistGame();
// Exposed for automated smoke tests / headless DOM verification.
window.__CANARY_HEIST__ = game;

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => game.init(), { once: true });
} else {
  game.init();
}
