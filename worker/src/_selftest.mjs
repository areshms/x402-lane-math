/**
 * Self-test for Distribution Math API numeric routines.
 * Run with: node worker/src/_selftest.mjs
 * NOT deployed — local sanity check only.
 */

// --- Math functions (pure, copy from index.js) ---

function erf(x) {
  const sign = x >= 0 ? 1 : -1;
  const a = Math.abs(x);
  const p = 0.3275911;
  const t = 1.0 / (1.0 + p * a);
  const y = 1.0 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
  return sign * y;
}

function normalCdf(x, mu, sigma) {
  const z = (x - mu) / sigma;
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

function normalPdf(x, mu, sigma) {
  const z = (x - mu) / sigma;
  return Math.exp(-0.5 * z * z) / (sigma * Math.sqrt(2 * Math.PI));
}

function normalQuantile(p, mu, sigma) {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  const q = p > 0.5 ? 1 - p : p;
  const a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
  const b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
  const c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
  const d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
  const r = Math.sqrt(-2 * Math.log(q));
  let z;
  if (q < 0.0465) {
    z = (((((c[0] * r + c[1]) * r + c[2]) * r + c[3]) * r + c[4]) * r + c[5]) / ((((d[0] * r + d[1]) * r + d[2]) * r + d[3]) * r + 1);
  } else {
    z = -((((((a[0] * q + a[1]) * q + a[2]) * q + a[3]) * q + a[4]) * q + a[5]) / (((((b[0] * q + b[1]) * q + b[2]) * q + b[3]) * q + b[4]) * q + 1));
  }
  if (p > 0.5) z = -z;
  return mu + sigma * z;
}

function logBeta(a, b) {
  const lng = (z) => {
    if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lng(1 - z);
    return (z - 0.5) * Math.log(z) - z + 0.5 * Math.log(2 * Math.PI) + 1 / (12 * z) - 1 / (360 * z * z * z);
  };
  return lng(a) + lng(b) - lng(a + b);
}

function regularizedIncompleteBeta(a, b, x) {
  if (x < 0 || x > 1) return 0;
  if (x === 0 || x === 1) return x;
  if (x > (a + 1) / (a + b + 2)) {
    return 1 - regularizedIncompleteBeta(b, a, 1 - x);
  }
  const lbeta = logBeta(a, b);
  const front = Math.exp(Math.log(x) * a + Math.log(1 - x) * b - lbeta) / a;
  const maxIter = 500;
  const terms = new Array(maxIter);
  for (let m = 1; m <= Math.ceil(maxIter / 2); m++) {
    const idx_odd = 2 * m - 2;
    const idx_even = 2 * m - 1;
    if (idx_odd < maxIter) {
      terms[idx_odd] = -(a + m - 1) * (a + b + m - 1) * x / ((a + 2 * m - 2) * (a + 2 * m - 1));
    }
    if (idx_even < maxIter) {
      terms[idx_even] = m * (b - m) * x / ((a + 2 * m - 1) * (a + 2 * m));
    }
  }
  let f = 0.0;
  for (let n = maxIter - 1; n >= 0; n--) {
    f = terms[n] / (1.0 + f);
  }
  return front / (1.0 + f);
}

function tCdf(x, dof) {
  const p = regularizedIncompleteBeta(dof / 2, 0.5, dof / (dof + x * x));
  if (x >= 0) return 1 - 0.5 * p;
  else return 0.5 * p;
}

function tQuantile(p, dof) {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  if (p === 0.5) return 0;
  let lo = -100, hi = 100;
  while (tCdf(lo, dof) > p) lo *= 2;
  while (tCdf(hi, dof) < p) hi *= 2;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (tCdf(mid, dof) < p) lo = mid;
    else hi = mid;
    if (hi - lo < 1e-12) break;
  }
  return (lo + hi) / 2;
}

function fitNormal(data) {
  const n = data.length;
  const mean = data.reduce((s, v) => s + v, 0) / n;
  const variance = data.reduce((s, v) => s + (v - mean) ** 2, 0) / n;
  const sigma = Math.sqrt(variance);
  return { mean, sigma };
}

// --- Tests ---

console.log('=== Distribution Math API Self-Test ===\n');

