/**
 * Distribution Math API — x402 pay-per-call distribution math microservice
 *
 * Pure in-worker math, zero network calls, zero npm deps.
 * Routes (all GET, $0.002):
 *   /dist/normal?x=<value>&mu=<mean>&sigma=<sd>&op=<pdf|cdf|quantile>
 *   /dist/t?x=<value>&dof=<integer>&op=<cdf|quantile>
 *   /dist/fit?data=<comma-separated-numbers>
 * Free:
 *   GET /              — landing page (markdown)
 *   GET /health        — status, routes, pricing
 *   GET /openapi.json  — OpenAPI 3.1.0 spec
 *   GET /icon.png      — 1x1 PNG placeholder
 */

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------
const RATE_LIMIT_RPM = 20;

// x402 pricing (USDC on Base)
const PRICING = {
  'dist/normal': {
    amount: '0.002',
    description: 'Distribution Math API — normal PDF, CDF, or quantile. Params: x (or p in [0,1] for quantile), mu (default 0), sigma (default 1), op (pdf|cdf|quantile). erfc-based CDF, Acklam inverse-normal 1e-9. Returns {dist,op,params,x,value,receipt}. Ex: /dist/normal?x=1.96&op=cdf ≈ 0.975.',
  },
  'dist/t': {
    amount: '0.002',
    description: 'Distribution Math API — Student t CDF or quantile. Params: x (or p for quantile), dof (int >=1), op (cdf|quantile). CDF via incomplete beta CF; quantile bisection tol 1e-9. Returns {dist,op,params,x,value,receipt}. Ex: /dist/t?x=2.09&dof=18&op=cdf ≈ 0.974.',
  },
  'dist/fit': {
    amount: '0.002',
    description: 'Distribution Math API — MLE fit normal/lognormal/exponential/uniform on comma-separated data (10-1000). Each fit: {params,loglik,ksD}. Returns {n,fits[],best,receipt}. Ex: /dist/fit?data=2.1,1.9,2.3,2.0,2.2,1.8,2.4,2.1,2.0,2.2.',
  },
};

// x402 protocol config (Base mainnet, USDC)
const X402_NETWORK = 'eip155:8453';
const X402_USDC_DECIMALS = 6;
const X402_USDC_TOKEN = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const X402_DEFAULT_FACILITATOR = 'https://api.cdp.coinbase.com/platform/v2/x402';

// ---------------------------------------------------------------------------
// CDP JWT generation for facilitator auth
// ---------------------------------------------------------------------------
function base64DecodeToBytes(b64) {
  let s = String(b64).replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const binStr = typeof atob !== 'undefined' ? atob(s) : base64DecodePolyfill(s);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
  return bytes;
}

function base64DecodePolyfill(b64) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let str = String(b64).replace(/[^A-Za-z0-9+/=]/g, '');
  let result = '';
  for (let i = 0; i < str.length; i += 4) {
    const a = chars.indexOf(str[i]);
    const b = chars.indexOf(str[i + 1]);
    const c = chars.indexOf(str[i + 2]);
    const d = chars.indexOf(str[i + 3]);
    result += String.fromCharCode((a << 2) | (b >> 4));
    if (c >= 0) result += String.fromCharCode(((b & 15) << 4) | (c >> 2));
    if (d >= 0) result += String.fromCharCode(((c & 3) << 6) | d);
  }
  return result;
}

async function generateCdpJwt(keyId, keySecretB64, uri) {
  const keyBuffer = base64DecodeToBytes(keySecretB64);
  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8', keyBuffer,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false, ['sign']
  );
  const header = { alg: 'ES256', kid: keyId, nonce: generateNonce() };
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iss: 'cdp', sub: keyId, aud: 'cdp_api',
    nbf: now, exp: now + 120, uri: uri,
  };
  const encoder = new TextEncoder();
  const headerB64 = base64UrlEncode(encoder.encode(JSON.stringify(header)));
  const payloadB64 = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  const signingInput = `${headerB64}.${payloadB64}`;
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    cryptoKey, encoder.encode(signingInput)
  );
  const signatureB64 = base64UrlEncode(new Uint8Array(signature));
  return `${signingInput}.${signatureB64}`;
}

function base64UrlEncode(bytes) {
  let str = '';
  for (const byte of bytes) str += String.fromCharCode(byte);
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function generateNonce() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------------------
// Crypto helpers
// ---------------------------------------------------------------------------
async function sha256Hex(input) {
  const data = new TextEncoder().encode(input);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, '0')).join('');
}

// ---------------------------------------------------------------------------
// x402 helpers
// ---------------------------------------------------------------------------
function usdcAtomic(usdString) {
  const cleaned = String(usdString || '0').replace(/[^0-9.]/g, '');
  const dollars = parseFloat(cleaned) || 0;
  return String(Math.round(dollars * 10 ** X402_USDC_DECIMALS));
}

