// Sample continuous ground coordinates around a tree, outside nearby obstacles.
export function chooseGiftSpawn(trees, colliders, occupied, previousTree, radius, random = Math.random) {
  const candidates = trees.map(([x, z], tree) => ({
    x, z, tree, count: occupied.filter(entry => entry.tree === tree).length,
  })).filter(entry => entry.tree !== previousTree);
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  // Keep the initial five gifts spread across five trees.
  candidates.sort((a, b) => a.count - b.count);
  for (const { x, z, tree } of candidates) {
    const inner = tree === 0 ? 2.9 : 1.8;
    const outer = tree === 0 ? 3.7 : 2.8;
    for (let attempt = 0; attempt < 256; attempt++) {
      const angle = random() * Math.PI * 2;
      const distance = Math.sqrt(inner * inner + random() * (outer * outer - inner * inner));
      const spot = [x + Math.cos(angle) * distance, z + Math.sin(angle) * distance];
      const clearance = radius + 0.25;
      const blocked = colliders.some(c => {
        if (c.type === 'circle') return Math.hypot(spot[0] - c.c[0], spot[1] - c.c[1]) < c.r + clearance;
        const qx = Math.max(c.lo[0], Math.min(spot[0], c.hi[0]));
        const qz = Math.max(c.lo[1], Math.min(spot[1], c.hi[1]));
        return Math.hypot(spot[0] - qx, spot[1] - qz) < clearance;
      });
      if (blocked || occupied.some(entry =>
        Math.hypot(spot[0] - entry.spot[0], spot[1] - entry.spot[1]) < radius + entry.radius + 0.25)) continue;
      return { tree, spot, radius };
    }
  }
  throw new Error('No clear gift spawn position around the gift trees');
}
