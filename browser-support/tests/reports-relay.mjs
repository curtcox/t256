// A stand-in for subetha.us that takes reports for one topic and opens each as its owner would.
import { webcrypto } from 'node:crypto';

const { subtle } = webcrypto;
const curve = { name: 'ECDH', namedCurve: 'P-256' };
const bytes = text => Buffer.from(text, 'base64url');

/** Open a compact JWE: ECDH-ES with A256GCM (RFC 7518 §4.6). */
async function open(privateKey, sealed) {
  const [header, , iv, body, tag] = sealed.split('.');
  const { epk } = JSON.parse(bytes(header));
  const shared = await subtle.deriveBits({ name: 'ECDH', public: await subtle.importKey('jwk', epk, curve, false, []) }, privateKey, 256);
  const number = value => { const out = Buffer.alloc(4); out.writeUInt32BE(value); return out; };
  const alg = Buffer.from('A256GCM');
  const secret = await subtle.digest('SHA-256', Buffer.concat([number(1), Buffer.from(shared), number(alg.length), alg, number(0), number(0), number(256)]));
  const key = await subtle.importKey('raw', secret, 'AES-GCM', false, ['decrypt']);
  return Buffer.from(await subtle.decrypt({ name: 'AES-GCM', iv: bytes(iv), additionalData: Buffer.from(header) }, key, Buffer.concat([bytes(body), bytes(tag)]))).toString();
}

export async function reportsRelay() {
  const pair = await subtle.generateKey(curve, true, ['deriveBits']);
  const { x, y } = await subtle.exportKey('jwk', pair.publicKey);
  const setting = { topic: '@example/t256-reports', key: { kty: 'EC', crv: 'P-256', x, y }, days: 14 };
  const requests = [], reports = [];
  const receive = async body => {
    const { id, sealed, topic } = JSON.parse(body);
    if (topic !== setting.topic) return { status: 404, body: { error: 'not_found' } };
    reports.push(await open(pair.privateKey, sealed));
    return { status: 201, body: { id, expires: Math.floor(Date.now() / 1000) + 14 * 86400 } };
  };
  const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' };
  /** Answer a browser context's requests to subetha.us; none reaches the real one. */
  const attach = context => context.route('https://subetha.us/**', async route => {
    const request = route.request();
    requests.push(`${request.method()} ${request.url()}`);
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const answer = await receive(request.postData());
    return route.fulfill({ status: answer.status, headers, json: answer.body });
  });
  return { setting, requests, reports, receive, attach };
}