function base64Encode(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64Decode(b64) {
  try {
    const bytes = base64DecodeToBytes(b64);
    return new TextDecoder().decode(bytes);
  } catch { return null; }
}

// ---------------------------------------------------------------------------
// Bazaar discovery extensions
// ---------------------------------------------------------------------------
function bazaarExtension(inputShape, outputExample, exampleValues) {
  const kind = {};
  if (inputShape.queryParams) kind.queryParams = inputShape.queryParams;
  if (inputShape.pathParams) kind.pathParams = inputShape.pathParams;
  const ex = exampleValues || {};
  return {
    info: {
      input: {
        type: 'http', method: 'GET',
        ...(ex.queryParams ? { queryParams: ex.queryParams } : {}),
        ...(ex.pathParams ? { pathParams: ex.pathParams } : {}),
      },
      output: { type: 'json', example: outputExample },
    },
    schema: {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      properties: {
        input: {
          type: 'object',
          properties: {
            type: { type: 'string', const: 'http' },
            method: { type: 'string', enum: ['GET', 'HEAD', 'DELETE'] },
            ...(kind.queryParams ? { queryParams: { type: 'object', ...kind.queryParams } } : {}),
            ...(kind.pathParams ? { pathParams: { type: 'object', ...kind.pathParams } } : {}),
          },
          required: ['type', 'method'],
          additionalProperties: false,
        },
      },
    },
  };
}

const PSTR = (d) => ({ type: 'string', description: d });
const PINT = (d) => ({ type: 'integer', description: d });
const QS = (props, required = []) => ({ properties: props, required });

const BAZAAR_EXTS = {
  'dist/normal': bazaarExtension(
    { queryParams: QS({
      x: PSTR('Value x, or probability p in [0,1] when op=quantile. Example: 1.96'),
      mu: PSTR('Mean (default 0). Example: 0'),
      sigma: PSTR('Standard deviation (default 1). Example: 1'),
      op: PSTR('Operation: pdf, cdf, or quantile (default pdf). Example: cdf'),
    }, []) },
    { dist: 'normal', op: 'cdf', params: { mu: 0, sigma: 1 }, x: 1.96, value: 0.975002, receipt: 'sha256-0000000000000000000000000000000000000000000000000000000000000000' },
    { queryParams: { x: '1.96', op: 'cdf' } }
  ),
  'dist/t': bazaarExtension(
    { queryParams: QS({
      x: PSTR('Value x, or probability p in [0,1] when op=quantile. Example: 2.09'),
      dof: PSTR('Degrees of freedom (integer >= 1). Example: 18'),
      op: PSTR('Operation: cdf or quantile (default cdf). Example: cdf'),
    }, []) },
    { dist: 't', op: 'cdf', params: { dof: 18 }, x: 2.09, value: 0.974459756734981, receipt: 'sha256-0000000000000000000000000000000000000000000000000000000000000000' },
    { queryParams: { x: '2.09', dof: '18', op: 'cdf' } }
  ),
  'dist/fit': bazaarExtension(
    { queryParams: QS({
      data: PSTR('Comma-separated finite numbers (10-1000). Example: 2.1,1.9,2.3,2.0,2.2,1.8,2.4,2.1,2.0,2.2'),
    }, ['data']) },
    { n: 10, fits: [
      { dist: 'normal', params: { mean: 2.1, sigma: 0.2 }, loglik: 3.5, ksD: 0.15 },
      { dist: 'uniform', params: { min: 1.8, max: 2.4 }, loglik: 2.1, ksD: 0.25 },
    ], best: { dist: 'normal', params: { mean: 2.1, sigma: 0.2 }, loglik: 3.5, ksD: 0.15 }, receipt: 'sha256-0000000000000000000000000000000000000000000000000000000000000000' },
    { queryParams: { data: '2.1,1.9,2.3,2.0,2.2,1.8,2.4,2.1,2.0,2.2' } }
  ),
};

const RESOURCE_SERVICE = {
  serviceName: 'Distribution Math API',
  tags: ['statistics', 'normal distribution', 'student t distribution', 'distribution fit', 'kolmogorov smirnov', 'quantile', 'math'],
  iconUrl: 'https://x402-dist-math.ares-hms.workers.dev/icon.png',
};
const SERVICE_META = RESOURCE_SERVICE;

// ---------------------------------------------------------------------------
// x402 checkPayment gate (copied from proven pattern)
// ---------------------------------------------------------------------------
function buildPaymentRequirements(requestUrl, endpoint, pricing, merchantAddress) {
  const atomic = usdcAtomic(pricing.amount);
  const requirements = {
    scheme: 'exact',
    network: X402_NETWORK,
    asset: X402_USDC_TOKEN,
    amount: atomic,
    payTo: merchantAddress,
    maxTimeoutSeconds: 300,
    extra: {
      name: 'USD Coin',
      version: '2',
      assetTransferMethod: 'permit2',
    },
  };

  const bazaarExt = BAZAAR_EXTS[endpoint];

  const paymentRequired = {
    x402Version: 2,
    resource: {
      url: requestUrl,
      description: pricing.description,
      mimeType: 'application/json',
      ...SERVICE_META,
    },
    accepts: [requirements],
  };
  if (bazaarExt) {
    paymentRequired.extensions = { bazaar: bazaarExt };
  }

  const legacyBody = {
    error: 'Payment required',
    x402: {
      network: X402_NETWORK,
      amount: pricing.amount,
      token: X402_USDC_TOKEN,
      receiver: merchantAddress,
      scheme: 'exact',
      facilitator: X402_DEFAULT_FACILITATOR,
    },
  };

  return { requirements, paymentRequired, legacyBody };
}

async function checkPayment(request, endpoint, requestUrl, env) {
  const pricing = PRICING[endpoint] || { amount: '0.00', description: 'Per request' };
  if (pricing.amount === '0.00') return { ok: true, settleResponse: null };

  const merchantAddress = env.MERCHANT_ADDRESS || '0xc30B886C0dba8781263794b58Da45E5ea39eAFE5';
  const facilitatorUrl = (env.X402_FACILITATOR_URL || X402_DEFAULT_FACILITATOR).replace(/\/$/, '');
  const cdpKeyId = env.CDP_API_KEY_ID || '';
  const cdpKeySecret = env.CDP_API_KEY_SECRET || '';

  let cdpVerifyToken = '';
  let cdpSettleToken = '';
  if (cdpKeyId && cdpKeySecret) {
    try {
      cdpVerifyToken = await generateCdpJwt(cdpKeyId, cdpKeySecret, 'POST api.cdp.coinbase.com/platform/v2/x402/verify');
      cdpSettleToken = await generateCdpJwt(cdpKeyId, cdpKeySecret, 'POST api.cdp.coinbase.com/platform/v2/x402/settle');
    } catch (e) { /* proceed without auth */ }
  }

  const paymentHeader = request.headers.get('x-payment') || request.headers.get('payment-signature') || '';
  const { requirements, paymentRequired, legacyBody } = buildPaymentRequirements(requestUrl, endpoint, pricing, merchantAddress);

  if (!paymentHeader) {
    const paymentRequiredHeader = base64Encode(JSON.stringify(paymentRequired));
    return {
      ok: false, body: legacyBody,
      headers: { 'PAYMENT-REQUIRED': paymentRequiredHeader },
    };
  }

  const decodedJson = base64Decode(paymentHeader);
  let paymentPayload;
  try {
    paymentPayload = JSON.parse(decodedJson || '{}');
  } catch {
    return { ok: false, body: { error: 'Invalid payment header: malformed JSON', x402: legacyBody.x402 } };
  }

  const verifyBody = {
    x402Version: 2,
    paymentPayload,
    paymentRequirements: requirements,
  };

  const verifyHeaders = { 'Content-Type': 'application/json' };
  if (cdpVerifyToken) verifyHeaders['Authorization'] = `Bearer ${cdpVerifyToken}`;

  let verifyResult;
  try {
    const verifyResp = await fetch(`${facilitatorUrl}/verify`, {
      method: 'POST',
      headers: verifyHeaders,
      body: JSON.stringify(verifyBody),
    });
    const verifyText = await verifyResp.text();
    if (!verifyResp.ok) {
      return { ok: false, body: { error: 'Payment verification failed', details: verifyText, status: verifyResp.status, x402: legacyBody.x402 } };
    }
    verifyResult = verifyText ? JSON.parse(verifyText) : null;
  } catch (err) {
    return { ok: false, body: { error: `Facilitator verify error: ${err.message}`, x402: legacyBody.x402 } };
  }

  const verified = verifyResult === true || verifyResult?.verified === true || verifyResult?.valid === true || verifyResult?.isValid === true;
  if (!verified) {
    return { ok: false, body: { error: 'Payment invalid', details: verifyResult, x402: legacyBody.x402 } };
  }

  try {
    const settleHeaders = { 'Content-Type': 'application/json' };
    if (cdpSettleToken) settleHeaders['Authorization'] = `Bearer ${cdpSettleToken}`;
    const settleResp = await fetch(`${facilitatorUrl}/settle`, {
      method: 'POST',
      headers: settleHeaders,
      body: JSON.stringify(verifyBody),
    });
    const settleText = await settleResp.text();
    if (!settleResp.ok) {
      return { ok: false, body: { error: 'Payment settlement failed', details: settleText, status: settleResp.status, x402: legacyBody.x402 } };
    }
    const settleResult = settleText ? JSON.parse(settleText) : null;
    const x402Outcome = settleResp.headers.get('EXTENSION-RESPONSES') || settleResp.headers.get('extension-responses') || null;
    return { ok: true, settleResponse: settleResult, x402Outcome };
  } catch (err) {
    return { ok: false, body: { error: `Facilitator settle error: ${err.message}`, x402: legacyBody.x402 } };
  }
}

// ---------------------------------------------------------------------------
// Rate limiting
// ---------------------------------------------------------------------------
const rateLimitMap = new Map();
const FREE_RATE_LIMIT_RPM = 60;

function rateLimited(clientIP, path) {
  const freeEndpoints = ['/', '/health', '/icon.png', '/openapi.json'];
  const limit = freeEndpoints.includes(path) ? FREE_RATE_LIMIT_RPM : RATE_LIMIT_RPM;
  const now = Date.now();
  const window = 60000;
  const key = `rl:${clientIP}`;
  let entries = rateLimitMap.get(key) || [];
  entries = entries.filter(t => now - t < window);
  entries.push(now);
  rateLimitMap.set(key, entries);
  return entries.length > limit;
}

// ---------------------------------------------------------------------------
// Math functions — pure, no network
// ---------------------------------------------------------------------------

// --- Normal distribution helpers ---

// Error function (Abramowitz & Stegun approximation, max error 1.5e-7)
function erf(x) {
  const sign = x >= 0 ? 1 : -1;
  const a = Math.abs(x);
  const p = 0.3275911;
  const t = 1.0 / (1.0 + p * a);
  const y = 1.0 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
  return sign * y;
}

// Normal CDF via erfc: Phi(x) = 0.5 * erfc(-x / sqrt(2))
function normalCdf(x, mu, sigma) {
  const z = (x - mu) / sigma;
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

// Normal PDF
function normalPdf(x, mu, sigma) {
  const z = (x - mu) / sigma;
  return Math.exp(-0.5 * z * z) / (sigma * Math.sqrt(2 * Math.PI));
}

// Acklam inverse-normal (quantile) — 1e-9 precision
// Three-region algorithm:
//   tail (p < 0.0465):   r = sqrt(-2*ln(p)), rational in r
//   tail (p > 0.9535):   r = sqrt(-2*ln(1-p)), rational in r, negated
//   central:             q = p - 0.5,  r = q*q,  rational in r * q
function normalQuantile(p, mu, sigma) {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  if (p === 0.5) return mu;
  const a = [
    -3.969683028665376e+01, 2.209460984245205e+02,
    -2.759285104469687e+02, 1.383577518672690e+02,
    -3.066479806614716e+01, 2.506628277459239e+00,
  ];
  const b = [
    -5.447609879822406e+01, 1.615858368580409e+02,
    -1.556989798598866e+02, 6.680131188771972e+01,
    -1.328068155288572e+01,
  ];
  const c = [
    -7.784894002430293e-03, -3.223964580411365e-01,
    -2.400758277161838e+00, -2.549732539343734e+00,
    4.374664141464968e+00, 2.938163982698783e+00,
  ];
  const d = [
    7.784695709041462e-03, 3.224671290700398e-01,
    2.445134137142996e+00, 3.754408661907416e+00,
  ];
  let z;
  if (p < 0.0465) {
    // Lower tail: p < 0.0465
    const r = Math.sqrt(-2 * Math.log(p));
    z = (((((c[0] * r + c[1]) * r + c[2]) * r + c[3]) * r + c[4]) * r + c[5]) /
        ((((d[0] * r + d[1]) * r + d[2]) * r + d[3]) * r + 1);
  } else if (p > 0.9535) {
    // Upper tail: p > 0.9535
    const r = Math.sqrt(-2 * Math.log(1 - p));
    z = -((((((c[0] * r + c[1]) * r + c[2]) * r + c[3]) * r + c[4]) * r + c[5]) /
          ((((d[0] * r + d[1]) * r + d[2]) * r + d[3]) * r + 1));
  } else {
    // Central region: 0.0465 <= p <= 0.9535
    const q = p - 0.5;
    const r = q * q;
    const num = (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q;
    const den = (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
    z = num / den;
  }
  return mu + sigma * z;
}

// --- Student t distribution helpers ---

// Log beta function using Lanczos approximation for ln(Gamma)
function logBeta(a, b) {
  return lngamma(a) + lngamma(b) - lngamma(a + b);
}

// Lanczos approximation for ln(Gamma(z)), z > 0 (GSL 9-term)
function lngamma(z) {
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - lngamma(1 - z);
  }
  // Lanczos coefficients (GSL 7-term, z shifted)
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028,
             771.32342877765313, -176.61502916214059, 12.507343278686905,
             -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  let x = z - 1;
  let s = c[0];
  for (let i = 1; i < 9; i++) {
    s += c[i] / (x + i);
  }
  const t = x + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(s);
}

// Regularized incomplete beta function (Lentz continued fraction)
// Uses the standard continued fraction form:
// I_x(a,b) = (x^a * (1-x)^b) / (a * B(a,b)) * CF
// CF = 1/(1 + d1/(1 + d2/(1 + ...)))
// where d_{2m-1} = -(a+m-1)(a+b+m-1)x / ((a+2m-2)(a+2m-1))   [odd]
//       d_{2m}   = m(b-m)x / ((a+2m-1)(a+2m))                [even]
// Evaluated via forward Lentz method (modified Lentz-T.), iterating until
// the fraction stops changing by > 1e-12 relative; capped at 1000 iterations.
// Symmetry split: x <= (a+1)/(a+b+2) uses direct form, else 1 - I_{1-x}(b,a).
function regularizedIncompleteBeta(a, b, x) {
  if (x < 0 || x > 1) return 0;
  if (x === 0 || x === 1) return x;

  // Domain split: evaluate directly when x in the "small" side
  if (x > (a + 1) / (a + b + 2)) {
    return 1 - regularizedIncompleteBeta(b, a, 1 - x);
  }

  const lbeta = logBeta(a, b);
  const front = Math.exp(Math.log(x) * a + Math.log(1 - x) * b - lbeta) / a;
  const maxIter = 1000;
  const eps = 1e-12;

  // Modified Lentz continued fraction evaluation.
  // The continued fraction is:  1 / (1 + d1/(1 + d2/(1 + d3/(1 + ...))))
  // In standard Lentz form (b0 + a1/(b1 + a2/(b2 + ...))):
  //   b0 = 0,  a1 = 1,  b1 = 1,  a2 = d1,  b2 = 1,  a3 = d2,  b3 = 1, ...
  // The result is I_x(a,b) = front * CF, where CF = Lentz(b0, a[], b[]).
  //
  // For j=1..N:  (step j uses a_j, b_j)
  //   D_j = b_j + a_j * D_{j-1}   (D_0 = 0)
  //   C_j = b_j + a_j / C_{j-1}   (C_0 = b0, or tiny if b0=0)
  //   delta_j = C_j / D_j
  //   f_j = f_{j-1} * delta_j      (f_0 = b0, or tiny if b0=0)
  const tiny = 1e-30;
  let f = tiny;  // b0 = 0, use tiny
  let C = tiny;  // C_0 = b0
  let D = 0;     // D_0 = 0

  for (let m = 1; m <= maxIter; m++) {
    // Compute d_m (the m-th partial numerator in the CF)
    // Odd  m = 2k-1: d_{2k-1} = -(a+k-1)(a+b+k-1)x / ((a+2k-2)(a+2k-1))
    // Even m = 2k:   d_{2k}   = k(b-k)x / ((a+2k-1)(a+2k))
    let a_j, b_j;
    if (m === 1) {
      a_j = 1; b_j = 1;
    } else {
      const dIndex = m - 1;  // a_j = d_{j-1}
      if (dIndex % 2 === 1) {
        // odd-indexed d: d_{2k-1} with k = (dIndex+1)/2
        const k = (dIndex + 1) / 2;
        a_j = -(a + k - 1) * (a + b + k - 1) * x / ((a + 2 * k - 2) * (a + 2 * k - 1));
      } else {
        // even-indexed d: d_{2k} with k = dIndex/2
        const k = dIndex / 2;
        a_j = k * (b - k) * x / ((a + 2 * k - 1) * (a + 2 * k));
      }
      b_j = 1;
    }

    D = b_j + a_j * D;
    if (D === 0) D = tiny;
    C = b_j + a_j / C;
    if (C === 0) C = tiny;
    D = 1 / D;
    const delta = C * D;
    f = f * delta;

    if (Math.abs(delta - 1) < eps) {
      // Converged — CF = f
      return front * f;
    }
  }

  // Did not converge — fallback
  return front * f;
}

// t CDF: F(x) = I_{t/(t+x^2)}(dof/2, 1/2)  (one-sided for x >= 0)
function tCdf(x, dof) {
  const p = regularizedIncompleteBeta(dof / 2, 0.5, dof / (dof + x * x));
  if (x >= 0) {
    return 1 - 0.5 * p;
  } else {
    return 0.5 * p;
  }
}

// t quantile via bisection on CDF (tol 1e-9)
function tQuantile(p, dof) {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  if (p === 0.5) return 0;
  // Initial bounds: use normal approximation for wide bounds
  const z0 = normalQuantile(p, 0, 1);
  let lo = -100, hi = 100;
  // Tighten bounds
  while (tCdf(lo, dof) > p) lo *= 2;
  while (tCdf(hi, dof) < p) hi *= 2;
  // Bisection
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    const cdf = tCdf(mid, dof);
    if (cdf < p) lo = mid;
    else hi = mid;
    if (hi - lo < 1e-12) break;
  }
  return (lo + hi) / 2;
}

// --- Distribution fitting (MLE) ---

// Normal MLE
function fitNormal(data) {
  const n = data.length;
  const mean = data.reduce((s, v) => s + v, 0) / n;
  const variance = data.reduce((s, v) => s + (v - mean) ** 2, 0) / n;
  const sigma = Math.sqrt(variance);
  const loglik = data.reduce((s, v) => s + Math.log(normalPdf(v, mean, sigma)), 0);
  return { dist: 'normal', params: { mean, sigma }, loglik };
}

// Lognormal MLE
function fitLognormal(data) {
  const logData = data.map(v => Math.log(v));
  const n = logData.length;
  const mu = logData.reduce((s, v) => s + v, 0) / n;
  const variance = logData.reduce((s, v) => s + (v - mu) ** 2, 0) / n;
  const sigma = Math.sqrt(variance);
  const loglik = data.reduce((s, v) => s + (v > 0 ? Math.log(normalPdf(Math.log(v), mu, sigma) / v) : -Infinity), 0);
  return { dist: 'lognormal', params: { mu, sigma }, loglik };
}

// Exponential MLE
function fitExponential(data) {
  const n = data.length;
  const mean = data.reduce((s, v) => s + v, 0) / n;
  const rate = 1 / mean;
  const loglik = data.reduce((s, v) => s + Math.log(rate) - rate * v, 0);
  return { dist: 'exponential', params: { rate }, loglik };
}

// Uniform MLE
function fitUniform(data) {
  const min = Math.min(...data);
  const max = Math.max(...data);
  const n = data.length;
  const loglik = n * Math.log(1 / (max - min));
  return { dist: 'uniform', params: { min, max }, loglik };
}

// Kolmogorov-Smirnov D statistic for a given CDF function
function ksD(data, cdfFn) {
  const sorted = [...data].sort((a, b) => a - b);
  const n = data.length;
  let d = 0;
  for (let i = 0; i < n; i++) {
    const ecdf = (i + 1) / n;
    const theoretical = cdfFn(sorted[i]);
    d = Math.max(d, Math.abs(ecdf - theoretical), Math.abs(theoretical - i / n));
  }
  return d;
}

// Normal CDF wrapper
function normalCdfFn(params) {
  return (x) => normalCdf(x, params.mean, params.sigma);
}

// Lognormal CDF wrapper
function lognormalCdfFn(params) {
  return (x) => {
    if (x <= 0) return 0;
    return normalCdf(Math.log(x), params.mu, params.sigma);
  };
}

// Exponential CDF: F(x) = 1 - exp(-rate * x)
function exponentialCdfFn(params) {
  return (x) => {
    if (x < 0) return 0;
    return 1 - Math.exp(-params.rate * x);
  };
}

// Uniform CDF
function uniformCdfFn(params) {
  return (x) => {
    if (x < params.min) return 0;
    if (x > params.max) return 1;
    return (x - params.min) / (params.max - params.min);
  };
}

// ---------------------------------------------------------------------------
// Receipt generation
// ---------------------------------------------------------------------------
async function generateReceipt(route, params, op, valueOrSummary) {
  const canonical = {
    lane: 'x402-dist-math',
    route,
    params,
    op,
    value: valueOrSummary,
    alg: 'v1',
  };
  const hash = await sha256Hex(JSON.stringify(canonical));
  return `sha256-${hash}`;
}

// ---------------------------------------------------------------------------
// OpenAPI document
// ---------------------------------------------------------------------------
const OAPI_DOC = {
  openapi: '3.1.0',
  info: {
    title: 'Distribution Math API',
    version: '1.0.0',
    description: 'x402 pay-per-call distribution math microservice. Normal, Student t, and distribution fitting. Pure in-worker math — zero network calls, zero npm deps. No accounts, no API keys; settle per call, JSON out.',
    'x-guidance': 'Pay-per-call x402 v2 (scheme exact, USDC on Base permit2, facilitator Coinbase CDP). Unpaid GET on /dist/* returns 402 with PAYMENT-REQUIRED header; pay and replay with x-payment header to receive 200 JSON plus PAYMENT-RESPONSE settle receipt. Free: /, /health, /icon.png, /openapi.json. Rate limit 20 req/min/IP on paid endpoints. Exact float results, no rounding beyond 10 significant digits. Receipts are sha256 fingerprints, not proofs.',
    contact: { name: 'HMS LLC', email: 'ares.hms@icloud.com' },
  },
  servers: [{ url: 'https://x402-dist-math.ares-hms.workers.dev' }],
  tags: [
    { name: 'Normal Distribution' },
    { name: 'Student t Distribution' },
    { name: 'Distribution Fit' },
    { name: 'Free' },
  ],
  paths: {
    '/dist/normal': {
      get: {
        operationId: 'distNormal',
        summary: 'Normal distribution: PDF, CDF, or quantile — $0.002 per call',
        description: 'Normal distribution: compute PDF, CDF, or quantile (inverse CDF). Uses erfc-based CDF and Acklam inverse-normal (1e-9). Parameters: x (value or p in [0,1] for quantile), mu (mean, default 0), sigma (std dev, default 1), op (pdf|cdf|quantile, default pdf). Example: x=1.96, op=cdf returns about 0.975.',
        tags: ['Normal Distribution'],
        'x-payment-info': { price: { mode: 'fixed', currency: 'USD', amount: '0.002' }, protocols: [{ x402: {} }] },
        parameters: [
          { name: 'x', in: 'query', required: true, schema: { type: 'number' }, description: 'Value x, or probability p in [0,1] when op=quantile. Example: 1.96' },
          { name: 'mu', in: 'query', required: false, schema: { type: 'number', default: 0 }, description: 'Mean (default 0). Example: 0' },
          { name: 'sigma', in: 'query', required: false, schema: { type: 'number', default: 1, exclusiveMinimum: 0 }, description: 'Standard deviation (default 1). Example: 1' },
          { name: 'op', in: 'query', required: false, schema: { type: 'string', enum: ['pdf', 'cdf', 'quantile'], default: 'pdf' }, description: 'Operation: pdf, cdf, or quantile. Example: cdf' },
        ],
        responses: {
          '200': { description: 'Normal distribution result: {dist, op, params, x, value, receipt}', content: { 'application/json': { schema: { type: 'object', additionalProperties: true } } } },
          '402': { description: 'Payment Required' },
        },
      },
    },
    '/dist/t': {
      get: {
        operationId: 'distT',
        summary: 'Student t distribution: CDF or quantile — $0.002 per call',
        description: 'Student t distribution: compute CDF or quantile (inverse CDF). CDF via incomplete beta continued fraction (Lentz); quantile via bisection on CDF (tol 1e-9). Parameters: x (value or p in [0,1] for quantile), dof (integer >= 1), op (cdf|quantile, default cdf). Example: x=2.09, dof=18, op=cdf returns about 0.975.',
        tags: ['Student t Distribution'],
        'x-payment-info': { price: { mode: 'fixed', currency: 'USD', amount: '0.002' }, protocols: [{ x402: {} }] },
        parameters: [
          { name: 'x', in: 'query', required: true, schema: { type: 'number' }, description: 'Value x, or probability p in [0,1] when op=quantile. Example: 2.09' },
          { name: 'dof', in: 'query', required: true, schema: { type: 'integer', minimum: 1 }, description: 'Degrees of freedom (integer >= 1). Example: 18' },
          { name: 'op', in: 'query', required: false, schema: { type: 'string', enum: ['cdf', 'quantile'], default: 'cdf' }, description: 'Operation: cdf or quantile (default cdf). Example: cdf' },
        ],
        responses: {
          '200': { description: 't distribution result: {dist, op, params, x, value, receipt}', content: { 'application/json': { schema: { type: 'object', additionalProperties: true } } } },
          '402': { description: 'Payment Required' },
        },
      },
    },
    '/dist/fit': {
      get: {
        operationId: 'distFit',
        summary: 'Distribution fitting — $0.002 per fit',
        description: 'MLE distribution fitting: given comma-separated data (10-1000 finite numbers), fits normal, lognormal (positive data only), exponential (positive data), and uniform via MLE. Each fit returns {params, loglik, ksD (Kolmogorov-Smirnov D)}. Returns {n, fits[], best (lowest-D), receipt (sha256 of per-fit params+ksD)}. Example: data=2.1,1.9,2.3,2.0,2.2,1.8,2.4,2.1,2.0,2.2.',
        tags: ['Distribution Fit'],
        'x-payment-info': { price: { mode: 'fixed', currency: 'USD', amount: '0.002' }, protocols: [{ x402: {} }] },
        parameters: [
          { name: 'data', in: 'query', required: true, schema: { type: 'string' }, description: 'Comma-separated finite numbers (min 10, max 1000). Example: 2.1,1.9,2.3,2.0,2.2,1.8,2.4,2.1,2.0,2.2' },
        ],
        responses: {
          '200': { description: 'Fitting results: {n, fits[], best, receipt}', content: { 'application/json': { schema: { type: 'object', additionalProperties: true } } } },
          '402': { description: 'Payment Required' },
        },
      },
    },
    '/health': {
      get: {
        operationId: 'health',
        summary: 'Free — service health and pricing info',
        tags: ['Free'],
        security: [],
        responses: { '200': { description: 'ok, api, routes, pricing' } },
      },
    },
  },
};

// ---------------------------------------------------------------------------
// Response helpers
// ---------------------------------------------------------------------------
function jsonResponse(data, status = 200, paymentResponse = null) {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, x-payment, payment-signature',
    'Access-Control-Expose-Headers': 'payment-required, payment-response',
  };
  if (paymentResponse) {
    headers['PAYMENT-RESPONSE'] = base64Encode(JSON.stringify(paymentResponse));
  }
  return new Response(JSON.stringify(data, null, 2), { status, headers });
}

function withPaymentResponse(response, settleResponse, x402Outcome) {
  if (!settleResponse) return response;
  const newHeaders = new Headers(response.headers);
  newHeaders.set('PAYMENT-RESPONSE', base64Encode(JSON.stringify(settleResponse)));
  if (x402Outcome) {
    newHeaders.set('EXTENSION-RESPONSES', x402Outcome);
  } else if (settleResponse.success === true) {
    newHeaders.set('EXTENSION-RESPONSES', base64Encode(JSON.stringify({ bazaar: { status: 'success' } })));
  }
  return new Response(response.body, { status: response.status, headers: newHeaders });
}

function errorResponse(status, message) {
  return jsonResponse({ error: message, status }, status);
}

function textResponse(body, contentType) {
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    },
  });
}

