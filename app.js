"use strict";
// 邏輯在 room.wasm；這裡只處理輸入事件與 WebGL 呼叫。
const $ = id => document.getElementById(id);
const canvas = $("c");
const STRIDE = 20, SHADOW = 1024;

const COMMON = `#version 300 es
precision highp float;
precision highp sampler2DShadow;
`;
const VS = COMMON + `
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNrm; layout(location=2) in vec2 aUv;
uniform mat4 uVP, uModel; uniform vec2 uScale;
out vec3 vPos, vNrm; out vec2 vUv;
void main(){
  vec4 w = uModel * vec4(aPos, 1.0);
  vPos = w.xyz; vNrm = mat3(uModel) * aNrm; vUv = aUv * uScale;
  gl_Position = uVP * w;
}`;
const FS = COMMON + `
in vec3 vPos, vNrm; in vec2 vUv;
uniform vec3 uColor, uEmis, uEye; uniform float uMetal, uSmooth, uHl, uHasTex;
uniform sampler2D uTex;
uniform sampler2DShadow uSh0, uSh1, uSh2, uSh3;
uniform mat4 uShM[4]; uniform vec3 uLight[4];
out vec4 o;
vec3 lin(vec3 c){ return pow(c, vec3(2.2)); }
float shadow(sampler2DShadow s, int i, vec3 p){
  vec4 q = uShM[i] * vec4(p, 1.0);
  if (q.w <= 0.0) return 1.0;
  vec3 c = q.xyz / q.w * 0.5 + 0.5;
  if (c.x <= 0.0 || c.x >= 1.0 || c.y <= 0.0 || c.y >= 1.0) return 1.0;
  float t = 1.6 / ${SHADOW}.0, z = c.z - 0.0006, r = 0.0;
  r += texture(s, vec3(c.xy + vec2(-t,-t*0.4), z));
  r += texture(s, vec3(c.xy + vec2( t*0.4,-t), z));
  r += texture(s, vec3(c.xy + vec2( t, t*0.4), z));
  r += texture(s, vec3(c.xy + vec2(-t*0.4, t), z));
  r += texture(s, vec3(c.xy, z));
  return mix(0.15, 1.0, r / 5.0);
}
void main(){
  vec3 N = normalize(vNrm), V = normalize(uEye - vPos);
  vec3 tex = uHasTex > 0.5 ? texture(uTex, vUv).rgb : vec3(1.0);
  vec3 base = lin(uColor) * lin(tex);
  vec3 diff = base * (1.0 - uMetal);
  vec3 f0 = mix(vec3(0.04), base, uMetal);
  float rough = max(1.0 - uSmooth, 0.08), a2 = pow(rough, 4.0);
  float sh[4];
  vec3 sp = vPos + N * 0.02;
  sh[0] = shadow(uSh0, 0, sp); sh[1] = shadow(uSh1, 1, sp); sh[2] = shadow(uSh2, 2, sp); sh[3] = shadow(uSh3, 3, sp);
  // 三色環境光 + 概略的間接反射
  vec3 sky = vec3(0.40,0.41,0.42), eq = vec3(0.33,0.34,0.33), gnd = vec3(0.22,0.25,0.23);
  vec3 amb = N.y > 0.0 ? mix(eq, sky, N.y) : mix(eq, gnd, -N.y);
  float corner = mix(0.72, 1.0, smoothstep(0.0, 0.45, vPos.y) + max(N.y, 0.0));
  vec3 col = diff * lin(amb) * 2.2 * clamp(corner, 0.0, 1.0);
  vec3 R = reflect(-V, N);
  vec3 env = mix(vec3(0.10,0.12,0.11), vec3(0.42,0.43,0.43), smoothstep(-0.4, 0.5, R.y));
  env += vec3(0.55) * smoothstep(0.82, 0.98, R.y) * uSmooth;
  float fres = pow(1.0 - max(dot(N, V), 0.0), 5.0);
  col += env * (f0 + (max(vec3(uSmooth), f0) - f0) * fres) * mix(0.25, 1.0, uSmooth);
  for (int i = 0; i < 4; i++) {
    vec3 L = uLight[i] - vPos; float d2 = dot(L, L); L *= inversesqrt(d2);
    float nl = max(dot(N, L), 0.0);
    if (nl <= 0.0) continue;
    float win = clamp(1.0 - pow(d2 / 81.0, 2.0), 0.0, 1.0);
    vec3 E = lin(vec3(1.0,0.965,0.92)) * 2.5 / max(d2, 0.35) * win * win * nl * sh[i];
    vec3 H = normalize(L + V);
    float nh = max(dot(N, H), 0.0), lh = max(dot(L, H), 0.1);
    float d = nh * nh * (a2 - 1.0) + 1.0;
    float spec = a2 / (d * d * lh * lh * (rough * 4.0 + 2.0));
    col += (diff + f0 * min(spec, 12.0)) * E;
  }
  col += lin(min(uEmis, vec3(1.0))) * lin(tex) * max(max(uEmis.r, uEmis.g), 0.0);
  col = mix(col, col / (1.0 + max(col - 0.8, 0.0)), 0.9);
  vec3 outc = pow(col, vec3(1.0/2.2));
  if (uHl > 0.5) outc = mix(outc, vec3(1.0, 0.72, 0.1), 0.18 + 0.55 * pow(1.0 - abs(dot(N, V)), 2.0));
  o = vec4(outc, 1.0);
}`;
const SVS = COMMON + `
layout(location=0) in vec3 aPos; uniform mat4 uVP, uModel;
void main(){ gl_Position = uVP * uModel * vec4(aPos, 1.0); }`;
const SFS = COMMON + `void main(){}`;

