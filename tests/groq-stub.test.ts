/**
 * Exercises the Groq integration against a local stub (no key or network needed). It checks the
 * OpenAI-compatible requests this app sends and how replies and streams are consumed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

const seen: Array<{ url: string; auth: string | undefined; body: any }> = [];
const stub = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const body = JSON.parse(raw || '{}');
    seen.push({ url: req.url ?? '', auth: req.headers.authorization, body });
    if (body.stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Hello ' } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'India!' } }] })}\n\n`);
      res.end('data: [DONE]\n\n');
      return;
    }
    res.setHeader('content-type', 'application/json');
    res.end(
      JSON.stringify({
        choices: [{ message: { content: '{"ok":true}' } }],
      })
    );
  });
});

test('structured JSON and SSE streaming work against Groq-compatible endpoint', async () => {
  await new Promise<void>((r) => stub.listen(0, r));
  const { port } = stub.address() as { port: number };
  process.env.GROQ_BASE_URL = `http://localhost:${port}/openai/v1`;
  process.env.GROQ_API_KEY = 'gsk-stub-key';
  const { generateStructuredJson, streamTextInteraction } = await import(
    '../src/server/lib/groqClient.ts'
  );

  const out = await generateStructuredJson<{ ok: boolean }>({
    input: 'hi',
    systemInstruction: 'test',
    schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
  });
  assert.equal(out.ok, true);
  assert.equal(seen[0].url, '/openai/v1/chat/completions');
  assert.equal(seen[0].auth, 'Bearer gsk-stub-key');
  assert.equal(seen[0].body.response_format.type, 'json_object');

  let streamed = '';
  for await (const chunk of streamTextInteraction({
    input: 'greet',
    systemInstruction: 'test',
  })) {
    streamed += chunk;
  }
  assert.equal(streamed, 'Hello India!');
  assert.equal(seen[1].body.stream, true);

  stub.close();
});
