import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import graphHandler from './api/graph.js';
import nodeHandler from './api/node/[id].js';
import synthHandler from './api/synthesize.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const app = express();
const port = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'frontend')));

app.get('/api/graph', graphHandler);
app.get('/api/node/:id', nodeHandler);
app.post('/api/synthesize', synthHandler);

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'frontend', 'index.html'));
});

app.listen(port, () => {
  console.log(`App running at http://localhost:${port}`);
});
