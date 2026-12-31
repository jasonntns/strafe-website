// 3D replay viewer. open(box, {map, bin, pre, post, fps, time, name, label}) draws into box and returns a function that stops it
import * as THREE from './three.min.js';
const F = 17, STAND = 64, DUCK = 47, W = 1, A = 2, S = 4, D = 8, JUMP = 16, CTRL = 32, DUCKED = 64;
const clock = (t) => { const n = t < 0; t = Math.abs(t); const m = Math.floor(t / 60); return (n ? '-' : '') + (m ? m + ':' : '') + (t % 60).toFixed(3).padStart(m ? 6 : 1, '0'); };

async function bytes(url, onPart) {
	const r = await fetch(url);
	if (!r.ok) throw new Error(url + ' ' + r.status);
	const total = +r.headers.get('content-length') || 0, rd = r.body.getReader(), parts = [];
	let n = 0;
	for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; onPart?.(n, total); }
	const out = new Uint8Array(n); let o = 0;
	for (const p of parts) { out.set(p, o); o += p.length; }
	return out;
}

async function loadMap(url, onPart) {
	const b = await bytes(url, onPart), zl = new DataView(b.buffer).getUint32(0, true);
	const raw = await new Response(new Blob([b.subarray(4, 4 + zl)]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
	const hl = new DataView(raw).getUint32(0, true), h = JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 4, hl)));
	let o = 4 + hl;
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(raw, o, h.v * 3), 3)); o += h.v * 12;
	const allI = new Uint32Array(raw, o, h.i); o += h.i * 4;
	g.setAttribute('uv', new THREE.BufferAttribute(new Uint16Array(raw, o, h.v * 2), 2, true)); o += h.v * 4;
	g.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(raw, o, h.v * 4), 4, true));
	o += h.v * 4;
	g.setAttribute('tuv', new THREE.BufferAttribute(new Float32Array(raw, o, h.v * 2), 2)); o += h.v * 8;
	g.setAttribute('layer', new THREE.BufferAttribute(new Float32Array(raw, o, h.v), 1)); o += h.v * 4;
	const take = (T, n) => { const a = new T(raw, o, n); o += Math.ceil(n * T.BYTES_PER_ELEMENT / 4) * 4; return a; };
	const itS = take(Uint32Array, h.it), itN = take(Uint32Array, h.it), itO = take(Uint32Array, h.it + 1), itK = take(Uint32Array, h.it), itC = take(Uint16Array, h.il), M = h.m && { p: take(Int16Array, h.mv * 4), n: take(Int8Array, h.mv * 4), u: take(Uint16Array, h.mv * 2), c: take(Uint8Array, h.mv * 4), i: take(Uint32Array, h.mx), f: take(Float32Array, h.mi * 8), l: take(Uint8Array, h.mi * 24), o: take(Uint32Array, h.mi + 1), k: take(Uint16Array, h.ml) };
	const pic = (a, z) => createImageBitmap(new Blob([b.subarray(a, z)], { type: 'image/webp' }), { colorSpaceConversion: 'none' });
	const lz = 4 + zl + h.l, [bmp, sheet] = await Promise.all([pic(4 + zl, lz), pic(lz, lz + h.t)]);
	const t = new THREE.Texture(bmp), flat = { value: 0 }; // a map made without baked light is all black here: light it evenly instead, like the game does
	{ const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(bmp, 0, 0, 64, 64); const d = x.getImageData(0, 0, 64, 64).data; let m = 0; for (let i = 0; i < d.length; i += 4) m += d[i] + d[i + 1] + d[i + 2]; if (m / (64 * 64 * 3) < 0.5) flat.value = 0.23; }
	t.flipY = false; t.generateMipmaps = false; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
	// the map's textures: one square layer each, cut from the sheet
	const S = h.px, cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true }), all = new Uint8Array(h.n * S * S * 4), G = h.pg || 0, Z = S + 2 * G, cols = Math.floor(sheet.width / Z);
	cv.width = cv.height = S;
	for (let i = 0; i < h.n; i++) { cx.clearRect(0, 0, S, S); cx.drawImage(sheet, i % cols * Z + G, Math.floor(i / cols) * Z + G, S, S, 0, 0, S, S); all.set(cx.getImageData(0, 0, S, S).data, i * S * S * 4); }
	sheet.close?.();
	const tex = new THREE.DataArrayTexture(all, S, S, h.n);
	tex.format = THREE.RGBAFormat; tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = true; tex.anisotropy = 8; tex.needsUpdate = true;
	const fog = { fogC: { value: new THREE.Color(0) }, fogP: { value: new THREE.Vector4(0, 1, 0, 0) } }; // start, end, how thick at most
	const k = { value: 2 }; // (the baked light is stored at half strength)
	const skyFog = { fogC: { value: new THREE.Color(0) }, fogP: { value: new THREE.Vector4(0, 1, 0, 0) } };
	if (h.sf) { skyFog.fogC.value.setRGB(h.sf[0] / 255, h.sf[1] / 255, h.sf[2] / 255, THREE.SRGBColorSpace); skyFog.fogP.value.set(h.sf[3] / h.ss, h.sf[4] / h.ss, Math.min(1, h.sf[5]), 0); }
	const mats = [];
	// what: the map itself, or a model and its copies (light from six sides for each copy)
	const mat = (glass, model, f) => {
		const m = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: { tex: { value: tex }, lm: { value: t }, lg: { value: h.lg || 2.2 }, k, flat_: flat, ...f }, transparent: glass, depthWrite: !glass, side: glass || model ? THREE.DoubleSide : THREE.FrontSide,
			vertexShader: model ? `in vec4 iP; in vec4 iQ; in vec4 l0; in vec4 l1; in vec4 l2; in vec4 l3; in vec4 l4; in vec4 l5; in vec2 tuv; in vec4 color; in vec4 pos; uniform float unit; out vec3 a; out vec3 l; out vec4 c; out float dd;
vec3 rot(vec3 v){ return v + 2.0 * cross(iQ.xyz, cross(iQ.xyz, v) + iQ.w * v); }
void main(){ vec3 n = normalize(rot(normal)), w = n * n; float ul = step(4096.0, pos.w); a = vec3(tuv, pos.w - 4096.0 * ul); c = color; l = w.x * pow(n.x > 0.0 ? l0.rgb : l1.rgb, vec3(2.2)) + w.y * pow(n.y > 0.0 ? l2.rgb : l3.rgb, vec3(2.2)) + w.z * pow(n.z > 0.0 ? l4.rgb : l5.rgb, vec3(2.2)); l = mix(l, vec3(0.5), ul); vec4 m = modelViewMatrix * vec4(rot(pos.xyz * unit) * iP.w + iP.xyz, 1.0); dd = length(m.xyz); gl_Position = projectionMatrix * m; }`
				: 'in vec2 tuv; in float layer; in vec4 color; out vec3 a; out vec2 l; out vec4 c; out float dd; void main(){ a = vec3(tuv, layer); l = uv; c = color; vec4 m = modelViewMatrix * vec4(position, 1.0); dd = length(m.xyz); gl_Position = projectionMatrix * m; }',
			fragmentShader: `precision highp sampler2DArray; uniform sampler2DArray tex; uniform sampler2D lm; uniform float k, lg, flat_; uniform vec3 fogC; uniform vec4 fogP; in vec3 a; in vec${model ? 3 : 2} l; in vec4 c; in float dd; out vec4 o;
void main(){ float z = floor(a.z + 0.5), z2 = floor(z / 1024.0); vec4 t = texture(tex, vec3(a.xy, z - z2 * 1024.0)); ${glass || model ? '' : 'if (z2 > 0.5) t = mix(t, texture(tex, vec3(a.xy, z2)), c.a);'} ${glass ? '' : 'if (t.a < 0.5) discard;'} vec3 q = pow(t.rgb * c.rgb, vec3(2.2)) * ${model ? 'l' : 'max(pow(texture(lm, l).rgb, vec3(lg)), vec3(flat_))'} * k; q /= max(1.0, max(q.r, max(q.g, q.b))); q = mix(q, fogC, fogP.z * clamp((dd - fogP.x) / max(1.0, fogP.y - fogP.x), 0.0, 1.0)); vec4 gl = vec4(q, ${glass ? 't.a * c.a' : '1.0'}); o = linearToOutputTexel(gl); }` });
		mats.push(m); return m;
	};
	const world = new THREE.Group(), far = new THREE.Group(), junk = [g], [nS, nG, sS, sG] = h.cn;
	const idx = new THREE.BufferAttribute(new Uint32Array(allI.subarray(0, nS + nG)), 1); idx.setUsage(THREE.DynamicDrawUsage);
	g.setIndex(idx); g.addGroup(0, nS, 0); g.addGroup(nS, nG, 1);
	const mesh = new THREE.Mesh(g, [mat(false, false, fog), mat(true, false, fog)]); mesh.frustumCulled = false; world.add(mesh);
	if (sS + sG) { const s = new THREE.BufferGeometry(); for (const n in g.attributes) s.setAttribute(n, g.attributes[n]); s.setIndex(new THREE.BufferAttribute(new Uint32Array(allI.subarray(nS + nG)), 1)); s.addGroup(0, sS, 0); s.addGroup(sS, sG, 1); const f = new THREE.Mesh(s, [mat(false, false, skyFog), mat(true, false, skyFog)]); f.frustumCulled = false; far.add(f); junk.push(s); }
	const sets = [];
	for (const [mi, at, n, sky] of M ? h.g : []) {
		const [v0, nv, i0, ni, ns, unit] = h.m[mi], G = new THREE.InstancedBufferGeometry(), A = (n2, arr, c, norm, B = THREE.BufferAttribute) => G.setAttribute(n2, new B(arr, c, norm));
		A('pos', M.p.subarray(v0 * 4, (v0 + nv) * 4), 4, false); const nn = new Int8Array(nv * 3); for (let i = 0; i < nv; i++) { nn[i * 3] = M.n[(v0 + i) * 4]; nn[i * 3 + 1] = M.n[(v0 + i) * 4 + 1]; nn[i * 3 + 2] = M.n[(v0 + i) * 4 + 2]; } A('normal', nn, 3, true);
		G.setAttribute('tuv', new THREE.Float16BufferAttribute(M.u.slice(v0 * 2, (v0 + nv) * 2), 2)); A('color', M.c.subarray(v0 * 4, (v0 + nv) * 4), 4, true); G.setIndex(new THREE.BufferAttribute(M.i.subarray(i0, i0 + ni), 1)); G.addGroup(0, ns, 0); if (ni > ns) G.addGroup(ns, ni - ns, 1);
		const F_ = new Float32Array(n * 8), L_ = new Uint8Array(n * 24), fb = new THREE.InstancedInterleavedBuffer(F_, 8, 1), lb = new THREE.InstancedInterleavedBuffer(L_, 24, 1); fb.setUsage(THREE.DynamicDrawUsage); lb.setUsage(THREE.DynamicDrawUsage);
		G.setAttribute('iP', new THREE.InterleavedBufferAttribute(fb, 4, 0)); G.setAttribute('iQ', new THREE.InterleavedBufferAttribute(fb, 4, 4)); for (let c = 0; c < 6; c++) G.setAttribute('l' + c, new THREE.InterleavedBufferAttribute(lb, 4, c * 4, true));
		const f = sky ? skyFog : fog, u = { unit: { value: unit } }, m = new THREE.Mesh(G, [mat(false, true, { ...f, ...u }), mat(true, true, { ...f, ...u })]); m.frustumCulled = false; (sky ? far : world).add(m); junk.push(G);
		const fill = (ok) => { let c = 0; for (let i = at; i < at + n; i++) if (!ok || ok(i)) { const s = M.f, p = i * 8, w = c * 8; F_[w] = s[p]; F_[w + 1] = s[p + 1]; F_[w + 2] = s[p + 2]; F_[w + 3] = s[p + 7]; F_[w + 4] = s[p + 3]; F_[w + 5] = s[p + 4]; F_[w + 6] = s[p + 5]; F_[w + 7] = s[p + 6]; L_.set(M.l.subarray(i * 24, i * 24 + 24), c * 24); c++; } G.instanceCount = c; m.visible = c > 0; fb.needsUpdate = lb.needsUpdate = true; };
		fill(); if (!sky) sets.push(fill);
	}
	// only what the map says can be seen from where the player (and the camera) is
	let vis = null, seen = '';
	const cull = (...eyes) => {
		if (!vis) return;
		const cs = [...new Set(eyes.map(vis.at))].filter((c) => c >= 0).sort(), key = cs.join();
		if (key === seen) return; seen = key;
		const bits = cs.length ? vis.see(cs) : null, ok = (L, O, i) => { for (let a = O[i]; a < O[i + 1]; a++) { const c = L[a]; if (bits[c >> 3] >> (c & 7) & 1) return true; } return O[i] === O[i + 1]; };
		let w = 0, glassAt = -1; const D_ = idx.array;
		for (let i = 0; i < h.it; i++) { if (itK[i] && glassAt < 0) glassAt = w; if (!bits || ok(itC, itO, i)) { D_.set(allI.subarray(itS[i], itS[i] + itN[i]), w); w += itN[i]; } }
		if (glassAt < 0) glassAt = w;
		g.clearGroups(); g.addGroup(0, glassAt, 0); if (w > glassAt) g.addGroup(glassAt, w - glassAt, 1); idx.clearUpdateRanges(); idx.addUpdateRange(0, w); idx.needsUpdate = true; g.setDrawRange(0, w);
		for (const f of sets) f(bits && ((i) => ok(M.k, M.o, i)));
	};
	return { mesh: world, far, skyo: h.so, scale: h.ss || 16, fog, sky: h.sky, cull, setVis(x) { vis = x; seen = ''; }, get seen() { return [seen, g.drawRange.count, h.cn]; }, bright(x) { k.value = flat.value ? 2 : 2 * x; }, free() { junk.forEach((x) => x.dispose()); mats.forEach((x) => x.dispose()); t.dispose(); tex.dispose(); bmp.close?.(); } };
}

