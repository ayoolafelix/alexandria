import { getInitialGraph } from './_utils.js';

export default async function handler(req, res) {
  try {
    const url = new URL(req.url, 'http://localhost');
    const limit = Number(url.searchParams.get('limit')) || 120;
    const response = await getInitialGraph({ limit });
    res.setHeader('Content-Type', 'application/json');
    res.status(200).send(JSON.stringify(response));
  } catch (err) {
    res.status(500).json({ error: 'Failed to load initial graph', detail: err.message });
  }
}
