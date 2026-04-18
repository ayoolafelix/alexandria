# ArXiv Knowledge Graph Explorer

A production-oriented web application for exploring arXiv scientific papers as a grounded 3D knowledge graph.

## Architecture

- `data/pipeline.py` — offline batch pipeline for CSV streaming, filtering, tag extraction, embedding generation, graph construction, node classification, and compressed shard export.
- `api/*.js` — serverless backend for graph subset delivery, node lookup, and deterministic synthesis.
- `frontend/` — Three.js-based browser UI with interactive graph visualization and synthesis inspection.
- `storage/shards/` — precomputed graph shard storage used by the backend.

## Getting Started

1. Install dependencies:

```bash
npm install
```

2. Run the frontend/backend locally:

```bash
npm run start
```

> This repository includes a fallback Express server for local development.

3. Install Python dependencies for the data pipeline:

```bash
python3 -m pip install -r data/requirements.txt
```

4. Process a Kaggle arXiv metadata file:

```bash
python3 data/pipeline.py --input path/to/arxiv-metadata.csv --output storage/shards
```

5. Optionally upload precomputed shards to Google Drive for cold storage:

```bash
python3 data/drive_upload.py --folder-id <DRIVE_FOLDER_ID> --shard-dir storage/shards --credentials path/to/service-account.json
```

6. Deploy to Vercel or another compatible serverless host.

## Requirements

- Zero paid API dependencies
- Uses Google Drive only as cold storage for precomputed shards
- No permanent PDF storage
- Graceful degradation without any LLM access
- Deterministic, non-hallucinated synthesis
