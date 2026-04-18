import fs from 'fs/promises';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SHARD_INDEX_PATH = path.join(__dirname, '..', 'storage', 'shards', 'index.json');

let shardIndex = null;
const shardCache = new Map();

async function loadShardIndex() {
  if (shardIndex) return shardIndex;
  try {
    const raw = await fs.readFile(SHARD_INDEX_PATH, 'utf-8');
    shardIndex = JSON.parse(raw);
  } catch (err) {
    shardIndex = { shards: [] };
  }
  return shardIndex;
}

async function readJsonOrGz(filePath) {
  if (filePath.endsWith('.gz')) {
    const compressed = await fs.readFile(filePath);
    const jsonBuffer = zlib.gunzipSync(compressed);
    return JSON.parse(jsonBuffer.toString('utf-8'));
  }
  const raw = await fs.readFile(filePath, 'utf-8');
  return JSON.parse(raw);
}

async function getShardData(shard) {
  if (shardCache.has(shard.shardId)) {
    return shardCache.get(shard.shardId);
  }
  const shardPath = path.join(__dirname, '..', 'storage', 'shards', shard.file);
  try {
    const data = await readJsonOrGz(shardPath);
    shardCache.set(shard.shardId, data);
    return data;
  } catch (err) {
    console.error('Failed to load shard', shardPath, err);
    return null;
  }
}

async function getInitialGraph({ limit = 120 } = {}) {
  const index = await loadShardIndex();
  if (!index.shards.length) return { nodes: [], edges: [], clusters: [] };
  const firstShard = index.shards[0];
  const data = await getShardData(firstShard);
  if (!data) return { nodes: [], edges: [], clusters: [] };
  const nodes = data.nodes.slice(0, limit);
  const allowedIds = new Set(nodes.map((node) => node.id));
  const edges = data.edges.filter((edge) => allowedIds.has(edge.source) && allowedIds.has(edge.target));
  const clusters = Array.from(new Set(nodes.map((node) => node.classification?.cluster || 'default')));
  return { nodes, edges, clusters };
}

async function findNodeById(id) {
  const index = await loadShardIndex();
  for (const shard of index.shards) {
    const data = await getShardData(shard);
    if (!data) continue;
    const node = data.nodes.find((item) => item.id === id);
    if (node) {
      const neighbors = data.edges
        .filter((edge) => edge.source === id || edge.target === id)
        .map((edge) => (edge.source === id ? edge.target : edge.source));
      return { node, neighbors };
    }
  }
  return null;
}

function normalizeText(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function computeDeterministicSynthesis(paperA, paperB) {
  const tagsA = new Set(paperA.tags || []);
  const tagsB = new Set(paperB.tags || []);
  const sharedTags = [...tagsA].filter((tag) => tagsB.has(tag));
  const categoriesA = new Set(paperA.categories || []);
  const categoriesB = new Set(paperB.categories || []);
  const sharedCategories = [...categoriesA].filter((cat) => categoriesB.has(cat));
  const titleA = normalizeText(paperA.title);
  const titleB = normalizeText(paperB.title);
  const sharedConcepts = [...new Set([...sharedTags, ...sharedCategories])];
  const differences = [];
  if (paperA.title && paperB.title && titleA !== titleB) {
    differences.push(`Titles differ: ${paperA.title} / ${paperB.title}`);
  }
  const uniqueA = [...tagsA].filter((tag) => !tagsB.has(tag));
  const uniqueB = [...tagsB].filter((tag) => !tagsA.has(tag));
  uniqueA.slice(0, 3).forEach((tag) => differences.push(`Paper A unique concept: ${tag}`));
  uniqueB.slice(0, 3).forEach((tag) => differences.push(`Paper B unique concept: ${tag}`));
  const overlapScore = sharedConcepts.length + sharedCategories.length * 2;
  if (overlapScore === 0) {
    return { result: 'NO_SYNTHESIS' };
  }
  return {
    result: 'SYNTHESIS',
    shared_concepts: sharedConcepts,
    differences,
    possible_connection: sharedConcepts.length ? `These papers share ${sharedConcepts.length} concept(s)` : null
  };
}

async function fetchTemporaryPdfText(arxivId) {
  if (!process.env.ENABLE_PDF_ANALYSIS) return null;
  try {
    const url = `https://arxiv.org/pdf/${encodeURIComponent(arxivId)}.pdf`;
    const response = await fetch(url);
    if (!response.ok) return null;
    const buffer = Buffer.from(await response.arrayBuffer());
    const pdf = await import('pdf-parse');
    const parsed = await pdf.default(buffer);
    return parsed.text || null;
  } catch (err) {
    console.warn('PDF extraction failed for', arxivId, err.message);
    return null;
  }
}

async function callOptionalLLM(systemPrompt, userPrompt) {
  const key = process.env.HF_API_KEY;
  const model = process.env.HF_MODEL || 'google/flan-t5-small';
  if (!key) {
    return null;
  }
  const response = await fetch(`https://api-inference.huggingface.co/models/${model}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key}`
    },
    body: JSON.stringify({
      inputs: `${systemPrompt}\n\n${userPrompt}`,
      parameters: { max_new_tokens: 300, return_full_text: false }
    })
  });
  if (!response.ok) return null;
  const data = await response.json();
  if (typeof data === 'string') return data;
  if (data?.generated_text) return data.generated_text;
  if (Array.isArray(data) && data[0]?.generated_text) return data[0].generated_text;
  return null;
}

function validateSynthesisOutput(output) {
  if (!output || typeof output !== 'object') return false;
  if (!Array.isArray(output.shared_concepts)) return false;
  if (!Array.isArray(output.differences)) return false;
  if (!('possible_connection' in output)) return false;
  const allStrings = [...output.shared_concepts, ...output.differences].every((item) => typeof item === 'string');
  return allStrings && (output.possible_connection === null || typeof output.possible_connection === 'string');
}

export {
  getInitialGraph,
  findNodeById,
  computeDeterministicSynthesis,
  callOptionalLLM,
  validateSynthesisOutput,
  fetchTemporaryPdfText
};