// the map's own "what can be seen from where" table
async function loadVis(url) {
	const r = await fetch(url); if (!r.ok) return null;
	const b = await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(), [nc, nn, nl, len] = new Uint32Array(b, 0, 4);
	let o = 16; const P = new Float32Array(b, o, nn * 4); o += nn * 16; const C = new Int32Array(b, o, nn * 2); o += nn * 8; const R = new Uint32Array(b, o, nc); o += nc * 4; const L = new Int16Array(b, o, nl); o += nl * 2; const D_ = new Uint8Array(b, o, len), by = (nc + 7) >> 3;
	return {
		at(p) { let n = 0; while (n >= 0) n = C[n * 2 + (P[n * 4] * p[0] + P[n * 4 + 1] * p[1] + P[n * 4 + 2] * p[2] >= P[n * 4 + 3] ? 0 : 1)]; return L[-n - 1]; },
		see(cs) { const out = new Uint8Array(by); for (const c of cs) { let i = R[c], w = 0; while (w < by && i < len) { const x = D_[i++]; if (x) out[w++] |= x; else w += D_[i++]; } out[c >> 3] |= 1 << (c & 7); } return out; },
	};
}

// the map's sky: six pictures around you
async function skyBox(url) {
	const r = await fetch(url).catch(() => null); if (!r?.ok) return null;
	const all = await createImageBitmap(await r.blob()), n = all.height, G = new THREE.Group();
	const V = [(s, t) => [1, -s, t], (s, t) => [s, 1, t], (s, t) => [-1, s, t], (s, t) => [-s, -1, t], (s, t) => [-t, -s, 1], (s, t) => [t, -s, -1]];
	V.forEach((f, i) => {
		const c = document.createElement('canvas'); c.width = c.height = n; c.getContext('2d').drawImage(all, i * n, 0, n, n, 0, 0, n, n);
		const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
		const g = new THREE.BufferGeometry(), p = []; for (const [s, u] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) { const [x, y, z] = f(s, u); p.push(-y * 100, z * 100, -x * 100); }
		const e = 0.5 / n; g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute([e, 1 - e, 1 - e, 1 - e, e, e, 1 - e, e], 2)); g.setIndex([0, 1, 2, 2, 1, 3]);
		const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: t, side: THREE.DoubleSide, depthTest: false, depthWrite: false, toneMapped: false })); m.renderOrder = -1; m.frustumCulled = false; G.add(m);
	});
	all.close?.(); G.free = () => G.children.forEach((m) => { m.geometry.dispose(); m.material.map.dispose(); m.material.dispose(); });
	return G;
}

function skyDome(c) {
	const [up, mid, low] = (c || ['#33475e', '#8fa3b5', '#5b6670']).map((x) => new THREE.Color(x));
	const m = new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, depthTest: false, uniforms: { a: { value: up }, b: { value: mid }, c: { value: low } },
		vertexShader: 'varying vec3 p; void main(){ p = position; vec4 q = projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.0); gl_Position = q.xyww; }',
		fragmentShader: 'varying vec3 p; uniform vec3 a,b,c; void main(){ float h = normalize(p).y; vec3 k = h > 0.0 ? mix(b, a, pow(h, 0.6)) : mix(b, c, min(1.0, -h * 4.0)); gl_FragColor = vec4(k, 1.0); \n#include <colorspace_fragment>\n }' });
	const s = new THREE.Mesh(new THREE.SphereGeometry(10, 24, 16), m);
	s.renderOrder = -1; s.frustumCulled = false;
	return s;
}

// a ribbon along a run; its shader shows only what lies between now and now + 2 seconds (run time)
const AHEAD = 2;
function makeRoute(run, color) {
	const end = Math.min(run.N - 1, Math.round(run.pre + run.time * run.fps)), a = [];
	for (let i = 1; i <= end; i++) {
		const p = [run.x(i - 1), run.y(i - 1) + 2.5, run.z(i - 1), run.at(i - 1), run.x(i), run.y(i) + 2.5, run.z(i), run.at(i)], d = Math.hypot(p[4] - p[0], p[5] - p[1], p[6] - p[2]);
		if (d > 0.02 && d < 5500 / run.fps) a.push(...p);
	}
	const g = new THREE.InstancedBufferGeometry(), b = new THREE.InstancedInterleavedBuffer(new Float32Array(a), 8, 1);
	g.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 0, 1, 0, 1, -1, 0, 1, 1, 0], 3)); g.setIndex([0, 1, 2, 2, 1, 3]);
	g.setAttribute('p0', new THREE.InterleavedBufferAttribute(b, 4, 0)); g.setAttribute('p1', new THREE.InterleavedBufferAttribute(b, 4, 4)); g.instanceCount = a.length / 8;
	const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { now: { value: 0 }, col: { value: new THREE.Color(color) } },
		vertexShader: `attribute vec4 p0, p1; uniform float now; varying float fade, across;
void main() {
	if (p1.w < now || p0.w > now + ${AHEAD}.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
	float t = clamp(mix(p0.w, p1.w, position.x), now, now + ${AHEAD}.0);
	vec3 p = mix(p0.xyz, p1.xyz, (t - p0.w) / (p1.w - p0.w)), v = p - cameraPosition, s = cross(p1.xyz - p0.xyz, v);
	p += normalize(s + vec3(1e-6)) * position.y * max(1.1, length(v) * 0.0022);
	fade = 1.0 - (t - now) / ${AHEAD}.0; across = position.y; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`,
		fragmentShader: `uniform vec3 col; varying float fade, across; void main() { gl_FragColor = vec4(col * (abs(across) > 0.62 ? 0.25 : 1.0), 0.9 * fade); \n#include <colorspace_fragment>\n }` });
	const l = new THREE.Mesh(g, m); l.frustumCulled = false; l.renderOrder = 5; return l;
}

const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const ICON = { play: svg('M7 4.500v15l12.500-7.500z'), pause: svg('M6 5h4v14H6zM14 5h4v14h-4z'), back: svg('M6 5h2.500v14H6zM19 5v14L9.500 12z'), fwd: svg('M15.500 5H18v14h-2.500zM5 5l9.500 7L5 19z'), full: svg('M4 4h6v2H6v4H4zM14 4h6v6h-2V6h-4zM4 14h2v4h4v2H4zM18 14h2v6h-6v-2h4z'), small: svg('M8 4h2v6H4V8h4zM14 4h2v4h4v2h-6zM4 14h6v6H8v-4H4zM14 14h6v2h-4v4h-2z'), cog: svg('M10.300 2h3.400l.5 2.700 1.800.8 2.300-1.600 2.400 2.400-1.600 2.300.8 1.800 2.700.5v3.400l-2.700.5-.8 1.800 1.600 2.300-2.400 2.400-2.300-1.600-1.800.8-.5 2.700h-3.400l-.5-2.700-1.800-.8-2.300 1.600-2.400-2.400 1.600-2.300-.8-1.800-2.700-.5v-3.400l2.700-.5.8-1.800-1.600-2.300 2.400-2.400 2.300 1.600 1.800-.8zM12 8.500a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7z') };

