#!/usr/bin/env node
/**
 * 黔东南理工职业学院 · 应用软件共创平台（apps.qdnpc.edu.cn）
 * 分类测试样本一键生成与一键清理工具
 *
 * 用法：
 *   node qdnpc-apps-hub/scripts/demo-samples.mjs seed   # 为 5 大分类各生成 2 款测试样本软件（共 10 款）
 *   node qdnpc-apps-hub/scripts/demo-samples.mjs clean  # 一键清理所有 demo-* 样本软件及图标/预览文件
 *
 * 说明：
 * - 仅操作运行时数据目录 data/，绝不修改 seed/apps.json，也不会影响正式打包与「出差报销助手」数据。
 */

import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getConfig } from '../server/config.mjs';
import { ensureStoreInitialized, readAllApps, writeAllApps, writeAppReleaseManifest } from '../server/store.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const HUB_ROOT = path.resolve(__dirname, '..');

function makeIconSvg(c1, c2, glyphSvg) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs>
    <linearGradient id="bg" x1="36" y1="24" x2="476" y2="488" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="${c1}" />
      <stop offset="100%" stop-color="${c2}" />
    </linearGradient>
    <linearGradient id="shine" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.28" />
      <stop offset="50%" stop-color="#ffffff" stop-opacity="0" />
    </linearGradient>
  </defs>
  <rect x="28" y="28" width="456" height="456" rx="108" fill="url(#bg)" />
  <rect x="28" y="28" width="456" height="228" rx="108" fill="url(#shine)" />
  ${glyphSvg}
</svg>
`;
}

function makePreviewSvg({ title, tag, accent, accentSoft, bodySvg }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540" width="960" height="540">
  <defs>
    <linearGradient id="canvasBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${accentSoft}" />
      <stop offset="100%" stop-color="#f8fbff" />
    </linearGradient>
  </defs>
  <rect width="960" height="540" fill="url(#canvasBg)" />
  <!-- 极淡网格背景 -->
  <g stroke="${accent}" stroke-opacity="0.06" stroke-width="1">
    <path d="M0 90H960M0 180H960M0 270H960M0 360H960M0 450H960" />
    <path d="M160 0V540M320 0V540M480 0V540M640 0V540M800 0V540" />
  </g>
  <!-- 窗口容器 -->
  <rect x="44" y="34" width="872" height="472" rx="20" fill="#ffffff" stroke="${accent}" stroke-opacity="0.16" stroke-width="1.5" />
  <!-- 窗口顶栏 -->
  <path d="M44 54 A20 20 0 0 1 64 34 H896 A20 20 0 0 1 916 54 V84 H44 Z" fill="#f3f7fd" />
  <circle cx="76" cy="59" r="6" fill="#f87171" />
  <circle cx="98" cy="59" r="6" fill="#fbbf24" />
  <circle cx="120" cy="59" r="6" fill="#34d399" />
  <text x="148" y="65" font-family="PingFang SC, Microsoft YaHei, sans-serif" font-size="16" font-weight="700" fill="#0f294a">${title}</text>
  <rect x="756" y="45" width="136" height="28" rx="14" fill="${accent}" fill-opacity="0.12" />
  <text x="824" y="64" text-anchor="middle" font-family="PingFang SC, Microsoft YaHei, sans-serif" font-size="13" font-weight="700" fill="${accent}">${tag}</text>
  <line x1="44" y1="84" x2="916" y2="84" stroke="${accent}" stroke-opacity="0.12" />
  ${bodySvg}
</svg>
`;
}

