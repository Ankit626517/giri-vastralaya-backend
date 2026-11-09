import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import test from 'node:test';

test('Network Guard: rejects outgoing http requests to external hosts', () => {
  assert.throws(
    () => {
      http.get('http://api.example.com/v1/resource');
    },
    (err) => {
      return (
        err.message.includes('[Network Guard]') &&
        err.message.includes('external host "api.example.com"')
      );
    },
  );
});

test('Network Guard: rejects outgoing https requests to external hosts (e.g. AWS S3)', () => {
  assert.throws(
    () => {
      https.get('https://s3.ap-south-1.amazonaws.com/test-bucket');
    },
    (err) => {
      return (
        err.message.includes('[Network Guard]') &&
        err.message.includes('external host "s3.ap-south-1.amazonaws.com"')
      );
    },
  );
});

test('Network Guard: rejects outgoing raw TCP socket connections to external hosts', () => {
  assert.throws(
    () => {
      net.connect({ host: '93.184.216.34', port: 443 });
    },
    (err) => {
      return (
        err.message.includes('[Network Guard]') &&
        err.message.includes('external host "93.184.216.34"')
      );
    },
  );
});

test('Network Guard: permits local loopback connections without throwing', async () => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  try {
    const responseText = await new Promise((resolve, reject) => {
      http
        .get(`http://127.0.0.1:${port}/`, (res) => {
          let data = '';
          res.on('data', (chunk) => {
            data += chunk;
          });
          res.on('end', () => resolve(data));
        })
        .on('error', reject);
    });

    assert.equal(responseText, 'ok');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

