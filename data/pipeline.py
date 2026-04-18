import argparse
import csv
import gzip
import json
import math
import os
import re
from collections import defaultdict

from sentence_transformers import SentenceTransformer
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.neighbors import NearestNeighbors
import networkx as nx
import numpy as np

ALLOWED_PREFIXES = {'cs.AI', 'cs.LG', 'stat.ML'}
DEFAULT_MODEL = 'sentence-transformers/all-MiniLM-L6-v2'
SHARD_SIZE = 5000
TOP_K = 10


def parse_categories(raw_value):
    if not raw_value:
        return []
    categories = re.split(r'[;,|\s]+', raw_value.strip())
    categories = [cat.strip() for cat in categories if cat.strip()]
    return categories


def paper_matches_categories(categories):
    return any(any(cat.startswith(prefix) for prefix in ALLOWED_PREFIXES) for cat in categories)


def stream_papers(input_path):
    with open(input_path, newline='', encoding='utf-8') as file_obj:
        reader = csv.DictReader(file_obj)
        for row in reader:
            categories = parse_categories(row.get('categories') or row.get('categories', ''))
            if not paper_matches_categories(categories):
                continue
            paper_id = (row.get('id') or row.get('paper_id') or '').strip()
            title = (row.get('title') or '').strip()
            abstract = (row.get('abstract') or '').strip()
            if not paper_id or not title:
                continue
            yield {
                'id': paper_id,
                'title': title,
                'abstract': abstract,
                'categories': categories,
            }


def extract_tags(papers, max_tags=8):
    abstracts = [paper['abstract'] or '' for paper in papers]
    vectorizer = TfidfVectorizer(stop_words='english', ngram_range=(1, 2), max_features=1000)
    tfidf = vectorizer.fit_transform(abstracts)
    feature_names = np.array(vectorizer.get_feature_names_out())
    tags = []
    for row in tfidf:
        if row.nnz == 0:
            tags.append([])
            continue
        scores = np.asarray(row.todense()).ravel()
        top_indices = scores.argsort()[-max_tags:][::-1]
        selected = [feature_names[i] for i in top_indices if scores[i] > 0]
        tags.append(selected[:max_tags])
    final_tags = []
    for paper, local_tags in zip(papers, tags):
        category_tags = [cat.replace('.', '_') for cat in paper['categories'][:3]]
        normalized = [tag.lower() for tag in local_tags if len(tag) > 2]
        merged = list(dict.fromkeys(category_tags + normalized))
        final_tags.append(merged)
    return final_tags


def build_embeddings(papers):
    model = SentenceTransformer(DEFAULT_MODEL)
    texts = [paper['abstract'] or paper['title'] for paper in papers]
    embeddings = model.encode(texts, batch_size=64, show_progress_bar=True, normalize_embeddings=True)
    return np.asarray(embeddings, dtype=float)


