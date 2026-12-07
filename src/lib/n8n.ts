/**
 * Call the user's own n8n instance to run a backend job (send an email, look
 * something up, use AI…) using credentials they've already connected in n8n.
 *
 * Wire this up by asking Claude to "attach n8n" — the awesomate-app-builder
 * skill builds the workflow on the user's n8n and sets N8N_WEBHOOK_URL (+ a
 * shared secret) as encrypted env vars via the awesomate-credentials flow. If
 * N8N_WEBHOOK_URL is unset, callWorkflow() no-ops so local dev never crashes.
 */

const WEBHOOK_URL = process.env.N8N_WEBHOOK_URL ?? '';
const WEBHOOK_SECRET = process.env.N8N_WEBHOOK_SECRET ?? '';
const TIMEOUT_MS = Number(process.env.N8N_WEBHOOK_TIMEOUT_MS ?? 10_000);

export interface WorkflowResult {
  ok: boolean;
  status: number;
  /** Parsed JSON body if the workflow returned JSON, else the raw text. */
  data: unknown;
  /** Set when the call could not be made (not configured, timeout, network). */
  error?: string;
}

/**
 * POST a payload to the attached n8n webhook. Never throws — returns a typed
 * result so callers can degrade gracefully (a backend job failing should not
 * 500 the whole request). The shared secret goes in a header so the webhook
 * isn't world-callable.
 */
export async function callWorkflow(payload: unknown): Promise<WorkflowResult> {
  if (!WEBHOOK_URL) {
    return { ok: false, status: 0, data: null, error: 'n8n not attached (N8N_WEBHOOK_URL unset)' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (WEBHOOK_SECRET) headers['X-Awesomate-Webhook-Secret'] = WEBHOOK_SECRET;

    const res = await fetch(WEBHOOK_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload ?? {}),
      signal: controller.signal,
    });
    const text = await res.text();
    let data: unknown = text;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      /* non-JSON response — keep raw text */
    }
    return { ok: res.ok, status: res.status, data };
  } catch (err) {
    const aborted = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: 0,
      data: null,
      error: aborted ? `n8n webhook timed out after ${TIMEOUT_MS}ms` : (err instanceof Error ? err.message : 'network error'),
    };
  } finally {
    clearTimeout(timer);
  }
}
