/**
 * Self-test for Distribution Math API numeric routines.
 * Imports the ACTUAL worker functions from index.js and compares against
 * scipy-computed reference values (hard-coded, generated with scipy 1.13.1).
 *
 * Run with: node worker/src/_selftest.mjs
 * NOT deployed — local sanity check only.
 */

import {
  normalCdf, normalPdf, normalQuantile,
  tCdf, tQuantile,
} from './index.js';

// ---------------------------------------------------------------------------
// Reference tables (computed with scipy 1.13.1, scipy.stats)
// ---------------------------------------------------------------------------

// Normal CDF refs: x → scipy.stats.norm.cdf(x)
// Generated: python3 -c "from scipy import stats; [print(stats.norm.cdf(x)) for x in [-3,-2,-1.5,-1,-0.5,0,0.5,1,1.5,2,2.5,3,5]]"
const NORMAL_CDF_REFS = {
  '-3': 0.001349898031630,
  '-2': 0.022750131948179,
  '-1.5': 0.066807201268858,
  '-1': 0.158655253931457,
  '-0.5': 0.308537538725987,
  '0': 0.500000000000000,
  '0.5': 0.691462461274013,
  '1': 0.841344746068543,
  '1.5': 0.933192798731142,
  '2': 0.977249868051821,
  '2.5': 0.993790334674224,
  '3': 0.998650101968370,
  '5': 0.999999713348428,
};

// Normal PDF refs: x → scipy.stats.norm.pdf(x)
const NORMAL_PDF_REFS = {
  '-3': 0.004431848411938,
  '-2': 0.053990966513188,
  '-1.5': 0.129517595665892,
  '-1': 0.241970724519143,
  '-0.5': 0.352065326764300,
  '0': 0.398942280401433,
  '0.5': 0.352065326764300,
  '1': 0.241970724519143,
  '1.5': 0.129517595665892,
  '2': 0.053990966513188,
  '2.5': 0.017528300493569,
  '3': 0.004431848411938,
  '5': 0.000001486719515,
};

// Normal quantile refs: p → scipy.stats.norm.ppf(p)
const NORMAL_QUANTILE_REFS = {
  '0.5': 0,
  '0.025': -1.959963984540054,
  '0.975': 1.959963984540054,
  '0.001': -3.090232306167813,
  '0.999': 3.090232306167813,
  '0.16': -0.994457883209753,
  '0.84': 0.994457883209753,
  '0.05': -1.644853626951473,
  '0.95': 1.644853626951472,
  '0.01': -2.326347874040841,
  '0.99': 2.326347874040841,
};

