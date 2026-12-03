// A pretend model server for the tests. `script` is a list of replies, one per request; each reply is
// {text} or {calls:[{name,args}]}, and `seen` keeps every request body.
import http from 'node:http';

export async function mock({ kind = 'ollama', script = [], capabilities = ['completion', 'tools'], status = null }) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      const json = body ? JSON.parse(body) : null;
      if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'test:1b', size: 1e9 }, { name: 'nomic-embed', size: 1 }] }));
      if (req.url === '/api/show') return res.end(JSON.stringify({ capabilities }));
      if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'test-model' }] }));
      if (req.url === '/api/pull') { res.write('{"status":"pulling","total":100,"completed":50}\n'); return setTimeout(() => res.end('{"status":"success"}\n'), 30); }
      seen.push(json);
      const bad = status?.(json);
      if (bad) { res.writeHead(bad.code, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ error: bad.error })); }
      const step = script.shift() ?? { text: 'out of script' };
      const pieces = (step.text ?? '').match(/[\s\S]{1,5}/g) ?? [];
      if (kind === 'ollama') {
        for (const p of pieces) res.write(JSON.stringify({ message: { role: 'assistant', content: p } }) + '\n');
        if (step.calls) res.write(JSON.stringify({ message: { role: 'assistant', content: '', tool_calls: step.calls.map(c => ({ function: { name: c.name, arguments: c.args } })) } }) + '\n');
        return res.end(JSON.stringify({ message: { role: 'assistant', content: '' }, done: true }) + '\n');
      }
      const send = delta => res.write(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`);
      for (const p of pieces) send({ content: p });
      (step.calls ?? []).forEach((c, index) => {
        const args = JSON.stringify(c.args);
        send({ tool_calls: [{ index, id: `call_${index}`, type: 'function', function: { name: c.name, arguments: '' } }] });
        for (const p of args.match(/[\s\S]{1,4}/g)) send({ tool_calls: [{ index, function: { arguments: p } }] });
      });
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  return { url: `http://127.0.0.1:${server.address().port}`, seen, script, close: () => new Promise(ok => server.close(ok)) };
}
