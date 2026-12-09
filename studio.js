// Views and recording: camera presets, the split main view, and the recording studio (panels laid out on a
// stage — camera views each with its own preset, the chart viewer, the judgement, the foot view, the state
// graph — saved as layout presets, and rendered offline frame by frame to a WebM file: AV1 or VP9 video with
// the browser's own encoders (WebCodecs), Opus audio from the loaded music, muxed here — no frame dropped
// whatever the size, and AV1 for the best quality for the size).
//
// createStudio(ctx): ctx gives what lives in the viewer — see index.html where it is made.
import { drawIntroScreen, drawResultScreen, preloadLevelBall } from './results_screen.js';

// ---------- camera presets ----------
// positions in model heights, relative to the step unit's middle (x across, +x the player's left; y up;
// z toward the cabinet, the player faces +z)
export const BUILTIN_PRESETS = [
  { id: 'rear', name: '뒤 (기본)', pos: [0.9, 0.95, -1.7], tgt: [0, 0.5, 0], fov: 40 },
  { id: 'rearCenter', name: '뒤 정중앙', pos: [0, 0.85, -1.9], tgt: [0, 0.5, 0], fov: 40 },
  { id: 'rearHigh', name: '뒤 위', pos: [1.1, 1.55, -1.4], tgt: [0, 0.4, 0], fov: 42 },
  { id: 'front', name: '정면 (화면 쪽)', pos: [0, 0.62, 0.78], tgt: [0, 0.5, 0], fov: 62, cab: 'hide' },
  { id: 'frontHigh', name: '앞 위 사선', pos: [0.55, 1.35, 1.25], tgt: [0, 0.45, 0], fov: 45, cab: 'hide' },
  { id: 'frontLow', name: '앞 아래', pos: [0.45, 0.2, 0.75], tgt: [0, 0.45, 0], fov: 60, cab: 'hide' },
  { id: 'left', name: '왼쪽', pos: [2.1, 0.6, 0.05], tgt: [0, 0.45, 0], fov: 40 },
  { id: 'right', name: '오른쪽', pos: [-2.1, 0.6, 0.05], tgt: [0, 0.45, 0], fov: 40 },
  { id: 'top', name: '위에서', pos: [0, 2.9, -0.06], tgt: [0, 0, 0], fov: 40 },
  { id: 'feet', name: '발 클로즈업', pos: [0.5, 0.32, -1.0], tgt: [0, 0.07, 0.05], fov: 35 },
  // (no camera: the chart screen itself, drawn flat into the view — pos/tgt only for when it is turned away from)
  { id: 'screen', name: '채보 뷰어 (화면 그대로)', screen: true, pos: [0, 1.3, 0.75], tgt: [0, 1.3, 1.6], fov: 40 },
  { id: 'face', name: '얼굴', pos: [0.12, 0.92, 0.7], tgt: [0, 0.87, 0], fov: 30, cab: 'hide' },
];
const LS = { get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };

const DEFAULT_LAYOUTS = {
  '큰 카메라 + 채보 + 발 배치': { bg: '#0b0e14', panels: [
    { type: 'camera', preset: 'rear', x: 0, y: 0, w: 0.68, h: 1 },
    { type: 'chart', x: 0.68, y: 0, w: 0.32, h: 0.6 },
    { type: 'foot', x: 0.68, y: 0.6, w: 0.32, h: 0.4 },
    { type: 'judge', x: 0.02, y: 0.03, w: 0.26, h: 0.24 } ] },
  '카메라 2 + 채보': { bg: '#0b0e14', panels: [
    { type: 'camera', preset: 'rear', x: 0, y: 0, w: 0.5, h: 0.62 },
    { type: 'camera', preset: 'front', x: 0.5, y: 0, w: 0.5, h: 0.62 },
    { type: 'chart', x: 0, y: 0.62, w: 0.62, h: 0.38 },
    { type: 'foot', x: 0.62, y: 0.62, w: 0.38, h: 0.38 },
    { type: 'judge', x: 0.37, y: 0.02, w: 0.26, h: 0.22 } ] },
  '4분할': { bg: '#0b0e14', panels: [
    { type: 'camera', preset: 'rear', x: 0, y: 0, w: 0.5, h: 0.5 },
    { type: 'camera', preset: 'front', x: 0.5, y: 0, w: 0.5, h: 0.5 },
    { type: 'camera', preset: 'left', x: 0, y: 0.5, w: 0.5, h: 0.5 },
    { type: 'camera', preset: 'top', x: 0.5, y: 0.5, w: 0.5, h: 0.5 },
    { type: 'judge', x: 0.37, y: 0.38, w: 0.26, h: 0.24 } ] },
};
// the UCS editor alone (no character): the studio records the chart screen — these layouts, and only the
// panels that don't need the character (the chart, the judgement and combo, the gauge)
const UCS_LAYOUTS = {
  '채보 뷰어 (화면 전체)': { bg: '#000000', panels: [
    { type: 'chart', full: true, x: 0, y: 0, w: 1, h: 1, box: false } ] },
  '채보 레인만': { bg: '#0b0e14', panels: [
    { type: 'chart', x: 0, y: 0, w: 1, h: 1, box: false } ] },
};
const UCS_TYPES = ['chart', 'judge', 'gauge'];
const isUcs = () => document.body.classList.contains('mode-ucs');
// (each kind its own presets and its own last-used one)
const LKEY = () => isUcs() ? 'piu-studio-layouts-ucs' : 'piu-studio-layouts';
const CKEY = () => isUcs() ? 'piu-studio-current-ucs' : 'piu-studio-current';
const DEFS = () => isUcs() ? UCS_LAYOUTS : DEFAULT_LAYOUTS;
const TYPE_NAME = { camera: '카메라', chart: '채보 뷰어', judge: '판정·콤보', gauge: '게이지', foot: '발 배치', stats: '상태 그래프' };

