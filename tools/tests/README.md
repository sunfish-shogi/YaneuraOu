# テスト

エンジン外から実行する、継続的に保守するテストを置く。使い捨ての調査スクリプトや、コンパイル結果・モデルなどの生成物はここに置かない。エンジン内の `unittest` コマンドのテストは `source/testcmd/` にある。

リポジトリのルートからPythonの単体テストを実行する。

```sh
python3 -m unittest discover -s tools/tests -p 'test_*.py'
```

| フォルダ・テスト | 対象 |
|---|---|
| `build/test_makefile.py`、`build/test_pgo.py` | ビルド・PGOの補助 |
| `build/test_stockfish_conditionals.py` | Stockfishとの条件分岐 |
| `engine/test_generic_thread.py`、`engine/generic_thread_test.cpp` | 汎用スレッドプール |
| `engine/test_movepick_sort.py`、`engine/movepick_sort_test.cpp` | 指し手の部分ソートと駒情報の保持 |
| `engine/test_mate_hash_lifecycle.py`、`engine/mate_hash_lifecycle_test.cpp` | 詰将棋ハッシュのライフサイクル |
| `engine/test_tt_ownership.py`、`engine/tt_ownership_test.cpp` | 置換表の所有関係とビルド |
| `nnue/test_cyf_arch.py` | CYFアーキテクチャ名の解析 |
| `nnue/test_sfnn2.py`、`nnue/sfnn2_forward_test.cpp` | SFNN2の形式、整数推論、SIMDとスカラーの一致 |
| `wasm/test_wasm_build.py` | WebAssemblyのビルド補助 |

`nnue/sfnn2_k5k5_smoke.py` は `SFNNv20_halfkahm2_1024_16_32_k5k5_progress8` のビルド済みエンジンを引数に取り、全ての玉の段の組み合わせと両手番についてLayerStackの選択を検証する。

`nnue/sfnnv20_k8k8_smoke.py` は小型の `k8k8_progress8` エンジンを使い、玉同士が接触しない全配置と両手番についてLayerStackの選択を検証する。

`nnue/sfnnv20_compat_smoke.py` は小型CYF構成でビルドしたエンジンを使い、新旧のネットワークヘッダーと不一致の拒否を確認する。対象のarch名と実行方法はスクリプトに記載する。

`engine/usi_stop_smoke.py` はビルド済み通常探索エンジンを引数に取り、即時停止と合法手のない局面での停止・ponderhitを確認する。

`nnue/sfnn_progress_smoke.py` はビルド済みエンジンを引数に取り、進行度ネットワークの読み込みと評価を確認する。`wasm/` の `wasm_*_smoke.js` は各ビルドの動作確認、`build_wasm_deep_mock.py` と `wasm_deep_mock_nn.cpp` はその模擬Deepエンジンのビルドに使う。`deep/dual_engine_mock_smoke.py` はONNX Runtimeを用いたデュアルエンジンの確認に使う。これらの実行方法は `.github/workflows/` の対応ジョブを参照する。

## WASM の Relaxed SIMD 比較

Node.js 24 でリポジトリのルートから実行します。追加パッケージは不要です。測定するモデルの通常版と Relaxed SIMD 版を用意し、各 JS と同じ場所に対応する `.worker.js` と `.wasm` を置いてください。

| モデル | 通常版 | Relaxed SIMD 版 |
| --- | --- | --- |
| つようら王11 mini | `build/mini/engine.js` | `build/mini-relaxed/engine.js` |
| つようら王11 micro | `build/micro/engine.js` | `build/micro-relaxed/engine.js` |
| 水匠5 | `build/wasm/halfkp.noeval/lib/yaneuraou.halfkp.noeval.js` | `build/wasm-relaxed-simd/halfkp.noeval/lib/yaneuraou.halfkp.noeval.js` |

`eval/mini/`、`eval/micro/`、`eval/suisho5/` にそれぞれ対応する `nn.bin` を置きます。mini と micro は同じ場所に `progress.bin` も必要で、`eval_options.txt` があれば読み込みます。

```sh
node tools/tests/wasm/wasm_nnue_bench.js mini
node tools/tests/wasm/wasm_nnue_bench.js micro movetime 750 12
node tools/tests/wasm/wasm_nnue_bench.js suisho5 nodes 250000 12
```

引数はモデル、制限方式、1局面あたりの上限、測定回数の順です。既定は `nodes 50000 12`、方式だけを変える場合は `movetime` が750ミリ秒、`depth` が深さ13です。

同じ Node.js プロセスで両版を各2回ウォームアップし、実行順を交互に入れ替えます。ハッシュ16 MB、1スレッド、FV_SCALE=24 で標準4局面を探索します。時間制限以外では局面ごとのノード数、評価値、最善手の一致も検証します。各行の数値は通常版、Relaxed SIMD 版の順です。`ms` は探索時間、`wallMs` は bench 送信から後続の usiok 受信までの経過時間です。最後に各指標の中央値と変化率を表示します。
