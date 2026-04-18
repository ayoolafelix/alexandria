import { findNodeById, computeDeterministicSynthesis, callOptionalLLM, validateSynthesisOutput, fetchTemporaryPdfText } from './_utils.js';

const STRICT_PROMPT = `You are analyzing two scientific papers.

RULES:
- Use ONLY provided text
- Do NOT infer beyond explicit statements
- If no direct overlap exists, return NO_SYNTHESIS

Return JSON:
{
  "shared_concepts": [],
  "differences": [],
  "possible_connection": null
}
`;

function collectTextTerms(paper) {
  const raw = [paper.title, paper.abstract, ...(paper.tags || []), ...(paper.categories || [])]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return new Set(raw.match(/[a-z0-9]+/g) || []);
}

function validateNoNewConcepts(output, paperA, paperB) {
  if (!validateSynthesisOutput(output)) return false;
  const allowed = new Set([...collectTextTerms(paperA), ...collectTextTerms(paperB)]);
  const checkString = (value) => {
    const tokens = String(value).toLowerCase().match(/[a-z0-9]+/g) || [];
    return tokens.every((token) => allowed.has(token));
  };
  return output.shared_concepts.every(checkString) && output.differences.every(checkString) && (output.possible_connection === null || checkString(output.possible_connection));
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  try {
    const body = req.body;
    if (!body || !body.paperA_id || !body.paperB_id) {
      res.status(400).json({ error: 'paperA_id and paperB_id are required' });
      return;
    }

    const recordA = await findNodeById(body.paperA_id);
    const recordB = await findNodeById(body.paperB_id);
    if (!recordA || !recordB) {
      res.status(404).json({ error: 'One or both papers were not found' });
      return;
    }

    const paperA = recordA.node;
    const paperB = recordB.node;
    const deterministic = computeDeterministicSynthesis(paperA, paperB);
    if (deterministic.result === 'NO_SYNTHESIS') {
      res.status(200).json(deterministic);
      return;
    }

    let pdfA = null;
    let pdfB = null;
    if (process.env.ENABLE_PDF_ANALYSIS === 'true') {
      pdfA = await fetchTemporaryPdfText(paperA.id);
      pdfB = await fetchTemporaryPdfText(paperB.id);
    }

    const useLLM = Boolean(process.env.HF_API_KEY);
    if (!useLLM) {
      res.status(200).json(deterministic);
      return;
    }

    const paperAContent = [`Title: ${paperA.title}`, `Abstract: ${paperA.abstract}`, `Categories: ${paperA.categories.join(', ')}`, `Tags: ${(paperA.tags || []).join(', ')}`];
    const paperBContent = [`Title: ${paperB.title}`, `Abstract: ${paperB.abstract}`, `Categories: ${paperB.categories.join(', ')}`, `Tags: ${(paperB.tags || []).join(', ')}`];
    if (pdfA) paperAContent.push(`PDF text snippet: ${pdfA.slice(0, 1200)}`);
    if (pdfB) paperBContent.push(`PDF text snippet: ${pdfB.slice(0, 1200)}`);
    const userPrompt = `Paper A:\n${paperAContent.join('\n')}\n\nPaper B:\n${paperBContent.join('\n')}`;
    const completion = await callOptionalLLM(STRICT_PROMPT, userPrompt);

    if (completion) {
      try {
        const parsed = JSON.parse(completion.replace(/\n/g, ''));
        if (validateNoNewConcepts(parsed, paperA, paperB)) {
          res.status(200).json(parsed);
          return;
        }
      } catch (err) {
        console.warn('LLM output parse failed', err.message);
      }
    }

    res.status(200).json(deterministic);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Synthesis engine failed', detail: err.message });
  }
}