const DEMO_SAMPLES = [
  // ==================== 1. 办公财务（office） ====================
  {
    app: {
      id: 'demo-doc-formatter',
      name: '公文排版一键规范器',
      enName: 'QDNPC DocFormatter',
      subtitle: '一键套用 GB/T 9704 党政机关公文字体、行距、页码与红头版式，写完报告 5 秒规范导出 Word / PDF。',
      category: 'office',
      developer: '教育技术与信息中心',
      certification: 'official',
      status: 'published',
      featured: false,
      sortOrder: 20,
      badges: ['测试样本', '国标公文', '纯本机离线'],
      platforms: ['windows', 'macos'],
      iconUrl: '/uploads/demo-doc-formatter/icon.svg',
      pageMode: 'template',
      themeColor: '#0A62C4',
      distribution: {
        type: 'local-file',
        local: {
          version: 'v1.4.0',
          releaseNotes: '新增学院常用通知、请示、会议纪要 3 套红头预设模板，自动修正中英文标点与页码奇偶对齐。',
          files: [
            {
              name: 'QDNPC-DocFormatter-1.4.0-win.exe',
              label: 'Windows 免安装绿色版',
              os: 'windows',
              desc: '测试样本文件（演示本地托管下载样式）',
              size: 18454937,
              sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
              url: '/uploads/demo-doc-formatter/preview.svg',
            },
            {
              name: 'QDNPC-DocFormatter-1.4.0-mac.dmg',
              label: 'macOS 通用版',
              os: 'macos',
              desc: '测试样本文件（支持 Apple 芯片与 Intel Mac）',
              size: 21495808,
              sha256: '8f434346648f6b96df89dda901c5176b10a6d83961dd3c1ac88b59b2dc327aa4',
              url: '/uploads/demo-doc-formatter/preview.svg',
            },
          ],
        },
      },
      media: {
        screenshotUrl: '/uploads/demo-doc-formatter/preview.svg',
      },
      highlights: [
        '内置 GB/T 9704 党政公文标准：三号仿宋_GB2312、小标宋标题、28 磅固定行距一键套用',
        '自动识别一二三级标题层级并批量修正黑体、楷体与圆括号全半角问题',
        '支持学院常用请示、通知、会议纪要模板，导出标准 Word (.docx) 与打印级 PDF',
      ],
      steps: [
        { title: '拖入草稿 Word 文档', desc: '把写好的正文草稿直接拖入窗口，无需提前手工调格式。' },
        { title: '选择公文模板类型', desc: '按需切换「通知 / 请示 / 报告 / 会议纪要」标准预设。' },
        { title: '一键规范并导出', desc: '5 秒完成全篇字体、行距、落款与页码排版，直接打印送审。' },
      ],
      unblockGuide: { enabled: true, windows: true, macos: true, macAppName: 'QDNPC-DocFormatter.app' },
    },
    iconSvg: makeIconSvg(
      '#1e6fd9',
      '#083c8a',
      `<rect x="136" y="104" width="240" height="304" rx="28" fill="#ffffff" />
       <rect x="176" y="152" width="160" height="16" rx="8" fill="#dc2626" />
       <rect x="176" y="196" width="160" height="14" rx="7" fill="#93c5fd" />
       <rect x="176" y="228" width="136" height="14" rx="7" fill="#bfdbfe" />
       <rect x="176" y="260" width="152" height="14" rx="7" fill="#bfdbfe" />
       <circle cx="344" cy="348" r="56" fill="#0f766e" stroke="#ffffff" stroke-width="12" />
       <path d="M320 348 L338 366 L372 330" fill="none" stroke="#ffffff" stroke-width="14" stroke-linecap="round" stroke-linejoin="round" />`
    ),
    previewSvg: makePreviewSvg({
      title: '公文排版一键规范器 v1.4.0',
      tag: '办公财务 · 样本',
      accent: '#0A62C4',
      accentSoft: '#eaf3ff',
      bodySvg: `
        <rect x="74" y="112" width="250" height="360" rx="14" fill="#f5f9ff" stroke="#d5e5fb" />
        <text x="98" y="148" font-family="PingFang SC, sans-serif" font-size="15" font-weight="800" fill="#0a2240">选择公文版式预设</text>
        <rect x="96" y="168" width="206" height="44" rx="10" fill="#0a62c4" />
        <text x="116" y="195" font-family="PingFang SC, sans-serif" font-size="14" font-weight="700" fill="#ffffff">✓ 学院正式通知（GB/T 9704）</text>
        <rect x="96" y="224" width="206" height="44" rx="10" fill="#ffffff" stroke="#d5e5fb" />
        <text x="116" y="251" font-family="PingFang SC, sans-serif" font-size="14" fill="#334e6f">部门工作请示 / 报告</text>
        <rect x="96" y="280" width="206" height="44" rx="10" fill="#ffffff" stroke="#d5e5fb" />
        <text x="116" y="307" font-family="PingFang SC, sans-serif" font-size="14" fill="#334e6f">会议纪要标准双线版</text>
        <rect x="96" y="402" width="206" height="44" rx="22" fill="#0f766e" />
        <text x="199" y="429" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="15" font-weight="800" fill="#ffffff">一键规范并导出 PDF</text>

        <rect x="352" y="112" width="534" height="360" rx="14" fill="#ffffff" stroke="#d5e5fb" />
        <text x="619" y="156" text-anchor="middle" font-family="Songti SC, serif" font-size="22" font-weight="800" fill="#c4281f">黔东南理工职业学院文件</text>
        <line x1="400" y1="176" x2="838" y2="176" stroke="#c4281f" stroke-width="2.5" />
        <text x="619" y="218" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="17" font-weight="800" fill="#111827">关于开展 2026 年度校内自研软件征集的通知</text>
        <rect x="404" y="246" width="430" height="12" rx="6" fill="#e2ecf8" />
        <rect x="404" y="272" width="390" height="12" rx="6" fill="#e2ecf8" />
        <rect x="404" y="298" width="415" height="12" rx="6" fill="#e2ecf8" />
        <rect x="404" y="336" width="240" height="12" rx="6" fill="#cbdcf2" />
        <rect x="404" y="362" width="410" height="12" rx="6" fill="#e2ecf8" />
        <rect x="680" y="418" width="156" height="28" rx="8" fill="#e6f7f5" />
        <text x="758" y="437" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="13" font-weight="700" fill="#0f766e">14 处格式已自动校正</text>
      `,
    }),
  },

  {
    app: {
      id: 'demo-asset-inventory',
      name: '校内固定资产扫码盘点助手',
      enName: 'Campus Asset Scan',
      subtitle: '手机浏览器扫码核对办公室与实训室固定资产台账，自动标记盘盈盘亏并一键生成部门盘点表。',
      category: 'office',
      developer: '计划财务处 × 信息中心',
      certification: 'certified',
      status: 'published',
      featured: false,
      sortOrder: 25,
      badges: ['测试样本', '免装 App', '微信扫码即用'],
      platforms: ['web', 'android', 'ios'],
      iconUrl: '/uploads/demo-asset-inventory/icon.svg',
      pageMode: 'template',
      themeColor: '#0284c7',
      distribution: {
        type: 'web-app',
        web: {
          entryUrl: 'https://www.qdnpc.edu.cn',
          version: '在线版 v2.1',
          networkHint: '校园网 / 校外 VPN 均可打开',
          buttonText: '打开扫码盘点（样本演示）',
        },
      },
      media: {
        screenshotUrl: '/uploads/demo-asset-inventory/preview.svg',
      },
      highlights: [
        '手机浏览器直接调起摄像头连扫资产条码与二维码，无需下载安装 App',
        '支持导入资产管理系统 Excel 台账，现场核对位置、保管人与设备状态',
        '盘点结束后自动生成异常清单与带签字栏的部门盘点汇总表',
      ],
      steps: [
        { title: '导入本部门台账', desc: '上传从国资系统导出的 Excel 明细表，自动按房间分组。' },
        { title: '手机现场连扫', desc: '扫描设备标签，已盘自动亮绿灯并记录盘点时间。' },
        { title: '导出盘点汇总表', desc: '一键导出盘实、盘亏与调拨说明表，提交资产管理员复核。' },
      ],
      unblockGuide: { enabled: false },
    },
    iconSvg: makeIconSvg(
      '#0ea5e9',
      '#0369a1',
      `<path d="M132 192 V146 Q132 124 154 124 H200 M312 124 H358 Q380 124 380 146 V192 M380 320 V366 Q380 388 358 388 H312 M200 388 H154 Q132 388 132 366 V320" fill="none" stroke="#ffffff" stroke-width="24" stroke-linecap="round" />
       <rect x="182" y="182" width="44" height="148" rx="10" fill="#ffffff" />
       <rect x="244" y="182" width="22" height="148" rx="8" fill="#bae6fd" />
       <rect x="284" y="182" width="46" height="148" rx="10" fill="#ffffff" />
       <line x1="112" y1="256" x2="400" y2="256" stroke="#fde047" stroke-width="14" stroke-linecap="round" />`
    ),
    previewSvg: makePreviewSvg({
      title: '校内固定资产扫码盘点助手',
      tag: '办公财务 · Web 样本',
      accent: '#0284c7',
      accentSoft: '#e8f6ff',
      bodySvg: `
        <rect x="74" y="112" width="260" height="110" rx="14" fill="#eef8ff" stroke="#bae6fd" />
        <text x="98" y="148" font-family="PingFang SC, sans-serif" font-size="14" fill="#476685">本部门应盘资产</text>
        <text x="98" y="196" font-family="PingFang SC, sans-serif" font-size="36" font-weight="900" fill="#0369a1">186 台</text>

        <rect x="352" y="112" width="260" height="110" rx="14" fill="#ecfdf5" stroke="#a7f3d0" />
        <text x="376" y="148" font-family="PingFang SC, sans-serif" font-size="14" fill="#065f46">已扫码核实</text>
        <text x="376" y="196" font-family="PingFang SC, sans-serif" font-size="36" font-weight="900" fill="#047857">179 台</text>

        <rect x="630" y="112" width="256" height="110" rx="14" fill="#fff7ed" stroke="#fed7aa" />
        <text x="654" y="148" font-family="PingFang SC, sans-serif" font-size="14" fill="#9a3412">待确认 / 位置变更</text>
        <text x="654" y="196" font-family="PingFang SC, sans-serif" font-size="36" font-weight="900" fill="#c2410c">7 台</text>

        <rect x="74" y="246" width="812" height="226" rx="14" fill="#ffffff" stroke="#d5e5fb" />
        <rect x="94" y="272" width="772" height="44" rx="10" fill="#f5f9ff" />
        <text x="114" y="299" font-family="PingFang SC, sans-serif" font-size="14" font-weight="700" fill="#0a2240">QD202400891 · 实训室高配工作站（信息楼 402）</text>
        <text x="790" y="299" font-family="PingFang SC, sans-serif" font-size="13" font-weight="700" fill="#047857">✓ 已盘实</text>
        <rect x="94" y="330" width="772" height="44" rx="10" fill="#f5f9ff" />
        <text x="114" y="357" font-family="PingFang SC, sans-serif" font-size="14" font-weight="700" fill="#0a2240">QD202301422 · 4K 交互式教学一体机（教学楼 B305）</text>
        <text x="790" y="357" font-family="PingFang SC, sans-serif" font-size="13" font-weight="700" fill="#047857">✓ 已盘实</text>
        <rect x="94" y="388" width="772" height="44" rx="10" fill="#fffaf5" />
        <text x="114" y="415" font-family="PingFang SC, sans-serif" font-size="14" font-weight="700" fill="#0a2240">QD202200317 · 便携式投影仪（信息楼 308）</text>
        <text x="782" y="415" font-family="PingFang SC, sans-serif" font-size="13" font-weight="700" fill="#c2410c">待核对位置</text>
      `,
    }),
  },

  // ==================== 2. 教学教务（teaching） ====================
  {
    app: {
      id: 'demo-schedule-ics',
      name: '课表一键转日历工具',
      enName: 'QDNPC Schedule2ICS',
      subtitle: '导入教务系统课表 Excel，3 秒生成标准 .ics 日历文件，支持苹果、华为与小米手机课前自动提醒。',
      category: 'teaching',
      developer: '计算机与信息工程系学生团队',
      certification: 'certified',
      status: 'published',
      featured: false,
      sortOrder: 30,
      badges: ['测试样本', '师生共创', '全手机通用'],
      platforms: ['web', 'ios', 'android'],
      iconUrl: '/uploads/demo-schedule-ics/icon.svg',
      pageMode: 'template',
      themeColor: '#2563eb',
      distribution: {
        type: 'web-app',
        web: {
          entryUrl: 'https://www.qdnpc.edu.cn',
          version: '在线版 v1.8',
          networkHint: '纯浏览器本地解析，不上传个人课表',
          buttonText: '立即转换课表（样本演示）',
        },
      },
      media: {
        screenshotUrl: '/uploads/demo-schedule-ics/preview.svg',
      },
      highlights: [
        '精准适配黔东南理工职业学院最新作息时间表与单双周排课规则',
        '支持自定义课前 15 / 30 分钟弹窗提醒，并自带教学楼教室号与任课教师备注',
        '全部解析在浏览器本机完成，导出标准 .ics 一键导入手机系统日历',
      ],
      steps: [
        { title: '导出教务课表', desc: '从学院教务系统导出本学期个人或班级课表 Excel。' },
        { title: '设置开学第一周日期', desc: '默认已预填本学期校历首日，可自定义课前提醒提前量。' },
        { title: '导入手机系统日历', desc: '下载生成的 .ics 文件，用手机点开即可写入系统日历。' },
      ],
      unblockGuide: { enabled: false },
    },
    iconSvg: makeIconSvg(
      '#3b82f6',
      '#1d4ed8',
      `<rect x="116" y="136" width="280" height="252" rx="34" fill="#ffffff" />
       <path d="M116 170 A34 34 0 0 1 150 136 H362 A34 34 0 0 1 396 170 V214 H116 Z" fill="#bfdbfe" />
       <rect x="174" y="102" width="28" height="68" rx="14" fill="#ffffff" />
       <rect x="310" y="102" width="28" height="68" rx="14" fill="#ffffff" />
       <rect x="158" y="246" width="54" height="44" rx="12" fill="#2563eb" />
       <rect x="229" y="246" width="54" height="44" rx="12" fill="#93c5fd" />
       <rect x="300" y="246" width="54" height="44" rx="12" fill="#93c5fd" />
       <rect x="158" y="308" width="54" height="44" rx="12" fill="#dbeafe" />
       <rect x="229" y="308" width="54" height="44" rx="12" fill="#f59e0b" />
       <rect x="300" y="308" width="54" height="44" rx="12" fill="#dbeafe" />`
    ),
    previewSvg: makePreviewSvg({
      title: '课表一键转日历工具 v1.8',
      tag: '教学教务 · 师生共创',
      accent: '#2563eb',
      accentSoft: '#eef4ff',
      bodySvg: `
        <rect x="74" y="112" width="812" height="360" rx="14" fill="#ffffff" stroke="#d8e6fc" />
        <g font-family="PingFang SC, sans-serif" font-size="14" font-weight="700" fill="#476685">
          <text x="154" y="146" text-anchor="middle">周一</text>
          <text x="312" y="146" text-anchor="middle">周二</text>
          <text x="470" y="146" text-anchor="middle">周三</text>
          <text x="628" y="146" text-anchor="middle">周四</text>
          <text x="786" y="146" text-anchor="middle">周五</text>
        </g>
        <rect x="92" y="168" width="136" height="104" rx="12" fill="#dbeafe" />
        <text x="108" y="200" font-family="PingFang SC, sans-serif" font-size="14" font-weight="800" fill="#1e40af">Python 程序设计</text>
        <text x="108" y="226" font-family="PingFang SC, sans-serif" font-size="12" fill="#3b82f6">信息楼 B204 · 1-2节</text>

        <rect x="250" y="220" width="136" height="104" rx="12" fill="#e0f2fe" />
        <text x="266" y="252" font-family="PingFang SC, sans-serif" font-size="14" font-weight="800" fill="#0369a1">单片机应用实训</text>
        <text x="266" y="278" font-family="PingFang SC, sans-serif" font-size="12" fill="#0284c7">实训楼 A301 · 3-4节</text>

        <rect x="408" y="168" width="136" height="104" rx="12" fill="#fef3c7" />
        <text x="424" y="200" font-family="PingFang SC, sans-serif" font-size="14" font-weight="800" fill="#92400e">高等职业数学</text>
        <text x="424" y="226" font-family="PingFang SC, sans-serif" font-size="12" fill="#b45309">教学楼 C108 · 1-2节</text>

        <rect x="566" y="294" width="136" height="104" rx="12" fill="#dcfce7" />
        <text x="582" y="326" font-family="PingFang SC, sans-serif" font-size="14" font-weight="800" fill="#166534">数据库原理实操</text>
        <text x="582" y="352" font-family="PingFang SC, sans-serif" font-size="12" fill="#15803d">机房 502 · 5-6节</text>

        <rect x="724" y="168" width="136" height="104" rx="12" fill="#ede9fe" />
        <text x="740" y="200" font-family="PingFang SC, sans-serif" font-size="14" font-weight="800" fill="#5b21b6">AI 办公实战课</text>
        <text x="740" y="226" font-family="PingFang SC, sans-serif" font-size="12" fill="#7c3aed">信息楼 A401 · 1-2节</text>

        <rect x="330" y="416" width="300" height="40" rx="20" fill="#2563eb" />
        <text x="480" y="441" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="14" font-weight="800" fill="#ffffff">已生成 64 节日程 · 下载 .ics 日历</text>
      `,
    }),
  },

  {
    app: {
      id: 'demo-exam-seating',
      name: '智能考场编排与监考排班系统',
      enName: 'QDNPC ExamScheduler',
      subtitle: '自动回避冲突课程与相邻同班学生，一键生成考场座位图、门贴、签到表及教师监考通知单。',
      category: 'teaching',
      developer: '教育技术与信息中心',
      certification: 'official',
      status: 'published',
      featured: false,
      sortOrder: 35,
      badges: ['测试样本', '教务提效', '一键出表'],
      platforms: ['windows', 'macos'],
      iconUrl: '/uploads/demo-exam-seating/icon.svg',
      pageMode: 'template',
      themeColor: '#0A62C4',
      distribution: {
        type: 'local-file',
        local: {
          version: 'v2.0.3',
          releaseNotes: '支持 2000+ 考生大考期 3 秒自动编排，新增监考工时均衡算法与缺考快速登记导出。',
          files: [
            {
              name: 'QDNPC-ExamScheduler-2.0.3-win.exe',
              label: 'Windows 办公电脑版',
              os: 'windows',
              desc: '测试样本文件（适用于教务员及系部考务老师）',
              size: 26843545,
              sha256: '4b227777d4dd1fc61c6f884f48641d02b4d121d3fd328cb08b5531fcacdabf8a',
              url: '/uploads/demo-exam-seating/preview.svg',
            },
          ],
        },
      },
      media: {
        screenshotUrl: '/uploads/demo-exam-seating/preview.svg',
      },
      highlights: [
        '自动实现同专业/同班级蛇形错位排座，彻底杜绝相邻作弊隐患',
        '监考排班自动避开教师本人上课时段，并均衡统计各系部监考场次',
        '一键批量输出 A4 考场门贴、桌面准考证贴条与监考签到表 PDF',
      ],
      steps: [
        { title: '导入考生与教室表', desc: '导入教务处下发的考试科目、考生名单与可用教室座位数。' },
        { title: '一键智能编排', desc: '自动校验时间冲突并完成考场分配与监考教师排班。' },
        { title: '批量打印考务资料', desc: '一次打包导出门贴、座位表、签到表与个人监考提醒单。' },
      ],
      unblockGuide: { enabled: true, windows: true, macos: false },
    },
    iconSvg: makeIconSvg(
      '#1d4ed8',
      '#1e3a8a',
      `<rect x="118" y="130" width="84" height="68" rx="16" fill="#ffffff" />
       <rect x="214" y="130" width="84" height="68" rx="16" fill="#93c5fd" />
       <rect x="310" y="130" width="84" height="68" rx="16" fill="#ffffff" />
       <rect x="118" y="222" width="84" height="68" rx="16" fill="#93c5fd" />
       <rect x="214" y="222" width="84" height="68" rx="16" fill="#ffffff" />
       <rect x="310" y="222" width="84" height="68" rx="16" fill="#93c5fd" />
       <rect x="150" y="324" width="212" height="54" rx="18" fill="#fbbf24" />`
    ),
    previewSvg: makePreviewSvg({
      title: '智能考场编排与监考排班系统 v2.0.3',
      tag: '教学教务 · 信息中心',
      accent: '#1d4ed8',
      accentSoft: '#edf2ff',
      bodySvg: `
        <rect x="74" y="112" width="540" height="360" rx="14" fill="#ffffff" stroke="#d5e2fc" />
        <text x="98" y="148" font-family="PingFang SC, sans-serif" font-size="15" font-weight="800" fill="#0a2240">第 03 考场座位分布（教学楼 A202 · 错位混排）</text>
        <rect x="244" y="164" width="200" height="28" rx="8" fill="#1d4ed8" fill-opacity="0.12" />
        <text x="344" y="183" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="13" font-weight="700" fill="#1d4ed8">讲台 / 监考席</text>
        <g fill="#eff6ff" stroke="#bfdbfe">
          <rect x="104" y="212" width="104" height="52" rx="10" /><rect x="228" y="212" width="104" height="52" rx="10" /><rect x="352" y="212" width="104" height="52" rx="10" /><rect x="476" y="212" width="104" height="52" rx="10" />
          <rect x="104" y="282" width="104" height="52" rx="10" /><rect x="228" y="282" width="104" height="52" rx="10" /><rect x="352" y="282" width="104" height="52" rx="10" /><rect x="476" y="282" width="104" height="52" rx="10" />
          <rect x="104" y="352" width="104" height="52" rx="10" /><rect x="228" y="352" width="104" height="52" rx="10" /><rect x="352" y="352" width="104" height="52" rx="10" /><rect x="476" y="352" width="104" height="52" rx="10" />
        </g>
        <text x="344" y="446" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="13" font-weight="700" fill="#0f766e">✓ 0 冲突 · 同班相邻率 0%</text>

        <rect x="636" y="112" width="250" height="360" rx="14" fill="#f5f9ff" stroke="#d5e2fc" />
        <text x="658" y="148" font-family="PingFang SC, sans-serif" font-size="15" font-weight="800" fill="#0a2240">一键导出考务包</text>
        <rect x="658" y="170" width="206" height="44" rx="10" fill="#ffffff" stroke="#d5e2fc" />
        <text x="676" y="197" font-family="PingFang SC, sans-serif" font-size="13.5" fill="#1e3a8a">📄 A4 考场门贴（32份）</text>
        <rect x="658" y="226" width="206" height="44" rx="10" fill="#ffffff" stroke="#d5e2fc" />
        <text x="676" y="253" font-family="PingFang SC, sans-serif" font-size="13.5" fill="#1e3a8a">📋 考生签到表（PDF）</text>
        <rect x="658" y="282" width="206" height="44" rx="10" fill="#ffffff" stroke="#d5e2fc" />
        <text x="676" y="309" font-family="PingFang SC, sans-serif" font-size="13.5" fill="#1e3a8a">👩‍🏫 教师监考通知单</text>
      `,
    }),
  },

  // ==================== 3. 科研实训（research） ====================
  {
    app: {
      id: 'demo-serial-studio',
      name: '理工串口调试与波形监测助手',
      enName: 'QDNPC SerialScope',
      subtitle: '专为单片机、PLC 与嵌入式实训课打造的串口示波器，支持多通道实时绘图、HEX 收发与 CSV 导出。',
      category: 'research',
      developer: '智能制造与机电工程系',
      certification: 'certified',
      status: 'published',
      featured: false,
      sortOrder: 40,
      badges: ['测试样本', '开源实训', '多通道波形'],
      platforms: ['windows', 'macos', 'linux'],
      iconUrl: '/uploads/demo-serial-studio/icon.svg',
      pageMode: 'template',
      themeColor: '#0f766e',
      distribution: {
        type: 'github-release',
        github: {
          owner: 'qdnpc-demo',
          repo: 'serial-scope-sample',
          keepReleases: 1,
          syncIntervalMinutes: 0,
          excludePatterns: ['\\.blockmap$'],
          assetRules: [],
        },
      },
      media: {
        screenshotUrl: '/uploads/demo-serial-studio/preview.svg',
      },
      highlights: [
        '最高支持 921600 波特率稳定采集，4 通道波形同步绘制无卡顿',
        '内置 PID 调参滑块与常用指令宏按钮，机电与机器人实训课即开即用',
        '一键导出采样 CSV 数据与高清波形图，方便写入实验报告与毕设论文',
      ],
      steps: [
        { title: '插入 USB-TTL / 开发板', desc: '自动识别 COM 串口号，无需手动查设备管理器。' },
        { title: '选择波特率并打开串口', desc: '支持文本、HEX 与实时折线示波三种视图自由切换。' },
        { title: '导出实训波形数据', desc: '一键保存 CSV 原始数据与高清曲线图片用于实验报告。' },
      ],
      unblockGuide: { enabled: true, windows: true, macos: true, macAppName: 'QDNPC-SerialScope.app' },
    },
    releaseManifest: {
      tag: 'v1.6.2',
      name: 'v1.6.2 实训稳定版（测试样本）',
      publishedAt: '2026-12-20T08:00:00.000Z',
      htmlUrl: 'https://github.com/platxuanpu/TripExpense-Assistant',
      body: '新增 4 通道 PID 实时波形对比、自定义指令宏分组导出与暗色实验室模式。',
      syncedAt: '2026-12-28T10:00:00.000Z',
      assets: [
        {
          name: 'QDNPC-SerialScope-1.6.2-win-x64.exe',
          platform: 'win-setup',
          os: 'windows',
          label: 'Windows 安装版（测试样本）',
          shortLabel: 'Win 版',
          desc: '演示 GitHub 开源软件校内镜像卡片展示效果',
          size: 31457280,
          sha256: '2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae',
          githubUrl: 'https://github.com/platxuanpu/TripExpense-Assistant',
          campusUrl: '/uploads/demo-serial-studio/preview.svg',
          mirrored: true,
        },
        {
          name: 'QDNPC-SerialScope-1.6.2-mac-arm64.dmg',
          platform: 'mac-arm64',
          os: 'macos',
          label: 'macOS Apple 芯片版（测试样本）',
          shortLabel: 'Mac 版',
          desc: '演示 GitHub 开源软件多平台安装包展示',
          size: 29360128,
          sha256: '4e07408562bedb8b60ce05c1decfe3ad16b72230967de01f640b7e4729b49fce',
          githubUrl: 'https://github.com/platxuanpu/TripExpense-Assistant',
          campusUrl: '/uploads/demo-serial-studio/preview.svg',
          mirrored: true,
        },
      ],
    },
    iconSvg: makeIconSvg(
      '#14b8a6',
      '#0f5257',
      `<rect x="108" y="132" width="296" height="248" rx="34" fill="#062c30" stroke="#ffffff" stroke-width="18" />
       <path d="M138 268 L184 268 L212 184 L252 332 L292 214 L322 268 L374 268" fill="none" stroke="#5eead4" stroke-width="18" stroke-linecap="round" stroke-linejoin="round" />
       <circle cx="212" cy="184" r="10" fill="#fde047" />
       <circle cx="292" cy="214" r="10" fill="#fde047" />`
    ),
    previewSvg: makePreviewSvg({
      title: '理工串口调试与波形监测助手 v1.6.2',
      tag: '科研实训 · 开源样本',
      accent: '#0f766e',
      accentSoft: '#e6f7f5',
      bodySvg: `
        <rect x="74" y="112" width="812" height="252" rx="14" fill="#09212a" />
        <g stroke="#1e4e5f" stroke-width="1" stroke-dasharray="4 6">
          <line x1="94" y1="164" x2="866" y2="164" />
          <line x1="94" y1="238" x2="866" y2="238" />
          <line x1="94" y1="312" x2="866" y2="312" />
        </g>
        <path d="M96 270 Q154 146 212 238 T328 220 T444 180 T560 258 T676 160 T792 236 L864 210" fill="none" stroke="#2dd4bf" stroke-width="4" stroke-linecap="round" />
        <path d="M96 294 Q170 256 244 282 T392 246 T540 278 T688 228 T864 252" fill="none" stroke="#fbbf24" stroke-width="3" stroke-linecap="round" />
        <text x="104" y="142" font-family="SF Mono, monospace" font-size="13" fill="#5eead4">CH1: 电机转速 1480 RPM   |   CH2: PID 目标值 1500 RPM   |   COM4 @ 115200 bps</text>

        <rect x="74" y="382" width="256" height="90" rx="12" fill="#f0fdfa" stroke="#99f6e4" />
        <text x="96" y="416" font-family="PingFang SC, sans-serif" font-size="13" fill="#0f766e">采样频率</text>
        <text x="96" y="452" font-family="SF Mono, monospace" font-size="24" font-weight="800" fill="#134e4a">200 Hz</text>

        <rect x="352" y="382" width="256" height="90" rx="12" fill="#f0fdfa" stroke="#99f6e4" />
        <text x="374" y="416" font-family="PingFang SC, sans-serif" font-size="13" fill="#0f766e">超调量估算</text>
        <text x="374" y="452" font-family="SF Mono, monospace" font-size="24" font-weight="800" fill="#134e4a">2.4 %</text>

        <rect x="630" y="382" width="256" height="90" rx="12" fill="#0f766e" />
        <text x="758" y="434" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="16" font-weight="800" fill="#ffffff">导出实训 CSV 报告</text>
      `,
    }),
  },

  {
    app: {
      id: 'demo-lab-booking',
      name: '实训室安全准入与工位预约平台',
      enName: 'QDNPC LabHub',
      subtitle: '校内实训室在线安全考试、设备使用登记与课余开放工位预约，实时查看各实训室空余机位。',
      category: 'research',
      developer: '教育技术与信息中心',
      certification: 'official',
      status: 'published',
      featured: false,
      sortOrder: 45,
      badges: ['测试样本', '开放实训', '在线预约'],
      platforms: ['web', 'android', 'ios'],
      iconUrl: '/uploads/demo-lab-booking/icon.svg',
      pageMode: 'template',
      themeColor: '#0A62C4',
      distribution: {
        type: 'web-app',
        web: {
          entryUrl: 'https://www.qdnpc.edu.cn',
          version: '在线版 v1.3',
          networkHint: '校内师生统一身份登录使用',
          buttonText: '进入实训室预约（样本演示）',
        },
      },
      media: {
        screenshotUrl: '/uploads/demo-lab-booking/preview.svg',
      },
      highlights: [
        '覆盖工业机器人、大数据机房、物联网与新能源汽车实训中心工位预约',
        '首次进入实训室前 3 分钟完成在线安全准入测验，自动生成电子准入卡',
        '实训教师可一键查看本周设备预约负载与耗材申领统计',
      ],
      steps: [
        { title: '选择目标实训室', desc: '按楼栋或专业筛选当前有空余工位的开放实训室。' },
        { title: '勾选预约时段与工位', desc: '确认安全守则并一键锁定个人或竞赛小组工位。' },
        { title: '现场扫码签到上机', desc: '到实训室门口扫码核销预约记录，结束自动记录学时。' },
      ],
      unblockGuide: { enabled: false },
    },
    iconSvg: makeIconSvg(
      '#2563eb',
      '#0b3b8c',
      `<path d="M214 114 H298 V192 L374 344 Q388 374 356 388 H156 Q124 374 138 344 L214 192 Z" fill="#ffffff" />
       <path d="M180 306 H332 L352 346 Q358 360 344 366 H168 Q154 360 160 346 Z" fill="#38bdf8" />
       <circle cx="236" cy="272" r="14" fill="#0ea5e9" />
       <circle cx="274" cy="244" r="10" fill="#0284c7" />`
    ),
    previewSvg: makePreviewSvg({
      title: '实训室安全准入与工位预约平台',
      tag: '科研实训 · 信息中心',
      accent: '#0A62C4',
      accentSoft: '#e8f2fe',
      bodySvg: `
        <rect x="74" y="112" width="394" height="170" rx="14" fill="#ffffff" stroke="#d0e2fb" />
        <text x="98" y="148" font-family="PingFang SC, sans-serif" font-size="16" font-weight="800" fill="#0a2240">工业机器人综合实训室 A301</text>
        <text x="98" y="176" font-family="PingFang SC, sans-serif" font-size="13.5" fill="#556f8f">今日剩余工位：14 / 36  ·  需安全准入</text>
        <rect x="98" y="216" width="132" height="40" rx="20" fill="#0a62c4" />
        <text x="164" y="241" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="14" font-weight="700" fill="#ffffff">立即预约工位</text>

        <rect x="492" y="112" width="394" height="170" rx="14" fill="#ffffff" stroke="#d0e2fb" />
        <text x="516" y="148" font-family="PingFang SC, sans-serif" font-size="16" font-weight="800" fill="#0a2240">AI 与大数据创新机房 B502</text>
        <text x="516" y="176" font-family="PingFang SC, sans-serif" font-size="13.5" fill="#556f8f">今日剩余机位：28 / 60  ·  GPU 算力节点</text>
        <rect x="516" y="216" width="132" height="40" rx="20" fill="#0f766e" />
        <text x="582" y="241" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="14" font-weight="700" fill="#ffffff">空闲可直接预约</text>

        <rect x="74" y="304" width="812" height="168" rx="14" fill="#f4f9ff" stroke="#d0e2fb" />
        <text x="98" y="344" font-family="PingFang SC, sans-serif" font-size="15" font-weight="800" fill="#0a2240">我的实训准入状态</text>
        <rect x="98" y="366" width="764" height="78" rx="12" fill="#ffffff" stroke="#d0e2fb" />
        <text x="122" y="412" font-family="PingFang SC, sans-serif" font-size="15" font-weight="700" fill="#0f766e">✓ 2026 年度实训室通识安全考试已通过（96 分）· 有效期至 2027-08-31</text>
      `,
    }),
  },

  // ==================== 4. 效率工具（tools） ====================
  {
    app: {
      id: 'demo-pdf-toolbox',
      name: '校内离线 PDF 合并拆分与压缩器',
      enName: 'QDNPC PDFBox',
      subtitle: '纯本机离线处理敏感申报材料与扫描件，支持 PDF 合并、按页拆分、无损压缩与批量图片转 PDF。',
      category: 'tools',
      developer: '教育技术与信息中心',
      certification: 'official',
      status: 'published',
      featured: false,
      sortOrder: 50,
      badges: ['测试样本', '绝不上传云端', '无水印免费'],
      platforms: ['windows', 'macos'],
      iconUrl: '/uploads/demo-pdf-toolbox/icon.svg',
      pageMode: 'template',
      themeColor: '#e11d48',
      distribution: {
        type: 'local-file',
        local: {
          version: 'v1.5.1',
          releaseNotes: '彻底替代收费网盘/网页 PDF 工具，新增项目申报书 10MB 目标体积智能压缩模式。',
          files: [
            {
              name: 'QDNPC-PDFBox-1.5.1-win-portable.exe',
              label: 'Windows 单文件免安装版',
              os: 'windows',
              desc: '测试样本文件（绿色单文件，双击即用）',
              size: 23068672,
              sha256: '6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b',
              url: '/uploads/demo-pdf-toolbox/preview.svg',
            },
            {
              name: 'QDNPC-PDFBox-1.5.1-mac.dmg',
              label: 'macOS 通用版',
              os: 'macos',
              desc: '测试样本文件（支持 Apple 芯片与 Intel Mac）',
              size: 25165824,
              sha256: 'd4735e3a265e16eee03f59718b9b5d03019c07d8b6c51f90da3a666eec13ab35',
              url: '/uploads/demo-pdf-toolbox/preview.svg',
            },
          ],
        },
      },
      media: {
        screenshotUrl: '/uploads/demo-pdf-toolbox/preview.svg',
      },
      highlights: [
        '100% 纯本机离线处理，课题申报书、成绩单、财务扫描件绝不外传云端',
        '告别收费会员与强制水印，支持拖拽排序合并、提取指定页、旋转纠偏',
        '内置「压至 10MB 以内」一键档位，轻松满足各类省级项目网报附件大小限制',
      ],
      steps: [
        { title: '选择功能卡片', desc: '按需点击「合并 PDF / 拆分提取 / 体积压缩 / 图片转 PDF」。' },
        { title: '把文件一把拖进来', desc: '可视化拖动页面缩略图调整前后顺序或删除空白页。' },
        { title: '秒级本地输出', desc: '处理完毕自动打开输出文件夹，清晰无水印。' },
      ],
      unblockGuide: { enabled: true, windows: true, macos: true, macAppName: 'QDNPC-PDFBox.app' },
    },
    iconSvg: makeIconSvg(
      '#f43f5e',
      '#be123c',
      `<rect x="132" y="106" width="212" height="276" rx="28" fill="#ffffff" fill-opacity="0.35" />
       <rect x="168" y="136" width="212" height="276" rx="28" fill="#ffffff" />
       <text x="274" y="294" text-anchor="middle" font-family="PingFang SC, Arial, sans-serif" font-size="82" font-weight="900" fill="#be123c">PDF</text>`
    ),
    previewSvg: makePreviewSvg({
      title: '校内离线 PDF 合并拆分与压缩器 v1.5.1',
      tag: '效率工具 · 零上传',
      accent: '#e11d48',
      accentSoft: '#fff1f2',
      bodySvg: `
        <rect x="74" y="112" width="186" height="156" rx="16" fill="#fff1f2" stroke="#fecdd3" />
        <text x="167" y="192" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="18" font-weight="800" fill="#be123c">合并 PDF</text>
        <text x="167" y="224" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="13" fill="#881337">多份材料按序合卷</text>

        <rect x="282" y="112" width="186" height="156" rx="16" fill="#f0f9ff" stroke="#bae6fd" />
        <text x="375" y="192" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="18" font-weight="800" fill="#0369a1">拆分提取</text>
        <text x="375" y="224" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="13" fill="#0c4a6e">按页码范围秒拆</text>

        <rect x="490" y="112" width="186" height="156" rx="16" fill="#ecfdf5" stroke="#a7f3d0" />
        <text x="583" y="192" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="18" font-weight="800" fill="#047857">高清压缩</text>
        <text x="583" y="224" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="13" fill="#065f46">一键压至 10MB 内</text>

        <rect x="698" y="112" width="188" height="156" rx="16" fill="#fffbeb" stroke="#fde68a" />
        <text x="792" y="192" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="18" font-weight="800" fill="#b45309">图片转 PDF</text>
        <text x="792" y="224" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="13" fill="#78350f">发票证书自动排版</text>

        <rect x="74" y="294" width="812" height="178" rx="16" fill="#ffffff" stroke="#e2e8f0" stroke-dasharray="8 6" stroke-width="2" />
        <text x="480" y="378" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="20" font-weight="800" fill="#0f172a">把 PDF 或图片直接拖到这里（纯本机离线处理 · 绝不上传）</text>
        <text x="480" y="414" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="14" fill="#64748b">支持一次拖入 100+ 文件 · 校内免费无水印</text>
      `,
    }),
  },

  {
    app: {
      id: 'demo-batch-renamer',
      name: '作业与申报材料批量重命名器',
      enName: 'QDNPC BatchRename',
      subtitle: '拖拽整夹学生作业、证书或照片，按「学号_姓名_专业」规则秒级批量改名并自动检测漏交名单。',
      category: 'tools',
      developer: '大数据技术社团',
      certification: 'certified',
      status: 'published',
      featured: false,
      sortOrder: 55,
      badges: ['测试样本', '师生共创', '自动查漏交'],
      platforms: ['windows', 'macos'],
      iconUrl: '/uploads/demo-batch-renamer/icon.svg',
      pageMode: 'template',
      themeColor: '#6366f1',
      distribution: {
        type: 'github-release',
        github: {
          owner: 'qdnpc-demo',
          repo: 'batch-renamer-sample',
          keepReleases: 1,
          syncIntervalMinutes: 0,
          excludePatterns: ['\\.blockmap$'],
          assetRules: [],
        },
      },
      media: {
        screenshotUrl: '/uploads/demo-batch-renamer/preview.svg',
      },
      highlights: [
        '内置花名册匹配引擎，乱七八糟的文件名一键规范为「学号_姓名_课程名」',
        '自动比对班级名单，3 秒列出未提交作业或未交证件照的同学名单',
        '支持改名前实时预览与一键撤销回滚，绝不怕误操作改乱文件',
      ],
      steps: [
        { title: '拖入待整理文件夹', desc: '把收齐的作业、获奖证书或证件照文件夹拖进左侧列表。' },
        { title: '套用命名模板', desc: '选择预设规则或对照花名册自动提取学号与姓名。' },
        { title: '预览无误一键重命名', desc: '点击确认秒级完成改名，同时复制漏交名单发班级群。' },
      ],
      unblockGuide: { enabled: true, windows: true, macos: true, macAppName: 'QDNPC-BatchRename.app' },
    },
    releaseManifest: {
      tag: 'v1.2.0',
      name: 'v1.2.0 社团开源版（测试样本）',
      publishedAt: '2026-12-22T10:00:00.000Z',
      htmlUrl: 'https://github.com/platxuanpu/TripExpense-Assistant',
      body: '新增一键撤销改名历史、花名册模糊匹配与未交名单一键复制到剪贴板。',
      syncedAt: '2026-12-28T10:00:00.000Z',
      assets: [
        {
          name: 'QDNPC-BatchRename-1.2.0-win.exe',
          platform: 'win-portable',
          os: 'windows',
          label: 'Windows 免安装版（测试样本）',
          shortLabel: 'Win 绿色版',
          desc: '演示师生开源项目自动镜像下载样式',
          size: 14680064,
          sha256: '4e07408562bedb8b60ce05c1decfe3ad16b72230967de01f640b7e4729b49fce',
          githubUrl: 'https://github.com/platxuanpu/TripExpense-Assistant',
          campusUrl: '/uploads/demo-batch-renamer/preview.svg',
          mirrored: true,
        },
      ],
    },
    iconSvg: makeIconSvg(
      '#818cf8',
      '#4338ca',
      `<rect x="112" y="138" width="288" height="72" rx="20" fill="#ffffff" fill-opacity="0.32" />
       <rect x="112" y="226" width="288" height="72" rx="20" fill="#ffffff" />
       <rect x="112" y="314" width="212" height="62" rx="18" fill="#c7d2fe" />
       <text x="150" y="274" font-family="SF Mono, monospace" font-size="34" font-weight="800" fill="#3730a3">01_Aa</text>
       <circle cx="364" cy="345" r="36" fill="#fbbf24" />`
    ),
    previewSvg: makePreviewSvg({
      title: '作业与申报材料批量重命名器 v1.2.0',
      tag: '效率工具 · 师生共创',
      accent: '#4f46e5',
      accentSoft: '#eef2ff',
      bodySvg: `
        <rect x="74" y="112" width="812" height="58" rx="12" fill="#eef2ff" stroke="#c7d2fe" />
        <text x="98" y="147" font-family="PingFang SC, sans-serif" font-size="14.5" font-weight="700" fill="#312e81">命名规则：{学号}_{姓名}_数据库实训报告.docx   ·   自动对照：24大数据1班花名册（48人）</text>

        <rect x="74" y="190" width="812" height="282" rx="14" fill="#ffffff" stroke="#dbe3f8" />
        <text x="104" y="228" font-family="PingFang SC, sans-serif" font-size="13.5" font-weight="700" fill="#64748b">原文件名</text>
        <text x="480" y="228" font-family="PingFang SC, sans-serif" font-size="13.5" font-weight="700" fill="#4f46e5">改名预览（绿色已匹配）</text>
        <line x1="94" y1="244" x2="866" y2="244" stroke="#e2e8f0" />

        <text x="104" y="282" font-family="PingFang SC, sans-serif" font-size="14" fill="#475569">最终版作业-张三(修改2).docx</text>
        <text x="480" y="282" font-family="PingFang SC, sans-serif" font-size="14" font-weight="700" fill="#0f766e">→  20240101_张三_数据库实训报告.docx</text>

        <text x="104" y="328" font-family="PingFang SC, sans-serif" font-size="14" fill="#475569">李四 报告.docx</text>
        <text x="480" y="328" font-family="PingFang SC, sans-serif" font-size="14" font-weight="700" fill="#0f766e">→  20240102_李四_数据库实训报告.docx</text>

        <text x="104" y="374" font-family="PingFang SC, sans-serif" font-size="14" fill="#475569">新建 Microsoft Word 文档 (3).docx</text>
        <text x="480" y="374" font-family="PingFang SC, sans-serif" font-size="14" font-weight="700" fill="#b45309">⚠ 未识别姓名（点击快速指定）</text>

        <rect x="98" y="408" width="764" height="44" rx="10" fill="#f5f3ff" />
        <text x="120" y="435" font-family="PingFang SC, sans-serif" font-size="14" font-weight="700" fill="#4338ca">自动核对结果：已收 46 份 · 漏交 2 人（点击一键复制名单）</text>
      `,
    }),
  },

  // ==================== 5. 校园生活（student） ====================
  {
    app: {
      id: 'demo-campus-map',
      name: '黔东南理工校园 3D 导览与寻路',
      enName: 'QDNPC Campus Map',
      subtitle: '新生报到与校外访客必备，一键查找教学楼、实训楼、食堂、宿舍区、医务室与校园巴士站点。',
      category: 'student',
      developer: '数字媒体师生工作室',
      certification: 'certified',
      status: 'published',
      featured: false,
      sortOrder: 60,
      badges: ['测试样本', '新生必备', '步行导航'],
      platforms: ['web', 'ios', 'android'],
      iconUrl: '/uploads/demo-campus-map/icon.svg',
      pageMode: 'template',
      themeColor: '#059669',
      distribution: {
        type: 'web-app',
        web: {
          entryUrl: 'https://www.qdnpc.edu.cn',
          version: '在线版 v2.0',
          networkHint: '手机微信扫码即开，无需关注公众号',
          buttonText: '打开校园 3D 地图（样本演示）',
        },
      },
      media: {
        screenshotUrl: '/uploads/demo-campus-map/preview.svg',
      },
      highlights: [
        '收录镰刀湾校区全部教学楼、实训中心、图书馆、食堂窗口与快递驿站位置',
        '支持输入教室编号（如「信息楼 B305」）直接规划校内最短步行路线',
        '内嵌迎新报到一站式打卡点、校医院值班电话与校车发车时刻表',
      ],
      steps: [
        { title: '手机打开地图页', desc: '无需下载 App，微信或浏览器直接打开即可流畅缩放。' },
        { title: '搜索楼栋或教室', desc: '输入楼栋名、食堂或快递点，地图自动高亮定位。' },
        { title: '一键发起校内寻路', desc: '规划步行路线并预估抵达时间，新生找教室不再迷路。' },
      ],
      unblockGuide: { enabled: false },
    },
    iconSvg: makeIconSvg(
      '#10b981',
      '#047857',
      `<path d="M256 108 C184 108 134 158 134 226 C134 316 256 410 256 410 C256 410 378 316 378 226 C378 158 328 108 256 108 Z" fill="#ffffff" />
       <circle cx="256" cy="224" r="48" fill="#059669" />
       <circle cx="256" cy="224" r="20" fill="#a7f3d0" />`
    ),
    previewSvg: makePreviewSvg({
      title: '黔东南理工校园 3D 导览与寻路',
      tag: '校园生活 · 师生共创',
      accent: '#059669',
      accentSoft: '#ecfdf5',
      bodySvg: `
        <rect x="74" y="112" width="812" height="360" rx="16" fill="#e6f7ef" stroke="#a7f3d0" />
        <!-- 模拟校园道路与建筑 -->
        <path d="M120 420 Q280 340 440 310 T840 180" fill="none" stroke="#ffffff" stroke-width="26" stroke-linecap="round" />
        <path d="M120 420 Q280 340 440 310 T840 180" fill="none" stroke="#059669" stroke-width="4" stroke-dasharray="10 8" stroke-linecap="round" />
        <rect x="176" y="170" width="144" height="84" rx="14" fill="#ffffff" stroke="#6ee7b7" stroke-width="2" />
        <text x="248" y="218" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="15" font-weight="800" fill="#065f46">图文信息中心</text>

        <rect x="404" y="148" width="154" height="88" rx="14" fill="#ffffff" stroke="#6ee7b7" stroke-width="2" />
        <text x="481" y="198" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="15" font-weight="800" fill="#065f46">智能制造实训楼</text>

        <rect x="640" y="284" width="166" height="84" rx="14" fill="#ffffff" stroke="#6ee7b7" stroke-width="2" />
        <text x="723" y="332" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="15" font-weight="800" fill="#065f46">第一食堂 / 驿站</text>

        <rect x="104" y="388" width="380" height="58" rx="14" fill="#064e3b" />
        <text x="128" y="422" font-family="PingFang SC, sans-serif" font-size="14.5" font-weight="700" fill="#ffffff">📍 学院南门 → 实训楼 A301 · 步行约 6 分钟</text>
      `,
    }),
  },

  {
    app: {
      id: 'demo-net-doctor',
      name: '校园网一键诊断与断网自救助手',
      enName: 'QDNPC NetDoctor',
      subtitle: '连不上校园网、IPv6 异常或认证弹窗打不开时，一键自动检测网卡、DNS 与代理配置并快速修复。',
      category: 'student',
      developer: '教育技术与信息中心',
      certification: 'official',
      status: 'published',
      featured: false,
      sortOrder: 65,
      badges: ['测试样本', '离线自救', '一键排障'],
      platforms: ['windows', 'macos'],
      iconUrl: '/uploads/demo-net-doctor/icon.svg',
      pageMode: 'template',
      themeColor: '#0A62C4',
      distribution: {
        type: 'local-file',
        local: {
          version: 'v1.1.0',
          releaseNotes: '支持一键清理残留代理配置、重置 DNS、测试 IPv6 连通性及生成报修诊断码。',
          files: [
            {
              name: 'QDNPC-NetDoctor-1.1.0-win.exe',
              label: 'Windows 便携排障工具',
              os: 'windows',
              desc: '测试样本文件（无需联网即可运行诊断）',
              size: 8912896,
              sha256: '4e07408562bedb8b60ce05c1decfe3ad16b72230967de01f640b7e4729b49fce',
              url: '/uploads/demo-net-doctor/preview.svg',
            },
          ],
        },
      },
      media: {
        screenshotUrl: '/uploads/demo-net-doctor/preview.svg',
      },
      highlights: [
        '针对宿舍区和办公区最常见的「认证页打不开 / DNS 劫持 / 代理未关闭」一键自愈',
        '自动检测校园网 IPv4 / IPv6 双栈连通性与内网测速，秒知故障在电脑还是线路',
        '无法自动修复时一键生成简明网络诊断报告，报修信息中心沟通省时 80%',
      ],
      steps: [
        { title: '双击运行工具', desc: '绿色免安装，断网状态下也能离线打开运行。' },
        { title: '点击「开始一键体检」', desc: '10 秒自动排查网卡、网关、DNS、代理与认证页状态。' },
        { title: '一键修复或扫码报修', desc: '常见问题点「立即修复」秒恢复；线路故障可复制诊断码报修。' },
      ],
      unblockGuide: { enabled: true, windows: true, macos: false },
    },
    iconSvg: makeIconSvg(
      '#0284c7',
      '#0a3a8a',
      `<path d="M128 232 A170 170 0 0 1 384 232" fill="none" stroke="#ffffff" stroke-width="26" stroke-linecap="round" />
       <path d="M174 282 A110 110 0 0 1 338 282" fill="none" stroke="#bae6fd" stroke-width="26" stroke-linecap="round" />
       <circle cx="256" cy="336" r="24" fill="#ffffff" />
       <circle cx="364" cy="350" r="54" fill="#10b981" stroke="#ffffff" stroke-width="10" />
       <path d="M342 350 H386 M364 328 V372" stroke="#ffffff" stroke-width="14" stroke-linecap="round" />`
    ),
    previewSvg: makePreviewSvg({
      title: '校园网一键诊断与断网自救助手 v1.1.0',
      tag: '校园生活 · 信息中心',
      accent: '#0A62C4',
      accentSoft: '#ebf4ff',
      bodySvg: `
        <rect x="74" y="112" width="812" height="106" rx="14" fill="#0a62c4" />
        <text x="108" y="158" font-family="PingFang SC, sans-serif" font-size="22" font-weight="900" fill="#ffffff">校园网综合健康度：98 分 · 双栈正常</text>
        <text x="108" y="190" font-family="PingFang SC, sans-serif" font-size="14" fill="#dbeafe">已自动检测：网卡驱动 · DHCP 分配 · 认证门户 · IPv6 路由 · 系统代理</text>

        <rect x="74" y="238" width="394" height="104" rx="14" fill="#ffffff" stroke="#d5e5fb" />
        <text x="100" y="278" font-family="PingFang SC, sans-serif" font-size="15" font-weight="800" fill="#0f766e">✓ 校园网认证门户连通正常</text>
        <text x="100" y="310" font-family="SF Mono, monospace" font-size="13.5" fill="#556f8f">延迟：1.8 ms  ·  IPv6 已分配</text>

        <rect x="492" y="238" width="394" height="104" rx="14" fill="#ffffff" stroke="#d5e5fb" />
        <text x="518" y="278" font-family="PingFang SC, sans-serif" font-size="15" font-weight="800" fill="#0f766e">✓ 系统代理与 DNS 配置干净</text>
        <text x="518" y="310" font-family="PingFang SC, sans-serif" font-size="13.5" fill="#556f8f">未发现异常代理劫持</text>

        <rect x="74" y="364" width="812" height="108" rx="14" fill="#f5f9ff" stroke="#d5e5fb" />
        <text x="100" y="406" font-family="PingFang SC, sans-serif" font-size="15" font-weight="700" fill="#0a2240">常用快捷自救：</text>
        <rect x="226" y="384" width="168" height="44" rx="22" fill="#0a62c4" />
        <text x="310" y="411" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="14" font-weight="700" fill="#ffffff">重置 DNS 与代理</text>
        <rect x="412" y="384" width="184" height="44" rx="22" fill="#ffffff" stroke="#0a62c4" />
        <text x="504" y="411" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="14" font-weight="700" fill="#0a62c4">弹出校园网认证页</text>
        <rect x="614" y="384" width="184" height="44" rx="22" fill="#ffffff" stroke="#0f766e" />
        <text x="706" y="411" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="14" font-weight="700" fill="#0f766e">复制故障报修码</text>
      `,
    }),
  },
];