async function main() {
  const gl = canvas.getContext("webgl2", { antialias: true, powerPreference: "high-performance" });
  if (!gl) throw new Error("這個瀏覽器不支援 WebGL2");

  const get = async (url, type) => {
    const r = await fetch(url);
    if (!r.ok) throw new Error(url + " 讀取失敗 (" + r.status + ")");
    return r[type]();
  };
  const [code, meta, scene] = await Promise.all([
    get("room.wasm", "arrayBuffer"), get("meta.json", "json"), get("scene.bin", "arrayBuffer")]);
  const { instance } = await WebAssembly.instantiate(code, {});
  const w = instance.exports;

  const ptr = w.alloc(scene.byteLength);
  new Uint8Array(w.memory.buffer, ptr, scene.byteLength).set(new Uint8Array(scene));
  if (!w.load(ptr, scene.byteLength)) throw new Error("scene.bin 格式不符");
  const home = () => { const c = meta.camera; w.set_view(...c.pos, c.yaw, c.pitch); };
  w.set_bounds(...meta.bounds.min, ...meta.bounds.max);
  home();

  const f32 = (p, n) => new Float32Array(w.memory.buffer, p, n);

  // ---- GL 資源
  const compile = (vs, fs) => {
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    return { p, u: n => (n in u ? u[n] : (u[n] = gl.getUniformLocation(p, n))) };
  };
  const main = compile(VS, FS), depth = compile(SVS, SFS);

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, f32(w.verts_ptr(), w.verts_len()), gl.STATIC_DRAW);
  [[0, 3, 0], [1, 3, 12], [2, 2, 24]].forEach(([loc, n, off]) => {
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, n, gl.FLOAT, false, 32, off);
  });
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(w.memory.buffer, w.inds_ptr(), w.inds_len()), gl.STATIC_DRAW);

  const aniso = gl.getExtension("EXT_texture_filter_anisotropic");
  const textures = await Promise.all(meta.textures.map(async name => {
    const img = new Image();
    img.src = "textures/" + name;
    await img.decode();
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 4);
    return t;
  }));

  // 陰影貼圖：每盞燈一張，只有物件移動時重畫
  const shadows = meta.lights.map((pos, i) => {
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE1 + i);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT24, SHADOW, SHADOW);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, tex, 0);
    const matrix = new Float32Array(f32(w.shadow_matrix(...pos), 16));
    return { tex, fbo, matrix, pos };
  });
  let shadowsDirty = true;

  gl.useProgram(main.p);
  gl.uniform1i(main.u("uTex"), 0);
  shadows.forEach((s, i) => {
    gl.uniform1i(main.u("uSh" + i), 1 + i);
    gl.uniformMatrix4fv(main.u(`uShM[${i}]`), false, s.matrix);
    gl.uniform3fv(main.u(`uLight[${i}]`), s.pos);
  });
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);

  const drawList = () => f32(w.draw_ptr(), w.draw_count() * STRIDE);

  function renderShadows() {
    const d = drawList();
    gl.useProgram(depth.p);
    gl.viewport(0, 0, SHADOW, SHADOW);
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(2, 4);
    // 避免同時讀寫同一張深度貼圖
    shadows.forEach((s, i) => { gl.activeTexture(gl.TEXTURE1 + i); gl.bindTexture(gl.TEXTURE_2D, null); });
    for (const s of shadows) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, s.fbo);
      gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix4fv(depth.u("uVP"), false, s.matrix);
      for (let o = 0; o < d.length; o += STRIDE) {
        // 天花板燈具以上的東西不投影
        if (d[o + 2] === ledMaterial) continue;
        gl.uniformMatrix4fv(depth.u("uModel"), false, d.subarray(o + 4, o + 20));
        gl.drawElements(gl.TRIANGLES, d[o + 1], gl.UNSIGNED_INT, d[o] * 4);
      }
    }
    gl.disable(gl.POLYGON_OFFSET_FILL);
    shadows.forEach((s, i) => { gl.activeTexture(gl.TEXTURE1 + i); gl.bindTexture(gl.TEXTURE_2D, s.tex); });
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  // 自發光很強的材質 = LED 燈罩
  w.frame(0, 1, 0, 0, 0);
  const materialData = () => f32(w.mats_ptr(), 11 * 256);
  let ledMaterial = -1;
  {
    const d = drawList();
    for (let o = 0; o < d.length; o += STRIDE) {
      const m = d[o + 2];
      if (new Float32Array(w.memory.buffer, w.mats_ptr() + m * 44, 11)[5] > 2) ledMaterial = m;
    }
  }

  function render() {
    const view = f32(w.view_ptr(), 19);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0.08, 0.09, 0.1, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(main.p);
    gl.uniformMatrix4fv(main.u("uVP"), false, view.subarray(0, 16));
    gl.uniform3fv(main.u("uEye"), view.subarray(16, 19));
    const d = drawList();
    let last = -1;
    for (let o = 0; o < d.length; o += STRIDE) {
      const id = d[o + 2];
      if (id !== last) {
        last = id;
        const m = new Float32Array(w.memory.buffer, w.mats_ptr() + id * 44, 11);
        gl.uniform3fv(main.u("uColor"), m.subarray(0, 3));
        gl.uniform1f(main.u("uMetal"), m[3]);
        gl.uniform1f(main.u("uSmooth"), m[4]);
        gl.uniform3fv(main.u("uEmis"), m.subarray(5, 8));
        gl.uniform1f(main.u("uHasTex"), m[8] >= 0 ? 1 : 0);
        gl.uniform2fv(main.u("uScale"), m.subarray(9, 11));
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, m[8] >= 0 ? textures[m[8]] : null);
      }
      gl.uniform1f(main.u("uHl"), d[o + 3]);
      gl.uniformMatrix4fv(main.u("uModel"), false, d.subarray(o + 4, o + 20));
      gl.drawElements(gl.TRIANGLES, d[o + 1], gl.UNSIGNED_INT, d[o] * 4);
    }
  }

  // ---- 介面
  let selected = -1, orbit = false, moveMode = false;
  const hint = text => {
    const h = $("hint");
    h.textContent = text; h.style.opacity = 1;
    clearTimeout(hint.t);
    hint.t = setTimeout(() => (h.style.opacity = 0), 3500);
  };
  const setOrbit = on => {
    orbit = on;
    w.set_orbit(on ? 1 : 0);
    $("orbit").classList.toggle("on", on);
    $("orbit").textContent = on ? "結束環繞" : "環繞檢視";
    $("desc").hidden = on || moveMode;
    $("joy").hidden = $("updown").hidden = on;
  };
  const setMove = on => {
    moveMode = on;
    $("move").classList.toggle("on", on);
    $("rotl").hidden = $("rotr").hidden = !on;
    $("desc").hidden = on || orbit;
  };
  const select = id => {
    selected = id;
    setMove(false);
    if (orbit) setOrbit(false);
    $("card").hidden = id < 0;
    if (id < 0) return;
    const g = meta.groups[id];
    $("title").textContent = g.title;
    $("desc").textContent = g.desc;
    $("move").hidden = !w.is_movable(id);
  };
  $("close").onclick = () => { w.deselect(); select(-1); };
  $("orbit").onclick = () => { setMove(false); setOrbit(!orbit); if (orbit) hint("拖曳旋轉 · 雙指縮放"); };
  $("move").onclick = () => {
    if (orbit) setOrbit(false);
    setMove(!moveMode);
    if (moveMode) hint("按住發亮的物件拖曳");
  };
  $("rotl").onclick = () => { w.rotate_selected(-15); shadowsDirty = true; };
  $("rotr").onclick = () => { w.rotate_selected(15); shadowsDirty = true; };
  $("reset").onclick = () => { w.reset_layout(); shadowsDirty = true; hint("擺設已還原"); };
  $("home").onclick = () => { w.deselect(); select(-1); home(); };

  // ---- 全螢幕
  const root = document.documentElement;
  const enterFull = root.requestFullscreen || root.webkitRequestFullscreen;
  const exitFull = document.exitFullscreen || document.webkitExitFullscreen;
  const isFull = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  // iPhone 與 App 內建瀏覽器多半不給網頁全螢幕，改成顯示替代步驟
  const noFull = () => {
    const ua = navigator.userAgent;
    const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    $("helptext").textContent = /Line\/|FBAN|FBAV|Instagram|MicroMessenger/.test(ua)
      ? "你正在 App 內建的瀏覽器裡。\n請從右上角或右下角選單選「用瀏覽器開啟」（Safari 或 Chrome），再按一次全螢幕。"
      : ios
        ? "1. 用 Safari 開啟本頁\n2. 按「分享」按鈕\n3. 選「加入主畫面」\n4. 從主畫面的圖示開啟，就是全螢幕"
        : "1. 用 Chrome 開啟本頁\n2. 按右上角 ⋮\n3. 選「加到主畫面」→「安裝」\n4. 從主畫面的圖示開啟，就是全螢幕";
    $("help").hidden = false;
  };
  $("helpok").onclick = () => ($("help").hidden = true);
  $("full").onclick = () => {
    if (isFull()) return void exitFull.call(document);
    if (!enterFull) return noFull();
    try { Promise.resolve(enterFull.call(root)).catch(noFull); }
    catch (e) { return noFull(); }
    // 有些瀏覽器不報錯也不動作
    setTimeout(() => { if (!isFull()) noFull(); }, 800);
  };
  for (const ev of ["fullscreenchange", "webkitfullscreenchange"])
    document.addEventListener(ev, () => ($("full").textContent = isFull() ? "離開全螢幕" : "全螢幕"));
  // 從主畫面開啟時本來就是全螢幕
  if (navigator.standalone || matchMedia("(display-mode: standalone)").matches ||
    (matchMedia("(display-mode: fullscreen)").matches && !isFull())) $("full").hidden = true;

  // ---- 輸入
  const stick = { id: null, x: 0, y: 0 };
  const joy = $("joy"), knob = $("knob");
  const moveStick = e => {
    const r = joy.getBoundingClientRect();
    let x = (e.clientX - r.left - r.width / 2) / 45, y = (e.clientY - r.top - r.height / 2) / 45;
    const l = Math.hypot(x, y);
    if (l > 1) { x /= l; y /= l; }
    stick.x = x; stick.y = y;
    knob.style.transform = `translate(${x * 35}px, ${y * 35}px)`;
  };
  const endStick = () => { stick.id = null; stick.x = stick.y = 0; knob.style.transform = ""; };
  joy.addEventListener("pointerdown", e => { stick.id = e.pointerId; joy.setPointerCapture(e.pointerId); moveStick(e); });
  joy.addEventListener("pointermove", e => { if (e.pointerId === stick.id) moveStick(e); });
  joy.addEventListener("pointerup", endStick);
  joy.addEventListener("pointercancel", endStick);

  const held = { up: 0, down: 0 };
  for (const k of ["up", "down"]) {
    const b = $(k);
    b.addEventListener("pointerdown", e => { b.setPointerCapture(e.pointerId); held[k] = 1; });
    for (const ev of ["pointerup", "pointercancel"]) b.addEventListener(ev, () => (held[k] = 0));
    b.addEventListener("contextmenu", e => e.preventDefault());
  }

  const ndc = e => [e.clientX / canvas.clientWidth * 2 - 1, 1 - e.clientY / canvas.clientHeight * 2];
  const points = new Map();
  let dragging = null, tapStart = null, pinch = 0;
  canvas.addEventListener("pointerdown", e => {
    canvas.setPointerCapture(e.pointerId);
    points.set(e.pointerId, [e.clientX, e.clientY]);
    if (points.size === 1) {
      tapStart = { x: e.clientX, y: e.clientY, t: performance.now() };
      if (moveMode && w.drag_begin(...ndc(e))) dragging = e.pointerId;
    } else {
      tapStart = null;
      if (dragging !== null) { w.drag_end(); dragging = null; shadowsDirty = true; }
      const [a, b] = [...points.values()];
      pinch = Math.hypot(a[0] - b[0], a[1] - b[1]);
    }
  });
  canvas.addEventListener("pointermove", e => {
    const p = points.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p[0], dy = e.clientY - p[1];
    points.set(e.pointerId, [e.clientX, e.clientY]);
    if (tapStart && Math.hypot(e.clientX - tapStart.x, e.clientY - tapStart.y) > 8) tapStart = null;
    if (dragging === e.pointerId) {
      if (!tapStart) { w.drag_move(...ndc(e)); shadowsDirty = true; }
    } else if (points.size === 1) {
      if (!tapStart) w.look(dx * 0.22, dy * 0.22);
    } else {
      const [a, b] = [...points.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinch > 0 && d > 0) w.zoom(d / pinch);
      pinch = d;
    }
  });
  const end = e => {
    if (!points.delete(e.pointerId)) return;
    if (dragging === e.pointerId) { w.drag_end(); dragging = null; shadowsDirty = true; }
    if (e.type === "pointerup" && tapStart && points.size === 0 && performance.now() - tapStart.t < 400) {
      const id = w.tap(...ndc(e));
      if (id !== selected) select(id);
    }
    if (points.size === 0) tapStart = null;
  };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  canvas.addEventListener("wheel", e => { e.preventDefault(); w.zoom(e.deltaY < 0 ? 1.12 : 0.89); }, { passive: false });
  canvas.addEventListener("contextmenu", e => e.preventDefault());

  const keys = new Set();
  addEventListener("keydown", e => keys.add(e.code));
  addEventListener("keyup", e => keys.delete(e.code));
  addEventListener("blur", () => { keys.clear(); held.up = held.down = 0; endStick(); });
  const key = (...c) => c.some(k => keys.has(k)) ? 1 : 0;

  function resize() {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const cw = Math.round(canvas.clientWidth * dpr), ch = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  }

  let last = performance.now();
  function loop(now) {
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    resize();
    const fast = key("ShiftLeft", "ShiftRight") ? 3 : 1;
    w.frame(dt * fast, canvas.width / Math.max(canvas.height, 1),
      stick.x + key("KeyD", "ArrowRight") - key("KeyA", "ArrowLeft"),
      -stick.y + key("KeyW", "ArrowUp") - key("KeyS", "ArrowDown"),
      held.up - held.down + key("KeyE") - key("KeyQ"));
    if (shadowsDirty) { renderShadows(); shadowsDirty = false; }
    render();
    requestAnimationFrame(loop);
  }
  canvas.addEventListener("webglcontextlost", e => { e.preventDefault(); location.reload(); });
  $("load").hidden = true;
  hint("左下搖桿走動 · 滑動轉視角 · 點物件看資訊");
  requestAnimationFrame(loop);
}

main().catch(e => { $("load").hidden = false; $("load").textContent = "無法啟動：" + e.message; console.error(e); });