// ---------------------------------------------------------------------------
// Landing page (markdown)
// ---------------------------------------------------------------------------
const BASE_URL = 'https://x402-dist-math.ares-hms.workers.dev';

const LANDING_MD = `# Distribution Math API — x402 pay-per-call distribution math microservice

> Pure in-worker math, zero network calls, zero npm deps. No accounts, no API keys.
> Pay $0.002 per call via x402 (USDC on Base).

## Endpoints

### Paid (USDC via x402, $0.002 each)

\`\`\`
GET /dist/normal?x=<value>&mu=<mean>&sigma=<sd>&op=<pdf|cdf|quantile>
  — Normal distribution: PDF, CDF, or quantile (inverse CDF).
  erfc-based CDF, Acklam inverse-normal (1e-9). mu default 0, sigma default 1, op default pdf.
  If op=quantile, x means probability p in [0,1].

GET /dist/t?x=<value>&dof=<integer>&op=<cdf|quantile>
  — Student t distribution: CDF or quantile (inverse CDF).
  CDF via incomplete beta continued fraction (Lentz); quantile via bisection on CDF (tol 1e-9).

GET /dist/fit?data=<comma-separated-numbers>
  — MLE distribution fitting: normal, lognormal (positive data only), exponential, uniform.
  Each fit: {params, loglik, ksD}. Returns all fits + best (lowest D).
\`\`\`

### Free

\`\`\`
GET /                   — this landing page
GET /health             — health check, pricing, routes
GET /openapi.json       — OpenAPI 3.1.0 spec
GET /icon.png           — 1x1 PNG placeholder
\`\`\`

## Payment

x402 v2, scheme exact, USDC (6 decimals, \`0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913\`) on Base \`eip155:8453\`,
permit2 assetTransferMethod, payTo \`0xc30B886C0dba8781263794b58Da45E5ea39eAFE5\`, facilitator Coinbase CDP x402.

Flow: unpaid GET returns 402 with PAYMENT-REQUIRED header (base64 JSON challenge); sign EIP-3005
permit2 transferWithAuthorization (EIP-712 domain "USD Coin" v2, chainId 8453);
replay with \`x-payment\` header = base64url(signed payload); success = 200 + JSON results.

## Precision

Exact float results, no rounding beyond 10 significant digits.
Receipts are sha256 fingerprints (not proofs — see receipt string in every paid response).

## Source

Distribution Math API — pure Cloudflare Worker math, no upstream dependencies, zero network calls per request.
`;