const EXTRA_DEMO_SPECS = [
  // 办公财务（再补 4 款，合计 7 款）
  { id: 'demo-meeting-sign', name: '会议扫码签到与纪要助手', category: 'office', cert: 'official', dev: '教育技术与信息中心', dist: 'web-app', c1: '#0ea5e9', c2: '#0369a1', tag: '办公财务', code: '签', desc: '校内大会与部门例会微信扫码秒签，自动统计各系部到会率并一键导出签到名册与会议纪要模板。' },
  { id: 'demo-budget-calc', name: '项目采购预算比价核算表', category: 'office', cert: 'certified', dev: '计划财务处共创小组', dist: 'local-file', c1: '#2563eb', c2: '#1e40af', tag: '办公财务', code: '算', desc: '自动校验政府采购限额标准、三家询价单对比与经费科目归类，辅助快速编制项目采购申报书。' },
  { id: 'demo-salary-split', name: '部门值班与课时补贴核算器', category: 'office', cert: 'official', dev: '教育技术与信息中心', dist: 'local-file', c1: '#0284c7', c2: '#0a3a8a', tag: '办公财务', code: '补', desc: '纯本机离线读取值班排班与课时表，按学院标准自动汇总核对，避免手工 Excel 公式错位。' },
  { id: 'demo-seal-apply', name: '用印与合同归档自查清单', category: 'office', cert: 'certified', dev: '党政办公室师生协作组', dist: 'web-app', c1: '#1d4ed8', c2: '#1e3a8a', tag: '办公财务', code: '印', desc: '提交盖章与合同审批前 1 分钟逐项自检必备附件，大幅减少反复跑腿与退件。' },

  // 教学教务（再补 5 款，合计 7 款）
  { id: 'demo-rollcall-pro', name: '课堂随机点名与平时分助手', category: 'teaching', cert: 'certified', dev: '计算机与信息工程系', dist: 'web-app', c1: '#3b82f6', c2: '#1d4ed8', tag: '教学教务', code: '点', desc: '导入班级花名册即可大屏动画点名、记录加分与出勤，期末一键导出 Excel 平时成绩单。' },
  { id: 'demo-score-analyzer', name: '期末成绩分布与达成度分析器', category: 'teaching', cert: 'official', dev: '教育技术与信息中心', dist: 'local-file', c1: '#0a62c4', c2: '#003b8f', tag: '教学教务', code: '析', desc: '拖入教务成绩单自动绘制正态分布图、及格率与课程目标达成度图表，直接贴入试卷分析报告。' },
  { id: 'demo-ppt-timer', name: '教学说课与答辩悬浮计时器', category: 'teaching', cert: 'certified', dev: '数字媒体教研室', dist: 'local-file', c1: '#0284c7', c2: '#0369a1', tag: '教学教务', code: '时', desc: '全屏播放 PPT 时始终置顶的极简半透明倒计时条，支持最后 2 分钟柔和变色提醒，适合技能竞赛与答辩。' },
  { id: 'demo-syllabus-gen', name: '实训教案与课程标准排版器', category: 'teaching', cert: 'official', dev: '教育技术与信息中心', dist: 'local-file', c1: '#2563eb', c2: '#1e3a8a', tag: '教学教务', code: '教', desc: '内置学院最新课程标准与实训教案规范表头，自动对齐学时合计与思政融入栏目。' },
  { id: 'demo-quiz-bank', name: '职教技能题库自测刷题平台', category: 'teaching', cert: 'certified', dev: '大数据技术社团', dist: 'web-app', c1: '#0f766e', c2: '#115e59', tag: '教学教务', code: '题', desc: '涵盖 1+X 职业技能证书与专升本高频模拟题库，支持错题自动归集与限时模考。' },

  // 科研实训（再补 5 款，合计 7 款）
  { id: 'demo-modbus-sim', name: '工业 PLC / Modbus 协议仿真器', category: 'research', cert: 'certified', dev: '智能制造与机电工程系', dist: 'github-release', c1: '#0d9488', c2: '#115e59', tag: '科研实训', code: 'M', desc: '无需真实传感器即可在机房模拟 Modbus RTU/TCP 从站寄存器数据，辅助工业自动化实训教学。' },
  { id: 'demo-data-cleaner', name: '实训数据集快速清洗与标注工具', category: 'research', cert: 'official', dev: '教育技术与信息中心', dist: 'local-file', c1: '#0284c7', c2: '#075985', tag: '科研实训', code: '数', desc: '面向大数据与 AI 实训课，离线完成 CSV 缺失值修复、去重抽样与图像分类快速打标。' },
  { id: 'demo-circuit-calc', name: '电工电子元器件参数速查器', category: 'research', cert: 'certified', dev: '电子信息创新协会', dist: 'web-app', c1: '#059669', c2: '#065f46', tag: '科研实训', code: '电', desc: '四环/五环电阻色环识别、滤波电容换算、PCB 线宽载流估算与常用芯片引脚图离线速查。' },
  { id: 'demo-cite-format', name: '高职论文参考文献国标格式化', category: 'research', cert: 'certified', dev: '图书馆 × 师生共创团队', dist: 'web-app', c1: '#2563eb', c2: '#1d4ed8', tag: '科研实训', code: '文', desc: '粘贴知网/万方题录一键转换为标准 GB/T 7714 参考文献格式，自动核查序号与标点。' },
  { id: 'demo-gpu-monitor', name: '实训机房 GPU 算力队列看板', category: 'research', cert: 'official', dev: '教育技术与信息中心', dist: 'web-app', c1: '#0a62c4', c2: '#003882', tag: '科研实训', code: '算', desc: '实时查看人工智能实训室各节点显存占用与训练任务排队状态，合理错峰提交模型训练。' },

  // 效率工具（再补 5 款，合计 7 款）
  { id: 'demo-img-compress', name: '申报材料图片批量压缩与裁剪器', category: 'tools', cert: 'official', dev: '教育技术与信息中心', dist: 'local-file', c1: '#4f46e5', c2: '#3730a3', tag: '效率工具', code: '图', desc: '纯本机批量压缩新闻配图、证件照与红头扫描件，支持按 200KB / 1MB 目标体积一键达标。' },
  { id: 'demo-qr-batch', name: '校内活动二维码批量生成器', category: 'tools', cert: 'certified', dev: '新媒体学生工作室', dist: 'web-app', c1: '#0284c7', c2: '#0369a1', tag: '效率工具', code: '码', desc: '支持嵌入学院校徽 Logo，导入 Excel 名单批量生成带编号高清二维码并打包导出打印。' },
  { id: 'demo-excel-merge', name: '多部门汇总表一键合并查重器', category: 'tools', cert: 'official', dev: '教育技术与信息中心', dist: 'local-file', c1: '#0f766e', c2: '#065f46', tag: '效率工具', code: '表', desc: '把 10 多个系部交上来的同结构 Excel 整夹拖入，3 秒自动汇总成总表并高亮重复身份证/学号。' },
  { id: 'demo-ocr-local', name: '离线截图文字与表格识别助手', category: 'tools', cert: 'official', dev: '教育技术与信息中心', dist: 'local-file', c1: '#1d4ed8', c2: '#1e3a8a', tag: '效率工具', code: '识', desc: '基于本地 OCR 引擎，不联网也能把纸质通知照片、PDF 扫描件一键转为可编辑 Word 与 Excel。' },
  { id: 'demo-markdown-card', name: '教职工群长图与通知卡片生成器', category: 'tools', cert: 'certified', dev: '计算机与信息工程系', dist: 'web-app', c1: '#2563eb', c2: '#1e40af', tag: '效率工具', code: '卡', desc: '粘贴纯文字通知一键排版为适合微信教职工群转发的高清学院蓝长图卡片，清晰易读。' },

  // 校园生活（再补 5 款，合计 7 款）
  { id: 'demo-bus-timetable', name: '校园通勤车与凯里公交时刻表', category: 'student', cert: 'certified', dev: '青年志愿者技术小组', dist: 'web-app', c1: '#059669', c2: '#047857', tag: '校园生活', code: '车', desc: '实时倒计时展示校内摆渡车、凯里高铁南站接驳公交及周末教职工班车发车时间。' },
  { id: 'demo-repair-quick', name: '宿舍与教室设备扫码快修助手', category: 'student', cert: 'official', dev: '教育技术与信息中心', dist: 'web-app', c1: '#0a62c4', c2: '#00419e', tag: '校园生活', code: '修', desc: '教室多媒体投影、机房电脑或宿舍网络故障扫码拍照上报，实时推送处理进度与维修评价。' },
  { id: 'demo-lost-found', name: '校内失物招领与一卡通速找', category: 'student', cert: 'certified', dev: '学生会融媒体技术部', dist: 'web-app', c1: '#0d9488', c2: '#0f766e', tag: '校园生活', code: '寻', desc: '拾到校园卡、钥匙或 U 盘拍照登记，按楼栋与日期快速检索认领，助力温暖校园。' },
  { id: 'demo-canteen-guide', name: '校园食堂窗口导览与错峰提醒', category: 'student', cert: 'certified', dev: '数字媒体师生工作室', dist: 'web-app', c1: '#0284c7', c2: '#0369a1', tag: '校园生活', code: '食', desc: '汇集各食堂特色窗口、特色酸汤粉面档口与课间用餐高峰提醒，新生逛食堂不迷路。' },
  { id: 'demo-calendar-view', name: '黔东南理工校历与放假倒计时', category: 'student', cert: 'official', dev: '教育技术与信息中心', dist: 'web-app', c1: '#1d4ed8', c2: '#0b3b8c', tag: '校园生活', code: '历', desc: '一眼查看当前教学周次、期中期末考试周、法定节假日调休安排与寒暑假倒计时。' },
];