// 1. Normal CDF at x=1.96
const ncdf = normalCdf(1.96, 0, 1);
console.log(`normalCdf(1.96, 0, 1) = ${ncdf}`);
console.log(`  Expected ≈ 0.975002, diff = ${Math.abs(ncdf - 0.975002).toFixed(8)}`);
console.log(`  PASS: ${Math.abs(ncdf - 0.975002) < 0.001 ? 'YES' : 'NO'}\n`);

// 2. Normal PDF at x=0
const npdf = normalPdf(0, 0, 1);
console.log(`normalPdf(0, 0, 1) = ${npdf}`);
console.log(`  Expected ≈ 0.398942, diff = ${Math.abs(npdf - 0.398942).toFixed(8)}`);
console.log(`  PASS: ${Math.abs(npdf - 0.398942) < 0.001 ? 'YES' : 'NO'}\n`);

// 3. Normal quantile: p=0.975 → z≈1.96
const nq = normalQuantile(0.975, 0, 1);
console.log(`normalQuantile(0.975, 0, 1) = ${nq}`);
console.log(`  Expected ≈ 1.95996, diff = ${Math.abs(nq - 1.95996).toFixed(8)}`);
console.log(`  PASS: ${Math.abs(nq - 1.95996) < 0.01 ? 'YES' : 'NO'}\n`);

// 4. t CDF at x=2.09, dof=18
const tcdf = tCdf(2.09, 18);
console.log(`tCdf(2.09, 18) = ${tcdf}`);
console.log(`  Expected ≈ 0.974460 (scipy reference)`);
console.log(`  Two-tailed p-value: ${(2 * (1 - tcdf)).toFixed(6)}`);
console.log(`  PASS: ${Math.abs(tcdf - 0.974460) < 0.005 ? 'YES' : 'NO'}\n`);

// 5. t quantile at p=0.975, dof=18
const tq = tQuantile(0.975, 18);
console.log(`tQuantile(0.975, 18) = ${tq}`);
console.log(`  Expected ≈ 2.10092 (scipy reference)`);
console.log(`  PASS: ${Math.abs(tq - 2.10092) < 0.05 ? 'YES' : 'NO'}\n`);

// 6. Fit near-identical numbers
const fitData = [2.1, 1.9, 2.3, 2.0, 2.2, 1.8, 2.4, 2.1, 2.0, 2.2];
const { mean, sigma } = fitNormal(fitData);
console.log(`fitNormal on [${fitData.join(',')}]:`);
console.log(`  mean = ${mean.toFixed(6)}`);
console.log(`  sigma = ${sigma.toFixed(6)}`);
console.log(`  PASS: ${Math.abs(mean - 2.1) < 0.05 && sigma < 0.3 ? 'YES' : 'NO'}\n`);

// 7. t CDF symmetric check (one-tailed at x=0 should be 0.5)
const tcdf0 = tCdf(0, 10);
console.log(`tCdf(0, 10) = ${tcdf0} (should be 0.5)`);
console.log(`  PASS: ${Math.abs(tcdf0 - 0.5) < 0.001 ? 'YES' : 'NO'}\n`);

// 8. Normal CDF at negative (Phi(-1.96) ≈ 0.025)
const ncdfNeg = normalCdf(-1.96, 0, 1);
console.log(`normalCdf(-1.96, 0, 1) = ${ncdfNeg} (≈ 0.025)`);
console.log(`  PASS: ${Math.abs(ncdfNeg - 0.025) < 0.001 ? 'YES' : 'NO'}\n`);

// 9. Normal CDF at x=0 (should be 0.5)
const ncdf0 = normalCdf(0, 0, 1);
console.log(`normalCdf(0, 0, 1) = ${ncdf0} (should be 0.5)`);
console.log(`  PASS: ${Math.abs(ncdf0 - 0.5) < 0.001 ? 'YES' : 'NO'}\n`);

// 10. t CDF at large x (should approach 1)
const tcdfLarge = tCdf(10, 3);
console.log(`tCdf(10, 3) = ${tcdfLarge} (should be ~0.998)`);
console.log(`  PASS: ${tcdfLarge > 0.99 ? 'YES' : 'NO'}\n`);

console.log('=== All tests complete ===');
