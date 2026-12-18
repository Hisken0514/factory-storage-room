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

  // VER：資料檔的版本號，每次更新場景或資料就換一個，手機才不會拿到舊快取（index.html 的 app.js?v= 也要同步改）
  const VER = "20261218a";
  const get = async (url, type) => {
    const r = await fetch(url + "?v=" + VER);
    if (!r.ok) throw new Error(url + " 讀取失敗 (" + r.status + ")");
    return r[type]();
  };
  const [code, meta, scene, sdsData, law] = await Promise.all([
    get("room.wasm", "arrayBuffer"), get("meta.json", "json"), get("scene.bin", "arrayBuffer"), get("sds.json", "json"), get("law.json", "json")]);
  // 每個繪製項目屬於哪個物件群組（繪製順序 = scene.bin 的 part 順序）
  const partGroup = (() => {
    const v = new DataView(scene), u = o => v.getUint32(o, true);
    const base = 28 + u(4) * 44 + u(8) * 32 + u(12) * 16;
    return Int32Array.from({ length: u(16) }, (_, i) => v.getInt32(base + i * 28, true));
  })();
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
    const s = sdsById[g.sds];
    $("sdsline").hidden = !s;
    if (s) $("sdsline").textContent = "對應 SDS：" + s.name + "（" + s.un + "）";
    $("opensds").hidden = !s && g.name !== "SDS_Holder";
    $("opensds").textContent = s ? "查看 SDS" : "打開 SDS 資料夾";
    $("opendoc").hidden = id !== DESK;
    if (id === HOLDER) { openLibrary(); if (task.step === 0) setStep(1); }
    else if (id === DESK) openDoc();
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
  const menuOpen = on => { $("menuitems").hidden = !on; $("menu").setAttribute("aria-expanded", on); $("menu").classList.toggle("on", on); };
  $("menu").onclick = () => menuOpen($("menuitems").hidden);
  $("menuitems").addEventListener("click", () => menuOpen(false));
  $("reset").onclick = () => { w.reset_layout(); shadowsDirty = true; hint("擺設已還原"); };
  $("home").onclick = () => { w.deselect(); select(-1); home(); };


  // ---- SDS 資料夾
  const sdsList = sdsData.items, sdsById = Object.fromEntries(sdsList.map(s => [s.id, s]));
  const groupsOf = sid => meta.groups.map((g, i) => (g.sds === sid ? i : -1)).filter(i => i >= 0);
  const PIC = {
    ox: "氧化性", flame: "易燃", bomb: "爆炸物", skull: "急毒性", corr: "腐蝕",
    gas: "高壓氣體", health: "健康危害", env: "環境危害", excl: "警告／刺激"
  };
  const pics = s => `<div class="pics">${s.pictos.map(p => `<img src="sds/${p}.png" alt="${PIC[p]}" title="${PIC[p]}">`).join("")}</div>`;
  const sig = s => `<span class="sig${s.signal === "警告" ? " warn" : ""}">${s.signal}</span>`;
  const esc = t => String(t).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  let highlight = new Set();
  const setHighlight = ids => { highlight = new Set(ids); };

  // 把相機移到物件前方 1.7 m、看著它
  const groupPos = id => {
    const d = drawList();
    for (let k = 0; k < partGroup.length; k++)
      if (partGroup[k] === id) return [d[k * STRIDE + 16], d[k * STRIDE + 17], d[k * STRIDE + 18]];
    return null;
  };
  const goTo = id => {
    const p = groupPos(id);
    if (!p) return;
    const b = meta.bounds;
    let dx = -p[0], dz = -p[2];
    const l = Math.hypot(dx, dz) || 1;
    const ex = Math.min(Math.max(p[0] + dx / l * 1.7, b.min[0] + 0.3), b.max[0] - 0.3);
    const ez = Math.min(Math.max(p[2] + dz / l * 1.7, b.min[2] + 0.3), b.max[2] - 0.3);
    const ey = 1.55, ty = p[1] + 0.3;
    const vx = p[0] - ex, vz = p[2] - ez;
    const yaw = Math.atan2(vx, vz) * 180 / Math.PI;
    const pitch = Math.atan2(ey - ty, Math.hypot(vx, vz)) * 180 / Math.PI;
    if (orbit) setOrbit(false);
    w.set_view(ex, ey, ez, yaw, pitch);
  };

  const openLibrary = () => {
    $("sds").hidden = false; $("sdsback").hidden = true;
    $("sdstitle").textContent = "SDS 資料夾";
    $("sdsbody").innerHTML = `<div style="font-size:13px;color:#aab4b9;margin-bottom:10px">本儲藏室共 ${sdsList.length} 份安全資料表。點一份查看標示與內容，也可以找出房間裡哪些容器屬於它。</div>` +
      sdsList.map(s => `<button class="sdsitem" data-id="${s.id}">${pics(s)}<div><b>${esc(s.name)}</b><small>${esc(s.un)} · ${s.signal} · ${groupsOf(s.id).length} 個容器</small></div></button>`).join("") +
      `<div class="note">${esc(sdsData.note)}</div>`;
    $("sdsbody").scrollTop = 0;
    for (const b of $("sdsbody").querySelectorAll(".sdsitem")) b.onclick = () => openSds(b.dataset.id);
    setHighlight([]);
  };
  const openSds = sid => {
    const s = sdsById[sid], ids = groupsOf(sid);
    $("sds").hidden = false; $("sdsback").hidden = false;
    $("sdstitle").textContent = s.name;
    const kv = o => `<dl class="kv">${Object.entries(o).map(([k, v]) => `<dt>${esc(k)}</dt><dd style="margin:0">${esc(v)}</dd>`).join("")}</dl>`;
    const sec = (t, body, open) => `<details${open ? " open" : ""}><summary>${t}</summary>${body}</details>`;
    const p = t => `<div style="font-size:13px;color:#c6ced2">${esc(t)}</div>`;
    $("sdsbody").innerHTML = `
      <div class="big" style="display:flex;gap:12px;align-items:center">${pics(s)}<div>${sig(s)}<div style="font-size:13px;color:#aab4b9;margin-top:4px">${esc(s.en)}</div></div></div>
      <img class="lab" src="textures/${s.label}" alt="容器標籤">
      ${sec("1. 物品與廠商資料", kv({ "名稱": s.name, "英文名": s.en, "建議用途": s.use, "供應商": s.supplier }), false)}
      ${sec("2. 危害辨識（GHS 標示）", `<div class="row">${sig(s)}</div><b style="font-size:13px">危害警告訊息</b><ul class="h">${s.hazards.map(h => `<li>${esc(h)}</li>`).join("")}</ul><b style="font-size:13px">危害防範措施</b><ul class="h">${s.precautions.map(h => `<li>${esc(h)}</li>`).join("")}</ul>`, true)}
      ${sec("3. 成分辨識", kv({ "成分": s.comp, "CAS No.": s.cas }), false)}
      ${sec("4. 急救措施", kv(s.firstAid), false)}
      ${sec("5. 滅火措施", p(s.fire), false)}
      ${sec("6. 洩漏處理", p(s.spill), false)}
      ${sec("7. 安全處置與儲存", kv({ "處置": s.handling, "儲存": s.storage }), false)}
      ${sec("8. 暴露預防（個人防護）", p(s.ppe), false)}
      ${sec("9. 物理化學性質", kv(s.props), false)}
      ${sec("14. 運送資料", kv({ "聯合國編號": s.un, "危險物分類": s.cls }), false)}
      ${sec(`這個房間裡屬於本 SDS 的容器（${ids.length}）`, `
        <div class="row"><button id="hlall">在場景中標示</button></div>
        ${ids.map(i => `<div class="cont"><span>${esc(meta.groups[i].title)} <small style="color:#8f9ba1">${esc(meta.groups[i].name)}</small></span><button data-go="${i}">前往</button></div>`).join("")}`, true)}
      <div class="note">${esc(sdsData.note)}</div>`;
    $("sdsbody").scrollTop = 0;
    $("hlall").onclick = () => { setHighlight(ids); hint(`已標示 ${ids.length} 個「${s.name}」容器`); if (innerWidth < 700) $("sds").hidden = true; };
    for (const b of $("sdsbody").querySelectorAll("[data-go]")) b.onclick = () => {
      const i = +b.dataset.go;
      setHighlight(ids); goTo(i); if (innerWidth < 700) $("sds").hidden = true;
    };
    setHighlight(ids);
  };
  $("sdsbtn").onclick = () => openLibrary();
  $("sdsback").onclick = openLibrary;
  $("sdsclose").onclick = () => { $("sds").hidden = true; setHighlight([]); };
  $("opensds").onclick = () => {
    const g = meta.groups[selected];
    if (g && g.sds) openSds(g.sds); else openLibrary();
  };

  // ---- 任務：先看牆上的 SDS，再到桌上清點、對照法定管制量
  const task = { step: 0, msg: "" };
  const gidOf = n => meta.groups.findIndex(g => g.name === n);
  const HOLDER = gidOf("SDS_Holder"), DESK = gidOf("Office_Desk");
  const STEPS = [
    { t: "任務 1/2：先看牆上的 SDS", d: "走到牆邊，點一下「SDS 安全資料表架」，看看這間儲藏室有哪些化學品。", at: HOLDER },
    { t: "任務 2/2：點擊容器清點數量", d: "在房間裡逐一點擊各化學品容器，左上角會自動累計數量（再點一次取消）。點完後走到桌子點文件，確認清點表並判斷有沒有達到法定管制量。", at: DESK }
  ];
  const taskTarget = () => (task.step < STEPS.length ? STEPS[task.step].at : -1);
  const setStep = n => {
    task.step = n;
    const s = STEPS[n];
    $("taskt").textContent = s ? s.t : "任務完成";
    $("taskd").textContent = s ? s.d : task.msg;
    $("task").style.borderColor = s ? "" : "#3fbf6f";
    if (typeof renderCount === "function") renderCount();
  };

  // 場景裡每種化學品的實際容器數（容量從物件標題的「xxx L」讀出）
  const volOf = g => { const m = /(\d+(?:\.\d+)?)\s*L\b/.exec(g.title); return m ? +m[1] : 0; };
  const truth = {};
  for (const g of meta.groups) {
    if (!g.sds) continue;
    const v = volOf(g), t = truth[g.sds] || (truth[g.sds] = { n: {}, liters: 0 });
    t.n[v] = (t.n[v] || 0) + 1; t.liters += v;
  }
  const SIZES = [...new Set(Object.values(truth).flatMap(t => Object.keys(t.n).map(Number)))].sort((a, b) => b - a);
  const CHEMS = Object.keys(law.chems).filter(id => sdsById[id]);
  const dens = id => parseFloat(sdsById[id].props["比重"]) || 1;
  const fmt = n => String(Math.round(n * 100) / 100);
  const doc = { counts: {}, judge: {}, done: false };
  const playerLiters = id => SIZES.reduce((a, s) => a + s * ((doc.counts[id] || {})[s] || 0), 0);
  const classAmount = (c, liters) => CHEMS.filter(id => law.chems[id].cls === c)
    .reduce((a, id) => a + liters(id) * (law.classes[c].unit === "kg" ? dens(id) : 1), 0);
  const OPTS = ["未達管制量", "達管制量以上"];

  // ---- 點擊清點：在場景裡點容器 → 計數 +1（再點一次取消），結果即時顯示在左上角
  const counted = new Set();       // 已清點的容器（物件群組 id）
  let countMode = true;
  const countable = id => id >= 0 && !!meta.groups[id].sds && volOf(meta.groups[id]) > 0;
  const recount = () => {
    doc.counts = {};
    for (const gid of counted) {
      const g = meta.groups[gid], v = volOf(g), c = doc.counts[g.sds] || (doc.counts[g.sds] = {});
      c[v] = (c[v] || 0) + 1;
    }
  };
  const countActive = () => task.step >= 1 && !doc.done;
  const renderCount = () => {
    const el = $("count");
    el.hidden = !countActive();
    if (el.hidden) return;
    const tot = counted.size;
    el.innerHTML = `<div class="ch"><b>清點中　已點 ${tot} 個容器</b><button id="cmode" class="${countMode ? "on" : ""}">${countMode ? "點擊計數：開" : "點擊計數：關"}</button></div>
      <div class="cl">${CHEMS.map(id => {
        const mine = doc.counts[id] || {};
        const parts = SIZES.filter(s => mine[s]).map(s => `${s} L × ${mine[s]}`).join("、");
        return `<div class="${parts ? "has" : ""}"><span>${esc(sdsById[id].name)}</span><span>${parts ? parts + `（${fmt(playerLiters(id))} L）` : "—"}</span></div>`;
      }).join("")}</div>
      <div class="ca"><button id="cundo">取消上一個</button><button id="cclear">全部重數</button><button id="cdoc">開啟清點表</button></div>`;
  };
  const toggleCount = gid => {
    const g = meta.groups[gid], on = !counted.has(gid);
    if (on) counted.add(gid); else counted.delete(gid);
    lastCounted = on ? gid : (lastCounted === gid ? -1 : lastCounted);
    recount(); renderCount();
    const n = (doc.counts[g.sds] || {})[volOf(g)] || 0;
    hint(`${on ? "+1" : "−1"}　${sdsById[g.sds].name} ${volOf(g)} L（目前 ${n} 個）`);
    if (!$("doc").hidden) renderDoc();
  };
  let lastCounted = -1;
  $("count").addEventListener("click", e => {
    const id = e.target.id;
    if (id === "cmode") { countMode = !countMode; renderCount(); hint(countMode ? "點擊容器就會計數" : "已關閉點擊計數，點物件會顯示資訊"); }
    else if (id === "cundo") { if (lastCounted >= 0) toggleCount(lastCounted); else hint("沒有可取消的項目"); }
    else if (id === "cclear") { counted.clear(); lastCounted = -1; recount(); renderCount(); if (!$("doc").hidden) renderDoc(); hint("已清空，重新開始數"); }
    else if (id === "cdoc") openDoc();
  });

  const renderDoc = () => {
    const L = law.classes, cls = Object.keys(L);
    const names = c => CHEMS.filter(id => law.chems[id].cls === c).map(id => esc(sdsById[id].name)).join("、");
    const free = CHEMS.filter(id => !law.chems[id].cls);
    let h = `<p>${esc(law.intro)}</p>
      <h3>一、法定管制量</h3>
      <div class="note" style="margin:0">${esc(law.source)}</div>
      <table class="dt"><tr><th>類別</th><th>管制量</th><th>本室相關化學品</th></tr>
      ${cls.map(c => `<tr><td>${esc(L[c].name)}</td><td>${L[c].limit} ${L[c].unit}</td><td>${names(c)}</td></tr>`).join("")}
      ${free.length ? `<tr><td>不屬公共危險物品</td><td>—</td><td>${free.map(id => esc(sdsById[id].name)).join("、")}</td></tr>` : ""}
      </table>
      <h3>二、盤點表</h3>
      <p>在房間裡<b>直接點擊每個容器</b>，左上角與下表的數量就會自動 +1（再點一次取消，以滿桶、滿瓶計）。可用 SDS 資料夾的「在場景中標示」找出同一種化學品。</p>
      <table class="dt"><tr><th>化學品</th>${SIZES.map(s => `<th>${s} L</th>`).join("")}<th>合計</th></tr>`;
    for (const id of CHEMS) {
      const t = truth[id] || { n: {}, liters: 0 };
      const mine = doc.counts[id] || {};
      h += `<tr><td>${esc(sdsById[id].name)}</td>` + SIZES.map(s => {
        if (!doc.done) return `<td class="cnum${mine[s] ? " has" : ""}">${mine[s] || 0}</td>`;
        const ok = (mine[s] || 0) === (t.n[s] || 0);
        return `<td class="${ok ? "good" : "bad"}">${mine[s] || 0}${ok ? "" : ` → ${t.n[s] || 0}`}</td>`;
      }).join("") + `<td id="tot-${id}">${fmt(playerLiters(id))} L</td></tr>`;
    }
    h += `</table><h3>三、判定</h3><p>各類別的儲存量有沒有「達」管制量？（同類別的化學品要合併計算）</p>`;
    for (const c of cls) {
      const real = classAmount(c, id => (truth[id] || { liters: 0 }).liters);
      const should = real >= L[c].limit ? 1 : 0, mine = doc.judge[c];
      if (!doc.done) {
        h += `<div class="jrow"><span>${esc(L[c].name)}</span><select class="jsel" data-c="${c}"><option value="">請選擇</option>${OPTS.map((o, i) => `<option value="${i}"${mine === String(i) ? " selected" : ""}>${o}</option>`).join("")}</select></div>`;
      } else {
        const ok = mine === String(should);
        h += `<div class="jrow"><span>${esc(L[c].name)}<small style="display:block;color:#8f9ba1">實際 ${fmt(real)} ${L[c].unit} ÷ ${L[c].limit} = ${fmt(real / L[c].limit)} 倍</small></span>
          <b class="${ok ? "good" : "bad"}">${ok ? "✔ " : "✘ "}${OPTS[should]}</b></div>`;
      }
    }
    if (!doc.done) h += `<div class="row"><button id="docsubmit" class="on">提交盤點</button></div>`;
    else {
      const total = cls.reduce((a, c) => a + classAmount(c, id => (truth[id] || { liters: 0 }).liters) / L[c].limit, 0);
      h += `<div class="sum"><b>${esc(task.msg)}</b><br>各類別倍數加總約 ${fmt(total)}（僅供參考；是否辦理以各類別是否「達」管制量判斷）。<br>
        <small>不屬公共危險物品的化學品（${free.map(id => esc(sdsById[id].name)).join("、")}）不列入計算，但仍須依 SDS 與通識規則管理。</small></div>
        <div class="row"><button id="docretry">再試一次</button></div>`;
    }
    h += `<div class="note">${esc(law.note)}</div>`;
    $("docbody").innerHTML = h;
  };
  const openDoc = () => {
    if (task.step < 1) { hint("先到牆上看 SDS 文件，再回來清點"); return; }
    $("sds").hidden = true; setHighlight([]);
    $("doc").hidden = false; renderDoc();
    $("docbody").scrollTop = 0;
  };
  const resetDoc = () => { counted.clear(); lastCounted = -1; doc.counts = {}; doc.judge = {}; doc.done = false; renderCount(); };
  $("docclose").onclick = () => ($("doc").hidden = true);
  $("opendoc").onclick = openDoc;
  $("taskbtn").onclick = () => { resetDoc(); $("doc").hidden = true; setStep(0); hint("任務重新開始"); };
  $("docbody").addEventListener("change", e => {
    if (e.target.classList.contains("jsel")) doc.judge[e.target.dataset.c] = e.target.value;
  });
  $("docbody").addEventListener("click", e => {
    if (e.target.id === "docretry") { resetDoc(); renderDoc(); $("docbody").scrollTop = 0; }
    if (e.target.id !== "docsubmit") return;
    const cls = Object.keys(law.classes);
    if (cls.some(c => doc.judge[c] === undefined || doc.judge[c] === "")) { hint("請先完成「三、判定」每一項"); return; }
    let rows = 0, judged = 0;
    for (const id of CHEMS) {
      const t = truth[id] || { n: {} };
      if (SIZES.every(s => ((doc.counts[id] || {})[s] || 0) === (t.n[s] || 0))) rows++;
    }
    for (const c of cls) {
      const real = classAmount(c, id => (truth[id] || { liters: 0 }).liters);
      if (doc.judge[c] === String(real >= law.classes[c].limit ? 1 : 0)) judged++;
    }
    doc.done = true;
    task.msg = `盤點正確 ${rows}/${CHEMS.length} 項 · 判定正確 ${judged}/${cls.length} 類`;
    setStep(STEPS.length);
    renderDoc(); $("docbody").scrollTop = 0;
  });
  setStep(0);

  // 標示中的物件：加亮並在上方畫 ▼
  const pinsEl = $("pins");
  function applyHighlight(now) {
    const show = new Set(highlight), tgt = taskTarget();
    if (tgt >= 0) show.add(tgt);
    const cnt = countActive() ? counted : new Set();
    if (!show.size && !cnt.size) { if (pinsEl.childElementCount) pinsEl.textContent = ""; return; }
    const d = drawList(), glow = 0.55 + 0.45 * Math.sin(now / 220);
    const top = new Map();
    for (let k = 0; k < partGroup.length; k++) {
      const gid = partGroup[k];
      if (!show.has(gid) && !cnt.has(gid)) continue;
      const o = k * STRIDE;
      if (show.has(gid)) d[o + 3] = Math.max(d[o + 3], glow);
      if (!top.has(gid)) top.set(gid, [d[o + 16], d[o + 17], d[o + 18]]);
    }
    const vp = f32(w.view_ptr(), 16), cw = canvas.clientWidth, ch = canvas.clientHeight;
    let html = "";
    for (const [gid, p] of top) {
      const y = p[1] + (meta.groups[gid].name.startsWith("Bottle") ? 0.36 : 1.25);
      const cx = vp[0] * p[0] + vp[4] * y + vp[8] * p[2] + vp[12];
      const cy = vp[1] * p[0] + vp[5] * y + vp[9] * p[2] + vp[13];
      const cwv = vp[3] * p[0] + vp[7] * y + vp[11] * p[2] + vp[15];
      if (cwv <= 0.05) continue;
      const sx = (cx / cwv * 0.5 + 0.5) * cw, sy = (0.5 - cy / cwv * 0.5) * ch;
      if (sx < -20 || sy < -20 || sx > cw + 20 || sy > ch + 20) continue;
      const ok = cnt.has(gid) && !show.has(gid);
      html += `<div class="pin${ok ? " ok" : ""}" style="left:${sx.toFixed(1)}px;top:${sy.toFixed(1)}px">${ok ? "✔" : "▼"}</div>`;
    }
    pinsEl.innerHTML = html;
  }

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

  let crouching = false;
  $("crouch").onclick = () => {
    crouching = !crouching;
    $("crouch").textContent = crouching ? "站起來" : "蹲下";
  };
  const typing = e => /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName);
  addEventListener("keydown", e => { if (!typing(e) && e.code === "KeyC") $("crouch").click(); });

  const ndc = e => [e.clientX / canvas.clientWidth * 2 - 1, 1 - e.clientY / canvas.clientHeight * 2];
  const points = new Map();
  let dragging = null, tapStart = null, pinch = 0;
  canvas.addEventListener("pointerdown", e => {
    menuOpen(false);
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
      if (countMode && countActive() && countable(id)) {
        toggleCount(id);
        w.deselect(); if (selected >= 0) select(-1);
      } else if (id !== selected) select(id);
    }
    if (points.size === 0) tapStart = null;
  };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  canvas.addEventListener("wheel", e => { e.preventDefault(); w.zoom(e.deltaY < 0 ? 1.12 : 0.89); }, { passive: false });
  canvas.addEventListener("contextmenu", e => e.preventDefault());

  const keys = new Set();
  addEventListener("keydown", e => { if (!typing(e)) keys.add(e.code); });
  addEventListener("keyup", e => keys.delete(e.code));
  addEventListener("blur", () => { keys.clear(); endStick(); });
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
    const eyeY = f32(w.view_ptr(), 19)[17];
    const target = crouching ? 0.95 : 1.62;
    const lift = Math.max(-1, Math.min(1, (target - eyeY) / (1.4 * Math.max(dt * fast, 0.001))));
    w.frame(dt * fast, canvas.width / Math.max(canvas.height, 1),
      stick.x + key("KeyD", "ArrowRight") - key("KeyA", "ArrowLeft"),
      -stick.y + key("KeyW", "ArrowUp") - key("KeyS", "ArrowDown"),
      lift);
    if (shadowsDirty) { renderShadows(); shadowsDirty = false; }
    applyHighlight(now);
    render();
    requestAnimationFrame(loop);
  }
  canvas.addEventListener("webglcontextlost", e => { e.preventDefault(); location.reload(); });
  $("load").hidden = true;
  hint("左下搖桿走動 · 滑動轉視角 · 先走到牆上的 SDS 架，點它查看文件");
  requestAnimationFrame(loop);
}

main().catch(e => { $("load").hidden = false; $("load").textContent = "無法啟動：" + e.message; console.error(e); });
