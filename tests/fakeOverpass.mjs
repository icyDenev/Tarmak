/**
 * A small invented town in Overpass's response format. It exists only to test the map pipeline;
 * nothing in the game loads it.
 */
export const TOWN = { id: 'testville', center: [43.2, 27.9], size: 2000, levels: [3, 6] };

export function fakeOverpass() {
  const [lat0, lon0] = TOWN.center;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const at = (x, y) => ({ lat: lat0 + y / 110574, lon: lon0 + x / kx });
  let id = 1;
  const nodeIds = new Map();
  const nodeId = (x, y) => {
    const k = `${x},${y}`;
    if (!nodeIds.has(k)) nodeIds.set(k, id++);
    return nodeIds.get(k);
  };
  const way = (pts, tags) => ({ type: 'way', id: id++, nodes: pts.map((p) => nodeId(...p)), geometry: pts.map((p) => at(...p)), tags });
  const ring = (pts, tags) => way([...pts, pts[0]], tags);
  const elements = [];
  const step = 100;
  for (let i = -10; i <= 10; i++) {
    const cls = i % 5 === 0 ? 'primary' : i % 2 ? 'residential' : 'secondary';
    const tags = { highway: cls, name: `Street ${i}`, ...(i % 2 ? { oneway: 'yes' } : {}) };
    const pts = [];
    for (let j = -11; j <= 11; j++) pts.push([i * step, j * step]);
    if (i * step <= 700) elements.push(way(pts, tags));
    elements.push(way(pts.map(([x, y]) => [y, x]).filter(([x]) => x <= 700), { ...tags, name: `Avenue ${i}` }));
    for (let j = -10; j < 10; j++) {
      if (cls !== 'residential' && j % 2 === 0) elements.push({ type: 'node', id: nodeId(i * step, j * step), ...at(i * step, j * step), tags: { highway: 'traffic_signals' } });
      const [x, y] = [i * step + 12, j * step + 12];
      if (x > 580 || i === 10) continue;
      if (i === 0 && j === 0) {
        elements.push(ring([[x, y], [x + 76, y], [x + 76, y + 76], [x, y + 76]], { leisure: 'park' }));
        continue;
      }
      for (let k = 0; k < 4; k++) {
        const [bx, by] = [x + (k % 2) * 40, y + (k >> 1) * 40];
        elements.push(ring([[bx, by], [bx + 36, by], [bx + 36, by + 34], [bx, by + 34]], { building: 'yes', ...(k === 1 ? { height: String(12 + ((i * 7 + j * 13) & 63)) } : {}) }));
      }
    }
  }
  const coast = way([[760, 9000], [740, 500], [760, 0], [730, -500], [760, -9000]], { natural: 'coastline' });
  coast.geometry.reverse(); // land on the left means travelling north along an east coast
  return { district: { elements }, water: { elements: [coast] } };
}
