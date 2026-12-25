# 保存与接续学习、方法和实验

只在用户要求保存时写本机。所有示例均为虚构，使用当前包的绝对路径。两个命令都接收标准输入的单个 JSON 对象，也可加 `--file <文件.json>`。

续做时先核对当前版本，只给一个下一步。反证未解决先验证反证；仅有代跑请本人亲自改一个条件重跑；已完成就按 next_step 进入下一次对照。不要重复出已答过的题。区分本人解释和操作自述、同伴转述、助手实跑及待核实项。有多条同名练习时请本人选，不按标题合并。经本人允许将练习沉淀到研究时交给 Twin Plan，按其 references/growth.md 绑定实际编号和版本。只要求保存练习时不扩展范围。

先用 `node <skill-dir>/scripts/workspace-status.mjs context` 查询。例如 `{"kind":"lesson","subject":"读公告"}`，省略主题可看类型索引。多条时让用户选，按 `next_offset` 继续传 `offset`。按编号查询用 `{"record_id":"记录编号","revision":1}`，不传版本取当前版。历史结果只在对应版本的 `related` 中。

保存用 `node <skill-dir>/scripts/journal.mjs apply`。每次新操作传唯一 operation_id，只用 1–96 位英文字母、数字、下划线或短横线，不含空格。原样重试复用编号。仅 `local=committed` 表示本机提交成功。没有上传或设置提醒。旧档案、冲突或写入失败按入口的本地记录兼容规则处理。

```json
{"contract":"pa.local.v2","operation_id":"demo-lesson-1","expected":[],"changes":[
  {"op":"create","kind":"lesson","data":{"subject":"读公告","exercise":"找出披露和推断","next_step":"核对实际交付时间","status":"in_progress"}}
]}
```

下列每行均为一条可替换的 `changes` 元素。`lesson` 可补 `feedback`，完成后用 `completed`。`method` 的 `steps` 保持原顺序。实验 `gaps` 记录缺失项，不清楚的必填信息明确写“待确认”。

```json
{"op":"create","kind":"method","data":{"subject":"跟踪方法","steps":["查首次披露","对照实际交付"],"next_step":"找反例","failure_condition":"交付未达到预设条件"}}
```

```json
{"op":"create","kind":"experiment","data":{"subject":"公告效应","hypothesis":"公告后相对变化持续","window":"5个交易日","parameters":["等权"],"data_availability":"按首次公开时间","sample":"当时成分含退市样本","baseline":"同行业同期对照","costs":"待确认","failure_condition":"样本外差异消失","gaps":["历史修订版本"]}}
```

修改给出原因，`expected` 与 `target` 均用当前记录编号和版本，`patch` 仅传修改项。换主题另建。旧版本保留。新版尚无运行记录，不能套用旧版结果。

```json
{"contract":"pa.local.v2","operation_id":"demo-update-1","expected":[{"record_id":"实验编号","revision":1}],"changes":[
  {"op":"revise","target":{"record_id":"实验编号","revision":1},"patch":{"window":"10个交易日"},"reason":"检查持续时间"}
]}
```

仅当有实际运行依据时才能在 `changes` 中登记下列操作，`expected` 放实验当前版。`source` 取 `user_report` 或 `host_receipt`，后者须有宿主真实运行回执。`output_ref` 只记录输出位置，不读取文件。此命令不执行回测，也不核实外部输出。

```json
{"op":"record_run","target":{"record_id":"实验编号","revision":2},"data_version":"输入快照标识","conditions":"运行环境和参数说明","output_ref":"输出位置","source":"user_report"}
```