export async function open(box, o) {
	box.innerHTML = `<div class="rv" tabindex="0"><canvas aria-label="3D replay"></canvas><p class="rload" role="status">Loading map…</p>
${overlay}</div>
<div class="rctl"><div class="rbar"><button type="button" class="rp ic" aria-label="Pause" title="Pause (Space)">${ICON.pause}</button><button type="button" class="rstep ic" data-step="-1" aria-label="One tick back" title="One tick back (Left arrow)">${ICON.back}</button><button type="button" class="rstep ic" data-step="1" aria-label="One tick forward" title="One tick forward (Right arrow)">${ICON.fwd}</button><span class="rclock"><b>0.000</b> / ${clock(o.time)}</span><input class="rseek" type="range" min="0" step="0.01" aria-label="Position in the run"><button type="button" class="rcog ic" aria-expanded="false" aria-label="Settings" title="Settings">${ICON.cog}</button><button type="button" class="rf ic" aria-label="Full screen" title="Full screen">${ICON.full}</button></div>
<div class="ropt"><span class="seg" role="group" aria-label="View">${[['first', 'First person'], ['chase', 'Behind'], ['free', 'Free look']].map(([k, t]) => `<button type="button" data-view="${k}" aria-pressed="${k === 'first'}">${t}</button>`).join('')}</span><span class="seg" role="group" aria-label="Speed">${[0.25, 0.5, 1, 2, 4].map((x) => `<button type="button" data-rate="${x}" aria-pressed="${x === 1}">${x}×</button>`).join('')}</span><span class="rpaths"><button type="button" class="rtrail" aria-pressed="true"><i class="rdot" style="background:#fff"></i>Path</button><button type="button" class="rtrail2" aria-pressed="true" style="display:none"><i class="rdot" style="background:#ff4fd8"></i>Compared path</button></span></div>${hudHtml()}<div class="rsum" hidden></div></div><p class="dim rhelp"></p>`;
	const $ = (s) => box.querySelector(s), view = $('.rv'), load = $('.rload');
	let dead = false, map = null, renderer = null;
	const off = [], on = (t, e, f, op) => { t.addEventListener(e, f, op); off.push(() => t.removeEventListener(e, f, op)); };
	const stop = () => { dead = true; off.forEach((f) => f()); map?.free(); renderer?.dispose(); };
	(async () => {
		const [m, rb] = await Promise.all([loadMap(o.map, (n, all) => { load.textContent = all ? `Loading map… ${Math.round(n / all * 100)}%` : `Loading map… ${(n / 1048576).toFixed(1)} MB`; }), bytes(o.bin)]);
		map = m;
		const fxd = await fetch(o.map.replace(/\.map.*/, '.fx.json?3')).then((r) => r.ok ? r.json() : {}).catch(() => ({}));
		if (dead) return map.free();
		const fr = await new Response(new Blob([rb]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
		if (dead) return;
		const v = new DataView(fr), N = Math.floor(fr.byteLength / F), fps = o.fps || 50, pre = o.pre || 0, len = (N - 1) / fps;
		const at = (i) => { const p = i * F; return [v.getFloat32(p, true), v.getFloat32(p + 4, true), v.getFloat32(p + 8, true), v.getUint16(p + 12, true) / 100, v.getInt16(p + 14, true) / 100, v.getUint8(p + 16)]; };
		renderer = new THREE.WebGLRenderer({ canvas: $('canvas'), antialias: true, powerPreference: 'high-performance' });
		const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(75, 16 / 9, 4, 60000), skyCam = new THREE.PerspectiveCamera(75, 16 / 9, 0.3, 40000), back = new THREE.Scene(), box6 = await skyBox(o.map.replace(/\.map/, '.sky')), dome = box6 || skyDome(map.sky);
		loadVis(o.map.replace(/\.map/, '.vis')).then((x) => { if (x && !dead) map.setVis(x); }).catch(() => {});
		if (box6) off.push(() => box6.free());
		skyCam.rotation.order = 'YXZ'; renderer.autoClear = false;
		// the far sky and its small scenery first, then the map over it
		const draw = () => { const s = map.scale, a = map.skyo || [0, 0, 0]; skyCam.quaternion.copy(cam.quaternion); skyCam.fov = cam.fov; skyCam.aspect = cam.aspect; skyCam.updateProjectionMatrix(); skyCam.position.set(a[0] + cam.position.x / s, a[1] + cam.position.y / s, a[2] + cam.position.z / s); dome.position.copy(skyCam.position); renderer.clear(); renderer.render(back, skyCam); renderer.clearDepth(); renderer.render(scene, cam); };
		cam.rotation.order = 'YXZ';
		back.add(dome, map.far); scene.add(map.mesh);
		// the path: only the next 2 seconds of it, fading out ahead, like !line's trail in the game (broken where a teleport happens)
		const route = (run, color) => { const l = makeRoute(run, color); scene.add(l); off.push(() => { l.geometry.dispose(); l.material.dispose(); }); return l; };
		// the player: a simple figure
		const fig = new THREE.Group(), skin = new THREE.MeshLambertMaterial({ color: 0xffd9c2 }), shirt = new THREE.MeshLambertMaterial({ color: 0xff5a68 }), legs = new THREE.MeshLambertMaterial({ color: 0x23232b });
		const part = (w, h, d, x, y, mat) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); b.position.set(x, y, 0); fig.add(b); };
		part(9, 24, 9, -5, 12, legs); part(9, 24, 9, 5, 12, legs); part(20, 24, 10, 0, 36, shirt); part(6, 22, 8, -13.500, 36, skin); part(6, 22, 8, 13.500, 36, skin); part(12, 12, 12, 0, 55, skin);
		scene.add(fig, new THREE.HemisphereLight(0xffffff, 0x777788, 2.6));
		const A_ = analyse(v, N, fps, o.style || 0), efx = makeFx(fxd, scene, map.fog), fogs = fxd.fog ? fogTrack(fxd, at, N) : null; off.push(() => efx.free());
		const hud = makeHud(box, A_, fps, [pre * 2, (pre + o.time * fps) * 2], () => { efx.group.visible = !!hudSet.fx; });
		// beside another run
		const me = new Run(fr, { fps, pre, time: o.time, name: o.name }), rivals = o.others || [], cmp = { run: null, at: null, sp: [], mine: me.splits(o.zones) }, dfE = $('.rdf'), popE = $('.rpop'), spE = o.splits, sel = $('.rvs'), trail = route(me, 0xffffff), pathB = $('.rtrail2'); let trail2 = null, on2 = true, at2 = 0;
		const showSplits = () => {
			const st = cmp.mine.length > 1, r = cmp.run; if (!st) { spE.innerHTML = ''; return; }
			let last = 0, lastB = 0; spE.innerHTML = `<h2>Stages</h2><table><thead><tr><th>Stage<th class="n">Stage time<th class="n">Run time${r ? '<th class="n x">Stage diff<th class="n">Time diff<th class="n x">Speed diff' : ''}</tr></thead><tbody>${cmp.mine.map((s, i) => { const b = cmp.sp[i], own = s.t - last, bo = b ? b.t - lastB : 0; last = s.t; if (b) lastB = b.t; return `<tr><td><button type="button" class="lk" data-t="${s.t - own}">${s.end ? 'Last stage' : 'Stage ' + s.n}</button><td class="n">${clock(own)}<td class="n">${clock(s.t)}${r ? b ? `<td class="n x ${good(own - bo)}">${sgn(own - bo, 3)}<td class="n ${good(s.t - b.t)}">${sgn(s.t - b.t, 3)}<td class="n x ${good(b.sp - s.sp)}">${sgn(s.sp - b.sp, 0)} u/s` : '<td class="n x">–<td class="n">–<td class="n x">–' : ''}</tr>`; }).join('')}</tbody></table>${r ? `<p class="dim">Compared with ${r.label}. Press a stage to jump to its start.</p>` : ''}`;
			spE.querySelectorAll('[data-t]').forEach((b) => { b.onclick = () => { t = +b.dataset.t + pre / fps; snap = true; shots = 0; view.scrollIntoView({ block: 'nearest' }); }; });
		};
		const compare = async (r) => {
			cmp.run = cmp.at = null; cmp.sp = []; if (trail2) { scene.remove(trail2); trail2 = null; } pathB.style.display = 'none'; showSplits(); if (!r) return;
			try {
				const b = await bytes(r.bin), f = await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(); if (dead || sel.value !== String(rivals.indexOf(r))) return;
				const run = new Run(f, r), bs = run.splits(o.zones); run.label = document.createElement('i'); run.label.textContent = `#${r.pos} ${r.name}`; run.label = run.label.innerHTML;
				cmp.sp = cmp.mine.map((s) => bs.find((x) => x.n === s.n && !x.end === !s.end)); cmp.at = me.against(run); cmp.run = run; cmp.pos = r.pos; at2 = 0; trail2 = route(run, 0xff4fd8); pathB.style.display = ''; showSplits();
			} catch (e) { console.error(e); }
		};
		if (rivals.length) { $('.rcmp').hidden = false; for (const [i, r] of rivals.entries()) sel.add(new Option(`#${r.pos} ${r.name} (${clock(r.time)})`, i)); sel.add(new Option('Nobody', -1)); sel.onchange = () => compare(rivals[+sel.value]); }
		let popKey = '';
		const beside = (now, i) => { // everything from the run's time alone
			const T = cmp.at ? cmp.at.T[i] : NaN, V = cmp.at ? cmp.at.V[i] : NaN, [a, b] = dfE.children;
			a.textContent = T === T ? sgn(T, 2) + ' s' : ''; a.className = T === T ? good(Math.abs(T) < 0.005 ? 0 : T) : ''; b.textContent = V === V ? sgn(V, 0) + ' u/s' : ''; b.className = V === V ? good(Math.abs(V) < 0.5 ? 0 : -V) : '';
			let n = -1; if (hudSet.pop) for (let q = 0; q < cmp.mine.length; q++) if (now >= cmp.mine[q].t - 0.004 && now < cmp.mine[q].t + 4) n = q;
			const key = n < 0 ? '' : n + '|' + (cmp.run ? cmp.run.label : ''); if (key === popKey) return; popKey = key; popE.classList.toggle('on', n >= 0); if (n < 0) return;
			const s = cmp.mine[n], c = cmp.sp[n], p = n ? cmp.mine[n - 1].t : 0, pc = n ? cmp.sp[n - 1]?.t : 0, own = s.t - p;
			popE.innerHTML = `<b>${s.end ? 'Finish' : 'Stage ' + s.n}</b><span class="pt">${clock(s.t)}</span>${c ? `<span class="pd ${good(s.t - c.t)}">${sgn(s.t - c.t, 3)}</span>` : ''}${cmp.mine.length > 1 ? `<span>Stage ${clock(own)}${c && pc != null ? ` <i class="${good(own - c.t + pc)}">${sgn(own - c.t + pc, 3)}</i>` : ''}</span>` : ''}<span>${Math.round(s.sp)} u/s${c ? ` <i class="${good(c.sp - s.sp)}">${sgn(s.sp - c.sp, 0)}</i>` : ''}</span>${c ? `<small>vs #${cmp.pos} ${cmp.run.label.replace(/^#\d+ /, '')}</small>` : ''}`;
		};
		let t = Math.max(0, pre / fps - 0.5), play = true, rate = 1, mode = 'first', eyeH = STAND, fx = 0, fy = 0, dist = 260;
		const ckE = $('.rclock b'); let ckT = ''; const seek = $('.rseek'), pb = $('.rp'), keys = [...box.querySelectorAll('.rkeys i')], tEl = $('.rt'), dEl = $('.rd'), help = $('.rhelp');
		seek.max = len; load.remove();
		const setPlay = (x) => { if (x && t >= len) t = 0; play = x; pb.innerHTML = x ? ICON.pause : ICON.play; pb.setAttribute('aria-label', x ? 'Pause' : 'Play'); pb.title = (x ? 'Pause' : 'Play') + ' (Space)'; };
		const setMode = (x) => { mode = x; fx = 0; fy = 0.25; box.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.view === x)); help.textContent = x === 'free' ? 'Drag to look around the player. Scroll or pinch to zoom.' : matchMedia('(pointer: coarse)').matches ? '' : 'Space: play or pause. Left and right arrows: one tick back or forward (hold to keep going). Shift and an arrow: 1 second.'; };
		setMode('first');
		const jumpTo = (x) => { t = Math.max(0, Math.min(len, x)); }, step = (n) => { setPlay(false); jumpTo((Math.round(t * fps * 2) + n) / (fps * 2)); };
		box.querySelectorAll('.rstep').forEach((b) => { // hold the button to keep stepping
			let h = 0; const end = () => { clearTimeout(h); clearInterval(h); };
			on(b, 'pointerdown', (e) => { if (e.button) return; step(+b.dataset.step); h = setTimeout(() => { h = setInterval(() => step(+b.dataset.step), 60); }, 350); });
			for (const n of ['pointerup', 'pointerleave', 'pointercancel']) on(b, n, end);
			on(b, 'click', (e) => { if (!e.detail) step(+b.dataset.step); }); on(b, 'contextmenu', (e) => e.preventDefault()); off.push(end);
		});
		$('.rcog').onclick = (e) => { const p = $('.rset'); p.hidden = !p.hidden; e.currentTarget.setAttribute('aria-expanded', !p.hidden); };
		pb.onclick = () => setPlay(!play);
		seek.oninput = () => { t = +seek.value; snap = true; shots = 0; };
		box.querySelectorAll('[data-view]').forEach((b) => { b.onclick = () => setMode(b.dataset.view); });
		box.querySelectorAll('[data-rate]').forEach((b) => { b.onclick = () => { rate = +b.dataset.rate; box.querySelectorAll('[data-rate]').forEach((c) => c.setAttribute('aria-pressed', c === b)); }; });
		$('.rtrail').onclick = (e) => { trail.visible = !trail.visible; e.currentTarget.setAttribute('aria-pressed', trail.visible); };
		pathB.onclick = () => { on2 = !on2; pathB.setAttribute('aria-pressed', on2); };
		const fs = $('.rf'), full = () => document.fullscreenElement === box;
		if (!box.requestFullscreen) fs.hidden = true;
		fs.onclick = () => (full() ? document.exitFullscreen() : box.requestFullscreen()).catch(() => {});
		on(document, 'fullscreenchange', () => { fs.innerHTML = full() ? ICON.small : ICON.full; fs.title = full() ? 'Exit full screen' : 'Full screen'; fs.setAttribute('aria-label', fs.title); });
		// a clicked button lets go of the keyboard again, so Space always means play or pause
		on(box, 'click', (e) => { if (e.detail) e.target.closest('button')?.blur(); }); on(seek, 'pointerup', () => seek.blur());
		on(document, 'keydown', (e) => {
			if (!box.isConnected || e.ctrlKey || e.metaKey || e.altKey || (e.target !== seek && e.target.closest?.('input, select, textarea, [contenteditable]'))) return;
			if (e.code === 'Space') { if (e.target.closest?.('button, a, summary')) return; if (!e.repeat) setPlay(!play); } else if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') { const n = e.code === 'ArrowLeft' ? -1 : 1; if (e.shiftKey) jumpTo(t + n); else step(n); } else return;
			e.preventDefault();
		});
		// free look: one finger or the mouse turns, two fingers or the wheel zoom
		const ptr = new Map(); let pinch = 0;
		on(view, 'pointerdown', (e) => { ptr.set(e.pointerId, [e.clientX, e.clientY]); if (mode === 'free') view.setPointerCapture(e.pointerId); });
		on(view, 'pointermove', (e) => {
			const p = ptr.get(e.pointerId); if (!p || mode !== 'free') return;
			if (ptr.size === 1) { fx -= (e.clientX - p[0]) * 0.006; fy = Math.max(-1.4, Math.min(1.5, fy + (e.clientY - p[1]) * 0.006)); }
			ptr.set(e.pointerId, [e.clientX, e.clientY]);
			if (ptr.size === 2) { const [a, b] = [...ptr.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (pinch) dist = Math.max(80, Math.min(4000, dist * pinch / d)); pinch = d; }
		});
		const up = (e) => { ptr.delete(e.pointerId); pinch = 0; };
		on(view, 'pointerup', up); on(view, 'pointercancel', up);
		on(view, 'wheel', (e) => { if (mode !== 'free') return; dist = Math.max(80, Math.min(4000, dist * Math.exp(e.deltaY * 0.001))); e.preventDefault(); }, { passive: false });
		const size = () => { const w = view.clientWidth, h = view.clientHeight; if (!w || !h) return; renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.setSize(w, h, false); cam.aspect = w / h; cam.fov = 2 * Math.atan(Math.tan(Math.PI / 4) * 0.75 * Math.max(1, (4 / 3) / cam.aspect)) * 180 / Math.PI; cam.updateProjectionMatrix(); };
		const rz = new ResizeObserver(size); rz.observe(view); off.push(() => rz.disconnect()); size();
		// brightness follows what is on screen: dark rooms are shown brighter, like eyes getting used to them
		const eye = new THREE.WebGLRenderTarget(48, 27), px = new Uint8Array(48 * 27 * 4), lum = new Float32Array(48 * 27);
		let expo = 1, wantE = 1, shots = 0, snap = true;
		off.push(() => eye.dispose());
		const look = () => {
			const show = [trail.visible, fig.visible, efx.group.visible], s2 = trail2?.visible; trail.visible = fig.visible = efx.group.visible = false; if (trail2) trail2.visible = false;
			renderer.setRenderTarget(eye); draw(); renderer.readRenderTargetPixels(eye, 0, 0, 48, 27, px); renderer.setRenderTarget(null);
			[trail.visible, fig.visible, efx.group.visible] = show; if (trail2) trail2.visible = s2;
			for (let i = 0; i < lum.length; i++) lum[i] = Math.max(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]) / 255; // (the strongest colour: neon stays its own colour)
			lum.sort();
			const p = lum[Math.floor(lum.length * 0.8)];
			wantE = Math.max(1, Math.min(7, p > 0.9 ? expo * 0.7 : expo * 0.2 / Math.max(p, 0.004)));
		};
		let last = performance.now();
		const frame = (now) => {
			if (dead) return;
			if (!box.isConnected) return stop();
			requestAnimationFrame(frame);
			const dt = Math.max(0, Math.min(0.1, (now - last) / 1000)); last = now;
			if (play) { t += dt * rate; if (t >= len) { t = len; setPlay(false); } }
			const f = Math.max(0, Math.min(t * fps, N - 1)), i = Math.min(Math.floor(f), Math.max(0, N - 2)), k = f - i, a = at(i), b = at(Math.min(i + 1, N - 1));
			const jump = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) > 5500 / fps, m = jump ? 0 : k, L = (x) => a[x] + (b[x] - a[x]) * m;
			const x = L(0), y = L(1), z = L(2), yaw = a[3] + (jump ? 0 : ((b[3] - a[3] + 540) % 360 - 180) * k), pitch = L(4), fl = a[5];
			const want = fl & DUCKED ? DUCK : STAND; eyeH += (want - eyeH) * Math.min(1, (play ? dt * rate : 1) * 14);
			const ry = yaw * Math.PI / 180, rp = -pitch * Math.PI / 180;
			fig.visible = mode !== 'first'; fig.position.set(x, y, z); fig.rotation.y = ry; fig.scale.y = fl & DUCKED ? 0.75 : 1;
			if (mode === 'first') { cam.position.set(x, y + eyeH, z); cam.rotation.set(rp, ry, 0); }
			else {
				const yy = mode === 'chase' ? ry : fx, el = mode === 'chase' ? 0.32 : fy, r = mode === 'chase' ? 210 : dist;
				cam.position.set(x + Math.sin(yy) * Math.cos(el) * r, y + 50 + Math.sin(el) * r, z + Math.cos(yy) * Math.cos(el) * r); cam.lookAt(x, y + 45, z);
			}
			tEl.textContent = clock(Math.max(0, Math.min(o.time, t - pre / fps))); hud(t); beside(t - pre / fps, i);
			trail.material.uniforms.now.value = t - pre / fps;
			if (trail2) { // their next 2 seconds from the place on the map this run is at now
				const T = cmp.at.G, A = T[i], B = T[Math.min(i + 1, N - 1)], now2 = t - pre / fps; if (now2 <= 0) at2 = 0; else if (A === A) at2 = A + (B === B && Math.abs(B - A) < 0.1 ? (B - A) * k : 0);
				trail2.visible = on2; trail2.material.uniforms.now.value = now2 - at2;
			}
			if (hudSet.duck) { dEl.textContent = fl & DUCKED ? 'Crouched' : 'Standing'; dEl.classList.toggle('on', !!(fl & DUCKED)); }
			const g = fogs && hudSet.fog ? fxd.fog[fogs[i]] : 0; if (g) { map.fog.fogC.value.setRGB(g[0] / 255, g[1] / 255, g[2] / 255, THREE.SRGBColorSpace); map.fog.fogP.value.set(g[3], g[4], Math.min(1, g[5]), 0); } else map.fog.fogP.value.set(0, 1, 0, 0);
			for (const e of keys) e.classList.toggle('on', !!(fl & +e.dataset.k));
			if (document.activeElement !== seek || play) seek.value = t; { const c = clock(Math.max(0, Math.min(o.time, t - pre / fps))); if (c !== ckT) ckE.textContent = ckT = c; }
			if (shots++ % 12 === 0 || snap) { look(); if (snap) { expo = wantE; map.bright(expo); look(); snap = shots < 3; } }
			expo += (wantE - expo) * Math.min(1, dt * 2.500); map.bright(expo);
			if (o.debug && window.rdbg?.eye) { const e = window.rdbg.eye; cam.position.set(e[0], e[1], e[2]); cam.lookAt(e[3], e[4], e[5]); }
			efx.step(t, cam, renderer.domElement.height); map.cull([x, y + eyeH, z], cam.position.toArray()); draw();
		};
		requestAnimationFrame(frame); showSplits(); if (rivals.length) compare(rivals[0]);
		if (o.debug) window.rdbg = { seek: (x) => { t = x; }, setMode, setPlay, len, A_, t: () => t, cam, efx, fxd, map, cmp, trail, get trail2() { return trail2; } };
	})().catch((e) => { console.error(e); if (!dead) load.textContent = 'This replay could not load. Refresh the page to try again.'; });
	return stop;
}
// ---- the run's numbers, worked out tick by tick the way the game does it (a replay keeps every second tick) ----
const G_ = 128, RAD = Math.PI / 180, turn = (a, b) => ((b - a + 540) % 360 + 360) % 360 - 180;
const JVAL = [[280, 282, 287], [366, 370, 375], [438, 442, 450], [500, 505, 515], [555, 560, 570], [605, 610, 620], [655, 665, 675], [700, 710, 725], [740, 750, 765], [780, 790, 805], [810, 820, 840], [850, 860, 875], [880, 900, 900], [910, 920, 935], [945, 955, 965], [970, 980, 1000]];
const JRB = JVAL.map((v, n) => n ? v.map((x, k) => Math.sqrt(201.6 ** 2 + (x * x - JVAL[0][k] ** 2) * 0.963)) : [190, 197, 200.5]);
function analyse(v, N, fps, style) {
	const X = (i) => v.getFloat32(i * F, true), Y = (i) => v.getFloat32(i * F + 4, true), Z = (i) => v.getFloat32(i * F + 8, true), YAW = (i) => v.getUint16(i * F + 12, true) / 100, PIT = (i) => v.getInt16(i * F + 14, true) / 100, FL = (i) => v.getUint8(i * F + 16);
	const dt = 1 / (fps * 2), rb = style === 12, grav = rb ? 1120 : style === 8 ? 480 : 800, cap = rb ? 30.24 : 30, g = -grav / (fps * fps), T = N * 2;
	const xy = new Float32Array(T), zs = new Float32Array(T), gauge = new Float32Array(T), jumps = [], trainer = [], mouse = new Float32Array(N * 2);
	const tele = (i) => Math.hypot(X(i) - X(i - 1), Y(i) - Y(i - 1), Z(i) - Z(i - 1)) > 128;
	// mouse: the view's turning speed, 420 degrees a second = the edge of the pad
	{ let mx = 0, my = 0; const k = 1 - Math.exp(-18 / fps), c = (a) => Math.max(-1, Math.min(1, a)); for (let i = 1; i < N; i++) { let a = turn(YAW(i - 1), YAW(i)), b = PIT(i) - PIT(i - 1); if (Math.abs(a) > 60 || Math.abs(b) > 60) a = b = 0; mx += (c(-a * fps / 420) - mx) * k; my += (c(b * fps / 420) - my) * k; mouse[i * 2] = mx; mouse[i * 2 + 1] = my; } }
	const isJump = (i) => {
		if (i < 2 || i >= N) return false;
		const y2 = Y(i - 2), y1 = Y(i - 1), y = Y(i), a = FL(i - 2), b = FL(i - 1), c = FL(i), vi = (y1 - y2) * fps, vo = (y - y1) * fps, wg = b & G_, ng = c & G_;
		if (!((vo > 80 && vo - vi > 150) || (wg && !ng && y > y1)) || (wg && ng)) return false;
		const d0 = !!(a & DUCKED), d1 = !!(b & DUCKED), d2 = !!(c & DUCKED);
		if (d0 !== d1 || d1 !== d2) { const lift = 8.5 * fps, fall = 800 / fps; for (let p = 0; p <= +(d0 !== d1); p++) for (let q = 0; q <= +(d1 !== d2); q++) if (Math.abs(vo + q * (d2 ? -lift : lift) - (vi + p * (d1 ? -lift : lift) - fall)) < 40) return false; }
		return true;
	};
	const offs = offsets(), both = (f) => (f & A && f & D) || (f & W && f & S);
	const broken = (k) => k < 2 || k >= N || Math.abs(Y(k) - 2 * Y(k - 1) + Y(k - 2) - g) > 0.12;
	const jumpTick = (i) => isJump(i) ? (broken(i + 1) ? 2 : 1) : isJump(i + 1) && !(FL(i) & G_) && broken(i) ? 2 : 0;
	const wish = (yaw, f, s) => { const n = Math.hypot(f, s); if (!n) return null; const a = yaw * RAD, S_ = Math.sin(a), C = Math.cos(a); return [(-S_ * f + C * s) / n, (-C * f - S_ * s) / n]; };
	const m = [0, 0, 0, 0];
	const two = (ax, az, w1, w2) => { // two ticks of air strafing
		let x = ax, z = az;
		if (w1) { const a = cap - (x * w1[0] + z * w1[1]); if (a > 0) { x += w1[0] * a; z += w1[1] * a; } }
		m[0] = x; m[1] = z;
		if (w2) { const a = cap - (x * w2[0] + z * w2[1]); if (a > 0) { x += w2[0] * a; z += w2[1] * a; } }
		m[2] = x; m[3] = z;
	};
	const keys = (f) => [(f & W ? 1 : 0) - (f & S ? 1 : 0), (f & D ? 1 : 0) - (f & A ? 1 : 0)];
	let jv = null, jlast = -100, J, tr;
	const newJ = () => { J = { n: 0, st: 0, raw: 0, og: 0, sy: 0, tn: 0, tp: 0, ly: null, diff: false }; }, newT = () => { tr = { og: 0, last: null, sum: 0, n: 0 }; };
	newJ(); newT();
	const gain = (vx, vz, w) => { J.st++; if (!w) return; const c = vx * w[0] + vz * w[1]; if (c < cap) { const k = (cap - Math.abs(c)) / cap; J.raw += k; if (k > 0) J.sy++; } };
	for (let i = 1; i < N; i++) {
		const sx = (X(i) - X(i - 1)) * fps, sz = (Z(i) - Z(i - 1)) * fps, f1 = FL(i - 1), f = FL(i), wasG = !!(f1 & G_), nowG = !!(f & G_), a = i * 2 - 2, cut = tele(i) || (i > 1 && tele(i - 1));
		let vy = (Y(i) - Y(i - 1)) * fps;
		if (!wasG && !nowG && (f1 ^ f) & DUCKED) { const u = vy + (f & DUCKED ? -8.5 : 8.5) * fps, p = a ? zs[a - 1] : 0; if (Math.abs(u - p) < Math.abs(vy - p)) vy = u; } // (crouching in the air moves your feet)
		if (cut || i < 2) { if (cut) { newJ(); newT(); jv = null; offs.reset(); } xy[a] = xy[a + 1] = tele(i) ? 0 : Math.hypot(sx, sz); zs[a] = zs[a + 1] = tele(i) ? 0 : vy; gauge[a] = gauge[a + 1] = -1; continue; }
		const k1 = keys(f1), k2 = keys(f), ya = YAW(i - 1), yb = YAW(i), dy = turn(ya, yb), w2 = wish(yb, ...k2), walk = wasG && nowG, same = k1[0] === k2[0] && k1[1] === k2[1];
		const da = turn(YAW(i - 2), ya), db = i + 1 < N ? turn(yb, YAW(i + 1)) : dy, ym = ya + dy / 2 + (Math.max(Math.abs(da), Math.abs(db), Math.abs(dy)) < 40 ? (da - db) / 16 : 0); // the aim in between, on a curve through the frames around it
		let v0 = null, v1, ve, y1 = ym, kk = k2, err = 9;
		if (jv && !walk) {
			// the aim on the tick in between that ends exactly where the player really was
			let best = 1e9, bq = 0, b = null;
			const go = (q, k) => { two(jv[0], jv[1], wish(ym + q, ...k), w2); const e = Math.hypot((m[0] + m[2]) / 2 - sx, (m[1] + m[3]) / 2 - sz) + Math.abs(q) * 0.01; if (e < best) { best = e; bq = q; b = [m[0], m[1], m[2], m[3], k]; } };
			const RR = Math.max(3, Math.abs(dy)); let st = RR / 10;
			for (const k of same ? [k2] : [k2, k1, [0, 0]]) for (let q = -10; q <= 10; q++) go(q / 10 * RR, k);
			for (let r = 0; r < 5; r++) { const q0 = bq, k0 = b[4]; for (let q = -4; q <= 4; q++) go(q0 + q / 4 * st, k0); st /= 3; }
			const ex = sx - (b[0] + b[2]) / 2, ez = sz - (b[1] + b[3]) / 2;
			if (Math.hypot(ex, ez) <= 4) { v0 = jv; v1 = [b[0], b[1]]; ve = [b[2] + ex, b[3] + ez]; y1 += bq; kk = b[4]; err = Math.hypot(ex, ez); }
		}
		if (!v0) {
			let be = 1e9;
			for (const k of same ? [k2] : [k2, k1]) {
				const w1 = wish(y1, ...k); let q = jv ? [...jv] : [(X(i - 1) - X(i - 2)) * fps, (Z(i - 1) - Z(i - 2)) * fps];
				for (let r = 0; r < 4; r++) { two(q[0], q[1], w1, w2); q = [q[0] + sx - (m[0] + m[2]) / 2, q[1] + sz - (m[1] + m[3]) / 2]; }
				two(q[0], q[1], w1, w2); const e = jv ? Math.hypot(q[0] - jv[0], q[1] - jv[1]) : 0;
				if (e < be) { be = e; v0 = q; v1 = [m[0], m[1]]; ve = [m[2], m[3]]; kk = k; }
			}
		}
		jv = walk ? null : ve;
		const jt = i - jlast >= 3 ? jumpTick(i) : 0; if (jt) jlast = i;
		const avg = Math.hypot(sx, sz), prevZ = zs[a - 1];
		for (let h = 1; h < 3; h++) {
			const q = a + h - 1, vv = h === 1 ? v0 : v1, jn = jt === h, gnd = jn || (wasG && (h === 1 || nowG)), yaw = h === 1 ? y1 : yb, w = h === 1 ? wish(y1, ...kk) : w2, sp = Math.hypot(vv[0], vv[1]);
			xy[q] = walk ? avg : sp; zs[q] = walk ? vy : h === 1 && !jt && !wasG && Math.abs(vy - prevZ) < 60 ? (vy + prevZ) / 2 : vy;
			offs.tick(q, h === 1 ? kk : k2, yaw, gnd && !jn, both(h === 1 && kk !== k2 ? f1 : f), err);
			// JHUD
			const all = Math.hypot(sp, jn ? 0 : vy), wa = all > 30 ? Math.asin(30 / all) / RAD : NaN, yd = Math.abs(J.ly == null ? 0 : turn(J.ly, yaw));
			if (gnd) {
				if (J.og > 10) { J.n = J.st = J.raw = J.sy = J.tn = J.tp = 0; }
				J.og++;
				if (jn) { if (J.tn > J.tp) J.diff = true; else if (J.tn < J.tp) J.diff = false; gain(vv[0], vv[1], w); J.og = 0; }
			} else { J.tn += yd; if (wa === wa) J.tp += wa; gain(vv[0], vv[1], w); J.og = 0; }
			J.ly = yaw;
			if (jn && !(J.n > 0 && J.st <= 0)) {
				J.n++; jumps.push({ q, n: J.n, spj: offs.count(), v: sp, gain: J.raw / J.st * 100, sync: J.sy / J.st * 100, pct: J.tn / J.tp * 100, fast: J.diff });
				J.raw = J.st = J.sy = J.tn = J.tp = 0;
			}
			// strafe trainer: how fast the view turns, in % of the perfect turn
			const d = tr.last == null ? 0 : turn(tr.last, yaw); let og = false;
			if (tr.og < 5 && gnd) tr.og++; else if (!gnd) tr.og = 0; else og = true;
			const cur = Math.abs(d) / (og ? 1.18446555905 : Math.atan(30 / Math.max(sp, 1)) / RAD) * 100, still = gnd && sp < 10;
			tr.last = yaw; gauge[q] = still ? -1 : cur;
			if (tr.n < 8) { tr.sum += cur; tr.n++; } else { if (!still) trainer.push([q, Math.round(tr.sum / tr.n)]); tr.sum = tr.n = 0; }
		}
	}
	xy[T - 2] = xy[T - 1] = xy[T - 3] || 0;
	return { xy, zs, gauge, jumps, trainer, mouse, rb, offs: offs.out };
}
// strafe offsets, by the game's own rules (bhop-get-stats): the tick your keys switched minus the tick your turn switched. -1 is perfect
function offsets() {
	const out = []; let cmd = 0, og = 0, kt = 0, tt = 0, dir = 0, ly = null, lf = 0, ls = 0, ov = false, np = false, st = false, sp = false, bad = [], prev = null, rep = 0, sc = 0;
	const reset = () => { cmd = sc = 0; ov = np = st = sp = false; bad = []; };
	return {
		out, count() { const n = sc; sc = 0; return n; }, reset() { reset(); ly = null; og = 0; },
		tick(q, k, yaw, ground, over, err) {
			const d = ly == null ? 0 : -turn(ly, yaw), [f, s] = k; ly = yaw;
			if (ground) { if (++og === 10) reset(); } else {
				og = 0; if (err > 0.5) bad.push(cmd);
				if (cmd >= 1 && (s * ls < 0 || f * lf < 0)) { kt = cmd; sp = true; sc++; }
				if (Math.abs(d) > 0.015) { const n = d > 0 ? 1 : 2; if (dir && dir !== n && cmd > 1) { tt = cmd; st = true; } dir = n; }
				if (over) ov = true; else if (!f && !s) np = true;
				if (cmd - tt >= 20) st = false;
				if (cmd - kt >= 20) sp = false;
				if (st && sp) { const o = kt - tt, a = Math.min(kt, tt) - 1; rep = o === prev ? rep + 1 : 0; prev = o; out.push({ q, o, rep, ov, np, sure: !bad.some((c) => c >= a) }); ov = np = st = sp = false; bad = []; }
				cmd++;
			}
			if (f || s) { lf = f; ls = s; }
		},
	};
}
const lastBefore = (l, q, get) => { let a = 0, b = l.length; while (a < b) { const c = (a + b) >> 1; if (get(l[c]) <= q) a = c + 1; else b = c; } return a ? l[a - 1] : null; };

