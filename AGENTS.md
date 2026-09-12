# GenFlow 项目记忆

- 产品定位：专业的 scRNA-seq 科研分析网站，优先保证真实结果、样本设计、注释审核与分析溯源。
- 用户要求重点优化报告页面，并验证日间、深色主题和移动端。固定回归项目为 `http://localhost/projects/6aa4042dbc2f1a152ad2d9d8/result`。
- 用户已授权默认使用账号 `13800138000` 做本地功能测试；密码存于根目录被 Git 忽略的 `.env.test.local`（`GENFLOW_TEST_PASSWORD`）。使用现有登录会话优先；需要登录时读取该本机文件，不打印、不提交、不复制到报告。文件不存在时向用户获取凭据，不猜测密码。
- 测试账号授权不等于删除研究数据或重跑耗时分析的授权。优先只读回归，提交与删除测试使用明确的一次性测试项目。
- 本地 `localhost` 使用 Docker Compose 前端镜像；代码更新后运行前端构建及交互测试，再按任务需要重建并更新 frontend 服务。避免影响 worker 的分析任务。
- Shell 命令使用明确 workdir；本机登录 shell 可能改变 npm 的工作目录，Node 检查建议使用 login=false。