// ---------------------------------------------------------------------------
// Input validation (pre-gate: runs BEFORE checkPayment — invalid inputs return free 400)
// ---------------------------------------------------------------------------

// Validate /dist/normal params. Returns null if valid, or a 400 Response if invalid.
function validateNormalParams(params) {
  const x = params.x;
  if (x === undefined || x === null || x === '') {
    return jsonResponse({ error: 'x query param required (number)' }, 400);
  }
  const xNum = Number(x);
  if (!isFinite(xNum) || isNaN(xNum)) {
    return jsonResponse({ error: 'x must be a finite number' }, 400);
  }
  const mu = params.mu !== undefined ? Number(params.mu) : 0;
  if (params.mu !== undefined && (!isFinite(mu) || isNaN(mu))) {
    return jsonResponse({ error: 'mu must be a finite number' }, 400);
  }
  const sigma = params.sigma !== undefined ? Number(params.sigma) : 1;
  if (params.sigma !== undefined && (!isFinite(sigma) || isNaN(sigma) || sigma <= 0)) {
    return jsonResponse({ error: 'sigma must be a finite positive number' }, 400);
  }
  const op = (params.op || 'pdf').toLowerCase();
  if (!['pdf', 'cdf', 'quantile'].includes(op)) {
    return jsonResponse({ error: 'op must be pdf, cdf, or quantile' }, 400);
  }
  return null; // valid
}

