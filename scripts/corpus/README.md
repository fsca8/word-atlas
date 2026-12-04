# 语料扩句管线 / Corpus pipeline

离线脚本：从公有领域书籍与 Tatoeba 里为每个词条挑一条例句，产物并进 `data/extra-examples.json`。
只依赖 Python 3 标准库，外加 `opencc-python-reimplemented`（简繁转换）。

## 准备

```bash
export WA_CORPUS_DIR="${TMPDIR:-/tmp}/wa-corpus"   # 中间产物目录，默认 $TMPDIR/wa-corpus
mkdir -p "$WA_CORPUS_DIR"/{books,tatoeba,out}

# 书目录（Gutenberg 官方 CSV；主站维护时用镜像）
curl -o "$WA_CORPUS_DIR/pg_catalog.csv" https://www.gutenberg.org/cache/epub/feeds/pg_catalog.csv
# 或 https://gutenberg.pglaf.org/cache/epub/feeds/pg_catalog.csv

# Tatoeba 三个文件（CC BY 2.0 FR）放 $WA_CORPUS_DIR/tatoeba/
#   eng_sentences.tsv.bz2  cmn_sentences.tsv.bz2  eng-cmn_links.tsv.bz2
#   下载页 https://downloads.tatoeba.org/exports/per_language/
pip install opencc-python-reimplemented
```

## 跑

```bash
cd scripts/corpus
python3 fetch_books.py 2000     # 选书 + 下载正文到 $WA_CORPUS_DIR/books/（可中断重跑，已存在会跳过）
python3 mine_tatoeba.py         # → out/tatoeba-candidates.json
python3 mine_books.py           # → out/book-candidates.json（几千本书、单线程十几分钟）
python3 assemble.py             # → out/generated-examples.json（抓 RDF 下载量加权、格式化出处）
python3 merge_into_repo.py      # 并进 data/extra-examples.json（保留手工策展的词条）
```

然后回仓库根：

```bash
node scripts/atlas/merge_extra_examples.mjs   # 写进词条分片 + data/word-atlas.json + index.json
npm run check:atlas && npm test
```

## 选题与过滤（改参数看这里）

- 句长 9–24 token，首字母大写、以 `. ! ?` 结尾，句内引号不超过一对；
- 目标词多次出现、句首是关系词/连词（`that`/`which`/`all`…）、专有名词过多、超纲词过多都会扣分；
- `assemble.py` 里 `UNSUITABLE` 命中整句丢弃；作者带 `BCE`/`BC` 的古书整本跳过；
- `src` 只写 `《书名》作者`，不写年份；Tatoeba 例句带中文译文并用 `opencc t2s` 统一为简体；
- 输出词的键是**词条 id**（`day-off`），不是 `w`（`day off`）。

## 授权

书籍正文来自 Project Gutenberg（公有领域）；Tatoeba 例句为 CC BY 2.0 FR，需署名。
分发内容时的署名写法见仓库 `CONTENT_LICENSE.md`。
