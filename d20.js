// Perspective icosahedron with face-bound numerals. Visual motion never rolls dice.
const golden = (1 + Math.sqrt(5)) / 2;
const points = [];
for (const a of [-1, 1]) for (const b of [-golden, golden]) points.push([0, a, b], [a, b, 0], [b, 0, a]);
const distance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
const triangles = [];
for (let a = 0; a < 12; a++) for (let b = a + 1; b < 12; b++) for (let c = b + 1; c < 12; c++) {
    if ([distance(points[a], points[b]), distance(points[a], points[c]), distance(points[b], points[c])].every(d => Math.abs(d - 2) < .001)) triangles.push([a, b, c]);
}
const dot = (a, b) => a.reduce((sum, n, i) => sum + n * b[i], 0);
const unit = p => p.map(n => n / Math.hypot(...p));
const middle = vectors => [0, 1, 2].map(axis => vectors.reduce((sum, p) => sum + p[axis], 0) / vectors.length);
const front = triangles[0].map(i => points[i]);
const z = unit(middle(front));
const x = unit(front[1].map((n, i) => n - front[0][i]));
const y = [z[1]*x[2]-z[2]*x[1], z[2]*x[0]-z[0]*x[2], z[0]*x[1]-z[1]*x[0]];
const vertices = points.map(unit).map(p => [dot(p, x), dot(p, y), dot(p, z)]);
const project = ([x, y, z]) => [120 + x * 92 / (1 - z / 3.5), 120 - y * 92 / (1 - z / 3.5)];

export function projectedFaces(value, progress = 1, variant = 0) {
    if (!Number.isInteger(value) || value < 1 || value > 20) throw new RangeError('d20: число от 1 до 20.');
    const remaining = (1 - Math.max(0, Math.min(1, progress))) ** 3;
    const pitch = remaining * Math.PI * (5 + variant), yaw = remaining * Math.PI * (7 - variant);
    const rotated = vertices.map(([a, b, c]) => {
        const up = b * Math.cos(pitch) - c * Math.sin(pitch), depth = b * Math.sin(pitch) + c * Math.cos(pitch);
        return [a * Math.cos(yaw) + depth * Math.sin(yaw), up, depth * Math.cos(yaw) - a * Math.sin(yaw)];
    });
    return triangles.map((ids, index) => {
        const center = middle(ids.map(i => rotated[i]));
        const facing = dot(unit(center), unit([-center[0], -center[1], 3.5 - center[2]]));
        return { index, number: 1 + (value - 1 + index * 7) % 20, depth: center[2], visible: facing > 0,
            labelVisible: facing > .35, points: ids.map(i => project(rotated[i]).join(',')).join(' '),
            position: project(center), light: 11 + Math.max(0, center[2]) * 21, selected: index === 0 && progress === 1 };
    }).sort((a, b) => a.depth - b.depth);
}

export function dieMarkup(value = 20) {
    const faces = projectedFaces(Number(value));
    return `<svg class="db-die" viewBox="0 0 240 240" role="img" aria-label="d20: ${Number(value)}">${faces.map(face => `<g data-face="${face.index}" style="display:${face.visible ? 'inline' : 'none'}"><polygon points="${face.points}" fill="hsl(345 22% ${face.light}%)"/><text x="${face.position[0]}" y="${face.position[1]}" text-anchor="middle" dominant-baseline="central" font-size="${face.selected ? 30 : 13}" fill="${face.selected ? '#fff0dd' : '#b7949d'}" visibility="${face.labelVisible ? 'visible' : 'hidden'}">${face.number}</text></g>`).join('')}</svg>`;
}

export function animateDie(container, value, { enabled = true, variant = 0, onReveal = () => {} } = {}) {
    container.innerHTML = dieMarkup(value);
    const svg = container.querySelector('svg');
    const groups = [...svg.querySelectorAll('g')];
    const nodes = new Map(groups.map(group => [Number(group.dataset.face), { group, polygon: group.querySelector('polygon'), text: group.querySelector('text') }]));
    let frame = null, done = false, destroyed = false;
    function draw(progress) {
        for (const face of projectedFaces(value, progress, variant)) {
            const { group, polygon, text } = nodes.get(face.index);
            group.style.display = face.visible ? '' : 'none';
            polygon.setAttribute('points', face.points);
            polygon.setAttribute('fill', `hsl(345 22% ${face.light}%)`);
            text.setAttribute('x', face.position[0]); text.setAttribute('y', face.position[1]);
            text.setAttribute('font-size', face.selected ? 30 : 13);
            text.setAttribute('fill', face.selected ? '#fff0dd' : '#b7949d');
            text.setAttribute('visibility', face.labelVisible ? 'visible' : 'hidden');
            svg.append(group);
        }
    }
    function reveal() {
        if (done || destroyed) return;
        done = true; cancelAnimationFrame(frame); frame = null;
        draw(1); svg.setAttribute('aria-label', `d20: ${value}`);
        container.classList.remove('db-dice-flight');
        container.dataset.result = String(value);
        onReveal();
    }
    const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!enabled || reduced) reveal();
    else {
        svg.setAttribute('aria-label', 'Бросок d20');
        container.classList.add('db-dice-flight'); draw(0);
        const start = performance.now();
        const tick = now => {
            if (destroyed || done) return;
            const progress = Math.min(1, (now - start) / 1500);
            if (progress === 1) reveal();
            else { draw(progress); frame = requestAnimationFrame(tick); }
        };
        frame = requestAnimationFrame(tick);
    }
    return { reveal, destroy() { destroyed = true; cancelAnimationFrame(frame); frame = null; container.classList.remove('db-dice-flight'); } };
}