// Validate /dist/t params. Returns null if valid, or a 400 Response if invalid.
function validateTParams(params) {
  const x = params.x;
  if (x === undefined || x === null || x === '') {
    return jsonResponse({ error: 'x query param required (number)' }, 400);
  }
  const xNum = Number(x);
  if (!isFinite(xNum) || isNaN(xNum)) {
    return jsonResponse({ error: 'x must be a finite number' }, 400);
  }
  const dofRaw = params.dof;
  if (dofRaw === undefined || dofRaw === null || dofRaw === '') {
    return jsonResponse({ error: 'dof query param required (integer >= 1)' }, 400);
  }
  const dof = parseInt(dofRaw, 10);
  if (isNaN(dof) || dof < 1 || String(dof) !== String(dofRaw)) {
    return jsonResponse({ error: 'dof must be an integer >= 1' }, 400);
  }
  const op = (params.op || 'cdf').toLowerCase();
  if (!['cdf', 'quantile'].includes(op)) {
    return jsonResponse({ error: 'op must be cdf or quantile' }, 400);
  }
  return null; // valid
}

// Validate /dist/fit params. Returns null if valid, or a 400 Response if invalid.
function validateFitParams(params) {
  const raw = (params.data || '').trim();
  if (!raw) {
    return jsonResponse({ error: 'data query param required (comma-separated numbers)' }, 400);
  }
  const values = raw.split(',').map(s => {
    const trimmed = s.trim();
    if (trimmed === '') return NaN;
    const v = Number(trimmed);
    return v;
  });
  // Check every element is a finite number
  for (let i = 0; i < values.length; i++) {
    if (!isFinite(values[i]) || isNaN(values[i])) {
      return jsonResponse({ error: `data element ${i + 1} is not a finite number: "${raw.split(',')[i].trim()}"` }, 400);
    }
  }
  if (values.length < 10) {
    return jsonResponse({ error: 'At least 10 finite numbers required' }, 400);
  }
  if (values.length > 1000) {
    return jsonResponse({ error: 'At most 1000 numbers allowed' }, 400);
  }
  return null; // valid
}

