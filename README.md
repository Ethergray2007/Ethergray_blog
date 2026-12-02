# Ethergray Blog

一个基于 Astro 构建的个人博客，写技术，也记录学习过程。

线上地址：[ethergray.netlify.app](https://ethergray.netlify.app/)

## 特性

- **动静结合**：友链、项目与关于页在构建时预渲染；文章、说说、搜索、RSS/Atom 与站点地图实时读取 Neon 数据库，配合 Netlify CDN 30 秒缓存。
- **在线写作与图床**：内置 `/admin` 写作后台（GitHub OAuth 单博主鉴权），支持 Markdown 工具栏与服务端同款实时预览、`Ctrl/Cmd+S` 快捷保存、定时发布、本地草稿防丢、软删除回收站、修订历史回滚、主题化确认弹窗、Netlify Blobs 拖拽/粘贴传图与说说快发管理。
- **排版与阅读**：支持全站快捷命令与搜索面板（`/`、`Ctrl/Cmd+K`）、代码高亮与语言顶栏一键复制、KaTeX 公式、Mermaid 图表、提示块、字数与阅读时长、宽屏吸顶目录与窄屏目录抽屉、图片灯箱、轻量 Toast 反馈、中英文动态 OG 分享图、阅读量与点赞互动及 Giscus 评论。
- **主题与工程守卫**：支持前后台浅色 / 深色主题切换、中英文文案同步守卫、数据库迁移完整性校验与 16 组离线自动化测试。

## 技术栈

- **框架与样式**：Astro 7 · TypeScript · Tailwind CSS 4 · daisyUI 5
- **服务端与认证**：Elysia · Better Auth（GitHub OAuth）
- **数据库与部署**：Neon PostgreSQL · Drizzle ORM · Netlify

## 文档

更多部署、维护与开发说明见仓库文档：

- [部署指南](docs/DEPLOYMENT.md)
- [日常维护](docs/MAINTENANCE.md)
- [动态发布方案](docs/DYNAMIC-PUBLISHING.md)
- [学习路线](docs/LEARNING-ROADMAP.md)
- [项目约定](AGENTS.md)

## 许可

基于 [AstroPaper](https://github.com/satnaing/astro-paper) 二次开发，采用 [MIT](LICENSE) 协议。