const HUD = [['time', 'Timer', 1], ['xy', 'XY speed', 1], ['z', 'Z speed', 0], ['duck', 'Crouched', 0], ['keys', 'Show keys', 1], ['mouse', 'Show mouse', 0], ['jhud', 'JHUD', 0], ['offs', 'Offsets', 0], ['spj', 'SPJ', 0], ['train', 'Strafe trainer', 0], ['diff', 'Time and speed difference', 1], ['pop', 'Stage popups', 1]], JOPT = [['jsync', 'Sync', 1], ['jss', 'Strafe speed', 0], ['jarr', 'Too fast / too slow', 0]], OOPT = [['offx', 'Overlap / No press', 1]], EFF = [['fx', 'Fire, motes, rain and snow', 1], ['fog', 'Fog', 1]];
const hudSet = { gauge: 0 }; for (const [k, , d] of [...HUD, ...JOPT, ...OOPT, ...EFF]) hudSet[k] = d;
try { const s = JSON.parse(localStorage.getItem('strafe-replay') || '{}'); for (const k in hudSet) if (k in s) hudSet[k] = +!!s[k]; } catch { /* no saved settings */ }
const hudHtml = () => {
	const b = (l) => l.map(([k, t]) => `<button type="button" data-set="${k}" aria-pressed="${!!hudSet[k]}">${t}</button>`).join('');
	return `<div class="rset" hidden><div role="group" aria-label="HUD"><b>HUD</b>${b(HUD)}</div><div role="group" aria-label="JHUD options" data-for="jhud"><b>JHUD</b>${b(JOPT)}</div><div role="group" aria-label="Offset options" data-for="offs"><b>Offsets</b>${b(OOPT)}</div><div role="group" aria-label="Strafe trainer look" data-for="train"><b>Trainer</b><button type="button" data-look="0">Lines</button><button type="button" data-look="1">Gauge</button></div><div role="group" aria-label="Map effects"><b>Effects</b>${b(EFF)}</div><div class="rcmp" hidden><b>Compare</b><label>Compare with <select class="rvs"></select></label></div></div>`;
};
const lineSvg = `<svg class="rlines" viewBox="0 0 302 172" aria-hidden="true"><text x="151" y="32" text-anchor="middle"></text>${[64, 148].map((y) => [-1, 1].map((s) => [0, 1, 2, 3, 4, 5].map((i) => `<rect x="${140 + s * (22 + i * 23.4)}" y="${y - 1.5}" width="22" height="3"/>`).join('')).join('') + `<rect x="149.500" y="${y - 14}" width="3" height="24"/>`).join('')}<rect class="tk" x="149.500" y="96" width="3" height="24"/></svg>`;
const gaugeSvg = `<svg class="rgauge" viewBox="0 0 200 100" aria-hidden="true"><defs><linearGradient id="rgg"><stop stop-color="#141eff"/><stop offset=".5" stop-color="#fff"/><stop offset="1" stop-color="#ff1919"/></linearGradient></defs><path d="M0 100a100 100 0 0 1 200 0z" fill="url(#rgg)"/><path d="M100 0v100" stroke="#00d23c" stroke-width="3"/><g class="nd"><path d="M93 100L99.500 5h1L107 100z"/><circle cx="100" cy="100" r="10"/></g></svg>`;
const overlay = `<div class="rpop" role="status"></div>${lineSvg}${gaugeSvg}<div class="roff"><span class="ro"></span><span class="rj"></span></div><div class="rjh"></div><div class="rhud"><span class="rdf"><span></span><span></span></span><b class="rt">0.000</b><span class="rsp"><span class="rs">0 u/s</span><span class="rz"></span></span><span class="rd"></span></div><div class="rin"><div class="rmouse" aria-hidden="true">${'<i></i>'.repeat(13)}<u></u></div><div class="rkeys" aria-hidden="true"><i data-k="1">W</i><i data-k="2">A</i><i data-k="4">S</i><i data-k="8">D</i><i data-k="16">Jump</i><i data-k="32">Duck</i></div></div>`;

