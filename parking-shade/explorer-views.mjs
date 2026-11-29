const tabs = [...document.querySelectorAll('.explorer-tabs [role="tab"]')];
const mapPanel = document.getElementById('shade-view');
const modelPanel = document.getElementById('model-view');
const mount = document.getElementById('model-mount');
let frame;

function showView(model, updateUrl = true) {
  tabs.forEach((tab, index) => {
    const selected = model === (index === 1);
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
  });
  mapPanel.hidden = model;
  modelPanel.hidden = !model;
  if (model && !frame) {
    frame = document.createElement('iframe');
    frame.title = 'Explore the parking lot in 3D';
    frame.src = './model/';
    frame.allowFullscreen = true;
    mount.append(frame);
  } else if (!model && frame) {
    // Leaving the model releases its graphics context and large scene buffers.
    frame.remove();
    frame = null;
  }
  if (updateUrl) history.replaceState(null, '', `${location.pathname}${location.search}${model ? '#3d' : ''}`);
  document.dispatchEvent(new CustomEvent('parking:viewchange', {detail: model ? 'model' : 'shade'}));
}
tabs.forEach((tab, index) => {
  tab.addEventListener('click', () => showView(index === 1));
  tab.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - index;
    tabs[next].focus();
    showView(next === 1);
  });
});
window.addEventListener('hashchange', () => showView(location.hash === '#3d', false));
window.addEventListener('message', event => {
  if (event.origin !== location.origin || event.source !== frame?.contentWindow) return;
  if (event.data?.type === 'parking:return-to-map') {
    showView(false);
    tabs[0].focus();
  }
});
showView(location.hash === '#3d', false);