export function createStudio(ctx) {
  const { THREE, renderer, scene, camera, controls } = ctx;
  const $ = id => document.getElementById(id);

  // ---------- presets and views ----------
  // A view: { preset, pos, tgt, fov, cab: 'global'|'show'|'hide', follow, mod } — pos / tgt in model heights
  // relative to the step unit's middle (as the presets). Every split pane after the first and every studio
  // camera panel has one, starts from a preset and is turned / moved / zoomed with the mouse from there.
  let userPresets = LS.get('piu-cam-presets', []);
  const allPresets = () => [...BUILTIN_PRESETS, ...userPresets];
  const presetById = id => allPresets().find(p => p.id === id) || BUILTIN_PRESETS[0];
  const followX = { v: 0 };
  const mkView = id => { const p = presetById(id); return { preset: p.id, pos: [...p.pos], tgt: [...p.tgt], fov: p.fov || 40, cab: p.cab || 'global', follow: !p.screen, mod: false }; };
  const viewFor = (cam, v) => ctx.cabinetFor(cam, v.cab);
  const viewRestore = () => ctx.cabinetRestore();
  const isScreen = v => !!v && v.preset === 'screen';
  // the chart screen view: the screen canvas itself, flat, as large as the view allows (black around it) — a
  // scene of its own (one textured plane, an orthographic camera), so it goes into any renderer's viewport
  const scr = { scene: new THREE.Scene(), cam: new THREE.OrthographicCamera(-1, 1, 1, -1, -1, 1) };
  scr.scene.background = new THREE.Color(0x000000);
  scr.tex = ctx.screenTex.clone();   // (its own offset / repeat for a crop; the same canvas as the cabinet's)
  scr.plane = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: scr.tex, toneMapped: false }));
  scr.scene.add(scr.plane);
  // (crop: a part of the canvas {x, y, w, h} in px — the lanes alone, for the UCS editor's narrow view)
  function renderScreen(rend, aspect, crop = null) {
    const src = ctx.canvases.chart, c = crop || { x: 0, y: 0, w: src.width, h: src.height }, ca = c.w / c.h;
    scr.tex.repeat.set(c.w / src.width, c.h / src.height); scr.tex.offset.set(c.x / src.width, 1 - (c.y + c.h) / src.height);
    scr.tex.version = ctx.screenTex.version;   // (new pixels when the canvas has them: the shared source is uploaded once)
    if (aspect >= ca) { Object.assign(scr.cam, { left: -aspect / 2, right: aspect / 2, top: 0.5, bottom: -0.5 }); scr.plane.scale.set(ca, 1, 1); }
    else { Object.assign(scr.cam, { left: -0.5, right: 0.5, top: 0.5 / aspect, bottom: -0.5 / aspect }); scr.plane.scale.set(1, 1 / ca, 1); }
    scr.cam.updateProjectionMatrix();
    rend.render(scr.scene, scr.cam);
  }
  // The chart screen alone in the main view (the UCS editor, or one 채보 뷰어 pane): copied onto a 2D canvas laid
  // over the WebGL one instead — handing the full-HD canvas to WebGL every frame (a texture upload) held the
  // page to ~25 fps where a 2D copy runs at the display's rate (as the studio's stage does). Redrawn only when
  // the chart screen has new pixels or the view changed.
  const flat = { cv: document.createElement('canvas'), key: '' };
  flat.cv.id = 'flatView';
  flat.cv.style.cssText = 'position:absolute;display:none;pointer-events:none;background:#000';
  renderer.domElement.after(flat.cv);
  function renderFlat(crop = null) {
    const gl = renderer.domElement, src = ctx.canvases.chart, c = crop || { x: 0, y: 0, w: src.width, h: src.height };
    const cw = gl.clientWidth, ch = gl.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
    if (!cw || !ch) { hideFlat(); return; }   // (the view itself hidden — a phone upright, the editor shown)
    const W = Math.round(cw * dpr), H = Math.round(ch * dpr);
    const st = flat.cv.style;
    if (st.display !== 'block') st.display = 'block';
    if (st.left !== gl.style.left) st.left = gl.style.left;
    if (st.top !== gl.style.top) st.top = gl.style.top;
    if (st.width !== cw + 'px') { st.width = cw + 'px'; st.height = ch + 'px'; }
    const key = `${ctx.screenTex.version}|${W}x${H}|${c.x},${c.y},${c.w},${c.h}|${src.width}`;
    if (key === flat.key) return;
    flat.key = key;
    if (flat.cv.width !== W || flat.cv.height !== H) { flat.cv.width = W; flat.cv.height = H; }
    const g = flat.cv.getContext('2d'), k = Math.min(W / c.w, H / c.h), dw = c.w * k, dh = c.h * k;
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    g.imageSmoothingQuality = 'high';
    g.drawImage(src, c.x, c.y, c.w, c.h, (W - dw) / 2, (H - dh) / 2, dw, dh);
  }
  const hideFlat = () => { if (flat.cv.style.display !== 'none') { flat.cv.style.display = 'none'; flat.key = ''; } };
  const viewName = v => (v.preset ? presetById(v.preset).name : '자유') + (v.mod ? ' (조정)' : '');
  // the world ↔ view units
  const toWorld = (r, fx) => { const h = ctx.modelHeight(), c = ctx.padCenter(); return [c.x + fx + r[0] * h, r[1] * h, c.z + r[2] * h]; };
  const toRel = (v, fx) => { const h = ctx.modelHeight(), c = ctx.padCenter(); return [(v.x - c.x - fx) / h, v.y / h, (v.z - c.z) / h].map(x => +x.toFixed(4)); };
  // place camera `cam` (aspect set by the caller) at view (or preset) `v`
  function place(cam, v) {
    const fx = v.follow === false ? 0 : followX.v;
    cam.position.set(...toWorld(v.pos, fx));
    cam.fov = v.fov || 40; cam.updateProjectionMatrix();
    cam.lookAt(...toWorld(v.tgt, fx));
  }
  // the main camera's pose as a view (for "메인 시점 가져오기" and new free cameras)
  function mainAsView(follow = true) {
    const fx = follow ? followX.v : 0;
    return { preset: '', pos: toRel(camera.position, fx), tgt: toRel(controls.target, fx), fov: camera.fov, cab: main.views[0].cab, follow, mod: true };
  }
  // the mouse on a view: rotate around the target, pan, zoom (dx, dy in px; ph the view's height in px)
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const norm = a => { const l = Math.hypot(...a) || 1; return a.map(x => x / l); };
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  function orbit(v, kind, dx, dy, ph) {
    if (isScreen(v)) return;   // (the chart screen: nothing to turn)
    const o = sub(v.pos, v.tgt), r = Math.hypot(...o) || 1e-3;
    if (kind === 'rotate') {
      let th = Math.atan2(o[0], o[2]), phi = Math.acos(Math.max(-1, Math.min(1, o[1] / r)));
      th -= 2 * Math.PI * dx / ph; phi = Math.max(0.03, Math.min(Math.PI - 0.03, phi - 2 * Math.PI * dy / ph));
      v.pos = [v.tgt[0] + r * Math.sin(phi) * Math.sin(th), v.tgt[1] + r * Math.cos(phi), v.tgt[2] + r * Math.sin(phi) * Math.cos(th)];
    } else if (kind === 'pan') {
      const f = norm(sub(v.tgt, v.pos)), right = norm(cross(f, [0, 1, 0])), up = cross(right, f);
      const k = 2 * r * Math.tan((v.fov || 40) * Math.PI / 360) / ph;
      for (let i = 0; i < 3; i++) { const d = (-dx * right[i] + dy * up[i]) * k; v.pos[i] += d; v.tgt[i] += d; }
    } else if (kind === 'zoom') {
      const s = Math.max(0.03 / r, Math.min(12 / r, Math.exp(dy * 0.0012)));
      v.pos = [v.tgt[0] + o[0] * s, v.tgt[1] + o[1] * s, v.tgt[2] + o[2] * s];
    }
    v.mod = true;
  }
  function fillPresetSelect(sel, value, withFree) {
    sel.innerHTML = (withFree ? '<option value="">자유 (마우스로 돌린 시점)</option>' : '')
      + '<optgroup label="기본">' + BUILTIN_PRESETS.map(p => `<option value="${p.id}">${p.name}</option>`).join('') + '</optgroup>'
      + (userPresets.length ? '<optgroup label="내 프리셋">' + userPresets.map(p => `<option value="${p.id}">${p.name}</option>`).join('') + '</optgroup>' : '');
    sel.value = value ?? '';
  }

  // ---------- the main view, split ----------
  const SPLITS = {
    '1': [[0, 0, 1, 1]],
    '2h': [[0, 0, 0.5, 1], [0.5, 0, 0.5, 1]],
    '2v': [[0, 0, 1, 0.5], [0, 0.5, 1, 0.5]],
    '3': [[0, 0, 0.62, 1], [0.62, 0, 0.38, 0.5], [0.62, 0.5, 0.38, 0.5]],
    '4': [[0, 0, 0.5, 0.5], [0.5, 0, 0.5, 0.5], [0, 0.5, 0.5, 0.5], [0.5, 0.5, 0.5, 0.5]],
  };
  const main = LS.get('piu-split', { mode: '1' });
  if (!Array.isArray(main.views)) {   // (from the older save: presets only)
    const pr = main.presets || ['', 'front', 'left', 'top'];
    main.views = [{ preset: pr[0] || '', cab: 'global', follow: false, mod: false }, ...[1, 2, 3].map(i => mkView(pr[i] || 'rear'))];
    delete main.presets;
  }
  const saveMain = () => LS.set('piu-split', main);
  let activePane = 0;
  const paneCams = [camera, new THREE.PerspectiveCamera(40, 1, 0.1, 1000), new THREE.PerspectiveCamera(40, 1, 0.1, 1000), new THREE.PerspectiveCamera(40, 1, 0.1, 1000)];
  const frames = document.createElement('div');
  frames.id = 'paneFrames';
  frames.style.cssText = 'position:fixed;pointer-events:none;z-index:1';
  document.body.appendChild(frames);
  let syncing = false;
  function layoutMain() {
    const R = ctx.view(), panes = SPLITS[main.mode] || SPLITS['1'];
    if (activePane >= panes.length) activePane = 0;
    Object.assign(frames.style, { left: R.left + 'px', top: R.top + 'px', width: R.w + 'px', height: R.h + 'px' });
    frames.innerHTML = panes.length === 1 ? '' : panes.map(([x, y, w, h], i) =>
      `<div style="position:absolute;left:${x * 100}%;top:${y * 100}%;width:${w * 100}%;height:${h * 100}%;box-sizing:border-box;border:${i === activePane ? '2px solid #7b6cff' : '1px solid #343947'}">
        <span style="position:absolute;left:8px;bottom:6px;font:11px system-ui;color:${i === activePane ? '#7b6cff' : '#8a939d'};background:rgba(12,13,16,.75);padding:2px 7px;border-radius:6px">${i + 1} · ${viewName(main.views[i])}</span></div>`).join('');
    const v = main.views[activePane];
    fillPresetSelect($('camPreset'), v.preset || '', activePane === 0);
    const slot = $('camPresetSlot'); if (slot) slot.textContent = (panes.length > 1 ? `창 ${activePane + 1} · ` : '') + viewName(v);
    syncing = true;
    if ($('camCab')) $('camCab').value = v.cab || 'global';
    if ($('camFollow')) $('camFollow').checked = !!v.follow;
    if ($('camFov')) { $('camFov').value = Math.round(activePane === 0 ? camera.fov : v.fov); $('camFov').dispatchEvent(new Event('input')); }
    if ($('camReset')) $('camReset').disabled = !v.preset;
    syncing = false;
  }
  function setSplit(mode) { main.mode = mode; activePane = 0; saveMain(); layoutMain(); }
  $('splitMode').value = main.mode;
  $('splitMode').onchange = e => setSplit(e.target.value);
  // a preset on the active pane (the first pane: the free camera jumps there and turns from there)
  function applyPreset(i, id) {
    if (i === 0) {
      const p = presetById(id);
      if (p.screen) main.views[0].follow = false;   // (the chart screen: the camera stays where it was, unused)
      else {
        if (isScreen(main.views[0])) main.views[0].follow = true;
        const fx = main.views[0].follow ? followX.v : 0;
        camera.position.set(...toWorld(p.pos, fx)); controls.target.set(...toWorld(p.tgt, fx));
        camera.fov = p.fov || 40; camera.updateProjectionMatrix(); controls.update();
      }
      Object.assign(main.views[0], { preset: p.id, mod: false, cab: p.cab || 'global' });
    } else {
      const old = main.views[i];
      main.views[i] = { ...mkView(id), follow: presetById(id).screen ? false : old ? old.follow !== false : true };
    }
    saveMain(); layoutMain();
  }
  $('camPreset').onchange = e => { if (e.target.value) applyPreset(activePane, e.target.value); };
  if ($('camReset')) $('camReset').onclick = () => { const v = main.views[activePane]; if (v.preset) applyPreset(activePane, v.preset); };
  if ($('camCab')) $('camCab').onchange = () => { main.views[activePane].cab = $('camCab').value; saveMain(); };
  if ($('camFollow')) $('camFollow').onchange = () => {
    const v = main.views[activePane];
    if (syncing || !v) return;
    // (kept in place when switched: the view's numbers move by where the body is now)
    const on = $('camFollow').checked, d = followX.v / ctx.modelHeight() * (on ? -1 : 1);
    if (activePane !== 0) { v.pos[0] += d; v.tgt[0] += d; }
    v.follow = on; saveMain();
  };
  if ($('camFov')) $('camFov').addEventListener('input', () => {
    if (syncing) return;
    const f = +$('camFov').value, v = main.views[activePane];
    if (activePane === 0) { camera.fov = f; camera.updateProjectionMatrix(); main.views[0].mod = true; }
    else { v.fov = f; v.mod = true; }
    saveMain();
  });
  controls.addEventListener('start', () => { if (!main.views[0].mod && !isScreen(main.views[0])) { main.views[0].mod = true; layoutMain(); } });
  // the mouse: a click picks the pane; the first pane is the orbit camera (OrbitControls), the others are
  // turned (left drag), moved (right drag / Shift+drag) and zoomed (wheel) here
  const gl = ctx.renderer.domElement;
  const paneAt = e => {
    const panes = SPLITS[main.mode] || SPLITS['1'];
    const r = gl.getBoundingClientRect(), u = (e.clientX - r.left) / r.width, v = (e.clientY - r.top) / r.height;
    const i = panes.findIndex(([x, y, w, h]) => u >= x && u < x + w && v >= y && v < y + h);
    return { i, ph: i >= 0 ? panes[i][3] * r.height : r.height };
  };
  let paneDrag = null;
  gl.addEventListener('pointerdown', e => {
    const panes = SPLITS[main.mode]; if (!panes || panes.length === 1) return;
    const { i, ph } = paneAt(e);
    if (i >= 0 && i !== activePane) { activePane = i; layoutMain(); }
    if (i <= 0) return;
    e.stopImmediatePropagation(); e.preventDefault();
    paneDrag = { i, ph, x: e.clientX, y: e.clientY, kind: e.button === 2 || e.shiftKey || e.ctrlKey ? 'pan' : 'rotate' };
    try { gl.setPointerCapture(e.pointerId); } catch {}
  }, true);
  gl.addEventListener('pointermove', e => {
    if (!paneDrag) return;
    e.stopImmediatePropagation();
    orbit(main.views[paneDrag.i], paneDrag.kind, e.clientX - paneDrag.x, e.clientY - paneDrag.y, paneDrag.ph);
    paneDrag.x = e.clientX; paneDrag.y = e.clientY;
  }, true);
  const endPaneDrag = e => { if (!paneDrag) return; e.stopImmediatePropagation(); paneDrag = null; saveMain(); layoutMain(); };
  gl.addEventListener('pointerup', endPaneDrag, true);
  gl.addEventListener('pointercancel', endPaneDrag, true);
  gl.addEventListener('wheel', e => {
    const panes = SPLITS[main.mode]; if (!panes || panes.length === 1) return;
    const { i, ph } = paneAt(e);
    if (i <= 0) return;
    e.stopImmediatePropagation(); e.preventDefault();
    orbit(main.views[i], 'zoom', 0, e.deltaY, ph);
    clearTimeout(gl._wheelSave); gl._wheelSave = setTimeout(() => { saveMain(); layoutMain(); }, 300);
  }, { capture: true, passive: false });
  gl.addEventListener('contextmenu', e => e.preventDefault());
  $('camSave').onclick = () => {
    const name = prompt('프리셋 이름', `내 시점 ${userPresets.length + 1}`); if (!name) return;
    let pos, tgt, fov;
    if (activePane === 0) { const fx = main.views[0].follow ? followX.v : 0; pos = toRel(camera.position, fx); tgt = toRel(controls.target, fx); fov = camera.fov; }
    else { const v = main.views[activePane]; pos = [...v.pos]; tgt = [...v.tgt]; fov = v.fov; }
    const id = 'u' + Date.now();
    userPresets.push({ id, name, pos, tgt, fov });
    LS.set('piu-cam-presets', userPresets);
    Object.assign(main.views[activePane], { preset: id, mod: false }); saveMain();
    layoutMain(); ctx.status(`시점 프리셋을 저장했어요: ${name}`);
  };
  $('camDel').onclick = () => {
    const id = $('camPreset').value, i = userPresets.findIndex(p => p.id === id);
    if (i < 0) { ctx.status('지울 내 프리셋을 위 시점 목록에서 고르세요 (기본 프리셋은 지울 수 없어요).'); return; }
    if (!confirm(`프리셋 "${userPresets[i].name}"을(를) 지울까요?`)) return;
    userPresets.splice(i, 1); LS.set('piu-cam-presets', userPresets); layoutMain();
  };
  // the first pane following the body: moved by how far the body went since the last frame
  let lastFx = 0;
  function followStep() {
    followX.v += (ctx.bodyX() - followX.v) * 0.15;
    const dfx = followX.v - lastFx; lastFx = followX.v;
    if (main.views[0].follow && Math.abs(dfx) > 1e-6) { camera.position.x += dfx; controls.target.x += dfx; }
  }
  function renderMain() {
    followStep();
    const panes = SPLITS[main.mode] || SPLITS['1'];
    const ucsOnly = document.body.classList.contains('mode-ucs');   // (the UCS editor alone: the chart screen, nothing else)
    controls.enabled = !ucsOnly && !isScreen(main.views[0]);   // (the first pane on the chart screen: no orbiting it unseen)
    if (ucsOnly) { renderFlat(ctx.crop.chart()); return; }
    if (panes.length === 1 && isScreen(main.views[0])) { renderFlat(); return; }
    hideFlat();
    if (panes.length === 1) {
      renderer.setScissorTest(false);
      viewFor(camera, main.views[0]); renderer.render(scene, camera); viewRestore();
      return;
    }
    const W = renderer.domElement.clientWidth, H = renderer.domElement.clientHeight;
    renderer.setScissorTest(true);
    panes.forEach(([x, y, w, h], i) => {
      const px = Math.round(x * W), py = Math.round(y * H), pw = Math.round(w * W), ph = Math.round(h * H);
      const cam = paneCams[i];
      cam.aspect = pw / ph;
      if (i === 0) cam.updateProjectionMatrix(); else place(cam, main.views[i]);
      renderer.setViewport(px, H - py - ph, pw, ph); renderer.setScissor(px, H - py - ph, pw, ph);
      if (isScreen(main.views[i])) { renderScreen(renderer, pw / ph); return; }
      viewFor(cam, main.views[i]);
      renderer.render(scene, cam);
    });
    viewRestore();
    renderer.setScissorTest(false); renderer.setViewport(0, 0, W, H);
    camera.aspect = W / H; camera.updateProjectionMatrix();
  }

  // ---------- the recording studio ----------
  const st = {
    open: false, layouts: { ...DEFS(), ...LS.get(LKEY(), {}) },
    layoutName: LS.get(CKEY(), Object.keys(DEFS())[0]), kind: isUcs(),
    sel: -1, recording: false, cancel: false,
    out: { res: '1920x1080', fps: 60, codec: 'av1', quality: 'high', audio: true,
      tick: 'off', tickVol: 0.7, intro: true, introSec: 4, wait: 2, results: true, resultSec: 7,
      ...LS.get('piu-studio-out', {}) },
    bgImg: null, preview: null,
  };
  // a layout as used here: camera panels each with a view (older saves had a preset only), and every
  // panel's display settings (hidden, opacity, background box, border; the chart: lanes only or the screen)
  function loadLayout(name) {
    const L = JSON.parse(JSON.stringify(st.layouts[name] || Object.values(DEFS())[0]));
    for (const p of L.panels) {
      if (p.type === 'camera' && !p.view) p.view = mkView(p.preset || 'rear');
      if (p.box === undefined) p.box = p.type !== 'judge' && p.type !== 'camera' && p.type !== 'gauge';
      if (p.opacity === undefined) p.opacity = 1;
      if (p.hidden === undefined) p.hidden = false;
      if (p.border === undefined) p.border = false;
    }
    return L;
  }
  let layout = loadLayout(st.layoutName);
  const panelName = p => `${TYPE_NAME[p.type]}${p.type === 'camera' ? ' · ' + viewName(p.view) : ''}`;
  const stR = new THREE.WebGLRenderer({ antialias: true, alpha: false });
  stR.outputColorSpace = renderer.outputColorSpace;
  stR.toneMapping = renderer.toneMapping;
  const stCams = [];
  const root = document.createElement('div');
  root.id = 'studio'; root.hidden = true;
  root.innerHTML = `
  <style>
    #studio { position:fixed; inset:0; z-index:60; background:var(--bg); display:flex; flex-direction:column; color:var(--text); font:13px/1.4 "Segoe UI","Malgun Gothic",system-ui,sans-serif; }
    #studio .st-top { height:52px; display:flex; align-items:center; gap:10px; padding:0 12px; background:var(--surface); border-bottom:1px solid var(--line); }
    #studio .st-title { display:flex; align-items:center; gap:9px; font-weight:700; margin-right:10px; }
    #studio .st-title i { width:10px; height:10px; border-radius:50%; background:var(--danger); box-shadow:0 0 0 4px rgba(255,95,109,.18); }
    #studio .lbl { color:var(--sub); }
    #studio .st-main { flex:1; display:flex; min-height:0; }
    #studio .st-stage { flex:1; display:flex; align-items:center; justify-content:center; background:#08090b; min-width:0; padding:18px; position:relative;
      background-image:radial-gradient(circle, #1b1e25 1px, transparent 1px); background-size:18px 18px; }
    #studio canvas.st-cv { max-width:100%; max-height:100%; border-radius:6px; box-shadow:0 0 0 1px var(--line-2), var(--shadow); }
    #studio .st-side { width:330px; overflow-y:auto; background:var(--surface); border-left:1px solid var(--line); padding:12px; }
    #studio .row { display:flex; gap:8px; align-items:center; margin:7px 0; flex-wrap:wrap; }
    #studio .row > span:first-child { color:var(--sub); min-width:70px; }
    #studio .row select { flex:1; }
    #studio .add { display:grid; grid-template-columns:1fr 1fr; gap:6px; }
    #studio .add button { justify-content:flex-start; }
    #studio .plist div { padding:8px 10px; border:1px solid var(--line); border-radius:8px; margin:5px 0; cursor:pointer; display:flex; justify-content:space-between; background:var(--surface); }
    #studio .plist div:hover { border-color:var(--line-2); }
    #studio .plist div.on { border-color:var(--accent); background:var(--accent-bg); }
    #studio .plist span:last-child { color:var(--sub); font-variant-numeric:tabular-nums; display:flex; align-items:center; gap:6px; }
    #studio .plist div.hid > span:first-child { opacity:.45; text-decoration:line-through; }
    #studio .plist .eye { border:0; background:none; color:var(--sub); cursor:pointer; padding:0 2px; font-size:14px; line-height:1; }
    #studio .plist .eye:hover { color:var(--text); }
    #studio .seg { display:inline-flex; border:1px solid var(--line-2); border-radius:8px; overflow:hidden; }
    #studio .seg button { border:0; background:transparent; color:var(--sub); padding:5px 11px; cursor:pointer; font:inherit; }
    #studio .seg button.on { background:var(--accent); color:#fff; }
    #studio .props-h { color:var(--sub); font-size:11.5px; margin:12px 0 2px; text-transform:none; border-top:1px solid var(--line); padding-top:10px; }
    #studio .row input[type=range] { flex:1; }
    #studio .recbtn { background:var(--danger); border-color:var(--danger); color:#fff; font-weight:600; flex:1; justify-content:center; height:38px; }
    #studio .recbtn:hover { background:#ff7a86; }
    #studio .recbtn:disabled { opacity:.5; cursor:default; }
    #studio .prog { height:6px; background:var(--surface-3); border-radius:6px; overflow:hidden; margin:10px 0 6px; }
    #studio .prog i { display:block; height:100%; width:0; background:linear-gradient(90deg,var(--accent),#ff7a86); }
    #studio .note { color:var(--sub); font-size:11.5px; line-height:1.5; }
  </style>
  <div class="st-top">
    <span class="st-title"><i></i>녹화 스튜디오</span>
    <span class="lbl">배치</span><select data-s="layout" style="min-width:200px"></select>
    <button class="btn sm" data-s="saveLayout" title="지금 배치를 프리셋으로 저장 (같은 이름이면 덮어씀)">배치 저장</button>
    <button class="btn sm ghost" data-s="delLayout" title="선택한 배치 프리셋 지우기">삭제</button>
    <span class="seg" data-s="mode" style="margin-left:14px"><button data-m="arrange" class="on" title="창을 끌어 옮기고 크기를 바꿈">배치 편집</button><button data-m="camera" title="카메라 창 안에서 왼쪽 드래그 회전 · 오른쪽 드래그 이동 · 휠 확대">카메라 조작</button></span>
    <span style="flex:1"></span>
    <button class="btn sm" data-s="play">▶ 미리보기</button>
    <span data-s="time" style="color:var(--sub);min-width:60px;font-variant-numeric:tabular-nums">0.00</span>
    <button class="btn sm primary" data-s="close">완료</button>
  </div>
  <div class="st-main">
    <div class="st-stage"><canvas class="st-cv"></canvas></div>
    <div class="st-side">
      <div class="card"><div class="card-h">창 추가</div>
      <div class="add">${Object.entries(TYPE_NAME).map(([k, n]) => `<button class="btn sm" data-add="${k}">+ ${n}</button>`).join('')}</div></div>
      <div class="card"><div class="card-h">창 목록</div>
      <div class="note">배치 편집: 화면에서 끌어 옮기고, 오른쪽 아래 모서리로 크기를 바꿔요. 카메라 조작: 카메라 창 안에서 왼쪽 드래그 회전 · 오른쪽 드래그 이동 · 휠 확대 (휠은 배치 편집에서도 돼요). 눈 아이콘으로 창을 숨겨요.</div>
      <div class="plist" data-s="plist"></div>
      <div data-s="props"></div></div>
      <div class="card"><div class="card-h">배경</div>
      <div class="row"><span>색</span><input type="color" data-s="bg"></div></div>
      <div class="card"><div class="card-h">출력</div>
      <div class="row"><span>해상도</span><select data-s="res"><option>1280x720</option><option>1920x1080</option><option>2560x1440</option><option>3840x2160</option><option>1080x1920</option></select></div>
      <div class="row"><span>프레임</span><select data-s="fps"><option value="30">30 fps</option><option value="60">60 fps</option></select></div>
      <div class="row"><span>코덱</span><select data-s="codec"><option value="av1">AV1 (화질 대비 용량 최고)</option><option value="vp9">VP9 (호환성·속도)</option></select></div>
      <div class="row"><span>화질</span><select data-s="quality"><option value="max">최고</option><option value="high">높음</option><option value="mid">보통</option><option value="low">작게</option></select></div>
      <div class="row"><span>구간 (초)</span><input type="number" data-s="t0" step="0.1" value="0"> ~ <input type="number" data-s="t1" step="0.1" placeholder="끝"></div>
      <div class="row"><label><input type="checkbox" data-s="audio"> 음악 포함</label></div>
      <div class="note">WebM 파일로 저장합니다. 한 프레임씩 그려서 인코딩하므로 실시간보다 느리거나 빠를 수 있지만, 프레임이 빠지지 않습니다.</div>
      </div>
      <div class="card"><div class="card-h">연출</div>
      <div class="row"><span>박자음</span><select data-s="tick"><option value="off">끔</option><option value="note">노트마다</option><option value="press">밟을 때마다</option></select></div>
      <div class="row"><span>박자음 크기</span><input type="range" data-s="tickVol" min="0" max="1.5" step="0.05"></div>
      <div class="props-h">곡 진입 화면</div>
      <div class="row"><label><input type="checkbox" data-s="intro"> 녹화 처음에 넣기</label><span style="flex:1"></span><input type="number" data-s="introSec" min="1.5" max="15" step="0.5" style="width:62px"> 초</div>
      <div class="note">곡명·아티스트·채보 제작자·레벨은 설정 패널의 '채보 정보' 탭과 같은 값이에요 (PPV에 저장).</div>
      <div class="row"><span>곡명</span><input type="text" data-s="title" style="flex:1" placeholder="채보 파일 이름"></div>
      <div class="row"><span>아티스트</span><input type="text" data-s="artist" style="flex:1" placeholder="(비우면 표시 안 함)"></div>
      <div class="row"><span>채보 제작</span><input type="text" data-s="stepArtist" style="flex:1" placeholder="스텝 아티스트 (비우면 표시 안 함)"></div>
      <div class="row"><span>배경 이미지</span><button class="btn sm" data-s="bgPick">고르기</button><button class="btn sm ghost" data-s="bgClear">지우기</button><span data-s="bgName" class="note"></span><input type="file" accept="image/*" data-s="bgFile" hidden></div>
      <div class="props-h">끝난 뒤</div>
      <div class="row"><span>대기</span><input type="number" data-s="wait" min="0" max="30" step="0.5" style="width:62px"> 초 <span class="note">(마지막 노트 뒤 화면을 더 녹화)</span></div>
      <div class="row"><label><input type="checkbox" data-s="results"> 결과창 넣기</label><span style="flex:1"></span><input type="number" data-s="resultSec" min="2" max="30" step="0.5" style="width:62px"> 초</div>
      <div class="note">진입 화면과 결과창의 배경으로 위 이미지를 씁니다 (결과창은 어둡게). 결과창은 판정 계산이 끝난 채보에서만 들어가요.</div>
      <div class="row"><button class="btn sm" data-s="pvIntro">진입 화면 미리보기</button><button class="btn sm" data-s="pvResult">결과창 미리보기</button></div>
      </div>
      <div class="row"><button class="btn recbtn" data-s="record">● 녹화 시작</button><button class="btn" data-s="cancel" disabled>중지</button></div>
      <div class="prog"><i data-s="bar"></i></div>
      <div class="note" data-s="recInfo"></div>
    </div>
  </div>`;
  document.body.appendChild(root);
  const S = k => root.querySelector(`[data-s="${k}"]`);
  const cv = root.querySelector('.st-cv'), g2 = cv.getContext('2d');
  const outSize = () => { const [w, h] = st.out.res.split('x').map(Number); return { w, h }; };

  function refreshLayoutSelect() {
    S('layout').innerHTML = Object.keys(st.layouts).map(n => `<option>${n}</option>`).join('');
    S('layout').value = st.layoutName;
  }
  function refreshList() {
    S('plist').innerHTML = layout.panels.map((p, i) => `<div data-i="${i}" class="${i === st.sel ? 'on' : ''}${p.hidden ? ' hid' : ''}"><span>${i + 1}. ${panelName(p)}</span><span>${Math.round(p.w * 100)}×${Math.round(p.h * 100)}%<button class="eye" data-eye="${i}" title="${p.hidden ? '보이기' : '숨기기'}">${p.hidden ? '◌' : '●'}</button></span></div>`).join('');
    const p = layout.panels[st.sel];
    if (!p) { S('props').innerHTML = '<div class="note" style="margin-top:6px">창을 고르면 위치·크기·표시와 카메라 시점을 바꿀 수 있어요.</div>'; return; }
    const v = p.view;
    S('props').innerHTML = `
      <div class="props-h">${st.sel + 1}. ${TYPE_NAME[p.type]} 설정</div>
      <div class="row"><span>위치 (%)</span>x <input type="number" data-p="x" value="${(p.x * 100).toFixed(1)}"> y <input type="number" data-p="y" value="${(p.y * 100).toFixed(1)}"></div>
      <div class="row"><span>크기 (%)</span>w <input type="number" data-p="w" value="${(p.w * 100).toFixed(1)}"> h <input type="number" data-p="h" value="${(p.h * 100).toFixed(1)}"></div>
      <div class="row"><span>표시</span><label><input type="checkbox" data-b="hidden" ${p.hidden ? 'checked' : ''}> 숨기기</label><label><input type="checkbox" data-b="box" ${p.box ? 'checked' : ''}> 배경 상자</label><label><input type="checkbox" data-b="border" ${p.border ? 'checked' : ''}> 테두리</label></div>
      <div class="row"><span>불투명도</span><input type="range" data-r="opacity" min="10" max="100" step="5" value="${Math.round(p.opacity * 100)}"><span data-rv="opacity" style="min-width:36px">${Math.round(p.opacity * 100)}%</span></div>
      ${p.type === 'chart' ? `<div class="row"><span>범위</span><select data-c="full"><option value="0">채보 레인만</option><option value="1">화면 전체 (BGA 포함)</option></select></div>` : ''}
      ${p.type === 'camera' ? `
      <div class="props-h">카메라</div>
      <div class="row"><span>시점</span><select data-c="preset"></select></div>
      <div class="row"><span>기체</span><select data-c="cab"><option value="global">보기 탭 설정 따름</option><option value="show">보이기</option><option value="hide">숨기기</option></select></div>
      <div class="row"><span>따라가기</span><label><input type="checkbox" data-c="follow" ${v.follow !== false ? 'checked' : ''}> 몸을 따라 좌우 이동</label></div>
      <div class="row"><span>화각</span><input type="range" data-c="fov" min="15" max="90" step="1" value="${Math.round(v.fov)}"><span data-rv="fov" style="min-width:36px">${Math.round(v.fov)}°</span></div>
      <div class="row"><button class="btn sm" data-op="fromMain" title="메인 화면에서 지금 보고 있는 시점을 이 창으로">메인 시점 가져오기</button><button class="btn sm" data-op="resetView" ${v.preset ? '' : 'disabled'}>프리셋으로 되돌리기</button></div>` : ''}
      <div class="row"><button class="btn sm" data-op="up">앞으로</button><button class="btn sm" data-op="down">뒤로</button><button class="btn sm" data-op="dup">복제</button><button class="btn sm ghost" data-op="del">삭제</button></div>`;
    const P = k => S('props').querySelector(k);
    if (p.type === 'camera') { fillPresetSelect(P('[data-c=preset]'), v.preset || '', !v.preset); P('[data-c=cab]').value = v.cab || 'global'; }
    if (p.type === 'chart') P('[data-c=full]').value = p.full ? '1' : '0';
    S('props').querySelectorAll('[data-p]').forEach(inp => inp.onchange = () => { p[inp.dataset.p] = Math.max(0, Math.min(1, +inp.value / 100)); refreshList(); });
    S('props').querySelectorAll('[data-b]').forEach(inp => inp.onchange = () => { p[inp.dataset.b] = inp.checked; refreshList(); });
    S('props').querySelectorAll('[data-r]').forEach(inp => inp.oninput = () => { p[inp.dataset.r] = +inp.value / 100; P(`[data-rv=${inp.dataset.r}]`).textContent = inp.value + '%'; });
    S('props').querySelectorAll('[data-c]').forEach(inp => {
      const k = inp.dataset.c;
      const on = () => {
        if (k === 'full') p.full = inp.value === '1';
        else if (k === 'preset') { if (inp.value) p.view = { ...mkView(inp.value), follow: presetById(inp.value).screen ? false : v.follow !== false }; refreshList(); }
        else if (k === 'cab') v.cab = inp.value;
        else if (k === 'follow') { const d = followX.v / ctx.modelHeight() * (inp.checked ? -1 : 1); v.pos[0] += d; v.tgt[0] += d; v.follow = inp.checked; }
        else if (k === 'fov') { v.fov = +inp.value; v.mod = true; P('[data-rv=fov]').textContent = inp.value + '°'; }
      };
      if (k === 'fov') inp.oninput = on; else inp.onchange = on;
    });
    S('props').querySelectorAll('[data-op]').forEach(b => b.onclick = () => {
      const i = st.sel, op = b.dataset.op;
      if (op === 'del') { layout.panels.splice(i, 1); st.sel = -1; }
      else if (op === 'dup') { const c = JSON.parse(JSON.stringify(p)); c.x = Math.min(0.9, p.x + 0.03); c.y = Math.min(0.9, p.y + 0.03); layout.panels.push(c); st.sel = layout.panels.length - 1; }
      else if (op === 'up' && i < layout.panels.length - 1) { [layout.panels[i], layout.panels[i + 1]] = [layout.panels[i + 1], layout.panels[i]]; st.sel = i + 1; }
      else if (op === 'down' && i > 0) { [layout.panels[i], layout.panels[i - 1]] = [layout.panels[i - 1], layout.panels[i]]; st.sel = i - 1; }
      else if (op === 'fromMain') p.view = mainAsView(v.follow !== false);
      else if (op === 'resetView' && v.preset) p.view = { ...mkView(v.preset), follow: presetById(v.preset).screen ? false : v.follow !== false };
      refreshList();
    });
  }
  function syncOutUI() {
    S('res').value = st.out.res; S('fps').value = String(st.out.fps); S('codec').value = st.out.codec; S('quality').value = st.out.quality;
    S('audio').checked = !!st.out.audio; S('bg').value = layout.bg || '#0b0e14';
    S('tick').value = st.out.tick; S('tickVol').value = st.out.tickVol;
    S('intro').checked = !!st.out.intro; S('introSec').value = st.out.introSec; { const ci = ctx.chartInfo(); S('title').value = ci.title; S('artist').value = ci.artist; S('stepArtist').value = ci.stepArtist; }
    S('wait').value = st.out.wait; S('results').checked = !!st.out.results; S('resultSec').value = st.out.resultSec;
    S('title').placeholder = ctx.introInfo().title || '채보 파일 이름';
    S('bgName').textContent = st.bgImg ? '설정됨' : '없음';
  }
  // the staging settings (remembered); the background image kept too, made smaller (as JPEG) to fit
  const saveOut = () => LS.set('piu-studio-out', st.out);
  S('tick').onchange = () => { st.out.tick = S('tick').value; saveOut(); };
  for (const k of ['title', 'artist', 'stepArtist']) S(k).oninput = () => ctx.setChartInfo({ [k]: S(k).value });
  for (const k of ['tickVol', 'introSec', 'wait', 'resultSec']) S(k).onchange = () => { st.out[k] = Math.max(0, +S(k).value || 0); saveOut(); };
  for (const k of ['intro', 'results']) S(k).onchange = () => { st.out[k] = S(k).checked; saveOut(); };
  const loadImg = src => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; });
  try { const d = localStorage.getItem('piu-studio-bg'); if (d) loadImg(d).then(im => { st.bgImg = im; if (st.open) syncOutUI(); }); } catch {}
  S('bgPick').onclick = () => S('bgFile').click();
  S('bgFile').onchange = async () => {
    const f = S('bgFile').files[0]; if (!f) return;
    const url = URL.createObjectURL(f);
    try {
      const im = await loadImg(url), k = Math.min(1, 1920 / im.width, 1080 / im.height);
      const c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      const data = c.toDataURL('image/jpeg', 0.88);
      st.bgImg = await loadImg(data);
      try { localStorage.setItem('piu-studio-bg', data); } catch { ctx.status('배경 이미지가 커서 이번에만 쓰고 저장하지는 못했어요.'); }
    } catch { ctx.status('이미지를 읽지 못했어요.'); }
    URL.revokeObjectURL(url); S('bgFile').value = ''; syncOutUI();
  };
  S('bgClear').onclick = () => { st.bgImg = null; try { localStorage.removeItem('piu-studio-bg'); } catch {} syncOutUI(); };
  S('pvIntro').onclick = async () => { const I = introInfo(); await preloadLevelBall(I.mode, I.level); st.preview = { kind: 'intro', t0: performance.now() }; };
  S('pvResult').onclick = () => {
    if (!resultFor()) { ctx.status('결과창은 판정 계산이 끝난 뒤에 볼 수 있어요 (채보와 모델을 불러오고 잠시 기다리세요).'); return; }
    const R = resultFor(); preloadLevelBall(R.mode, R.level).then(() => { st.preview = { kind: 'result', t0: performance.now(), R }; });
  };
  // what the intro shows: typed in, else from the chart
  function introInfo() {
    const I = ctx.introInfo ? ctx.introInfo() : {};
    return { ...I, title: I.title || '', artist: I.artist || '', stepArtist: I.stepArtist || '' };
  }
  // the result with what is typed in here (the title, the step artist)
  function resultFor() {
    const R = ctx.resultData(); if (!R) return null;
    const I = introInfo();
    return { ...R, title: I.title || R.title, stepArtist: I.stepArtist };
  }
  // the intro / results over the stage (fading by `alpha`): drawn on their own canvas, then onto the stage
  const fxCv = document.createElement('canvas');
  function overlay(kind, age, alpha, R) {
    const W = cv.width, H = cv.height;
    if (fxCv.width !== W || fxCv.height !== H) { fxCv.width = W; fxCv.height = H; }
    const g = fxCv.getContext('2d'); g.clearRect(0, 0, W, H);
    if (kind === 'intro') drawIntroScreen(g, W, H, age, st.out.introSec, introInfo(), st.bgImg);
    else drawResultScreen(g, W, H, age, R, st.bgImg);
    g2.save(); g2.globalAlpha = Math.max(0, Math.min(1, alpha)); g2.drawImage(fxCv, 0, 0); g2.restore();
  }
  for (const k of ['res', 'fps', 'codec', 'quality']) S(k).onchange = () => { st.out[k] = k === 'fps' ? +S(k).value : S(k).value; LS.set('piu-studio-out', st.out); sizeStage(); };
  S('audio').onchange = () => { st.out.audio = S('audio').checked; LS.set('piu-studio-out', st.out); };
  S('bg').oninput = () => { layout.bg = S('bg').value; };
  S('layout').onchange = () => { st.layoutName = S('layout').value; layout = loadLayout(st.layoutName); st.sel = -1; LS.set(CKEY(), st.layoutName); syncOutUI(); refreshList(); };
  S('saveLayout').onclick = () => {
    const name = prompt('배치 프리셋 이름', st.layoutName); if (!name) return;
    st.layouts[name] = JSON.parse(JSON.stringify(layout)); st.layoutName = name;
    const mine = LS.get(LKEY(), {}); mine[name] = st.layouts[name]; LS.set(LKEY(), mine); LS.set(CKEY(), name);
    refreshLayoutSelect(); ctx.status(`배치 프리셋을 저장했어요: ${name}`);
  };
  S('delLayout').onclick = () => {
    const mine = LS.get(LKEY(), {});
    if (!mine[st.layoutName]) { ctx.status('기본 배치는 지울 수 없어요.'); return; }
    if (!confirm(`배치 "${st.layoutName}"을(를) 지울까요?`)) return;
    delete mine[st.layoutName]; LS.set(LKEY(), mine);
    st.layouts = { ...DEFS(), ...mine }; st.layoutName = Object.keys(st.layouts)[0];
    layout = loadLayout(st.layoutName); refreshLayoutSelect(); refreshList();
  };
  root.querySelectorAll('[data-add]').forEach(b => b.onclick = () => {
    const t = b.dataset.add;
    const sz = { judge: [0.26, 0.24], gauge: [0.5, 0.06] }[t] || [0.4, 0.4];
    layout.panels.push({ type: t, view: t === 'camera' ? mainAsView(true) : undefined, x: 0.3, y: t === 'gauge' ? 0.02 : 0.3, w: sz[0], h: sz[1],
      box: t !== 'judge' && t !== 'camera' && t !== 'gauge', opacity: 1, hidden: false, border: false });
    st.sel = layout.panels.length - 1; refreshList();
  });
  S('plist').onclick = e => {
    const eye = e.target.closest('[data-eye]');
    if (eye) { const p = layout.panels[+eye.dataset.eye]; p.hidden = !p.hidden; refreshList(); return; }
    const d = e.target.closest('[data-i]'); if (d) { st.sel = +d.dataset.i; refreshList(); }
  };
  st.mode = 'arrange';
  S('mode').onclick = e => { const b = e.target.closest('[data-m]'); if (!b) return; st.mode = b.dataset.m; S('mode').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); };
  S('close').onclick = () => close();
  S('play').onclick = () => { if (ctx.isPlaying()) ctx.pause(); else ctx.play(); };
  addEventListener('keydown', e => { if (st.open && e.key === 'Escape' && !st.recording) close(); });

  // the mouse on the stage: arranging (move, or resize from the bottom-right corner), or turning the camera
  // panel under it (left drag rotate, right / Shift drag pan); the wheel zooms a camera panel in both modes
  let drag = null;
  const stagePt = e => { const r = cv.getBoundingClientRect(); return { u: (e.clientX - r.left) / r.width, v: (e.clientY - r.top) / r.height, r }; };
  const panelAt = (u, v, camOnly) => {
    for (let i = layout.panels.length - 1; i >= 0; i--) {
      const p = layout.panels[i];
      if (p.hidden && st.mode === 'camera') continue;
      if (camOnly && p.type !== 'camera') continue;
      if (u >= p.x && u <= p.x + p.w && v >= p.y && v <= p.y + p.h) return i;
    }
    return -1;
  };
  cv.addEventListener('contextmenu', e => e.preventDefault());
  cv.addEventListener('pointerdown', e => {
    const { u, v, r } = stagePt(e);
    if (st.mode === 'camera') {
      const i = panelAt(u, v, true); if (i < 0) return;
      if (i !== st.sel) { st.sel = i; refreshList(); }
      drag = { cam: true, i, x: e.clientX, y: e.clientY, ph: layout.panels[i].h * r.height, kind: e.button === 2 || e.shiftKey || e.ctrlKey ? 'pan' : 'rotate' };
      try { cv.setPointerCapture(e.pointerId); } catch {} return;
    }
    const i = panelAt(u, v, false);
    if (i >= 0) {
      const p = layout.panels[i];
      const corner = (p.x + p.w - u) * r.width < 14 && (p.y + p.h - v) * r.height < 14;
      drag = { i, corner, u, v, p0: { ...p } }; st.sel = i; refreshList(); try { cv.setPointerCapture(e.pointerId); } catch {} return;
    }
    st.sel = -1; refreshList();
  });
  cv.addEventListener('pointermove', e => {
    const { u, v, r } = stagePt(e);
    if (drag && drag.cam) {
      orbit(layout.panels[drag.i].view, drag.kind, e.clientX - drag.x, e.clientY - drag.y, drag.ph);
      drag.x = e.clientX; drag.y = e.clientY; return;
    }
    if (!drag) {   // (the corner shows the resize cursor; camera mode: a hand over camera panels)
      if (st.mode === 'camera') { cv.style.cursor = panelAt(u, v, true) >= 0 ? 'grab' : 'default'; return; }
      const p = layout.panels[st.sel];
      cv.style.cursor = p && (p.x + p.w - u) * r.width < 14 && (p.y + p.h - v) * r.height < 14 && u <= p.x + p.w && v <= p.y + p.h ? 'nwse-resize' : 'default';
      return;
    }
    const p = layout.panels[drag.i], du = u - drag.u, dv = v - drag.v, snap = x => Math.round(x * 200) / 200;
    if (drag.corner) { p.w = snap(Math.max(0.05, Math.min(1 - p.x, drag.p0.w + du))); p.h = snap(Math.max(0.02, Math.min(1 - p.y, drag.p0.h + dv))); }
    else { p.x = snap(Math.max(0, Math.min(1 - p.w, drag.p0.x + du))); p.y = snap(Math.max(0, Math.min(1 - p.h, drag.p0.y + dv))); }
  });
  cv.addEventListener('pointerup', () => { if (drag) { drag = null; refreshList(); } });
  cv.addEventListener('wheel', e => {
    const { u, v, r } = stagePt(e), i = panelAt(u, v, true); if (i < 0) return;
    e.preventDefault();
    orbit(layout.panels[i].view, 'zoom', 0, e.deltaY, layout.panels[i].h * r.height);
    clearTimeout(cv._wt); cv._wt = setTimeout(refreshList, 250);
  }, { passive: false });

  // the stage at a size: preview half the output (to keep it light), the output size when recording
  function sizeStage(full) {
    const { w, h } = outSize(), k = full ? 1 : Math.min(1, 1280 / w);
    cv.width = Math.round(w * k); cv.height = Math.round(h * k);
    stR.setPixelRatio(1); stR.setSize(cv.width, cv.height, false);
  }
  // draw the stage: every camera panel into the WebGL canvas (each its own viewport), then onto the stage
  // with the 2D panels (chart, judgement, foot view, state graph) over them
  function compose(now) {
    const W = cv.width, H = cv.height, bg = layout.bg || '#0b0e14';
    followStep();
    const shown = layout.panels.filter(p => !p.hidden);
    ctx.drawOverlays(now, shown.map(p => p.type));
    g2.globalAlpha = 1; g2.fillStyle = bg; g2.fillRect(0, 0, W, H);
    let ci = 0;
    for (const p of shown) {
      const bx = p.x * W, by = p.y * H, bw = p.w * W, bh = p.h * H;
      g2.globalAlpha = p.opacity ?? 1;
      if (p.type === 'camera' && isScreen(p.view)) {   // (the chart screen as it is, fitted into the panel)
        const src = ctx.canvases.chart, k = Math.min(bw / src.width, bh / src.height), dw = src.width * k, dh = src.height * k;
        g2.fillStyle = '#000'; g2.fillRect(bx, by, bw, bh);
        g2.drawImage(src, bx + (bw - dw) / 2, by + (bh - dh) / 2, dw, dh);
      } else if (p.type === 'camera') {
        const cam = stCams[ci] || (stCams[ci] = new THREE.PerspectiveCamera(40, 1, 0.1, 1000)); ci++;
        const px = Math.round(bx), py = Math.round(by), pw = Math.max(2, Math.round(bw)), ph = Math.max(2, Math.round(bh));
        cam.aspect = pw / ph; place(cam, p.view);
        stR.setScissorTest(true);
        stR.setClearColor(new THREE.Color(bg), 1);
        stR.setViewport(px, H - py - ph, pw, ph); stR.setScissor(px, H - py - ph, pw, ph); stR.clear();
        viewFor(cam, p.view);
        stR.render(scene, cam);
        stR.setScissorTest(false);
        g2.drawImage(stR.domElement, px, py, pw, ph, px, py, pw, ph);
      } else {
        const src = ctx.canvases[p.type];
        if (src && src.width) {
          const c = p.type === 'chart' && p.full ? { x: 0, y: 0, w: src.width, h: src.height }
            : ctx.crop && ctx.crop[p.type] ? ctx.crop[p.type]() : { x: 0, y: 0, w: src.width, h: src.height };
          const k = Math.min(bw / c.w, bh / c.h), dw = c.w * k, dh = c.h * k;
          if (p.box) { g2.fillStyle = 'rgba(0,0,0,.35)'; g2.fillRect(bx, by, bw, bh); }
          g2.drawImage(src, c.x, c.y, c.w, c.h, bx + (bw - dw) / 2, by + (bh - dh) / 2, dw, dh);
        }
      }
      if (p.border) { g2.strokeStyle = 'rgba(255,255,255,.85)'; g2.lineWidth = Math.max(2, W / 640); g2.strokeRect(bx + 1, by + 1, bw - 2, bh - 2); }
    }
    viewRestore();
    g2.globalAlpha = 1;
    // (the layout's frames while arranging, not in the recording)
    if (!st.recording) {
      layout.panels.forEach((p, i) => {
        g2.setLineDash(p.hidden ? [6, 5] : []);
        g2.strokeStyle = i === st.sel ? '#7b6cff' : p.hidden ? 'rgba(255,255,255,.18)' : 'rgba(255,255,255,.25)'; g2.lineWidth = i === st.sel ? 3 : 1;
        g2.strokeRect(p.x * W + 0.5, p.y * H + 0.5, p.w * W - 1, p.h * H - 1);
        g2.setLineDash([]);
        if (i === st.sel && st.mode === 'arrange') { g2.fillStyle = '#7b6cff'; g2.fillRect(p.x * W + p.w * W - 10, p.y * H + p.h * H - 10, 10, 10); }
        const label = `${i + 1}. ${panelName(p)}${p.hidden ? ' (숨김)' : ''}`;
        g2.font = '12px system-ui'; g2.textAlign = 'left';
        const lw = g2.measureText(label).width + 10;
        g2.fillStyle = 'rgba(0,0,0,.6)'; g2.fillRect(p.x * W + 4, p.y * H + 4, lw, 18);
        g2.fillStyle = i === st.sel ? '#a79cff' : '#cfd6de';
        g2.fillText(label, p.x * W + 9, p.y * H + 17);
      });
    }
  }
  function open() {
    // (the UCS editor alone or not: its own presets; the panels and tools that need the character hidden)
    if (st.kind !== isUcs()) {
      st.kind = isUcs(); st.layouts = { ...DEFS(), ...LS.get(LKEY(), {}) };
      st.layoutName = LS.get(CKEY(), Object.keys(st.layouts)[0]);
      if (!st.layouts[st.layoutName]) st.layoutName = Object.keys(st.layouts)[0];
      layout = loadLayout(st.layoutName); st.sel = -1;
    }
    root.querySelectorAll('[data-add]').forEach(b => { b.style.display = st.kind && !UCS_TYPES.includes(b.dataset.add) ? 'none' : ''; });
    S('mode').style.display = st.kind ? 'none' : '';
    if (st.kind) { st.mode = 'arrange'; S('mode').querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.m === 'arrange')); }
    st.open = true; root.hidden = false; refreshLayoutSelect(); syncOutUI(); refreshList(); sizeStage(false);
    S('t1').placeholder = (ctx.chartEnd() || 0).toFixed(1);
  }
  function close() { if (st.recording) return; st.open = false; root.hidden = true; ctx.layout(); }
  $('studioBtn').onclick = () => open();

  // ---------- recording (offline: frame by frame) ----------
  const QUALITY_BPP = { max: 0.16, high: 0.1, mid: 0.06, low: 0.035 };   // bits per pixel per frame at 30 fps (AV1; VP9 × 1.35)
  async function record() {
    if (!ctx.hasChart()) { ctx.status('채보를 먼저 불러오세요.'); return; }
    if (!('VideoEncoder' in window)) { ctx.status('이 브라우저는 영상 인코딩(WebCodecs)을 지원하지 않아요. Chrome이나 Edge를 쓰세요.'); return; }
    const { w, h } = outSize(), fps = st.out.fps;
    const chartEnd = ctx.chartEnd();
    const t0 = Math.max(0, +S('t0').value || 0), t1 = +S('t1').value > t0 ? +S('t1').value : chartEnd;
    if (t1 <= t0) { ctx.status('녹화 구간을 확인하세요.'); return; }
    const R = st.out.results ? resultFor() : null;
    { const I = introInfo(); await preloadLevelBall(I.mode, I.level); }   // (the level ball drawn from the first frame)
    const tIntro = st.out.intro ? Math.max(1.5, st.out.introSec) : 0, tWait = Math.max(0, st.out.wait || 0), tRes = R ? Math.max(2, st.out.resultSec) : 0;
    const total = tIntro + (t1 - t0) + tWait + tRes;
    const frames = Math.ceil(total * fps);
    if (st.out.results && !R) ctx.status('판정 계산이 아직 없어서 결과창 없이 녹화합니다.');
    // the codec: AV1 by the size and rate (levels), VP9 otherwise / if not supported
    const px = w * h, lvl = px <= 1280 * 720 ? (fps > 30 ? '05' : '04') : px <= 1920 * 1080 ? (fps > 30 ? '09' : '08') : px <= 2560 * 1440 ? (fps > 30 ? '12' : '12') : (fps > 30 ? '13' : '12');
    const bpp = QUALITY_BPP[st.out.quality] || 0.1;
    const cands = st.out.codec === 'av1'
      ? [{ codec: `av01.0.${lvl}M.08`, mk: 'V_AV1', k: 1 }, { codec: 'vp09.00.41.08', mk: 'V_VP9', k: 1.35 }]
      : [{ codec: 'vp09.00.41.08', mk: 'V_VP9', k: 1.35 }, { codec: `av01.0.${lvl}M.08`, mk: 'V_AV1', k: 1 }];
    let vcfg = null, vmk = null;
    for (const c of cands) {
      const cfg = { codec: c.codec, width: w, height: h, framerate: fps, bitrate: Math.round(px * bpp * c.k * 30 * Math.sqrt(fps / 30)), latencyMode: 'quality', bitrateMode: 'variable' };
      try { if ((await VideoEncoder.isConfigSupported(cfg)).supported) { vcfg = cfg; vmk = c.mk; break; } } catch {}
    }
    if (!vcfg) { ctx.status('이 크기·프레임으로 인코딩할 수 없어요. 해상도나 fps를 낮춰 보세요.'); return; }
    // where to save (asked first, so nothing is lost at the end)
    let handle = null;
    const base = (ctx.chartName() || 'record').replace(/\.[^.]+$/, '');
    if (window.showSaveFilePicker) {
      try { handle = await showSaveFilePicker({ suggestedName: `${base}.webm`, types: [{ description: 'WebM 영상', accept: { 'video/webm': ['.webm'] } }] }); }
      catch { return; }   // (cancelled)
    }
    st.recording = true; st.cancel = false;
    S('record').disabled = true; S('cancel').disabled = false;
    const info = S('recInfo'), bar = S('bar');
    const wasPlaying = ctx.isPlaying(); if (wasPlaying) ctx.pause();
    const mux = new WebmMuxer();
    let vDesc = null, encErr = null;
    const venc = new VideoEncoder({
      output: (chunk, meta) => { if (meta && meta.decoderConfig && meta.decoderConfig.description && !vDesc) vDesc = new Uint8Array(meta.decoderConfig.description); mux.addVideo(chunk); },
      error: e => { encErr = e; },
    });
    venc.configure(vcfg);
    // audio: the music, decoded and resampled to 48 kHz, cut to the range (the chart's time + offset)
    // the sound track, built whole at 48 kHz: the music (from the range's start, after the intro; faded out
    // over the results' first seconds) and the beat ticks mixed in
    let audioInfo = null;
    const file = st.out.audio ? ctx.audioFile() : null;
    const sr = 48000, n = Math.round(total * sr), i0 = Math.round(tIntro * sr);
    let mix = null, ch = 2;
    if (file) {
      try {
        info.textContent = '음악 준비 중...';
        const buf = await new AudioContext().decodeAudioData(await file.arrayBuffer());
        ch = Math.min(2, buf.numberOfChannels);
        const off = new OfflineAudioContext(ch, Math.ceil(buf.duration * sr), sr);
        const src = off.createBufferSource(); src.buffer = buf; src.connect(off.destination); src.start();
        const pcm = await off.startRendering();
        const start = Math.round((t0 + ctx.offsetSec()) * sr), fadeAt = Math.round((tIntro + (t1 - t0) + tWait) * sr), fadeN = Math.round(2 * sr);
        mix = Array.from({ length: ch }, () => new Float32Array(n));
        for (let c = 0; c < ch; c++) {
          const sIn = pcm.getChannelData(c), o = mix[c];
          for (let k = i0; k < n; k++) {
            const j = start + (k - i0); if (j < 0 || j >= sIn.length) continue;
            const f = tRes && k > fadeAt ? Math.max(0, 1 - (k - fadeAt) / fadeN) : 1;
            o[k] = sIn[j] * f;
          }
        }
      } catch (e) { info.textContent = '음악을 읽지 못해 박자음만 넣습니다: ' + e.message; mix = null; }
    }
    if (st.out.tick !== 'off') {
      try {
        const times = (st.out.tick === 'press' ? ctx.pressTimes() : ctx.noteTimes()).filter(t => t >= t0 && t < t1).sort((a, b) => a - b);
        if (times.length) {
          const tb = await new AudioContext().decodeAudioData(await (await fetch(new URL('./assets/tick.wav', import.meta.url))).arrayBuffer());
          const off = new OfflineAudioContext(1, Math.ceil(tb.duration * sr), sr);
          const src = off.createBufferSource(); src.buffer = tb; src.connect(off.destination); src.start();
          const tk = (await off.startRendering()).getChannelData(0), vol = st.out.tickVol * 1.5;
          if (!mix) mix = Array.from({ length: ch }, () => new Float32Array(n));
          let last = -1;
          for (const t of times) {
            if (t - last < 0.015) continue;   // (presses within 15 ms: one tick)
            last = t;
            const at = i0 + Math.round((t - t0) * sr);
            for (const o of mix) for (let k = 0; k < tk.length && at + k < n; k++) o[at + k] += tk[k] * vol;
          }
        }
      } catch (e) { info.textContent = '박자음을 넣지 못했어요: ' + e.message; }
    }
    if (mix) {
      for (const o of mix) for (let k = 0; k < n; k++) { const v = o[k]; if (v > 1 || v < -1) o[k] = Math.tanh(v); }   // (soft limit)
      audioInfo = { mix, sr, ch, n };
    }
    let aenc = null, aDesc = null;
    if (audioInfo) {
      aenc = new AudioEncoder({ output: (chunk, meta) => { if (meta && meta.decoderConfig && meta.decoderConfig.description && !aDesc) aDesc = new Uint8Array(meta.decoderConfig.description); mux.addAudio(chunk); }, error: e => { encErr = e; } });
      aenc.configure({ codec: 'opus', sampleRate: audioInfo.sr, numberOfChannels: audioInfo.ch, bitrate: 192000 });
      const { mix, sr, ch, n } = audioInfo, step = 9600;
      for (let i = 0; i < n; i += step) {
        const m = Math.min(step, n - i), data = new Float32Array(m * ch);
        for (let c = 0; c < ch; c++) data.set(mix[c].subarray(i, i + m), c * m);
        aenc.encode(new AudioData({ format: 'f32-planar', sampleRate: sr, numberOfFrames: m, numberOfChannels: ch, timestamp: Math.round(i / sr * 1e6), data }));
      }
    }
    // the frames
    sizeStage(true);
    ctx.beginOffline();
    const tStart = performance.now();
    try {
      const tEnd = tIntro + (t1 - t0) + tWait;
      for (let i = 0; i < frames && !st.cancel && !encErr; i++) {
        const vt = i / fps;
        let now;
        if (vt < tIntro) {   // the intro (the stage under it as it fades out)
          now = t0;
          const out = Math.min(1, (tIntro - vt) / 0.35);
          if (out < 1) { await ctx.stepAt(t0, 1 / fps); compose(t0); }
          overlay('intro', vt, out < 1 ? out : 1);
        } else if (vt < tEnd) {   // the play (and the wait after it)
          now = t0 + (vt - tIntro);
          await ctx.stepAt(now, 1 / fps);
          compose(now);
        } else {   // the results, fading in over the last frame
          now = t1 + tWait;
          const age = vt - tEnd;
          if (age < 0.5) { await ctx.stepAt(now, 1 / fps); compose(now); }
          overlay('result', age, age / 0.5, R);
        }
        const vf = new VideoFrame(cv, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) });
        venc.encode(vf, { keyFrame: i % (fps * 2) === 0 });
        vf.close();
        while (venc.encodeQueueSize > 6) await new Promise(r => setTimeout(r, 2));
        if (i % 10 === 0) {
          const el = (performance.now() - tStart) / 1000, rate = (i + 1) / el, left = (frames - i - 1) / rate;
          bar.style.width = (100 * i / frames).toFixed(1) + '%';
          info.textContent = `${i + 1} / ${frames} 프레임 · ${rate.toFixed(1)} fps · 남은 시간 약 ${Math.ceil(left)}초 · ${vmk === 'V_AV1' ? 'AV1' : 'VP9'} ${w}×${h} ${fps}fps`;
          S('time').textContent = now.toFixed(2);
          await new Promise(r => setTimeout(r, 0));
        }
      }
      await venc.flush(); if (aenc) await aenc.flush();
    } catch (e) { encErr = encErr || e; }
    ctx.endOffline();
    venc.close(); if (aenc) aenc.close();
    sizeStage(false);
    st.recording = false; S('record').disabled = false; S('cancel').disabled = true;
    if (encErr) { info.textContent = '녹화 실패: ' + (encErr.message || encErr); return; }
    if (st.cancel) { info.textContent = '녹화를 중지했어요.'; return; }
    const bytes = mux.finish({ width: w, height: h, codecId: vmk, codecPrivate: vmk === 'V_AV1' ? (vDesc || mux.av1C(vcfg.codec)) : null,
      audio: audioInfo ? { sampleRate: audioInfo.sr, channels: audioInfo.ch, codecPrivate: aDesc || opusHead(audioInfo.ch, audioInfo.sr) } : null,
      durationMs: total * 1000 });
    try {
      if (handle) { const wr = await handle.createWritable(); await wr.write(bytes); await wr.close(); }
      else { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bytes], { type: 'video/webm' })); a.download = `${base}.webm`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
      bar.style.width = '100%';
      info.textContent = `저장했어요: ${handle ? handle.name : base + '.webm'} · ${(bytes.length / 1048576).toFixed(1)} MB · ${frames}프레임 · ${((performance.now() - tStart) / 1000).toFixed(0)}초 걸림`;
      ctx.status(info.textContent);
    } catch (e) { info.textContent = '저장 실패: ' + e.message; }
  }
  S('record').onclick = () => record();
  S('cancel').onclick = () => { st.cancel = true; };

  // ---------- each frame ----------
  function frame(now) {
    if (st.open) {
      if (!st.recording) {
        compose(now); S('time').textContent = now.toFixed(2); S('play').textContent = ctx.isPlaying() ? '❚❚ 멈춤' : '▶ 미리보기';
        const pv = st.preview;
        if (pv) {
          const age = (performance.now() - pv.t0) / 1000, dur = pv.kind === 'intro' ? st.out.introSec : st.out.resultSec;
          if (age > dur) st.preview = null;
          else if (pv.kind === 'intro') overlay('intro', age, 1);
          else overlay('result', age, Math.min(1, age / 0.5, (dur - age) / 0.3), pv.R);
        }
      }
      return true;   // (the main view isn't drawn behind the studio)
    }
    renderMain();
    return false;
  }
  layoutMain();
  return { frame, layoutMain, get open() { return st.open; },
    screenResized() { scr.tex.dispose(); },
    // (the chart screen is seen flat — the studio, or a 채보 뷰어 view: drawn at full size then)
    // (some view shows the 3D scene — the character: the studio, or a view that isn't 채보 뷰어)
    get modelSeen() {
      if (st.open) return layout.panels.some(p => !p.hidden && p.type === 'camera' && !isScreen(p.view));
      return !isUcs() && (SPLITS[main.mode] || SPLITS['1']).some((_, i) => !isScreen(main.views[i]));
    },
    get flatScreen() { return st.open || (SPLITS[main.mode] || SPLITS['1']).some((_, i) => isScreen(main.views[i])); }, get recording() { return st.recording; }, openStudio: open, _st: st, _layout: () => layout };
}