const OCOL = (o) => o === -1 ? '#fff' : o === -2 ? '#0ff' : o === 0 ? '#0f0' : o === -3 ? '#ffa500' : '#ff3b3b', osg = (o) => o < 0 ? '−' + -o : o > 0 ? '+' + o : '0';
// the whole run's offsets and strafes per jump, for the strip under the controls
function runSum(A_, [q0, q1]) {
	const l = A_.offs.filter((x) => x.sure && x.q >= q0 && x.q <= q1), js = A_.jumps.filter((x) => x.n > 1 && x.q >= q0 && x.q <= q1), B = [['−4 or less', -9, -4, '#ff3b3b'], ['−3', -3, -3, OCOL(-3)], ['−2', -2, -2, OCOL(-2)], ['−1', -1, -1, OCOL(-1)], ['0', 0, 0, OCOL(0)], ['+1 or more', 1, 99, '#ff3b3b']].map(([t, a, b, c], i) => [t, l.filter((x) => (i ? x.o >= a : true) && x.o <= b).length, c]);
	const mean = (a, f) => a.length ? a.reduce((s, x) => s + f(x), 0) / a.length : null, av = mean(l, (x) => x.o), sp = mean(js, (x) => x.spj);
	return { offs: l.length ? `<b>Offsets</b><span class="obar">${B.map(([t, n, c]) => n ? `<i style="flex:${n};--c:${c}" title="${t}: ${n} strafes"></i>` : '').join('')}</span><span class="okey">${B.map(([t, n, c]) => `<span><i style="--c:${c}"></i>${t} <b>${Math.round(n / l.length * 100)}%</b></span>`).join('')}<span>average <b>${av < 0 ? '−' : av > 0 ? '+' : ''}${Math.abs(av).toFixed(1)}</b></span></span><small>−1 is perfect. Worked out from the recording, so a single offset can be 1 off.</small>` : '<b>Offsets</b><span>No clear strafes in this run.</span>', spj: sp == null ? '<b>SPJ</b><span>No bhops in this run.</span>' : `<b>SPJ</b><span>average <b>${sp.toFixed(1)}</b> over ${js.length} jumps</span>` };
}

