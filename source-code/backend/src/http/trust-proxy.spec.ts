import express from 'express';
import request from 'supertest';
import { trustPrivateProxies } from './trust-proxy';

function appWithIp() {
  const app = express();
  trustPrivateProxies(app);
  app.get('/ip', (req, res) => {
    res.json({ ip: req.ip });
  });
  return app;
}

describe('client IP behind our reverse proxy (trust private proxies only)', () => {
  it('a request through a trusted proxy (here loopback) uses the forwarded client IP', async () => {
    const res = await request(appWithIp())
      .get('/ip')
      .set('X-Forwarded-For', '203.0.113.7');
    expect((res.body as { ip: string }).ip).toBe('203.0.113.7');
  });

  it('a client-sent X-Forwarded-For before the real address is ignored (right-most untrusted wins)', async () => {
    // nginx appends the peer it saw: "<whatever the client sent>, <real client>"
    const res = await request(appWithIp())
      .get('/ip')
      .set('X-Forwarded-For', '6.6.6.6, 203.0.113.7');
    expect((res.body as { ip: string }).ip).toBe('203.0.113.7');
  });

  it('a direct public peer is not trusted, so its own X-Forwarded-For is never used', () => {
    const app = appWithIp();
    const trusted = app.get('trust proxy fn') as (
      addr: string,
      i: number,
    ) => boolean;
    expect(trusted('203.0.113.9', 0)).toBe(false);
    expect(trusted('8.8.8.8', 0)).toBe(false);
    // our nginx on the docker / private network, and loopback
    expect(trusted('172.18.0.5', 0)).toBe(true);
    expect(trusted('10.0.0.4', 0)).toBe(true);
    expect(trusted('192.168.1.20', 0)).toBe(true);
    expect(trusted('127.0.0.1', 0)).toBe(true);
  });
});