function buildExtraSamples() {
  return EXTRA_DEMO_SPECS.map((s, idx) => {
    const sortOrder = 100 + idx * 5;
    const isLocal = s.dist === 'local-file';
    const isGh = s.dist === 'github-release';
    const platforms = isLocal || isGh ? ['windows', 'macos'] : ['web', 'ios', 'android'];
    const distribution = isGh
      ? {
          type: 'github-release',
          github: { owner: 'qdnpc-demo', repo: s.id, keepReleases: 1, syncIntervalMinutes: 0, excludePatterns: [], assetRules: [] },
        }
      : isLocal
        ? {
            type: 'local-file',
            local: {
              version: 'v1.2.0',
              releaseNotes: `${s.name} 测试样本版本，用于验证分类筛选与多页分页展示。`,
              files: [
                {
                  name: `${s.id}-1.2.0-win.exe`,
                  label: 'Windows 便携版（测试样本）',
                  os: 'windows',
                  desc: '测试样本文件（演示本地安装包下载卡片）',
                  size: 16777216,
                  sha256: '4e07408562bedb8b60ce05c1decfe3ad16b72230967de01f640b7e4729b49fce',
                  url: `/uploads/${s.id}/preview.svg`,
                },
              ],
            },
          }
        : {
            type: 'web-app',
            web: {
              entryUrl: 'https://www.qdnpc.edu.cn',
              version: '在线版',
              networkHint: '校园网与移动端浏览器均可访问',
              buttonText: '立即打开使用（样本演示）',
            },
          };

    const iconSvg = makeIconSvg(
      s.c1,
      s.c2,
      `<rect x="114" y="114" width="284" height="284" rx="68" fill="#ffffff" fill-opacity="0.16" />
       <text x="256" y="302" text-anchor="middle" font-family="PingFang SC, Microsoft YaHei, sans-serif" font-size="152" font-weight="900" fill="#ffffff">${s.code}</text>`
    );

    const previewSvg = makePreviewSvg({
      title: `${s.name}`,
      tag: `${s.tag} · ${s.cert === 'official' ? '信息中心' : '师生共创'}`,
      accent: s.c1,
      accentSoft: '#eef5ff',
      bodySvg: `
        <rect x="74" y="114" width="812" height="118" rx="16" fill="${s.c1}" fill-opacity="0.1" stroke="${s.c1}" stroke-opacity="0.22" />
        <text x="106" y="160" font-family="PingFang SC, sans-serif" font-size="22" font-weight="900" fill="#0a2240">${s.name}</text>
        <text x="106" y="198" font-family="PingFang SC, sans-serif" font-size="14.5" fill="#476685">${s.dev} · 黔东南理工职业学院应用软件共创平台测试样本</text>
        <rect x="74" y="256" width="254" height="214" rx="14" fill="#ffffff" stroke="#d5e5fb" />
        <rect x="96" y="286" width="120" height="14" rx="7" fill="${s.c1}" fill-opacity="0.35" />
        <rect x="96" y="318" width="206" height="12" rx="6" fill="#e2ecf8" />
        <rect x="96" y="346" width="176" height="12" rx="6" fill="#e2ecf8" />
        <rect x="96" y="406" width="136" height="36" rx="18" fill="${s.c1}" />
        <text x="164" y="429" text-anchor="middle" font-family="PingFang SC, sans-serif" font-size="13" font-weight="700" fill="#ffffff">一键启动任务</text>

        <rect x="352" y="256" width="534" height="214" rx="14" fill="#f6faff" stroke="#d5e5fb" />
        <rect x="380" y="290" width="478" height="40" rx="10" fill="#ffffff" stroke="#dce8fa" />
        <rect x="380" y="346" width="478" height="40" rx="10" fill="#ffffff" stroke="#dce8fa" />
        <rect x="380" y="402" width="320" height="40" rx="10" fill="#e6f7f5" />
        <text x="402" y="427" font-family="PingFang SC, sans-serif" font-size="13.5" font-weight="700" fill="#0f766e">✓ 样本预览就绪 · 测试完成后支持一键清理</text>
      `,
    });

    const releaseManifest = isGh
      ? {
          tag: 'v1.3.0',
          name: 'v1.3.0 开源测试样本',
          publishedAt: '2026-12-24T08:00:00.000Z',
          htmlUrl: 'https://github.com/platxuanpu/TripExpense-Assistant',
          body: '用于演示 GitHub 开源软件自动镜像卡片与分类分页效果。',
          syncedAt: '2026-12-28T10:00:00.000Z',
          assets: [
            {
              name: `${s.id}-1.3.0-win.exe`,
              platform: 'win-setup',
              os: 'windows',
              label: 'Windows 安装版（测试样本）',
              shortLabel: 'Win 版',
              desc: '测试样本文件',
              size: 20971520,
              sha256: '4e07408562bedb8b60ce05c1decfe3ad16b72230967de01f640b7e4729b49fce',
              githubUrl: 'https://github.com/platxuanpu/TripExpense-Assistant',
              campusUrl: `/uploads/${s.id}/preview.svg`,
              mirrored: true,
            },
          ],
        }
      : null;

    return {
      app: {
        id: s.id,
        name: s.name,
        enName: s.id,
        subtitle: s.desc,
        category: s.category,
        developer: s.dev,
        certification: s.cert,
        status: 'published',
        featured: false,
        sortOrder,
        badges: ['测试样本', s.tag, s.cert === 'official' ? '官方自研' : '师生共创'],
        platforms,
        iconUrl: `/uploads/${s.id}/icon.svg`,
        pageMode: 'template',
        themeColor: s.c1,
        distribution,
        media: { screenshotUrl: `/uploads/${s.id}/preview.svg` },
        highlights: [
          `面向${s.tag}场景打造，操作简单直观，无需复杂培训即可上手`,
          '经教育技术与信息中心安全与规范核验，支持校内高速直连访问',
          '此条目为分类与分页测试样本，测试完毕可通过脚本一键清理',
        ],
        steps: [
          { title: '进入软件页面', desc: '核对适用平台与简要说明，选择校内高速通道打开或下载。' },
          { title: '按向导完成操作', desc: '导入或填写所需内容，系统自动完成校验与结果整理。' },
          { title: '提交真实反馈', desc: '使用中如有改进建议，可在页底一键提交给开发团队。' },
        ],
        unblockGuide: { enabled: isLocal || isGh, windows: true, macos: true },
      },
      iconSvg,
      previewSvg,
      releaseManifest,
    };
  });
}

