import { findNodeById } from '../_utils.js';

export default async function handler(req, res) {
  const { id } = req.query || {};
  if (!id) {
    res.status(400).json({ error: 'Paper id is required.' });
    return;
  }
  try {
    const record = await findNodeById(id);
    if (!record) {
      res.status(404).json({ error: 'Paper not found.' });
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    res.status(200).json(record.node);
  } catch (err) {
    res.status(500).json({ error: 'Failed to fetch paper.', detail: err.message });
  }
}
