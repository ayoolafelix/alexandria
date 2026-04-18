const graphContainer = document.getElementById('graph');
const paperContent = document.getElementById('paper-content');
const synthesisContent = document.getElementById('synthesis-content');

const graph = ForceGraph3D({
  controlType: 'trackball',
  width: graphContainer.clientWidth,
  height: graphContainer.clientHeight,
  nodeAutoColorBy: 'classification',
  nodeLabel: (node) => `${node.title}\n${(node.categories || []).join(', ')}`,
  nodeThreeObject: (node) => {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      color: node.classification === 'bridge' ? '#fbbf24' : node.classification === 'floater' ? '#a78bfa' : '#38bdf8',
      opacity: 0.9
    }));
    sprite.scale.set(12, 12, 1);
    return sprite;
  },
  linkColor: () => 'rgba(148, 163, 184, 0.4)',
  linkWidth: 0.8,
  enableNodeDrag: false,
  onNodeHover: (node) => {
    if (!node) return;
    paperContent.innerHTML = `<strong>${node.title}</strong><p>${node.abstract || 'No abstract available.'}</p><p><strong>Categories:</strong> ${node.categories?.join(', ') || 'None'}</p>`;
  }
});

graphContainer.appendChild(graph.domElement);

window.addEventListener('resize', () => {
  graph.width(graphContainer.clientWidth);
  graph.height(graphContainer.clientHeight);
});

async function fetchJson(url, options = {}) {
  const res = await fetch(url, options);
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`${res.status} ${res.statusText}: ${text}`);
  }
  return res.json();
}

function renderPaper(node) {
  if (!node) {
    paperContent.innerHTML = 'Paper not found.';
    return;
  }
  paperContent.innerHTML = `
    <h3>${node.title}</h3>
    <p>${node.abstract || 'No abstract available.'}</p>
    <p><strong>Categories:</strong> ${node.categories?.join(', ') || 'None'}</p>
    <p><strong>Tags:</strong> ${(node.tags || []).slice(0, 10).join(', ') || 'None'}</p>
  `;
}

function renderSynthesis(result) {
  if (!result) {
    synthesisContent.innerHTML = 'No synthesis produced.';
    return;
  }
  if (result.result === 'NO_SYNTHESIS') {
    synthesisContent.innerHTML = '<p><strong>No grounded relationship detected.</strong></p>';
    return;
  }
  synthesisContent.innerHTML = `
    <p><strong>Shared concepts:</strong> ${result.shared_concepts.join(', ') || 'None'}</p>
    <p><strong>Differences:</strong></p>
    <ul>${result.differences.map((diff) => `<li>${diff}</li>`).join('')}</ul>
    <p><strong>Possible connection:</strong> ${result.possible_connection || 'None'}</p>
  `;
}

async function loadGraph() {
  try {
    const data = await fetchJson('/api/graph?limit=120');
    graph.graphData(data);
    graph.onNodeClick(async (node) => {
      const details = await fetchJson(`/api/node/${encodeURIComponent(node.id)}`);
      renderPaper(details);
    });
    graph.onLinkClick(async (link) => {
      synthesisContent.innerHTML = '<p>Loading synthesis...</p>';
      const result = await fetchJson('/api/synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paperA_id: link.source.id || link.source, paperB_id: link.target.id || link.target })
      });
      renderSynthesis(result);
    });
    synthesisContent.innerHTML = '<p>Click an edge to analyze two papers.</p>';
  } catch (err) {
    paperContent.innerHTML = `<p>Error loading graph: ${err.message}</p>`;
    synthesisContent.innerHTML = '<p>Graph data unavailable.</p>';
  }
}

loadGraph();
