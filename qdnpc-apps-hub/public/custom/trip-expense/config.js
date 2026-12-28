/**
 * 出差报销助手（TripExpense Assistant）校内推广站前端兜底配置
 * 注意：使用 Docker / Node 服务运行时，/config.js 会由服务端根据 .env 动态生成，
 * 升级覆盖部署包绝不会丢失配置；本静态文件仅用于无 Node 进程的纯静态 Nginx 托管兜底。
 */
window.PORTAL_CONFIG = {
  // GitHub 仓库信息（仅用于源码/Issue 跳转与校内全挂时的极端兜底）
  githubOwner: 'platxuanpu',
  githubRepo: 'TripExpense-Assistant',
  githubRepoUrl: 'https://github.com/platxuanpu/TripExpense-Assistant',
  githubReleasesApi:
    'https://api.github.com/repos/platxuanpu/TripExpense-Assistant/releases?per_page=6',

  // 校内镜像服务器根地址（Node 模式下由 .env 的 CAMPUS_PUBLIC_BASE_URL 自动注入）
  campusBaseUrl: '',

  // 若由 Nginx 静态托管 /downloads/，在 .env 中设置 USE_NGINX_DOWNLOADS_BEACON=true 即可（无需手改本文件）
  useNginxDownloadsBeacon: false,

  // 默认版本与视觉素材对应版本（由 scripts/sync-campus-portal.mjs 与主仓库自动对齐）
  defaultTag: 'v2.5.2',
  appVersion: '2.5.2',
  mediaVersion: '2.4.2',

  // 同源校内媒体资源（零外网依赖，纯校园网秒开）；*FallbackUrl 仅在极端单页离线断图时兜底
  media: {
    posterImageUrl: '/custom/trip-expense/media/poster.png',
    posterImageFallbackUrl:
      'https://raw.githubusercontent.com/platxuanpu/TripExpense-Assistant/main/docs/image.png',
    videoUrl: '/custom/trip-expense/media/guide.mp4',
    videoCoverUrl: '/custom/trip-expense/media/video-cover.jpg',
    screenshotUrl: '/custom/trip-expense/media/screenshot.png',
    screenshotFallbackUrl:
      'https://raw.githubusercontent.com/platxuanpu/TripExpense-Assistant/main/docs/screenshot.png',
  },

  // 前端定时向校内同源 /api/releases 静默刷新同步状态的周期（分钟）
  clientRefreshMinutes: 10,

  // 群推广文案中的组织署名（Node 模式下由 .env 的 ORG_NAME 注入）
  orgName: '黔东南理工职业学院 · 教育技术与信息中心',

  // 常见问题第 5 问的技术支持说明（Node 模式下由 .env 的 SUPPORT_INFO 注入）
  supportInfo:
    '教育技术与信息中心技术支持（也可直接在下方花 30 秒提交问题反馈，我们高频迭代更新）',
};