function makeHud(box, A_, fps, span, onChange) {
	const $ = (s) => box.querySelector(s), el = { time: $('.rt'), xy: $('.rs'), z: $('.rz'), duck: $('.rd'), keys: $('.rkeys'), mouse: $('.rmouse'), jhud: $('.rjh'), offs: $('.ro'), spj: $('.rj'), diff: $('.rdf'), pop: $('.rpop') }, lines = $('.rlines'), num = lines.querySelector('text'), tk = $('.tk'), gau = $('.rgauge'), nd = $('.nd'), dots = [...el.mouse.children].reverse();
	let sum = null; const bh = A_.jumps.filter((x) => x.n > 1 && x.q >= span[0] && x.q <= span[1]); { let t = 0; bh.forEach((x, i) => { t += x.spj; x.avg = t / (i + 1); }); }
	const apply = () => {
		for (const k in el) el[k].hidden = !hudSet[k];
		lines.style.display = hudSet.train && !hudSet.gauge ? '' : 'none'; gau.style.display = hudSet.train && hudSet.gauge ? '' : 'none';
		{ const S = $('.rsum'), on = ['offs', 'spj'].filter((k) => hudSet[k]); S.hidden = !on.length; if (on.length) { sum = sum || runSum(A_, span); S.innerHTML = on.map((k) => `<div>${sum[k]}</div>`).join(''); } }
		box.querySelectorAll('[data-set]').forEach((b) => b.setAttribute('aria-pressed', !!hudSet[b.dataset.set]));
		box.querySelectorAll('[data-look]').forEach((b) => b.setAttribute('aria-pressed', +b.dataset.look === hudSet.gauge));
		box.querySelectorAll('[data-for]').forEach((b) => { b.hidden = !hudSet[b.dataset.for]; });
		try { localStorage.setItem('strafe-replay', JSON.stringify(hudSet)); } catch { /* private window */ }
		onChange();
	};
	box.querySelectorAll('[data-set]').forEach((b) => { b.onclick = () => { hudSet[b.dataset.set] = +!hudSet[b.dataset.set]; apply(); }; });
	box.querySelectorAll('[data-look]').forEach((b) => { b.onclick = () => { hudSet.gauge = +b.dataset.look; apply(); }; });
	apply();
	const J = { q: -1, key: '' };
	return (t) => { // everything comes from the time alone, so stepping and jumping around show the same numbers
		const q = Math.max(0, Math.min(A_.xy.length - 1, Math.floor(t * fps * 2 + 0.01)));
		if (hudSet.xy) el.xy.textContent = Math.round(A_.xy[q]) + ' u/s';
		if (hudSet.z) { const z = Math.round(A_.zs[q]); el.z.textContent = 'Z ' + (z > 0 ? '+' : z < 0 ? '−' : '') + Math.abs(z); }
		if (hudSet.mouse) { const f = Math.min(t * fps, A_.mouse.length / 2 - 1), R = (g) => { g = Math.max(0, g); const i = Math.floor(g), k = g - i, n = Math.min(i + 1, A_.mouse.length / 2 - 1); return [A_.mouse[i * 2] + (A_.mouse[n * 2] - A_.mouse[i * 2]) * k, A_.mouse[i * 2 + 1] + (A_.mouse[n * 2 + 1] - A_.mouse[i * 2 + 1]) * k]; }; dots.forEach((d, i) => { const p = R(f - i * fps / 30); d.style.left = 50 + p[0] * 45 + '%'; d.style.top = 50 + p[1] * 45 + '%'; }); }
		if (hudSet.jhud) {
			const j = lastBefore(A_.jumps, q, (x) => x.q), age = j ? (q - j.q) / (fps * 2) : 9, key = j ? j.q + '|' + hudSet.jsync + hudSet.jss + hudSet.jarr : '';
			if (key !== J.key) {
				J.key = key;
				if (j) {
					const by = j.n <= 6 || j.n === 16, V = by ? (A_.rb ? JRB : JVAL)[j.n - 1] : [60, 70, 80], x = by ? j.v : j.gain;
					el.jhud.style.color = x < V[0] ? '#ff3b3b' : x < V[1] ? '#ffa500' : x < V[2] ? '#00ff00' : '#00ffff';
					const l2 = j.n > 1 && j.gain === j.gain ? (hudSet.jarr && j.fast ? '▼ ' : '') + j.gain.toFixed(2) + (hudSet.jsync ? ' ' + j.sync.toFixed(2) : '') + '%' + (hudSet.jarr && !j.fast ? ' ▲' : '') : '';
					el.jhud.textContent = `${j.n}: ${Math.floor(j.v)}${hudSet.jss && j.pct === j.pct && j.n > 1 ? ` (${j.pct.toFixed(0)}%)` : ''}\n${l2}`;
				}
			}
			el.jhud.style.opacity = Math.max(0, Math.min(1, (1.2 - age) / 0.2));
		}
		if (hudSet.offs) {
			const x = lastBefore(A_.offs, q, (x) => x.q), age = x ? (q - x.q) / (fps * 2) : 9;
			if (age < 0.7) { const ex = hudSet.offx ? (x.ov ? ' Overlap' : '') + (x.np ? ' No press' : '') : ''; el.offs.textContent = `${x.sure ? '' : '~'}${osg(x.o)} (${x.rep})${ex}`; el.offs.style.color = ex ? '#ff3b3b' : OCOL(x.o); }
			el.offs.style.opacity = Math.max(0, Math.min(1, (0.7 - age) / 0.2));
		}
		if (hudSet.spj) { const x = lastBefore(bh, q, (x) => x.q); el.spj.textContent = x ? `SPJ ${x.spj}  avg ${x.avg.toFixed(1)}` : 'SPJ –'; }
		if (hudSet.train && !hudSet.gauge) {
			let s = 0, c = 0; for (let i = 0; i < 4 && q - i >= 0 && A_.gauge[q - i] >= 0; i++) { s += A_.gauge[q - i]; c++; }
			const a = c ? [q, Math.round(s / c)] : null, age = a ? 0 : 9;
			lines.style.opacity = age < 0.4 ? 1 : 0;
			if (age < 0.4) { const off = Math.abs(a[1] - 100); lines.style.fill = off <= 15 ? '#40ffeb' : off <= 30 ? '#28f028' : off <= 40 ? '#ff3c3c' : '#969696'; num.textContent = a[1]; tk.setAttribute('transform', `translate(${Math.max(-148, Math.min(148, (a[1] - 100) * 2.1))} 0)`); }
		} else if (hudSet.train) {
			let e = 0, w = 0, k = 0.35; for (let i = 0; i < 14 && q - i >= 0; i++) { const g = A_.gauge[q - i]; if (g < 0) break; e += Math.min(g, 400) * k; w += k; k *= 0.65; }
			nd.setAttribute('transform', `rotate(${w ? Math.max(-1, Math.min(1, (e / w - 100) / 100)) * 90 : -90} 100 100)`);
		}
	};
}