async function seedDemos() {
  const config = getConfig();
  await ensureStoreInitialized(config);
  const existingApps = await readAllApps(config);
  const realApps = existingApps.filter((a) => !String(a.id).startsWith('demo-'));

  const now = new Date().toISOString();
  const demoAppRecords = [];
  const allSamples = [...DEMO_SAMPLES, ...buildExtraSamples()];

  for (const item of allSamples) {
    const appDir = path.join(config.uploadsDir, item.app.id);
    await fsp.mkdir(appDir, { recursive: true });
    await fsp.writeFile(path.join(appDir, 'icon.svg'), item.iconSvg, 'utf8');
    await fsp.writeFile(path.join(appDir, 'preview.svg'), item.previewSvg, 'utf8');

    const placeholderUrl = `/uploads/${item.app.id}/package-demo-placeholder.txt`;
    const isDownloadable =
      item.app.distribution?.type === 'local-file' || item.app.distribution?.type === 'github-release';
    if (isDownloadable) {
      await fsp.writeFile(
        path.join(appDir, 'package-demo-placeholder.txt'),
        `黔东南理工职业学院 · 应用软件共创平台（apps.qdnpc.edu.cn）\n测试样本占位下载文件：${item.app.name} (${item.app.id})\n说明：本文件仅用于验证校内高速下载附件响应头（Content-Disposition: attachment）与下载统计链路，测试完成后运行 demo-samples.mjs clean 即可一键清理。\n`,
        'utf8'
      );
    }

    const appClone = structuredClone(item.app);
    if (appClone.distribution?.type === 'local-file' && Array.isArray(appClone.distribution.local?.files)) {
      appClone.distribution.local.files = appClone.distribution.local.files.map((f) => ({
        ...f,
        url: placeholderUrl,
      }));
    }

    if (item.releaseManifest) {
      const normalizedManifest = {
        schemaVersion: 1,
        appId: item.app.id,
        latestTag: item.releaseManifest.tag,
        syncedAt: item.releaseManifest.syncedAt || now,
        syncIntervalMinutes: 15,
        releases: [
          {
            ...item.releaseManifest,
            assets: (item.releaseManifest.assets || []).map((a) => ({
              ...a,
              campusReady: true,
              campusUrl: placeholderUrl,
            })),
          },
        ],
      };
      await writeAppReleaseManifest(config, item.app.id, normalizedManifest);
    }

    demoAppRecords.push({
      ...appClone,
      createdAt: now,
      updatedAt: now,
    });
  }

  await writeAllApps(config, [...realApps, ...demoAppRecords]);

  console.log(`✅ 已为 5 大分类成功注入 ${demoAppRecords.length} 款测试样本软件（保留原有 ${realApps.length} 款正式软件）：`);
  for (const a of demoAppRecords) {
    console.log(`  - [${a.category}] ${a.name} (${a.id}) · ${a.distribution.type} · ${a.certification}`);
  }
  console.log('\n💡 刷新浏览器即可体验分类筛选、来源筛选、搜索、详情页与管理后台。');
  console.log('🧹 测试完成后执行一键清理：');
  console.log('   node qdnpc-apps-hub/scripts/demo-samples.mjs clean');
}

