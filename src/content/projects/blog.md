---
title: "Ethergray Blog"
summary: "个人知识库与技术实验场。"
description: "把动静结合发布、Neon 动态内容、实时状态与 GitHub 登录写作后台整合在一起的个人博客。"
status: "进行中"
tags:
  - Astro
  - TypeScript
  - PostgreSQL
order: 1
href: "https://github.com/Ethergray2007/Ethergray_blog"
featured: true
---

[打开博客首页](/) 可以体验阅读端，开发过程记录在[「开始搭建 EtherGray Blog」](/posts/hello-astro)。

已经实现的部分：

- **动静结合与 Neon 动态发布**：友链、项目与致谢页构建期预渲染；文章、说说、搜索与 RSS 实时读取 Neon PostgreSQL，并配合 Netlify CDN 30 秒缓存。
- **在线写作与图床**：后台支持文章与说说创建、编辑、定时发布、回收站、修订历史、实时预览与 Netlify Blobs 传图。
- **实时状态与近况后台**：通过 Netlify Blobs 维护实时活体状态与 `/now` 近况，零数据库冷启动。
- **登录保护**：使用 Better Auth + GitHub OAuth 单博主鉴权，限制只有站点所有者可以进入后台。