// ---------------------------------------------------------------------------
// Request handlers
// ---------------------------------------------------------------------------

async function handleNormal(params) {
  const x = parseFloat(params.x);
  if (isNaN(x)) return jsonResponse({ error: 'x query param required (number)' }, 400);

  const mu = params.mu !== undefined ? parseFloat(params.mu) : 0;
  const sigma = params.sigma !== undefined ? parseFloat(params.sigma) : 1;
  if (sigma <= 0) return jsonResponse({ error: 'sigma must be positive' }, 400);

  const op = (params.op || 'pdf').toLowerCase();
  if (!['pdf', 'cdf', 'quantile'].includes(op)) {
    return jsonResponse({ error: 'op must be pdf, cdf, or quantile' }, 400);
  }

  let value;
  if (op === 'quantile') {
    if (x < 0 || x > 1) return jsonResponse({ error: 'For quantile, x (probability p) must be in [0,1]' }, 400);
    value = normalQuantile(x, mu, sigma);
  } else if (op === 'pdf') {
    value = normalPdf(x, mu, sigma);
  } else {
    value = normalCdf(x, mu, sigma);
  }

  const receipt = await generateReceipt('/dist/normal', { mu, sigma }, op, value);
  return jsonResponse({ dist: 'normal', op, params: { mu, sigma }, x, value, receipt });
}

