// AI request validation (RR-05). Strict size/shape checks before anything
// reaches the Gemini prompt: malformed input is a 400, never a 500, and
// prompt-bound fields are capped so one request cannot drain the owner's key.

export const LIMITS = {
  customInstructions: 2000,
  instructions: 2000,
  sectionTitle: 300,
  sectionContent: 20000,
  repoContextJson: 10000,
  tone: 64,
  analysisString: 2000,
  existingReadme: 6000,
  arrayItems: 100,
  arrayItem: 200,
  packageManifestJson: 20000,
} as const;

const ALLOWED_TONES = new Set([
  'modern-engineering', 'professional', 'friendly', 'minimal', 'detailed', 'playful', 'technical',
]);

function isBoundedString(v: unknown, max: number, required = false): v is string {
  if (v === undefined) return !required;
  return typeof v === 'string' && v.length <= max && (!required || v.trim().length > 0);
}
function isBoundedStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.length <= LIMITS.arrayItems &&
    v.every((x) => typeof x === 'string' && x.length <= LIMITS.arrayItem);
}
function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e12;
}

/** Returns an error message, or null when the analysis is safe to use. */
export function validateAnalysis(a: any): string | null {
  if (!a || typeof a !== 'object' || Array.isArray(a)) return 'Repository analysis data is required';
  for (const field of ['url', 'owner', 'repo', 'fullName', 'description', 'defaultBranch', 'primaryLanguage', 'license'] as const) {
    if (!isBoundedString(a[field], LIMITS.analysisString, true)) return `analysis.${field} must be a non-empty string (max ${LIMITS.analysisString} chars)`;
  }
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,38})$/.test(a.owner)) return 'analysis.owner is invalid';
  if (!/^[A-Za-z0-9._-]+$/.test(a.repo) || a.repo.length > 100) return 'analysis.repo is invalid';
  for (const field of ['stars', 'forks', 'openIssues'] as const) {
    if (!isFiniteNumber(a[field])) return `analysis.${field} must be a number`;
  }
  for (const field of ['topics', 'fileTree', 'detectedStack'] as const) {
    if (!isBoundedStringArray(a[field])) return `analysis.${field} must be an array of short strings`;
  }
  if (a.existingReadme !== undefined && !isBoundedString(a.existingReadme, LIMITS.existingReadme)) {
    return `analysis.existingReadme exceeds ${LIMITS.existingReadme} chars`;
  }
  if (a.packageManifest !== undefined) {
    if (!a.packageManifest || typeof a.packageManifest !== 'object' || Array.isArray(a.packageManifest)) {
      return 'analysis.packageManifest must be an object';
    }
    if (JSON.stringify(a.packageManifest).length > LIMITS.packageManifestJson) {
      return `analysis.packageManifest exceeds ${LIMITS.packageManifestJson} chars`;
    }
  }
  return null;
}

export function validateGenerateBody(body: any): string | null {
  if (!body || typeof body !== 'object') return 'Request body is required';
  const analysisError = validateAnalysis(body.analysis);
  if (analysisError) return analysisError;
  if (body.tone !== undefined && (typeof body.tone !== 'string' || body.tone.length > LIMITS.tone || !ALLOWED_TONES.has(body.tone))) {
    return 'tone is not an allowed value';
  }
  if (!isBoundedString(body.customInstructions, LIMITS.customInstructions)) {
    return `customInstructions exceeds ${LIMITS.customInstructions} chars`;
  }
  return null;
}

export function validateRewriteBody(body: any): string | null {
  if (!body || typeof body !== 'object') return 'Request body is required';
  if (!isBoundedString(body.sectionTitle, LIMITS.sectionTitle, true)) return 'Section title is required (max 300 chars)';
  if (!isBoundedString(body.sectionContent, LIMITS.sectionContent, true)) return `Section content is required (max ${LIMITS.sectionContent} chars)`;
  if (!isBoundedString(body.instructions, LIMITS.instructions)) return `instructions exceeds ${LIMITS.instructions} chars`;
  if (body.repoContext !== undefined) {
    let json: string;
    try { json = JSON.stringify(body.repoContext) || ''; } catch { return 'repoContext is not serialisable'; }
    if (json.length > LIMITS.repoContextJson) return `repoContext exceeds ${LIMITS.repoContextJson} chars`;
  }
  return null;
}

/** PayPal order IDs: single token, no path/query smuggling (RR-08). */
export function isValidOrderId(v: unknown): v is string {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{4,64}$/.test(v);
}
