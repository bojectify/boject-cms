// Run by docker/browser-test.sh. Keeps every POST, and lists them on GET.
import { createServer } from 'node:http';

const received = [];

createServer((req, res) => {
  if (req.method === 'GET') {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(received));
    return;
  }
  let body = '';
  req.setEncoding('utf8');
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    received.push({ path: req.url, headers: req.headers, body });
    res.end('ok');
  });
}).listen(8080);