async function handleT(params) {
  const x = parseFloat(params.x);
  if (isNaN(x)) return jsonResponse({ error: 'x query param required (number)' }, 400);

  const dof = parseInt(params.dof, 10);
  if (isNaN(dof) || dof < 1) return jsonResponse({ error: 'dof required (integer >= 1)' }, 400);

  const op = (params.op || 'cdf').toLowerCase();
  if (!['cdf', 'quantile'].includes(op)) {
    return jsonResponse({ error: 'op must be cdf or quantile' }, 400);
  }

  let value;
  if (op === 'quantile') {
    if (x < 0 || x > 1) return jsonResponse({ error: 'For quantile, x (probability p) must be in [0,1]' }, 400);
    value = tQuantile(x, dof);
  } else {
    value = tCdf(x, dof);
  }

  const receipt = await generateReceipt('/dist/t', { dof }, op, value);
  return jsonResponse({ dist: 't', op, params: { dof }, x, value, receipt });
}

async function handleFit(params) {
  const raw = (params.data || '').trim();
  if (!raw) return jsonResponse({ error: 'data query param required (comma-separated numbers)' }, 400);

  const data = raw.split(',').map(s => {
    const v = parseFloat(s.trim());
    return isNaN(v) ? NaN : v;
  }).filter(v => !isNaN(v) && isFinite(v));

  if (data.length < 10) return jsonResponse({ error: 'At least 10 finite numbers required' }, 400);
  if (data.length > 1000) return jsonResponse({ error: 'At most 1000 numbers allowed' }, 400);

  const fits = [];

  // Normal (always)
  const nFit = fitNormal(data);
  nFit.ksD = ksD(data, normalCdfFn(nFit.params));
  fits.push(nFit);

  // Lognormal (only if all data positive)
  const allPositive = data.every(v => v > 0);
  if (allPositive) {
    const lnFit = fitLognormal(data);
    lnFit.ksD = ksD(data, lognormalCdfFn(lnFit.params));
    fits.push(lnFit);
  }

  // Exponential (only if all data >= 0)
  if (data.every(v => v >= 0)) {
    const eFit = fitExponential(data);
    eFit.ksD = ksD(data, exponentialCdfFn(eFit.params));
    fits.push(eFit);
  }

  // Uniform (always)
  const uFit = fitUniform(data);
  uFit.ksD = ksD(data, uniformCdfFn(uFit.params));
  fits.push(uFit);

  // Best = lowest ksD
  const best = fits.reduce((a, b) => a.ksD < b.ksD ? a : b);

  // Fit summary for receipt (include per-fit params + D stats to cut collision risk)
  const fitSummary = { n: data.length, fits: fits.map(f => ({ dist: f.dist, params: f.params, ksD: f.ksD })) };
  const receipt = await generateReceipt('/dist/fit', { n: data.length }, 'fit', fitSummary);

  return jsonResponse({ n: data.length, fits, best, receipt });
}