async function cleanDemos() {
  const config = getConfig();
  await ensureStoreInitialized(config);
  const existingApps = await readAllApps(config);
  const kept = existingApps.filter((a) => !String(a.id).startsWith('demo-'));
  const removed = existingApps.filter((a) => String(a.id).startsWith('demo-'));

  await writeAllApps(config, kept);

  let cleanedDirs = 0;
  let cleanedManifests = 0;

  if (fs.existsSync(config.uploadsDir)) {
    const entries = await fsp.readdir(config.uploadsDir, { withFileTypes: true });
    for (const ent of entries) {
      if (ent.name.startsWith('demo-')) {
        await fsp.rm(path.join(config.uploadsDir, ent.name), { recursive: true, force: true });
        cleanedDirs += 1;
      }
    }
  }

  if (fs.existsSync(config.releasesDir)) {
    const files = await fsp.readdir(config.releasesDir);
    for (const f of files) {
      if (f.startsWith('demo-')) {
        await fsp.rm(path.join(config.releasesDir, f), { force: true });
        cleanedManifests += 1;
      }
    }
  }

  console.log(
    `🧹 清理完成：已移除 ${removed.length} 款 demo-* 测试样本软件、${cleanedDirs} 个样本素材目录、${cleanedManifests} 个样本镜像清单。`
  );
  console.log(`✅ 当前保留正式软件 ${kept.length} 款：${kept.map((a) => a.name).join('、') || '无'}`);
}

const cmd = process.argv[2] || 'seed';
if (cmd === 'seed') {
  seedDemos().catch((err) => {
    console.error('❌ 生成样本失败:', err);
    process.exit(1);
  });
} else if (cmd === 'clean') {
  cleanDemos().catch((err) => {
    console.error('❌ 清理样本失败:', err);
    process.exit(1);
  });
} else {
  console.error('用法: node qdnpc-apps-hub/scripts/demo-samples.mjs [seed|clean]');
  process.exit(1);
}
