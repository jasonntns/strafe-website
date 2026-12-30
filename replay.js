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
	g.setIndex(new THREE.BufferAttribute(new Uint32Array(raw, o, h.i), 1)); o += h.i * 4;
	g.setAttribute('uv', new THREE.BufferAttribute(new Uint16Array(raw, o, h.v * 2), 2, true)); o += h.v * 4;
	g.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(raw, o, h.v * 4), 4, true));
	o += h.v * 4;
	g.setAttribute('tuv', new THREE.BufferAttribute(new Float32Array(raw, o, h.v * 2), 2)); o += h.v * 8;
	g.setAttribute('layer', new THREE.BufferAttribute(new Float32Array(raw, o, h.v), 1));
	const pic = (a, z) => createImageBitmap(new Blob([b.subarray(a, z)], { type: 'image/webp' }), { colorSpaceConversion: 'none' });
	const lz = 4 + zl + h.l, [bmp, sheet] = await Promise.all([pic(4 + zl, lz), pic(lz, lz + h.t)]);
	const t = new THREE.Texture(bmp);
	t.flipY = false; t.generateMipmaps = false; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
	// the map's textures: one square layer each, cut from the sheet
	const S = h.px, cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true }), all = new Uint8Array(h.n * S * S * 4), cols = Math.floor(sheet.width / S);
	cv.width = cv.height = S;
	for (let i = 0; i < h.n; i++) { cx.clearRect(0, 0, S, S); cx.drawImage(sheet, i % cols * S, Math.floor(i / cols) * S, S, S, 0, 0, S, S); all.set(cx.getImageData(0, 0, S, S).data, i * S * S * 4); }
	sheet.close?.();
	const tex = new THREE.DataArrayTexture(all, S, S, h.n);
	tex.format = THREE.RGBAFormat; tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = true; tex.anisotropy = 8; tex.needsUpdate = true;
	const k = { value: 2 }; // (the baked light is stored at half strength)
	const mat = (glass) => new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: { tex: { value: tex }, lm: { value: t }, k }, transparent: glass, depthWrite: !glass, side: glass ? THREE.DoubleSide : THREE.FrontSide,
		vertexShader: 'in vec2 tuv; in float layer; in vec4 color; out vec3 a; out vec2 l; out vec4 c; void main(){ a = vec3(tuv, layer); l = uv; c = color; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
		fragmentShader: `precision highp sampler2DArray; uniform sampler2DArray tex; uniform sampler2D lm; uniform float k; in vec3 a; in vec2 l; in vec4 c; out vec4 o;
void main(){ vec4 t = texture(tex, vec3(a.xy, floor(a.z + 0.5))); ${glass ? '' : 'if (t.a < 0.5) discard;'} vec3 q = pow(t.rgb * c.rgb, vec3(2.2)) * pow(texture(lm, l).rgb, vec3(2.2)) * k; q /= max(1.0, max(q.r, max(q.g, q.b))); vec4 gl = vec4(q, ${glass ? 't.a * c.a' : '1.0'}); o = linearToOutputTexel(gl); }` });
	const solid = mat(false), glass = mat(true);
	g.addGroup(0, h.s, 0); g.addGroup(h.s, h.i - h.s, 1);
	const mesh = new THREE.Mesh(g, [solid, glass]);
	mesh.frustumCulled = false;
	return { mesh, sky: h.sky, bright(x) { k.value = 2 * x; }, free() { g.dispose(); t.dispose(); tex.dispose(); solid.dispose(); glass.dispose(); bmp.close?.(); } };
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