// ---- this run beside another one (first place, or second when this is the record) ----
const inZone = (z, x, y, zz) => { // zones are in studs, 16 units each. In one while your middle is over it, as in the game
	x /= 16; y /= 16; zz /= 16; const a = z.min, b = z.max;
	if (x < a[0] || x > b[0] || zz < a[2] || zz > b[2] || y > b[1] || y + 4.5 < a[1]) return false;
	if (!z.poly) return true;
	let c = false; for (let i = 0, j = z.poly.length - 1; i < z.poly.length; j = i++) { const [xi, yi] = z.poly[i], [xj, yj] = z.poly[j]; if ((yi > zz) !== (yj > zz) && x < (xj - xi) * (zz - yi) / (yj - yi) + xi) c = !c; }
	return c;
};
class Run {
	constructor(buf, o) { this.v = new DataView(buf); this.N = Math.floor(buf.byteLength / F); this.fps = o.fps || 50; this.pre = o.pre || 0; this.time = o.time; this.name = o.name; }
	x(i) { return this.v.getFloat32(i * F, true); } y(i) { return this.v.getFloat32(i * F + 4, true); } z(i) { return this.v.getFloat32(i * F + 8, true); }
	sp(i) { let m = 0; for (let k = Math.max(1, i - 2); k <= Math.min(i, this.N - 1); k++) { const s = Math.hypot(this.x(k) - this.x(k - 1), this.z(k) - this.z(k - 1)) * this.fps; if (s < 6000) m = Math.max(m, s); } return m; }
	at(i) { return (i - this.pre) / this.fps; }
	// where each stage ends: [{n, t: run time, f: frame, sp: speed arriving}], the finish last
	splits(zones) {
		if (this._s) return this._s;
		const st = (zones || []).filter((z) => z.type === 'stage').sort((a, b) => a.n - b.n), out = [], last = Math.min(this.N - 1, Math.round(this.pre + this.time * this.fps)); let n = 1;
		if (st.length) for (let i = this.pre; i <= last; i++) { const p = [this.x(i), this.y(i), this.z(i)]; for (const z of st) if (z.n > n && inZone(z, ...p)) { out.push({ n: z.n - 1, t: this.at(i), f: i, sp: this.sp(i - 1) }); n = z.n; break; } }
		out.push({ n: st.length ? n : 0, t: this.time, f: last, sp: this.sp(last - 1), end: true });
		return this._s = out;
	}
	// where b was when it was at this run's place, for the whole run at once: b's frame for every frame of this one, never going
	// back. (Following b step by step lost it for good after one fall or another route: 38% of all frames had no comparison)
	align(b) {
		const a0 = this.pre, a1 = Math.min(this.N - 1, Math.round(a0 + this.time * this.fps)), b0 = b.pre, b1 = Math.min(b.N - 1, Math.round(b0 + b.time * b.fps)), ta = (a1 - a0) / this.fps, tb = (b1 - b0) / b.fps;
		const hz = Math.min(12, Math.sqrt(6e6 / Math.max(1, ta * tb))), n = Math.max(2, Math.ceil(ta * hz)), m = Math.max(2, Math.ceil(tb * hz)), P = new Float32Array(m * 3), C = new Float32Array(m), hit = new Uint8Array(n * m), FAR = 1500, SKIP = 4;
		for (let k = 0; k < m; k++) { const f = Math.round(b0 + (b1 - b0) * k / (m - 1)); P[k * 3] = b.x(f); P[k * 3 + 1] = b.y(f); P[k * 3 + 2] = b.z(f); }
		for (let g = 0; g < n; g++) { // cheapest so far to be at b's sample k: how far apart they are, plus a little for every sample left out
			const f = Math.round(a0 + (a1 - a0) * g / (n - 1)), x = this.x(f), y = this.y(f), z = this.z(f); let best = g ? Infinity : 0;
			for (let k = 0; k < m; k++) {
				best += SKIP; if (g && C[k] <= best) { best = C[k]; hit[g * m + k] = 1; }
				const u = x - P[k * 3], v = y - P[k * 3 + 1], w = z - P[k * 3 + 2]; C[k] = best + Math.min(FAR, Math.sqrt(u * u + v * v + w * w));
			}
		}
		const at = new Float32Array(n); let k = m - 1; // (both end at the finish)
		for (let g = n - 1; g >= 0; g--) { at[g] = b0 + (b1 - b0) * k / (m - 1); if (g) while (k > 0 && !hit[g * m + k]) k--; }
		const J = new Float32Array(this.N); for (let i = a0; i <= a1; i++) { const q = (i - a0) / Math.max(1, a1 - a0) * (n - 1), e = Math.floor(q); J[i] = at[e] + (at[Math.min(n - 1, e + 1)] - at[e]) * (q - e); }
		return { J, win: Math.ceil((b1 - b0) / (m - 1) * 1.5) + 1, b1 };
	}
	// at every frame: how far behind b (seconds) and how much faster (u/s) at the same place on the map; G: the same time, also while
	// they are too far apart to call it the same place (for b's path)
	against(b) {
		const T = new Float32Array(this.N).fill(NaN), V = new Float32Array(this.N).fill(NaN), G = new Float32Array(this.N), end = Math.min(this.N, Math.round(this.pre + this.time * this.fps) + 1), { J, win, b1 } = this.align(b); let j = b.pre;
		const d2 = (i, m) => (this.x(i) - b.x(m)) ** 2 + (this.y(i) - b.y(m)) ** 2 + (this.z(i) - b.z(m)) ** 2;
		for (let i = this.pre; i < end; i++) {
			const c = Math.round(J[i]); let d = 1e18, m = c; for (let q = Math.max(b.pre, j - 2, c - win); q <= Math.min(b1, Math.max(c + win, j)); q++) { const e = d2(i, q); if (e < d) { d = e; m = q; } }
			if (d > 1440000) { G[i] = this.at(i) - b.at(Math.max(j, c)); continue; }
			j = m; let f = m;
			for (const s of [-1, 1]) { const n = m + s; if (n < b.pre || n >= b.N) continue; const ax = b.x(n) - b.x(m), ay = b.y(n) - b.y(m), az = b.z(n) - b.z(m), L = ax * ax + ay * ay + az * az; if (L < 1 || L > 16384) continue; const u = ((this.x(i) - b.x(m)) * ax + (this.y(i) - b.y(m)) * ay + (this.z(i) - b.z(m)) * az) / L; if (u > 0) { f = m + s * Math.min(u, 0.5); break; } }
			G[i] = T[i] = this.at(i) - b.at(f); const s1 = i > 0 ? Math.hypot(this.x(i) - this.x(i - 1), this.z(i) - this.z(i - 1)) * this.fps : 0, s2 = m > 0 ? Math.hypot(b.x(m) - b.x(m - 1), b.z(m) - b.z(m - 1)) * b.fps : 0; if (s1 < 6000 && s2 < 6000) V[i] = s1 - s2;
		}
		return { T, V, G };
	}
}
const sgn = (x, d) => { const r = Math.abs(x).toFixed(d); return (+r === 0 ? '±' : x < 0 ? '−' : '+') + r; }, good = (x) => x < 0 ? 'gd' : x > 0 ? 'bd' : '';
// ---- the map's effects. Every particle's place comes from the time alone, so they pause, slow down and step with the run ----
function makeFx(fx, scene, fog) {
	const T_ = { value: 0 }, H = { value: 700 }, eyeP = { value: new THREE.Vector3() }, group = new THREE.Group(), junk = [], L = [[], []]; // [glowing, plain]
	const rnd = (() => { let s = 7; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
	// place, box size, speed, colour+alpha, start size / end size / life / how far you see it, kind + seed + wander
	const add = (k, n, p, box, vel, col, a, s0, s1, life, far, kind, wander) => { for (let i = 0; i < n; i++) L[k].push([...p, ...box, ...vel, col[0] / 255, col[1] / 255, col[2] / 255, a, s0, s1, life * (0.8 + rnd() * 0.4), far, kind, rnd() * 1000, wander]); };
	for (const [x, y, z, h] of fx.fire || []) {
		add(0, 34, [x, y + h * 0.08, z], [h * 0.55, h * 0.1, h * 0.55], [0, h * 1.5, 0], [255, 255, 255], 0.36, h * 0.34, h * 0.14, 0.7, 0, 1, h * 0.1);
		add(1, 4, [x, y + h * 0.7, z], [h * 0.2, 1, h * 0.2], [0, h * 0.7, 0], [90, 90, 90], 0.12, h * 0.3, h * 0.9, 1.800, 0, 2, h * 0.15);
	}
	for (const [x, y, z, vx, vy, vz, life, rate, s0, s1, sp, side, r, g, b, a, glow] of fx.puff || []) add(glow ? 0 : 1, Math.max(1, Math.min(60, Math.round(rate * life))), [x, y, z], [sp * 2, 0, sp * 2], [vx, vy, vz], [r, g, b], a * (glow ? 1 : 0.35), s0 * (glow ? 2 : 1.500), s1 * (glow ? 2 : 1.500), life, 0, 2, side * life);
	const want = (d) => d[0] === 2 ? Math.min(70, Math.max(6, d[4] * d[5] * d[6] / 1e6 * 3)) : d[0] === 1 ? Math.min(90, d[10] * d[11] * 0.2) : Math.min(1500, d[10] * d[11]), sum = (fx.dust || []).reduce((s, d) => s + want(d), 0), less = Math.min(1, 26000 / Math.max(1, sum));
	for (const d of fx.dust || []) {
		const [k, x, y, z, w, h, e, r, g, b, , life, s0, s1, sp, a, far] = d, n = Math.max(1, Math.round(want(d) * less));
		if (k === 0) add(0, n, [x, y, z], [w, h, e], [0, 0, 0], [r, g, b], w > 60000 ? 0.9 : Math.min(1, a) * 0.6, (s0 + s1) * 0.055, (s0 + s1) * 0.055, life, w > 60000 ? -1 : far, 0, sp * life);
		else if (k === 3) add(0, n, [x, y, z], [w, h, e], [0, sp, 0], [r, g, b], 1, 2, 2, life, 0, 0, sp * 0.5);
		else add(1, n, [x, y, z], [w, h, e], [0, 0, 0], [r, g, b], Math.min(1, a) * (k === 1 ? 0.35 : 0.16), s0 * 1.4, s1 * 1.4, life, 0, 2, sp * life);
	}
	for (const [x, y, z, s, r, g, b, a] of fx.glow || []) add(0, 1, [x, y, z], [0, 0, 0], [0, 0, 0], [r, g, b], Math.min(1, a) * 0.45, s, s, 1, 0, 3, 0);
	const quad = new THREE.PlaneGeometry(1, 1), NAMES = [['a', 3], ['bx', 3], ['v', 3], ['co', 4], ['s', 4], ['kd', 3]];
	junk.push(quad);
	L.forEach((l, g) => {
		if (!l.length) return;
		const G = new THREE.InstancedBufferGeometry(); G.index = quad.index; G.setAttribute('position', quad.attributes.position); G.instanceCount = l.length;
		let o = 0; for (const [n, w] of NAMES) { const A_ = new Float32Array(l.length * w); l.forEach((p, i) => { for (let c = 0; c < w; c++) A_[i * w + c] = p[o + c]; }); G.setAttribute(n, new THREE.InstancedBufferAttribute(A_, w)); o += w; }
		const M = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: g ? THREE.NormalBlending : THREE.AdditiveBlending, uniforms: { T: T_, H, ...fog },
			vertexShader: `attribute vec3 a, bx, v, kd; attribute vec4 co, s; uniform float T, H; uniform vec4 fogP; varying vec2 u; varying vec4 c; varying float kk;
vec3 rn(float q){ return fract(sin(vec3(q, q + 17.31, q + 41.77)) * vec3(43758.547, 22578.146, 19642.349)); }
void main(){ float k = kd.x, t = T / s.z + kd.y, n = floor(t), f = k > 2.5 ? 0.5 : fract(t); vec3 r = rn(kd.y * 7.13 + mod(n, 512.0) * 1.37), w = rn(kd.y * 3.71 + mod(n, 512.0) * 2.11 + 5.0) - 0.5;
vec3 b = (r - 0.5) * bx; if (k > 0.5 && k < 1.5) b.xz *= 1.0 - 0.75 * f; vec3 p = a + b + v * f * s.z + w * 2.0 * kd.z * f; vec4 m = modelViewMatrix * vec4(p, 1.0); float d = max(1.0, -m.z), px = 2.0 * d / (H * projectionMatrix[1][1]), z = mix(s.x, s.y, f), al = co.a;
if (k < 0.5) { al *= sin(3.1416 * f); if (s.w > 0.0) al *= clamp((s.w * 1.15 - d) / (s.w * 0.3), 0.0, 1.0); if (z < px * 2.5) { z = px * 2.5; } } else if (k < 1.5) al *= min(1.0, f * 8.0) * (1.0 - f * f); else if (k < 2.5) al *= min(1.0, f * 5.0) * (1.0 - f) * clamp((d - 20.0) / 120.0, 0.0, 1.0); else al *= clamp((d - 16.0) / 60.0, 0.0, 1.0);
if (s.w >= 0.0) al *= 1.0 - fogP.z * clamp((d - fogP.x) / max(1.0, fogP.y - fogP.x), 0.0, 1.0);
vec3 q = co.rgb; if (k > 0.5 && k < 1.5) q = mix(vec3(1.0, 0.72, 0.28), vec3(1.0, 0.24, 0.03), smoothstep(0.05, 0.7, f));
u = position.xy * 2.0; c = vec4(q, al); kk = k; { float q2 = min(1.0, 50000.0 / length(m.xyz)); m.xyz *= q2; z *= q2; } m.xy += position.xy * z; gl_Position = al < 0.004 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * m; }`,
			fragmentShader: 'varying vec2 u; varying vec4 c; varying float kk; void main(){ float r = 1.0 - length(u); if (r <= 0.0) discard; gl_FragColor = vec4(c.rgb, c.a * (kk < 0.5 ? smoothstep(0.0, 0.6, r) : r * r * (3.0 - 2.0 * r))); }' });
		const mesh = new THREE.Mesh(G, M); mesh.frustumCulled = false; mesh.renderOrder = 2; group.add(mesh); junk.push(G, M);
	});
	// rain and snow: a cloud of drops that follows the camera, shown only inside the map's own boxes
	const skies = [];
	for (const [type, x0, y0, z0, x1, y1, z1, r, g, b] of fx.rain || []) {
		const snow = type !== 0, n = snow ? 1600 : 1400, S_ = snow ? 1100 : 1300, G = new THREE.BufferGeometry(), P = new Float32Array(n * (snow ? 1 : 2) * 3), E_ = new Float32Array(n * (snow ? 1 : 2));
		for (let i = 0; i < n; i++) { const p = [rnd(), rnd(), rnd()]; if (snow) P.set(p, i * 3); else { P.set(p, i * 6); P.set(p, i * 6 + 3); E_[i * 2 + 1] = 1; } }
		G.setAttribute('position', new THREE.BufferAttribute(P, 3)); G.setAttribute('e', new THREE.BufferAttribute(E_, 1));
		const M = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { T: T_, H, eyeP, lo: { value: new THREE.Vector3(x0, y0, z0) }, hi: { value: new THREE.Vector3(x1, y1, z1) }, c: { value: snow ? new THREE.Vector3(1, 1, 1) : new THREE.Vector3(0.62 + r / 800, 0.66 + g / 800, 0.72 + b / 800) } },
			vertexShader: `attribute float e; uniform float T, H; uniform vec3 eyeP, lo, hi; varying float al; void main(){ float S = ${S_}.0; vec3 v = ${snow ? 'vec3(sin(position.x * 40.0) * 18.0, -70.0 - position.y * 50.0, cos(position.z * 40.0) * 18.0)' : 'vec3(20.0, -900.0, 10.0)'}; vec3 p = position * S + v * mod(T, 4096.0); p = mod(p - eyeP + S * 0.5, S) + eyeP - S * 0.5;
bool inn = all(greaterThan(p, lo)) && all(lessThan(p, hi)); p.y += e * 26.0; vec4 m = modelViewMatrix * vec4(p, 1.0); float d = max(1.0, -m.z); al = inn ? clamp((S * 0.5 - d) / 200.0, 0.0, 1.0) * clamp(d / 40.0, 0.0, 1.0) : 0.0; gl_PointSize = max(1.5, 4.0 * H * projectionMatrix[1][1] * 0.5 / d); gl_Position = inn ? projectionMatrix * m : vec4(2.0, 2.0, 2.0, 1.0); }`,
			fragmentShader: `uniform vec3 c; varying float al; void main(){ ${snow ? 'float r = 1.0 - length(gl_PointCoord * 2.0 - 1.0); if (r <= 0.0) discard; gl_FragColor = vec4(c, al * 0.85 * min(1.0, r * 2.0));' : 'gl_FragColor = vec4(c, al * 0.28);'} }` });
		const o = snow ? new THREE.Points(G, M) : new THREE.LineSegments(G, M); o.frustumCulled = false; o.renderOrder = 2; group.add(o); junk.push(G, M); skies.push([o, x0, y0, z0, x1, y1, z1, S_ / 2]);
	}
	scene.add(group);
	return { group, step(t, cam, h) { T_.value = t; H.value = h; eyeP.value.copy(cam.position); const p = cam.position; for (const [o, a, b, c, d, e, f, s] of skies) o.visible = p.x > a - s && p.x < d + s && p.y > b - s && p.y < e + s && p.z > c - s && p.z < f + s; }, free() { junk.forEach((x) => x.dispose()); } };
}
// which of the map's fogs is on at every frame: triggers on the way switch it
function fogTrack(fx, at, N) {
	const o = new Int8Array(N).fill(fx.fog0 || 0); if (!fx.fogt?.length) return o;
	let k = fx.fog0 || 0; const inn = fx.fogt.map(() => false);
	for (let i = 0; i < N; i++) { const [x, y, z] = at(i); fx.fogt.forEach((b, n) => { const q = x > b[0] - 16 && x < b[3] + 16 && z > b[2] - 16 && z < b[5] + 16 && y + 72 > b[1] && y < b[4]; if (q && !inn[n]) k = b[6]; inn[n] = q; }); o[i] = k; }
	return o;
}
