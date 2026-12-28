/**
 * Exercises the Gemini integration against a local stub (no key or network needed). It checks the
 * requests this app sends and how replies are consumed; it does not test Google's service.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const seen: Array<{ url: string; body: any }> = [];
const stub = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const body = JSON.parse(raw || '{}');
    seen.push({ url: req.url ?? '', body });
    res.setHeader('content-type', 'application/json');
    if (req.url?.includes('Embed')) {
      const n = body.requests?.length ?? 1;
      res.end(JSON.stringify({ embeddings: Array.from({ length: n }, (_, i) => ({ values: [1, i] })) }));
      return;
    }
    res.end(JSON.stringify({
      id: 'x', status: 'completed',
      steps: [{ type: 'model_output', content: [{ type: 'text', text: '{"ok":true}' }] }],
    }));
  });
});

test('embeddings return one vector per text; structured output is parsed', async () => {
  await new Promise<void>((r) => stub.listen(0, r));
  const { port } = stub.address() as { port: number };
  process.env.GOOGLE_GEMINI_BASE_URL = `http://localhost:${port}`;
  process.env.GEMINI_API_KEY = 'stub-key';
  const { embedTexts, generateStructuredJson } = await import('../src/server/lib/geminiClient.ts');

  const vectors = await embedTexts(['red fort', 'taj mahal', 'kerala beach']);
  assert.equal(vectors.length, 3);
  assert.equal(seen[0].body.requests.length, 3, 'one embed request per destination');

  const out = await generateStructuredJson<{ ok: boolean }>({
    input: 'hi', systemInstruction: 'test', schema: { type: 'object' },
  });
  assert.equal(out.ok, true);
  stub.close();
});