export async function open(box, o) {
	box.innerHTML = `<div class="rv" tabindex="0"><canvas aria-label="3D replay"></canvas><p class="rload" role="status">Loading map…</p>
<div class="rhud"><b class="rt">0.000</b><span class="rs">0 u/s</span></div><div class="rkeys" aria-hidden="true"><i data-k="1">W</i><i data-k="2">A</i><i data-k="4">S</i><i data-k="8">D</i><i data-k="16">Jump</i><i data-k="32">Duck</i></div></div>
<div class="rbar"><button type="button" class="rp" aria-label="Play or pause">Pause</button><input class="rseek" type="range" min="0" step="0.01" aria-label="Position in the run"><button type="button" class="rf" aria-label="Full screen">Full screen</button></div>
<div class="bar ropt"><span role="group" aria-label="View">${[['first', 'First person'], ['chase', 'Behind'], ['free', 'Free look']].map(([k, t]) => `<button type="button" data-view="${k}" aria-pressed="${k === 'first'}">${t}</button>`).join('')}</span><span role="group" aria-label="Speed">${[0.25, 0.5, 1, 2, 4].map((x) => `<button type="button" data-rate="${x}" aria-pressed="${x === 1}">${x}×</button>`).join('')}</span><button type="button" class="rtrail" aria-pressed="true">Path</button></div><p class="dim rhelp"></p>`;
	const $ = (s) => box.querySelector(s), view = $('.rv'), load = $('.rload');
	let dead = false, map = null, renderer = null;
	const off = [], on = (t, e, f, op) => { t.addEventListener(e, f, op); off.push(() => t.removeEventListener(e, f, op)); };
	const stop = () => { dead = true; off.forEach((f) => f()); map?.free(); renderer?.dispose(); };
	(async () => {
		const [m, rb] = await Promise.all([loadMap(o.map, (n, all) => { load.textContent = all ? `Loading map… ${Math.round(n / all * 100)}%` : `Loading map… ${(n / 1048576).toFixed(1)} MB`; }), bytes(o.bin)]);
		map = m;
		if (dead) return map.free();
		const fr = await new Response(new Blob([rb]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
		if (dead) return;
		const v = new DataView(fr), N = Math.floor(fr.byteLength / F), fps = o.fps || 50, pre = o.pre || 0, len = (N - 1) / fps;
		const at = (i) => { const p = i * F; return [v.getFloat32(p, true), v.getFloat32(p + 4, true), v.getFloat32(p + 8, true), v.getUint16(p + 12, true) / 100, v.getInt16(p + 14, true) / 100, v.getUint8(p + 16)]; };
		renderer = new THREE.WebGLRenderer({ canvas: $('canvas'), antialias: true, powerPreference: 'high-performance' });
		const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(75, 16 / 9, 4, 60000), dome = skyDome(map.sky);
		cam.rotation.order = 'YXZ';
		scene.add(dome, map.mesh);
		// the run's path, broken where a teleport happens
		const pts = []; let q = at(0);
		for (let i = 2; i < N; i += 2) { const p = at(i); if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 11000 / fps) pts.push(q[0], q[1] + 3, q[2], p[0], p[1] + 3, p[2]); q = p; }
		const pg = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
		const trail = new THREE.LineSegments(pg, new THREE.LineBasicMaterial({ color: 0xff5a68 })); trail.frustumCulled = false; scene.add(trail);
		// the player: a simple figure
		const fig = new THREE.Group(), skin = new THREE.MeshLambertMaterial({ color: 0xffd9c2 }), shirt = new THREE.MeshLambertMaterial({ color: 0xff5a68 }), legs = new THREE.MeshLambertMaterial({ color: 0x23232b });
		const part = (w, h, d, x, y, mat) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); b.position.set(x, y, 0); fig.add(b); };
		part(9, 24, 9, -5, 12, legs); part(9, 24, 9, 5, 12, legs); part(20, 24, 10, 0, 36, shirt); part(6, 22, 8, -13.500, 36, skin); part(6, 22, 8, 13.500, 36, skin); part(12, 12, 12, 0, 55, skin);
		scene.add(fig, new THREE.HemisphereLight(0xffffff, 0x777788, 2.6));
		let t = Math.max(0, pre / fps - 0.5), play = true, rate = 1, mode = 'first', eyeH = STAND, fx = 0, fy = 0, dist = 260;
		const seek = $('.rseek'), pb = $('.rp'), keys = [...box.querySelectorAll('.rkeys i')], tEl = $('.rt'), sEl = $('.rs'), help = $('.rhelp');
		seek.max = len; load.remove();
		const setPlay = (x) => { if (x && t >= len) t = 0; play = x; pb.textContent = x ? 'Pause' : 'Play'; };
		const setMode = (x) => { mode = x; fx = 0; fy = 0.25; box.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.view === x)); help.textContent = x === 'free' ? 'Drag to look around the player. Scroll or pinch to zoom.' : matchMedia('(pointer: coarse)').matches ? '' : 'Space: play or pause. Left and right arrows: 2 seconds back or forward.'; };
		setMode('first');
		pb.onclick = () => setPlay(!play);
		seek.oninput = () => { t = +seek.value; snap = true; shots = 0; };
		box.querySelectorAll('[data-view]').forEach((b) => { b.onclick = () => setMode(b.dataset.view); });
		box.querySelectorAll('[data-rate]').forEach((b) => { b.onclick = () => { rate = +b.dataset.rate; box.querySelectorAll('[data-rate]').forEach((c) => c.setAttribute('aria-pressed', c === b)); }; });
		$('.rtrail').onclick = (e) => { trail.visible = !trail.visible; e.currentTarget.setAttribute('aria-pressed', trail.visible); };
		const fs = $('.rf'), full = () => document.fullscreenElement === box;
		if (!box.requestFullscreen) fs.hidden = true;
		fs.onclick = () => (full() ? document.exitFullscreen() : box.requestFullscreen()).catch(() => {});
		on(document, 'fullscreenchange', () => { fs.textContent = full() ? 'Exit full screen' : 'Full screen'; });
		on(box, 'keydown', (e) => {
			if (e.target.tagName === 'BUTTON' && e.code === 'Space') return;
			if (e.code === 'Space') { setPlay(!play); e.preventDefault(); } else if (e.code === 'ArrowLeft') { t = Math.max(0, t - 2); e.preventDefault(); } else if (e.code === 'ArrowRight') { t = Math.min(len, t + 2); e.preventDefault(); }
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
			const show = [trail.visible, fig.visible]; trail.visible = fig.visible = false;
			renderer.setRenderTarget(eye); renderer.render(scene, cam); renderer.readRenderTargetPixels(eye, 0, 0, 48, 27, px); renderer.setRenderTarget(null);
			[trail.visible, fig.visible] = show;
			for (let i = 0; i < lum.length; i++) lum[i] = Math.max(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]) / 255; // (the strongest colour: neon stays its own colour)
			lum.sort();
			const p = lum[Math.floor(lum.length * 0.8)];
			wantE = Math.max(1, Math.min(7, p > 0.9 ? expo * 0.7 : expo * 0.2 / Math.max(p, 0.004)));
		};
		let last = performance.now(), sp = 0;
		const frame = (now) => {
			if (dead) return;
			if (!box.isConnected) return stop();
			requestAnimationFrame(frame);
			const dt = Math.max(0, Math.min(0.1, (now - last) / 1000)); last = now;
			if (play) { t += dt * rate; if (t >= len) { t = len; setPlay(false); } }
			const f = Math.max(0, Math.min(t * fps, N - 1)), i = Math.min(Math.floor(f), Math.max(0, N - 2)), k = f - i, a = at(i), b = at(Math.min(i + 1, N - 1));
			const jump = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) > 5500 / fps, m = jump ? 0 : k, L = (x) => a[x] + (b[x] - a[x]) * m;
			const x = L(0), y = L(1), z = L(2), yaw = a[3] + (jump ? 0 : ((b[3] - a[3] + 540) % 360 - 180) * k), pitch = L(4), fl = a[5];
			if (!jump) { const c = at(Math.max(0, i - 1)), d = Math.hypot(b[0] - c[0], b[2] - c[2]) * fps / (i > 0 ? 2 : 1); if (d < 6000) sp = d; }
			const want = fl & DUCKED ? DUCK : STAND; eyeH += (want - eyeH) * Math.min(1, dt * 14);
			const ry = yaw * Math.PI / 180, rp = -pitch * Math.PI / 180;
			fig.visible = mode !== 'first'; fig.position.set(x, y, z); fig.rotation.y = ry; fig.scale.y = fl & DUCKED ? 0.75 : 1;
			if (mode === 'first') { cam.position.set(x, y + eyeH, z); cam.rotation.set(rp, ry, 0); }
			else {
				const yy = mode === 'chase' ? ry : fx, el = mode === 'chase' ? 0.32 : fy, r = mode === 'chase' ? 210 : dist;
				cam.position.set(x + Math.sin(yy) * Math.cos(el) * r, y + 50 + Math.sin(el) * r, z + Math.cos(yy) * Math.cos(el) * r); cam.lookAt(x, y + 45, z);
			}
			tEl.textContent = clock(Math.max(0, Math.min(o.time, t - pre / fps))); sEl.textContent = Math.round(sp) + ' u/s';
			for (const e of keys) e.classList.toggle('on', !!(fl & +e.dataset.k));
			if (document.activeElement !== seek || play) seek.value = t;
			if (shots++ % 12 === 0 || snap) { look(); if (snap) { expo = wantE; map.bright(expo); look(); snap = shots < 3; } }
			expo += (wantE - expo) * Math.min(1, dt * 2.500); map.bright(expo);
			renderer.render(scene, cam);
		};
		requestAnimationFrame(frame);
		if (o.debug) window.rdbg = { seek: (x) => { t = x; }, setMode, setPlay, len };
	})().catch((e) => { console.error(e); if (!dead) load.textContent = 'This replay could not load. Refresh the page to try again.'; });
	return stop;
}
