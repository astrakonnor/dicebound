// A projected icosahedron. Visual motion never participates in random rolls.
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
const front = triangles[0].map(i => points[i]);
const z = unit([0, 1, 2].map(i => front.reduce((sum, p) => sum + p[i], 0) / 3));
const x = unit(front[1].map((n, i) => n - front[0][i]));
const y = [z[1]*x[2]-z[2]*x[1], z[2]*x[0]-z[0]*x[2], z[0]*x[1]-z[1]*x[0]];
const vertices = points.map(p => [dot(p, x), dot(p, y), dot(p, z)]);

export function dieMarkup(value = 20, progress = 1) {
    const rest = (1 - progress) ** 3;
    const ax = rest * Math.PI * 5, ay = rest * Math.PI * 7;
    const rotated = vertices.map(([a,b,c]) => {
        const h = b*Math.cos(ax)-c*Math.sin(ax), d = b*Math.sin(ax)+c*Math.cos(ax);
        return [a*Math.cos(ay)+d*Math.sin(ay), h, -a*Math.sin(ay)+d*Math.cos(ay)];
    });
    const faces = triangles.map(ids => ({ ids, depth: ids.reduce((sum,i) => sum+rotated[i][2],0)/3 })).sort((a,b) => a.depth-b.depth);
    const polygons = faces.map(({ids,depth}) => `<polygon points="${ids.map(i => `${100+rotated[i][0]*43},${100+rotated[i][1]*43}`).join(' ')}" fill="hsl(39 25% ${14+(depth+2)*7}%)" stroke="#daba79" stroke-width="1.1"/>`).join('');
    const number = progress === 1 ? Number(value) : 1 + Math.floor(progress * 137) % 20;
    return `<svg class="db-die" viewBox="0 0 200 200" role="img" aria-label="d20: ${progress === 1 ? Number(value) : 'бросок'}">${polygons}<text x="100" y="110" text-anchor="middle">${number}</text></svg>`;
}

export function animateDie(container, value, enabled = true) {
    if (!container || !enabled || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return Promise.resolve();
    container.classList.add('db-dice-flight');
    const start = performance.now();
    return new Promise(resolve => {
        function frame(now) {
            const progress = Math.min(1, (now - start) / 1450);
            if (!container.isConnected) return resolve();
            container.innerHTML = dieMarkup(value, progress);
            if (progress < 1) requestAnimationFrame(frame);
            else { container.classList.remove('db-dice-flight'); resolve(); }
        }
        requestAnimationFrame(frame);
    });
}