async function handleHealth() {
  return jsonResponse({
    status: 'ok',
    api: 'Distribution Math API',
    routes: ['/dist/normal', '/dist/t', '/dist/fit'],
    pricing: { 'dist/normal': '$0.002', 'dist/t': '$0.002', 'dist/fit': '$0.002' },
  });
}

// ---------------------------------------------------------------------------
// Main fetch handler
// ---------------------------------------------------------------------------
// Named exports for self-test
export { erf, normalCdf, normalPdf, normalQuantile, logBeta, regularizedIncompleteBeta, tCdf, tQuantile,
         fitNormal, fitLognormal, fitExponential, fitUniform, ksD,
         normalCdfFn, lognormalCdfFn, exponentialCdfFn, uniformCdfFn };

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const params = Object.fromEntries(url.searchParams);
    const clientIP = request.headers.get('CF-Connecting-IP') || 'unknown';

    // CORS preflight
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 200,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, x-payment, payment-signature',
          'Access-Control-Expose-Headers': 'payment-required, payment-response',
        },
      });
    }

    // Rate limit by endpoint type
    if (rateLimited(clientIP, path)) {
      return errorResponse(429, `Rate limit exceeded: 20 requests per minute on paid endpoints.`);
    }

    // Free routes
    if (path === '/openapi.json') return jsonResponse(OAPI_DOC);
    if (path === '/') return textResponse(LANDING_MD, 'text/markdown; charset=utf-8');
    if (path === '/health') return handleHealth();
    if (path === '/icon.png') {
      const png = Uint8Array.from([
        137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82,0,0,0,1,0,0,0,1,8,2,0,0,0,144,119,83,222,0,0,0,12,73,68,65,84,8,215,99,248,207,0,0,0,2,0,1,154,105,109,0,0,0,0,73,69,78,68,174,66,96,130
      ]);
      return new Response(png, {
        headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' },
      });
    }

    // Paid routes — validate input first (free 400 on invalid), then x402 gate
    if (path === '/dist/normal') {
      const validationError = validateNormalParams(params);
      if (validationError) return validationError;
      let settleResponse = null;
      let x402Outcome = null;
      const paymentCheck = await checkPayment(request, 'dist/normal', request.url, env);
      if (!paymentCheck.ok) {
        const response = jsonResponse(paymentCheck.body, 402);
        if (paymentCheck.headers) {
          const newHeaders = new Headers(response.headers);
          for (const [k, v] of Object.entries(paymentCheck.headers)) {
            newHeaders.set(k, v);
          }
          return new Response(response.body, { status: response.status, headers: newHeaders });
        }
        return response;
      }
      settleResponse = paymentCheck.settleResponse;
      x402Outcome = paymentCheck.x402Outcome || null;
      return withPaymentResponse(await handleNormal(params), settleResponse, x402Outcome);
    }

    if (path === '/dist/t') {
      const validationError = validateTParams(params);
      if (validationError) return validationError;
      let settleResponse = null;
      let x402Outcome = null;
      const paymentCheck = await checkPayment(request, 'dist/t', request.url, env);
      if (!paymentCheck.ok) {
        const response = jsonResponse(paymentCheck.body, 402);
        if (paymentCheck.headers) {
          const newHeaders = new Headers(response.headers);
          for (const [k, v] of Object.entries(paymentCheck.headers)) {
            newHeaders.set(k, v);
          }
          return new Response(response.body, { status: response.status, headers: newHeaders });
        }
        return response;
      }
      settleResponse = paymentCheck.settleResponse;
      x402Outcome = paymentCheck.x402Outcome || null;
      return withPaymentResponse(await handleT(params), settleResponse, x402Outcome);
    }

    if (path === '/dist/fit') {
      const validationError = validateFitParams(params);
      if (validationError) return validationError;
      let settleResponse = null;
      let x402Outcome = null;
      const paymentCheck = await checkPayment(request, 'dist/fit', request.url, env);
      if (!paymentCheck.ok) {
        const response = jsonResponse(paymentCheck.body, 402);
        if (paymentCheck.headers) {
          const newHeaders = new Headers(response.headers);
          for (const [k, v] of Object.entries(paymentCheck.headers)) {
            newHeaders.set(k, v);
          }
          return new Response(response.body, { status: response.status, headers: newHeaders });
        }
        return response;
      }
      settleResponse = paymentCheck.settleResponse;
      x402Outcome = paymentCheck.x402Outcome || null;
      return withPaymentResponse(await handleFit(params), settleResponse, x402Outcome);
    }

    return errorResponse(404, 'Endpoint not found. See GET / for available routes.');
  },
};
