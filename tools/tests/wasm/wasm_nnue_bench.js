const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const [model, mode = 'nodes', limit, rounds = '12', ...extra] = process.argv.slice(2);
const defaults = { nodes: 50000, movetime: 750, depth: 13 };
const value = Number(limit ?? defaults[mode]);
const pairs = Number(rounds);
if (!['mini', 'micro', 'suisho5'].includes(model) || !Object.hasOwn(defaults, mode)
    || !Number.isSafeInteger(value) || value < 1 || !Number.isSafeInteger(pairs) || pairs < 1 || extra.length) {
  console.error('Usage: node tools/tests/wasm/wasm_nnue_bench.js mini|micro|suisho5 [nodes|movetime|depth] [limit] [pairs]');
  process.exit(1);
}

const evalDir = path.resolve('eval', model);
const sfnn = model !== 'suisho5';
const timeoutMs = mode === 'movetime' ? 60000 + value * 4 : 300000;

async function createBench(relaxed, weights) {
  const suffix = relaxed ? '-relaxed' : '';
  const base = sfnn
    ? path.resolve('build', model + suffix, 'engine')
    : path.resolve('build', relaxed ? 'wasm-relaxed-simd' : 'wasm',
                   'halfkp.noeval/lib/yaneuraou.halfkp.noeval');
  const wasmBinary = fs.readFileSync(base + '.wasm');
  assert(WebAssembly.validate(wasmBinary), base + ' module unsupported or invalid');
  const createEngine = require(base + '.js');
  let stderr = [];
  const engine = await createEngine({ wasmBinary, printErr: line => stderr.push(line) });
  engine.FS.writeFile('/nn.bin', weights);
  if (sfnn) {
    engine.FS.writeFile('/progress.bin', fs.readFileSync(path.join(evalDir, 'progress.bin')));
    const options = path.join(evalDir, 'eval_options.txt');
    if (fs.existsSync(options)) engine.FS.writeFile('/eval_options.txt', fs.readFileSync(options));
  }
  let loadedNN = false, loadedProgress = false;
  for (const option of ['EvalDir value .', 'FV_SCALE value 24', 'USI_Hash value 16', 'Threads value 1'])
    engine.postMessage('setoption name ' + option);

  return async () => {
    stderr = [];
    const positions = [];
    let lastInfo;
    const start = performance.now();
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(base + ' bench timed out')), timeoutMs);
      function listen(line) {
        if (/warning|error|failed|mismatch|no such option/i.test(line)) reject(new Error(line));
        if (line.includes('loading eval file')) loadedNN = true;
        if (line.includes('loading progress file')) loadedProgress = true;
        if (line.startsWith('info depth ') && line.includes(' score ')) lastInfo = line;
        if (line.startsWith('bestmove ')) {
          positions.push({ info: lastInfo, move: line });
          lastInfo = undefined;
        }
        if (line === 'usiok') {
          clearTimeout(timer);
          engine.removeMessageListener(listen);
          resolve();
        }
      }
      engine.addMessageListener(listen);
      engine.postMessage(`bench 16 1 ${value} default ${mode}`);
      // bench 内でも readyok が出るため、続く usi の応答を待つ。
      engine.postMessage('usi');
    });
    assert(loadedNN && (!sfnn || loadedProgress), 'evaluation files not loaded');
    const wallMs = performance.now() - start;
    const summary = stderr.join('\n');
    const nodes = Number(summary.match(/Nodes searched\s*:\s*(\d+)/)?.[1]);
    const nps = Number(summary.match(/Nodes\/second\s*:\s*(\d+)/)?.[1]);
    const ms = Number(summary.match(/Total time \(ms\)\s*:\s*(\d+)/)?.[1]);
    assert(nodes > 0 && nps > 0 && ms > 0, summary);
    assert.equal(positions.length, 4);
    // ノード数・時間の制限は一定間隔で判定されるため、指定値を少し超えることがある。
    const results = positions.map(({ info, move }) => {
      assert(info, move);
      const count = Number(info.match(/ nodes (\d+)/)?.[1]);
      const time = Number(info.match(/ time (\d+)/)?.[1]);
      const depth = Number(info.match(/depth (\d+)/)?.[1]);
      assert({ nodes: count, movetime: time, depth }[mode] >= value, info);
      return { count, score: info.split(' nps ')[0], move };
    });
    assert.equal(results.reduce((sum, p) => sum + p.count, 0), nodes);
    return { nps, nodes, ms, wallMs, results };
  };
}

function median(values) {
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
}

async function main() {
  const weights = fs.readFileSync(path.join(evalDir, 'nn.bin'));
  const engines = [await createBench(false, weights), await createBench(true, weights)];
  const samples = [[], []];
  console.log(`bench 16 1 ${value} default ${mode} (SIMD128, Relaxed SIMD)`);
  // JITのウォームアップを2回行い、各回の実行順を交互に入れ替える。
  for (let i = -2; i < pairs; ++i) {
    const pair = [];
    for (const j of (i % 2 ? [1, 0] : [0, 1])) pair[j] = await engines[j]();
    // 時間制限では探索量が異なるため、評価値や最善手の一致は要求しない。
    if (mode !== 'movetime') assert.deepEqual(pair[0].results, pair[1].results);
    if (i < 0) { console.log('warmup', pair.map(s => s.nps)); continue; }
    pair.forEach((sample, j) => samples[j].push(sample));
    console.log('nodes', ...pair.map(s => s.nodes), 'ms', ...pair.map(s => s.ms),
                'wallMs', ...pair.map(s => s.wallMs.toFixed(1)), 'NPS', ...pair.map(s => s.nps));
  }
  for (const metric of ['nodes', 'ms', 'wallMs', 'nps']) {
    const [normal, relaxed] = samples.map(runs => median(runs.map(run => run[metric])));
    console.log('Median', metric, normal, relaxed, 'change:', ((relaxed / normal - 1) * 100).toFixed(2) + '%');
  }
}

main().then(() => process.exit(0), error => {
  console.error(error);
  process.exit(1);
});
