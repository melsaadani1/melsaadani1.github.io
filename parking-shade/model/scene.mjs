import {createViewer} from './viewer.js';

const container = document.getElementById('viewer');
const loading = document.getElementById('loading');
const reset = document.getElementById('reset');
let viewer;
let started = false;

function showFailure() {
  loading.hidden = true;
  reset.disabled = true;
  document.getElementById('error').hidden = false;
}

document.getElementById('back').addEventListener('click', event => {
  if (window.parent !== window) {
    event.preventDefault();
    window.parent.postMessage({type:'parking:return-to-map'}, location.origin);
  }
});
document.getElementById('retry').addEventListener('click', () => location.reload());
reset.addEventListener('click', () => viewer?.resetCamera());
window.addEventListener('pagehide', () => viewer?.destroy());

try {
  viewer = await createViewer({
    container,
    settings:'./settings.json',
    contentUrl:'./parking-lot.compressed.ply',
    collisionUrl:'./walking-collision.glb',
    posterUrl:'./poster.webp',
    noanim:true,
    renderer:'webgl',
    nofx:true,
    stochastic:'off',
    lang:'en',
    onInfo:false
  });
  // The pinned viewer uses icon-only buttons; supply names and hover hints.
  const controlNames = {
    'sse-play':'Play the guided tour', 'sse-pause':'Pause the guided tour',
    'sse-orbitCamera':'Orbit the scene', 'sse-flyCamera':'Fly through the scene',
    'sse-fpsCamera':'Walk at ground level', 'sse-settings':'Viewer settings',
    'sse-controlsButton':'Show navigation help', 'sse-controlsHintClose':'Close navigation help',
    'sse-enterFullscreen':'Enter fullscreen', 'sse-exitFullscreen':'Exit fullscreen'
  };
  for (const [className, label] of Object.entries(controlNames)) {
    const button = container.querySelector(`.${className}`);
    if (button) { button.setAttribute('aria-label', label); button.title = label; }
  }
  viewer.app.assets.on('error', (_error, asset) => {
    if (asset?.type === 'gsplat') showFailure();
  });
  // Keep the existing capture's natural eye-level view, with click-to-walk.
  function startWalking() {
    if (viewer.state.loaded) {
      loading.hidden = true;
      reset.disabled = false;
      container.dataset.ready = 'true';
    }
    if (!started && viewer.state.loaded && viewer.state.walkAllowed) {
      started = true;
      viewer.state.gamingControls = false;
      viewer.state.cameraMode = 'walk';
    }
  }
  viewer.events.on('progress:changed', progress => {
    loading.textContent = `Loading the 3D scene · ${Math.round(progress)}%`;
  });
  viewer.events.on('loaded:changed', startWalking);
  viewer.events.on('walkAllowed:changed', startWalking);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) viewer.state.animationPaused = true;
  });
  startWalking();
} catch (error) {
  showFailure();
  viewer?.destroy();
  console.error('Could not initialize the parking scene.', error);
}
