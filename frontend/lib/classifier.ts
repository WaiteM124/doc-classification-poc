/**
 * TypeScript TF-IDF + Logistic Regression classifier.
 *
 * Loads model_weights.json (exported by scripts/generate_corpus.py) and
 * performs inference natively in Next.js Route Handlers — no Python runtime needed.
 *
 * This is the Vercel-native path. The Python FastAPI backend (backend/main.py)
 * still works for local development via uvicorn.
 */

import path from "path";
import fs from "fs";

export interface ModelWeights {
  vocabulary: Record<string, number>;
  idf: number[];
  coef: number[][];
  intercept: number[];
  classes: string[];
  tfidf_params: { sublinear_tf: boolean; ngram_range: [number, number] };
}

export interface ClassifierResult {
  predicted_class: string;
  raw_scores: Record<string, number>;
  calibrated_scores: Record<string, number>;
  top2: [string, number][];
}

let _weights: ModelWeights | null = null;

export function loadWeights(): ModelWeights {
  if (_weights) return _weights;
  const p = path.join(process.cwd(), "public", "model_weights.json");
  _weights = JSON.parse(fs.readFileSync(p, "utf-8")) as ModelWeights;
  return _weights;
}

/** Tokenise text the same way sklearn does with token_pattern=r'(?u)\b[a-zA-Z][a-zA-Z0-9]+\b' */
function tokenize(text: string): string[] {
  const matches = text.match(/\b[a-zA-Z][a-zA-Z0-9]+\b/g);
  return matches ? matches.map((t) => t.toLowerCase()) : [];
}

/** Build TF-IDF feature vector (sparse, returned as dense array). */
function tfidf(text: string, weights: ModelWeights): number[] {
  const tokens = tokenize(text);
  const vocab = weights.vocabulary;
  const idf = weights.idf;
  const nFeatures = idf.length;
  const tf: number[] = new Array(nFeatures).fill(0);
  const [minN, maxN] = weights.tfidf_params.ngram_range;

  // Count term frequencies for all n-grams
  for (let n = minN; n <= maxN; n++) {
    for (let i = 0; i <= tokens.length - n; i++) {
      const gram = tokens.slice(i, i + n).join(" ");
      const idx = vocab[gram];
      if (idx !== undefined) {
        tf[idx] += 1;
      }
    }
  }

  // Apply sublinear TF + IDF
  const result: number[] = new Array(nFeatures).fill(0);
  let norm = 0;
  for (let i = 0; i < nFeatures; i++) {
    if (tf[i] > 0) {
      const val = (1 + Math.log(tf[i])) * idf[i];
      result[i] = val;
      norm += val * val;
    }
  }

  // L2 normalise
  if (norm > 0) {
    const sqrtNorm = Math.sqrt(norm);
    for (let i = 0; i < nFeatures; i++) {
      result[i] /= sqrtNorm;
    }
  }

  return result;
}

/** Softmax over an array of log-odds scores. */
function softmax(scores: number[]): number[] {
  const max = Math.max(...scores);
  const exps = scores.map((s) => Math.exp(s - max));
  const sum = exps.reduce((a, b) => a + b, 0);
  return exps.map((e) => e / sum);
}

/**
 * Simple Platt scaling approximation using the trained LR weights.
 * Since we don't have the actual calibrated sigmoid params in JSON,
 * we apply a mild temperature scaling (T=1.5) to soften overconfident scores —
 * this approximates the calibration effect we see from sklearn's Platt wrapper.
 */
function plattScale(probs: number[]): number[] {
  const T = 1.5; // temperature — softens peaks
  const logits = probs.map((p) => Math.log(Math.max(p, 1e-10) / Math.max(1 - p, 1e-10)) / T);
  return softmax(logits);
}

export function classify(text: string): ClassifierResult {
  const weights = loadWeights();
  const features = tfidf(text, weights);

  // LR decision function: coef @ features + intercept
  const rawLogits: number[] = weights.classes.map((_, i) => {
    let score = weights.intercept[i];
    const row = weights.coef[i];
    for (let j = 0; j < features.length; j++) {
      if (features[j] !== 0) {
        score += row[j] * features[j];
      }
    }
    return score;
  });

  const rawProbs = softmax(rawLogits);
  const calProbs = plattScale(rawProbs);

  const rawScores: Record<string, number> = {};
  const calScores: Record<string, number> = {};
  weights.classes.forEach((cls, i) => {
    rawScores[cls] = rawProbs[i];
    calScores[cls] = calProbs[i];
  });

  const sorted = [...weights.classes]
    .map((cls) => [cls, calScores[cls]] as [string, number])
    .sort((a, b) => b[1] - a[1]);

  return {
    predicted_class: sorted[0][0],
    raw_scores: rawScores,
    calibrated_scores: calScores,
    top2: sorted.slice(0, 2),
  };
}
