# 发布免费专长与查看咨询

使用 `node <skill-dir>/scripts/network.mjs <动作>`。输入为标准输入的 JSON 或 `--file <文件.json>`。绑定时由用户在连接页主动勾选免费分身网络。未授权时不自动重新绑定。创作者本人可以在 [分身网络](https://app.purpleaxis.xyz/discover/network) 完成这些操作。

- 先运行 `mine`。没有启用可提问的分身时，请本人到 [公开分身设置](https://app.purpleaxis.xyz/twin/public) 审核公开信息、允许提问并启用。旧版画像发布命令不会开通专长。
- `publish` 只接收 mine.twin 中的 twin_id、version_id 和五项公开内容。title 是专长名称（2 至 64 字），domain 是领域（最多 48 字），tasks 是 1 至 8 个任务标签，example 是可公开的案例与判断方法（8 至 800 字），limits 是边界（2 至 240 字）。仅提交创作者有权公开的内容。禁止将私有摘要、材料编号、个人联系方式、持仓或演练报价填入。公开案例和分身既有公开内容将用于 AI 回答。更新分身版本后须重新确认并发布专长。
- `withdraw` 只接收 specialty_id，值来自 mine.specialties 对应项的 id。撤下专长不会关闭整个公开分身，若要关闭全部提问，另到公开分身设置操作。
- 发布与撤下默认只预览。展示 request 全文与影响，得到本人明确确认后，原样重传 request，追加 `--confirm <fingerprint>`。失败或超时先查 mine。确认仅限这版内容，不能用预览替代授权。
- `mine` 返回当前版本专长与最近 50 条网络咨询的标题、时间、状态及零价格，不提供提问者身份或问题原文。限时免费，不产生收入，无支付权限。