// ---------- a small WebM (Matroska) writer for WebCodecs output ----------
// EBML header, Segment { Info, Tracks, Clusters of SimpleBlocks, Cues }: one video track (AV1 / VP9) and an
// optional Opus track, blocks interleaved by time, a cluster per video keyframe. Built in memory.
function opusHead(ch, sr) {
  const b = new Uint8Array(19), dv = new DataView(b.buffer);
  b.set([79, 112, 117, 115, 72, 101, 97, 100]); b[8] = 1; b[9] = ch; dv.setUint16(10, 312, true); dv.setUint32(12, sr, true); dv.setInt16(16, 0, true); b[18] = 0;
  return b;
}
class WebmMuxer {
  constructor() { this.v = []; this.a = []; this.seqHdr = null; }
  addVideo(chunk) {
    const d = new Uint8Array(chunk.byteLength); chunk.copyTo(d);
    if (chunk.type === 'key' && !this.seqHdr) this.seqHdr = WebmMuxer.findSeqHeader(d);
    this.v.push({ t: chunk.timestamp / 1000, key: chunk.type === 'key', d });
  }
  addAudio(chunk) { const d = new Uint8Array(chunk.byteLength); chunk.copyTo(d); this.a.push({ t: chunk.timestamp / 1000, key: true, d }); }
  // the AV1 sequence header OBU from a keyframe (for av1C when the encoder gives no description)
  static findSeqHeader(d) {
    let i = 0;
    while (i < d.length) {
      const h = d[i], type = (h >> 3) & 15, ext = (h >> 2) & 1, hasSize = (h >> 1) & 1;
      let j = i + 1 + ext, size = 0, shift = 0, b;
      if (!hasSize) return type === 1 ? d.slice(i) : null;
      do { b = d[j++]; size |= (b & 127) << shift; shift += 7; } while (b & 128);
      if (type === 1) return d.slice(i, j + size);
      i = j + size;
    }
    return null;
  }
  av1C(codec) {   // av1C: marker/version, profile + level, tier / bit depth / 4:2:0, then the sequence header
    const lvl = parseInt(codec.split('.')[2], 10) || 8;
    const head = new Uint8Array([0x81, (0 << 5) | lvl, 0b00001100, 0]);
    const sh = this.seqHdr || new Uint8Array(0), out = new Uint8Array(4 + sh.length); out.set(head); out.set(sh, 4); return out;
  }
  finish({ width, height, codecId, codecPrivate, audio, durationMs }) {
    const E = WebmMuxer;
    const tracks = [E.el(0xAE, [E.uint(0xD7, 1), E.uint(0x73C5, 1), E.uint(0x83, 1), E.str(0x86, codecId),
      ...(codecPrivate ? [E.bin(0x63A2, codecPrivate)] : []),
      E.el(0xE0, [E.uint(0xB0, width), E.uint(0xBA, height)])])];
    if (audio) tracks.push(E.el(0xAE, [E.uint(0xD7, 2), E.uint(0x73C5, 2), E.uint(0x83, 2), E.str(0x86, 'A_OPUS'), E.bin(0x63A2, audio.codecPrivate),
      E.uint(0x56AA, 6500000), E.uint(0x56BB, 80000000), E.el(0xE1, [E.float(0xB5, audio.sampleRate), E.uint(0x9F, audio.channels)])]));
    const info = E.el(0x1549A966, [E.uint(0x2AD7B1, 1000000), E.str(0x4D80, 'piu-viewer'), E.str(0x5741, 'piu-viewer'), E.float(0x4489, durationMs)]);
    const tr = E.el(0x1654AE6B, tracks);
    // blocks in time order, a cluster from each video keyframe (and at most ~30 s long)
    const blocks = [...this.v.map(b => ({ ...b, tn: 1 })), ...this.a.map(b => ({ ...b, tn: 2 }))].sort((x, y) => x.t - y.t || x.tn - y.tn);
    const clusters = [], cues = [];
    let cur = null;
    for (const b of blocks) {
      if (!cur || (b.tn === 1 && b.key) || b.t - cur.t >= 30000) {
        if (b.tn === 2 && !cur) continue;   // (audio before the first video keyframe: dropped)
        cur = { t: Math.round(b.t), parts: [] }; clusters.push(cur);
        if (b.tn === 1 && b.key) cues.push({ t: cur.t, ci: clusters.length - 1 });
      }
      const rel = Math.round(b.t) - cur.t, hdr = new Uint8Array(4);
      hdr[0] = 0x80 | b.tn; hdr[1] = (rel >> 8) & 255; hdr[2] = rel & 255; hdr[3] = b.key ? 0x80 : 0;
      cur.parts.push(E.el(0xA3, [hdr, b.d]));
    }
    const clusterEls = clusters.map(c => E.el(0x1F43B675, [E.uint(0xE7, c.t), ...c.parts]));
    // cues: where each keyframe's cluster starts, from the segment's data start
    const headLen = info.length + tr.length;
    const cuesFor = offsets => E.el(0x1C53BB6B, cues.map(q => E.el(0xBB, [E.uint(0xB3, q.t), E.el(0xB7, [E.uint(0xF7, 1), E.uint(0xF1, offsets[q.ci])])])));
    const offs = []; let pos = headLen; for (const c of clusterEls) { offs.push(pos); pos += c.length; }
    const cuesEl = cuesFor(offs);
    const segment = E.el(0x18538067, [info, tr, ...clusterEls, cuesEl]);
    const ebml = E.el(0x1A45DFA3, [E.uint(0x4286, 1), E.uint(0x42F7, 1), E.uint(0x42F2, 4), E.uint(0x42F3, 8), E.str(0x4282, 'webm'), E.uint(0x4287, 4), E.uint(0x4285, 2)]);
    return E.cat([ebml, segment]);
  }
  static idBytes(id) { const b = []; while (id > 0) { b.unshift(id & 255); id = Math.floor(id / 256); } return new Uint8Array(b); }
  static size(n) {
    let len = 1; while (len < 8 && n >= 2 ** (7 * len) - 1) len++;
    const b = new Uint8Array(len); let v = n;
    for (let i = len - 1; i >= 0; i--) { b[i] = v % 256; v = Math.floor(v / 256); }
    b[0] |= 1 << (8 - len); return b;
  }
  static cat(parts) { let n = 0; for (const p of parts) n += p.length; const o = new Uint8Array(n); let i = 0; for (const p of parts) { o.set(p, i); i += p.length; } return o; }
  static el(id, children) { const body = WebmMuxer.cat(children); return WebmMuxer.cat([WebmMuxer.idBytes(id), WebmMuxer.size(body.length), body]); }
  static bin(id, data) { return WebmMuxer.el(id, [data]); }
  static uint(id, v) { const b = []; do { b.unshift(v % 256); v = Math.floor(v / 256); } while (v > 0); return WebmMuxer.el(id, [new Uint8Array(b)]); }
  static float(id, v) { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v); return WebmMuxer.el(id, [b]); }
  static str(id, s) { return WebmMuxer.el(id, [new TextEncoder().encode(s)]); }
}