// t CDF refs: dof x value → scipy.stats.t.cdf(x, dof)
// (dofs = [1,2,3,4,7,10,18,30,120], xs = [-3,-2,-1.5,-1,-0.5,0,0.5,1,1.5,2,2.09,2.5,3,5])
const T_CDF_REFS = {
  '1 -3': 0.102416382349567,
  '1 -2': 0.147583617650433,
  '1 -1.5': 0.187167041810999,
  '1 -1': 0.250000000000000,
  '1 -0.5': 0.352416382349567,
  '1 0': 0.500000000000000,
  '1 0.5': 0.647583617650433,
  '1 1': 0.750000000000000,
  '1 1.5': 0.812832958189001,
  '1 2': 0.852416382349567,
  '1 2.09': 0.857946306595819,
  '1 2.5': 0.878881058409157,
  '1 3': 0.897583617650433,
  '1 5': 0.937167041810999,
  '2 -3': 0.047732983133355,
  '2 -2': 0.091751709536137,
  '2 -1.5': 0.136196562445500,
  '2 -1': 0.211324865405187,
  '2 -0.5': 0.333333333333333,
  '2 0': 0.500000000000000,
  '2 0.5': 0.666666666666667,
  '2 1': 0.788675134594813,
  '2 1.5': 0.863803437554500,
  '2 2': 0.908248290463863,
  '2 2.09': 0.914105837972930,
  '2 2.5': 0.935194139889245,
  '2 3': 0.952267016866645,
  '2 5': 0.981125224324688,
  '3 -3': 0.028834442811219,
  '3 -2': 0.069662984279422,
  '3 -1.5': 0.115291932622411,
  '3 -1': 0.195501109477885,
  '3 -0.5': 0.325723982424076,
  '3 0': 0.500000000000000,
  '3 0.5': 0.674276017575925,
  '3 1': 0.804498890522115,
  '3 1.5': 0.884708067377589,
  '3 2': 0.930337015720578,
  '3 2.09': 0.936111513663704,
  '3 2.5': 0.956146676495967,
  '3 3': 0.971165557188781,
  '3 5': 0.992303780963349,
  '4 -3': 0.019970984035859,
  '4 -2': 0.058058261758408,
  '4 -1.5': 0.104000000000000,
  '4 -1': 0.186950483150029,
  '4 -0.5': 0.321664981590932,
  '4 0': 0.500000000000000,
  '4 0.5': 0.678335018409068,
  '4 1': 0.813049516849971,
  '4 1.5': 0.896000000000000,
  '4 2': 0.941941738241592,
  '4 2.09': 0.947584641442130,
  '4 2.5': 0.966616727594006,
  '4 3': 0.980029015964141,
  '4 5': 0.996254783059363,
  '7 -3': 0.009971063065996,
  '7 -2': 0.042809664281488,
  '7 -1.5': 0.088649243494985,
  '7 -1': 0.175308331410104,
  '7 -0.5': 0.316203567844642,
  '7 0': 0.500000000000000,
  '7 0.5': 0.683796432155358,
  '7 1': 0.824691668589896,
  '7 1.5': 0.911350756505015,
  '7 2': 0.957190335718512,
  '7 2.09': 0.962514986671291,
  '7 2.5': 0.979503890707124,
  '7 3': 0.990028936934004,
  '7 5': 0.999217361023414,
  '10 -3': 0.006671827511285,
  '10 -2': 0.036694017385370,
  '10 -1.5': 0.082253663222720,
  '10 -1': 0.170446566151030,
  '10 -0.5': 0.313946802871486,
  '10 0': 0.500000000000000,
  '10 0.5': 0.686053197128514,
  '10 1': 0.829553433848970,
  '10 1.5': 0.917746336777280,
  '10 2': 0.963305982614630,
  '10 2.09': 0.968435479109285,
  '10 2.5': 0.984276577881696,
  '10 3': 0.993328172488715,
  '10 5': 0.999731333198622,
  '18 -3': 0.003842706070157,
  '18 -2': 0.030410732834666,
  '18 -1.5': 0.075475226092134,
  '18 -1': 0.165282465639092,
  '18 -0.5': 0.311566228648293,
  '18 0': 0.500000000000000,
  '18 0.5': 0.688433771351707,
  '18 1': 0.834717534360908,
  '18 1.5': 0.924524773907866,
  '18 2': 0.969589267165334,
  '18 2.09': 0.974459756734981,
  '18 2.5': 0.988845989883989,
  '18 3': 0.996157293929843,
  '18 5': 0.999953579287213,
  '30 -3': 0.002694982032826,
  '30 -2': 0.027312522481492,
  '30 -1.5': 0.072032964564323,
  '30 -1': 0.162654307713015,
  '30 -0.5': 0.310361502442564,
  '30 0': 0.500000000000000,
  '30 0.5': 0.689638497557436,
  '30 1': 0.837345692286985,
  '30 1.5': 0.927967035435677,
  '30 2': 0.972687477518508,
  '30 2.09': 0.977402148577381,
  '30 2.5': 0.990942175465967,
  '30 3': 0.997305017967174,
  '30 5': 0.999988351657267,
  '120 -3': 0.001641950860117,
  '120 -2': 0.023879263670164,
  '120 -1.5': 0.068120417615360,
  '120 -1': 0.159661361932211,
  '120 -0.5': 0.308995362169199,
  '120 0': 0.500000000000000,
  '120 0.5': 0.691004637830801,
  '120 1': 0.840338638067789,
  '120 1.5': 0.931879582384640,
  '120 2': 0.976120736329836,
  '120 2.09': 0.980635219605334,
  '120 2.5': 0.993115232537485,
  '120 3': 0.998358049139883,
  '120 5': 0.999999010904710,
};

// t quantile refs: dof p → scipy.stats.t.ppf(p, dof)
// p = [0.95, 0.975, 0.99, 0.999]
const T_QUANTILE_REFS = {
  '1 0.95': 6.313751514800932,
  '1 0.975': 12.706204736432095,
  '1 0.99': 31.820515953757582,
  '1 0.999': 318.308838985541911,
  '2 0.95': 2.919985580355516,
  '2 0.975': 4.302652729696142,
  '2 0.99': 6.964556734283269,
  '2 0.999': 22.327124769975420,
  '3 0.95': 2.353363434801826,
  '3 0.975': 3.182446305284263,
  '3 0.99': 4.540702858471383,
  '3 0.999': 10.214531852405331,
  '4 0.95': 2.131846786326649,
  '4 0.975': 2.776445105197799,
  '4 0.99': 3.746947387981137,
  '4 0.999': 7.173182219782318,
  '7 0.95': 1.894578605061305,
  '7 0.975': 2.364624251592784,
  '7 0.99': 2.997951566868528,
  '7 0.999': 4.785289628649168,
  '10 0.95': 1.812461122810733,
  '10 0.975': 2.228138851964939,
  '10 0.99': 2.763769458112695,
  '10 0.999': 4.143700494046623,
  '18 0.95': 1.734063606617535,
  '18 0.975': 2.100922040240960,
  '18 0.99': 2.552379630179453,
  '18 0.999': 3.610484884825092,
  '30 0.95': 1.697260886593957,
  '30 0.975': 2.042272456301237,
  '30 0.99': 2.457261542400570,
  '30 0.999': 3.385184866818216,
  '120 0.95': 1.657650899347380,
  '120 0.975': 1.979930405052777,
  '120 0.99': 2.357824612648755,
  '120 0.999': 3.159538743317110,
};

// ---------------------------------------------------------------------------
// Test runner
// ---------------------------------------------------------------------------

