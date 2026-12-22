# KB Hub · 知识库应用源码

KB Hub 支持知识检索、问答、文档浏览和插件集成。本仓库提供独立的脱敏源码快照，可以沿着界面、服务端和连接器阅读请求的处理过程。

## 代码地图

| 目录 | 内容 |
| --- | --- |
| [sirchmunk/web](sirchmunk/web) | 知识库界面、查询体验与文档浏览 |
| [sirchmunk/src](sirchmunk/src) | 检索引擎、服务端接口及知识库逻辑 |
| [plugins/ds-bot](plugins/ds-bot) · [plugins/dsh-knowhub](plugins/dsh-knowhub) | 客户端和知识库插件的接口与实现 |
| [aihot-engine](aihot-engine) · [aihot-bridge](aihot-bridge) | 公开信息源处理、服务端和集成桥接 |
| [evolution](evolution) | 反馈、检索与服务模块 |

## 使用范围

- 本仓库只提供源码、必要的配置示例、依赖清单及许可说明。业务文档、人员目录、会话、数据库、索引、部署配置、模型和打包交付文件均不随源码提供。
- 先阅读 [Python 项目配置](sirchmunk/pyproject.toml)、[Web 依赖清单](sirchmunk/web/package.json) 和 [Go 模块声明](evolution/backend/go.mod)。不同子项目有独立的依赖与运行时要求。
- 如需本地开发，请建立空白数据目录，使用自建样本文档，按需配置自己的认证服务和模型接口。部分模板、字体、媒体、生成的客户端文件和环境专用资源需要另行准备。
- 本版本使用通用文字标识，移除了默认 OAuth 客户端标识和专用地址示例。连接外部服务前请单独配置并验证授权范围。

## 许可与署名

保留各子项目原有的版权和许可说明。请分别查看 [Sirchmunk 许可](sirchmunk/LICENSE)、[DS Bot 许可](plugins/ds-bot/LICENSE) 与 [第三方声明](plugins/ds-bot/NOTICE)、[AIHOT 许可](aihot-engine/LICENSE) 与 [品牌和素材说明](aihot-engine/NOTICE)。公开源码不代表授予第三方商标使用权。