def build_graph(papers, tags, embeddings, top_k=TOP_K):
    node_id_to_index = {paper['id']: idx for idx, paper in enumerate(papers)}
    knn = NearestNeighbors(n_neighbors=min(top_k + 1, len(papers)), metric='cosine').fit(embeddings)
    distances, indices = knn.kneighbors(embeddings)

    edges = []
    edge_set = set()
    for idx, neighbors in enumerate(indices):
        source_id = papers[idx]['id']
        for neighbor_index, distance in zip(neighbors[1:], distances[idx][1:]):
            target_id = papers[neighbor_index]['id']
            weight = float(1.0 - distance)
            key = tuple(sorted((source_id, target_id)))
            if key not in edge_set and weight > 0.05:
                edge_set.add(key)
                edges.append({'source': source_id, 'target': target_id, 'weight': round(weight, 4), 'type': 'similarity'})

    tag_index = defaultdict(list)
    for paper, local_tags in zip(papers, tags):
        for tag in local_tags:
            tag_index[tag].append(paper['id'])

    for tag, ids in tag_index.items():
        if len(ids) < 2:
            continue
        for i in range(len(ids)):
            for j in range(i + 1, len(ids)):
                key = tuple(sorted((ids[i], ids[j])))
                if key not in edge_set:
                    edge_set.add(key)
                    edges.append({'source': key[0], 'target': key[1], 'weight': 0.2, 'type': 'tag'})

    G = nx.Graph()
    for paper in papers:
        G.add_node(paper['id'])
    for edge in edges:
        G.add_edge(edge['source'], edge['target'], weight=edge['weight'])

    components = list(nx.connected_components(G))
    component_label = {}
    for idx, comp in enumerate(components):
        for node_id in comp:
            component_label[node_id] = f'cluster_{idx}' if len(comp) > 4 else f'small_{idx}'

    classification = {}
    for node_id in G.nodes:
        degree = G.degree[node_id]
        neighbors = list(G.neighbors(node_id))
        neighbor_clusters = {component_label.get(neighbor) for neighbor in neighbors}
        if degree <= 1:
            kind = 'floater'
        elif len(neighbor_clusters) > 1:
            kind = 'bridge'
        else:
            kind = 'cluster'
        classification[node_id] = {
            'kind': kind,
            'cluster': component_label.get(node_id, 'cluster_0')
        }

    return edges, classification


def write_shards(papers, edges, classification, output_dir):
    os.makedirs(output_dir, exist_ok=True)
    shards = []
    shard_count = math.ceil(len(papers) / SHARD_SIZE)

    for shard_index in range(shard_count):
        start = shard_index * SHARD_SIZE
        end = min(start + SHARD_SIZE, len(papers))
        chunk = papers[start:end]
        ids = {paper['id'] for paper in chunk}
        shard_edges = [edge for edge in edges if edge['source'] in ids and edge['target'] in ids]
        shard_nodes = []
        for paper in chunk:
            shard_nodes.append({
                'id': paper['id'],
                'title': paper['title'],
                'abstract': paper['abstract'],
                'categories': paper['categories'],
                'tags': paper['tags'],
                'classification': classification[paper['id']]
            })

        shard_data = {
            'shardId': f'shard_{shard_index:03}',
            'nodes': shard_nodes,
            'edges': shard_edges,
        }
        filename = f'shard_{shard_index:03}.json.gz'
        output_path = os.path.join(output_dir, filename)
        with gzip.open(output_path, 'wt', encoding='utf-8') as compressed:
            json.dump(shard_data, compressed)
        shards.append({'shardId': shard_data['shardId'], 'file': filename, 'nodes': len(shard_nodes)})

    index_path = os.path.join(output_dir, 'index.json')
    with open(index_path, 'w', encoding='utf-8') as handle:
        json.dump({'shards': shards}, handle, indent=2)

    print(f'Wrote {len(shards)} shards to {output_dir}')


def main():
    parser = argparse.ArgumentParser(description='Build precomputed arXiv knowledge graph shards.')
    parser.add_argument('--input', required=True, help='Input Kaggle arXiv metadata CSV file path')
    parser.add_argument('--output', required=True, help='Output shard directory')
    parser.add_argument('--model', default=DEFAULT_MODEL, help='SentenceTransformers model name')
    parser.add_argument('--top-k', type=int, default=TOP_K, help='Nearest-neighbor edges per node')
    args = parser.parse_args()

    papers = list(stream_papers(args.input))
    if not papers:
        raise SystemExit('No papers matched the selected categories.')

    print(f'Processing {len(papers)} papers...')
    tags = extract_tags(papers)
    for paper, tag_list in zip(papers, tags):
        paper['tags'] = tag_list

    embeddings = build_embeddings(papers)
    edges, classification = build_graph(papers, tags, embeddings, top_k=args.top_k)
    write_shards(papers, edges, classification, args.output)

if __name__ == '__main__':
    main()