function fmt(val) {
  return typeof val === 'number' ? val.toExponential(8) : String(val);
}

function maxAbsError(results) {
  let maxE = 0;
  for (const r of results) {
    if (r.error > maxE) maxE = r.error;
  }
  return maxE;
}

function printTable(label, results, threshold) {
  console.log(`\n--- ${label} ---`);
  console.log(`| Test | Got | Expected | Abs Error | Threshold | PASS? |`);
  console.log(`|------|-----|----------|-----------|-----------|-------|`);
  let allPass = true;
  for (const r of results) {
    const pass = r.error <= threshold;
    if (!pass) allPass = false;
    console.log(`| ${r.name} | ${fmt(r.got)} | ${fmt(r.expected)} | ${r.error.toExponential(4)} | ${threshold.toExponential(1)} | ${pass ? 'PASS' : 'FAIL'} |`);
  }
  const maxErr = maxAbsError(results);
  console.log(`\nMax abs error: ${maxErr.toExponential(4)}  Threshold: ${threshold.toExponential(1)}`);
  console.log(`Overall: ${allPass ? 'PASS' : 'FAIL'}`);
  return allPass;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

console.log('=== Distribution Math API Self-Test (scipy-referenced) ===\n');

const normalCdfResults = [];
for (const [xs, expected] of Object.entries(NORMAL_CDF_REFS)) {
  const x = parseFloat(xs);
  const got = normalCdf(x, 0, 1);
  normalCdfResults.push({ name: `Φ(${x})`, got, expected, error: Math.abs(got - expected) });
}

const normalPdfResults = [];
for (const [xs, expected] of Object.entries(NORMAL_PDF_REFS)) {
  const x = parseFloat(xs);
  const got = normalPdf(x, 0, 1);
  normalPdfResults.push({ name: `φ(${x})`, got, expected, error: Math.abs(got - expected) });
}

const normalQuantileResults = [];
for (const [ps, expected] of Object.entries(NORMAL_QUANTILE_REFS)) {
  const p = parseFloat(ps);
  const got = normalQuantile(p, 0, 1);
  normalQuantileResults.push({ name: `Φ⁻¹(${p})`, got, expected, error: Math.abs(got - expected) });
}

const tCdfResults = [];
for (const [key, expected] of Object.entries(T_CDF_REFS)) {
  const [dof, xs] = key.split(' ');
  const x = parseFloat(xs);
  const got = tCdf(x, parseInt(dof, 10));
  tCdfResults.push({ name: `t(${dof},${x})`, got, expected, error: Math.abs(got - expected) });
}

const tQuantileResults = [];
for (const [key, expected] of Object.entries(T_QUANTILE_REFS)) {
  const [dof, ps] = key.split(' ');
  const p = parseFloat(ps);
  const got = tQuantile(p, parseInt(dof, 10));
  tQuantileResults.push({ name: `t⁻¹(${dof},${p})`, got, expected, error: Math.abs(got - expected) });
}

// Near-0.5 normal quantile test (Acklam polynomial divergence check)
const near05Results = [];
const near05ps = [0.4999, 0.5001];
const near05Refs = { '0.4999': -0.000250662830088, '0.5001': 0.000250662830088 };
for (const [ps, expected] of Object.entries(near05Refs)) {
  const p = parseFloat(ps);
  const got = normalQuantile(p, 0, 1);
  near05Results.push({ name: `Φ⁻¹(${p})`, got, expected, error: Math.abs(got - expected) });
}

// ---------------------------------------------------------------------------
// Print results
// ---------------------------------------------------------------------------

let allPass = true;

allPass &= printTable('Normal CDF (threshold 1e-6)', normalCdfResults, 1e-6);
allPass &= printTable('Normal PDF (threshold 1e-6)', normalPdfResults, 1e-6);
allPass &= printTable('Normal Quantile (threshold 1e-7)', normalQuantileResults, 1e-7);
allPass &= printTable('t CDF (threshold 1e-6)', tCdfResults, 1e-6);
allPass &= printTable('t Quantile (threshold 1e-7)', tQuantileResults, 1e-7);
allPass &= printTable('Normal Quantile near 0.5 (threshold 1e-7)', near05Results, 1e-7);

console.log(`\n=== Max Abs Error Summary ===`);
console.log(`Normal CDF:      ${maxAbsError(normalCdfResults).toExponential(4)} (<=1e-6)`);
console.log(`Normal PDF:      ${maxAbsError(normalPdfResults).toExponential(4)} (<=1e-6)`);
console.log(`Normal Quantile: ${maxAbsError(normalQuantileResults).toExponential(4)} (<=1e-7)`);
console.log(`t CDF:           ${maxAbsError(tCdfResults).toExponential(4)} (<=1e-6)`);
console.log(`t Quantile:      ${maxAbsError(tQuantileResults).toExponential(4)} (<=1e-7)`);
console.log(`Normal Q near05: ${maxAbsError(near05Results).toExponential(4)} (<=1e-7)`);

console.log(`\n=== OVERALL: ${allPass ? 'ALL PASS' : 'SOME FAIL'} ===`);

process.exit(allPass ? 0 : 1);
