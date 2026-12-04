# Word Atlas 词库

- `word-atlas.json`：完整结构化数据（`ex` 可多于两条并带 `src` 出处；`col` 可为带例句的对象）
- `word-atlas.csv`：表格版，固定列，只含前两条例句、搭配为紧凑串（完整信息看 JSON）
- `extra-examples.json`：补充例句的增量源，由 `scripts/atlas/merge_extra_examples.mjs` 并入上面两份

字段说明：[../docs/dataset.md](../docs/dataset.md)。授权：CC BY 4.0，署名 “Word Atlas contributors”。
