#!/usr/bin/env node
/**
 * 校内推广站视觉素材构建脚本（v2.4.2）
 * 生成：
 *   1. public/media/screenshot.png   —— 最新实机工作台截图（同步自 ../docs/screenshot.png）
 *   2. public/media/video-cover.jpg  —— 1920×1080 宣纸账簿风高清视频封面（零 AI 乱码）
 *   3. public/media/poster.png       —— 1600px+ 2x 清晰度新版一页纸上手海报（对齐 v2.4.2）
 *   4. public/media/guide.mp4        —— 23 秒 1080P H.264 Main Profile + faststart 演示视频
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORTAL_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(PORTAL_ROOT, '..');
const MEDIA_DIR = path.join(PORTAL_ROOT, 'public', 'media');
const SRC_SCREENSHOT = path.join(REPO_ROOT, 'docs', 'screenshot.png');

const CHROME_CANDIDATES = [
  process.env.CHROME_BIN,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);

function findChrome() {
  for (const p of CHROME_CANDIDATES) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('未找到 Chrome/Chromium 可执行文件，请设置 CHROME_BIN 环境变量');
}

function getCampusDomainNote() {
  const raw = String(process.env.CAMPUS_PUBLIC_BASE_URL || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  return raw ? `校内高速镜像站（${raw}）` : '校内高速镜像站下载';
}

function screenshotDataUrl() {
  const buf = fs.readFileSync(SRC_SCREENSHOT);
  return `data:image/png;base64,${buf.toString('base64')}`;
}

const SHARED_FONT_CSS = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", -apple-system, sans-serif;
    background: #f5f0e6;
    color: #1c1a17;
    -webkit-font-smoothing: antialiased;
  }
  .serif {
    font-family: "Songti SC", "STSong", "Noto Serif CJK SC", "SimSun", Georgia, serif;
  }
  .paper-bg {
    background-color: #f5f0e6;
    background-image:
      radial-gradient(circle at 12% 14%, rgba(184, 59, 40, 0.06) 0%, transparent 42%),
      radial-gradient(circle at 88% 12%, rgba(20, 69, 122, 0.08) 0%, transparent 45%),
      radial-gradient(circle at 50% 90%, rgba(20, 120, 100, 0.05) 0%, transparent 50%);
  }
`;

function buildPosterHtml(ssUrl, domainNote) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<style>
  ${SHARED_FONT_CSS}
  body { width: 1600px; min-height: 2320px; padding: 54px 66px 50px; }
  .header-bar {
    display: flex; justify-content: space-between; align-items: center;
    padding-bottom: 16px; border-bottom: 3px solid #2b2620;
    box-shadow: 0 4px 0 0 #f5f0e6, 0 5.5px 0 0 #2b2620;
    font-size: 24px; color: #4c453c; font-weight: 600; letter-spacing: 0.04em;
  }
  .header-left { display: flex; align-items: center; gap: 12px; }
  .sq-dot { width: 16px; height: 16px; background: #b83b28; display: inline-block; border-radius: 2px; }
  .hero {
    display: flex; justify-content: space-between; align-items: flex-start;
    margin-top: 38px; gap: 36px;
  }
  .hero-left { flex: 1; }
  .brand-kicker {
    display: inline-flex; align-items: center; gap: 10px;
    font-size: 20px; font-weight: 700; color: #14457a;
    background: rgba(20, 69, 122, 0.09); border: 1.5px solid rgba(20, 69, 122, 0.22);
    padding: 6px 18px; border-radius: 999px; margin-bottom: 18px;
  }
  .main-title {
    font-size: 104px; font-weight: 900; letter-spacing: 0.06em; line-height: 1.06; color: #1a1815;
    position: relative; display: inline-block; padding-bottom: 14px;
  }
  .brush-line {
    position: absolute; left: 0; bottom: 0; width: 100%; height: 14px;
  }
  .lead {
    margin-top: 24px; font-size: 31px; line-height: 1.55; color: #36302a; font-weight: 500;
  }
  .lead strong { color: #b83b28; font-weight: 800; }
  .stamp-wrap { display: flex; align-items: center; gap: 18px; padding-top: 12px; }
  .vertical-note {
    writing-mode: vertical-rl; font-size: 23px; letter-spacing: 0.25em; color: #7a7064; font-weight: 600;
  }
  .seal {
    width: 148px; height: 148px; border-radius: 18px;
    background: linear-gradient(145deg, #c7422d, #9f2a19);
    border: 4px solid #f5f0e6;
    box-shadow: 0 0 0 3px #b83b28, 0 12px 28px rgba(184, 59, 40, 0.28);
    color: #fffaf2; display: flex; flex-direction: column; align-items: center; justify-content: center;
    transform: rotate(6deg); text-align: center;
  }
  .seal b { font-size: 40px; line-height: 1.15; letter-spacing: 0.08em; }
  .seal span { font-size: 19px; opacity: 0.92; margin-top: 4px; letter-spacing: 0.06em; }

  .diagram {
    margin-top: 38px; padding: 30px 32px;
    background: #fffdf9; border: 2px solid #dfd6c7; border-radius: 24px;
    box-shadow: 0 12px 32px rgba(34, 28, 20, 0.06);
    display: grid; grid-template-columns: 1.08fr 150px 1.12fr; align-items: center; gap: 18px;
  }
  .ticket-stack { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; }
  .tcard {
    background: #f8fafd; border: 1.5px solid #cbd7e6; border-radius: 14px; padding: 14px 16px;
  }
  .tcard.hotel { background: #fff9f5; border-color: #e6c5b8; }
  .tcard.folder { background: #f2f8f5; border-color: #b7d7c8; grid-column: span 2; display: flex; align-items: center; justify-content: space-between; }
  .tcard-k { font-size: 15px; font-weight: 700; color: #14457a; margin-bottom: 4px; }
  .tcard.hotel .tcard-k { color: #b83b28; }
  .tcard.folder .tcard-k { color: #147864; margin-bottom: 0; }
  .tcard-v { font-size: 21px; font-weight: 800; color: #1c1a17; }
  .tcard-s { font-size: 15px; color: #666058; margin-top: 4px; }
  .flow-arrow { text-align: center; display: flex; flex-direction: column; align-items: center; gap: 8px; }
  .flow-arrow span { font-size: 18px; font-weight: 700; color: #6d6356; }
  .flow-arrow b { font-size: 20px; font-weight: 800; color: #b83b28; }
  .screen-box {
    background: #eef2f7; border: 2px solid #cbd5e1; border-radius: 16px; padding: 10px;
    position: relative;
  }
  .screen-box img { width: 100%; border-radius: 10px; display: block; border: 1px solid #d5dde7; }
  .screen-pill {
    position: absolute; right: 18px; bottom: 18px;
    background: #147864; color: #fff; font-size: 17px; font-weight: 800;
    padding: 7px 16px; border-radius: 999px; box-shadow: 0 6px 16px rgba(20, 120, 100, 0.35);
  }
  .formats-bar {
    margin-top: 16px; display: flex; justify-content: space-between; align-items: center;
    font-size: 20px; color: #544d44; font-weight: 600; padding: 0 6px;
  }
  .formats-bar strong { color: #14457a; }

  .sec-head {
    margin-top: 38px; display: flex; justify-content: space-between; align-items: center;
    border-bottom: 2px solid #dfd6c7; padding-bottom: 12px;
  }
  .sec-pill {
    background: #b83b28; color: #fffdf9; font-size: 24px; font-weight: 800;
    padding: 7px 24px; border-radius: 8px; letter-spacing: 0.08em;
  }
  .sec-note { font-size: 20px; color: #6e665c; font-weight: 600; }

  .steps3 {
    margin-top: 22px; display: grid; grid-template-columns: repeat(3, 1fr); gap: 24px;
  }
  .step-card {
    background: #fffdf9; border: 1.5px solid #e1d8ca; border-radius: 18px; padding: 22px 24px;
  }
  .step-num { font-size: 40px; font-weight: 900; color: #b83b28; line-height: 1; margin-bottom: 10px; }
  .step-card h3 { font-size: 27px; font-weight: 800; color: #1c1a17; margin-bottom: 10px; }
  .step-card p { font-size: 20px; line-height: 1.58; color: #4f4840; }

  .docs-grid {
    margin-top: 20px; display: grid; grid-template-columns: repeat(5, 1fr); gap: 14px;
  }
  .doc-card {
    background: #fffdf9; border: 1.5px solid #dfd6c7; border-radius: 16px; padding: 18px 16px;
    display: flex; flex-direction: column; gap: 8px;
  }
  .doc-card.must { border-top: 5px solid #b83b28; }
  .doc-card.opt { border-top: 5px solid #14457a; }
  .doc-card.aux { border-top: 5px solid #147864; }
  .doc-tag {
    align-self: flex-start; font-size: 14px; font-weight: 800; padding: 3px 10px; border-radius: 999px;
  }
  .doc-card.must .doc-tag { background: rgba(184, 59, 40, 0.11); color: #b83b28; }
  .doc-card.opt .doc-tag { background: rgba(20, 69, 122, 0.1); color: #14457a; }
  .doc-card.aux .doc-tag { background: rgba(20, 120, 100, 0.11); color: #147864; }
  .doc-card h4 { font-size: 21px; font-weight: 800; color: #1a1815; line-height: 1.28; }
  .doc-card p { font-size: 16.5px; line-height: 1.5; color: #59524a; }
  .archive-strip {
    margin-top: 14px; padding: 13px 20px; border-radius: 12px;
    background: rgba(20, 69, 122, 0.07); border: 1.5px dashed rgba(20, 69, 122, 0.3);
    font-size: 19px; color: #14457a; font-weight: 600;
  }

  .rules-box {
    margin-top: 18px; background: #fffdf9; border: 1.5px solid #dfd6c7; border-radius: 18px;
    padding: 8px 26px;
  }
  .rule-row {
    display: grid; grid-template-columns: 210px 1fr; align-items: baseline; gap: 18px;
    padding: 15px 0; border-bottom: 1px solid #ece5d8; font-size: 21px; line-height: 1.5;
  }
  .rule-row:last-child { border-bottom: none; }
  .rule-k { font-weight: 800; color: #1c1a17; display: flex; align-items: center; gap: 10px; }
  .rule-k i { width: 10px; height: 10px; background: #b83b28; display: inline-block; border-radius: 2px; }
  .rule-v { color: #3d3730; }
  .rule-v b { color: #1a1815; }
  .rule-v .red { color: #b83b28; font-weight: 800; }
  .rule-footnote {
    margin-top: 14px; font-size: 18px; color: #6e665c; line-height: 1.55; padding: 0 4px;
  }

  .trust-bar {
    margin-top: 26px; display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px;
    padding: 18px 0; border-top: 1.5px solid #d9cfc0; border-bottom: 3px solid #2b2620;
    font-size: 22px; font-weight: 700; color: #2b2620; text-align: center;
  }
  .trust-bar span::before { content: "● "; color: #b83b28; }
  .footer-bar {
    margin-top: 18px; display: flex; justify-content: space-between; align-items: center;
    font-size: 21px; font-weight: 700; color: #3d3730;
  }
  .footer-bar b { color: #14457a; }
</style>
</head>
<body class="paper-bg">
  <div class="header-bar">
    <div class="header-left"><span class="sq-dot"></span><span>黔东南理工职业学院 · 教育技术与信息中心</span></div>
    <span>出差报销助手 · 一页看懂使用指南</span>
  </div>

  <div class="hero">
    <div class="hero-left">
      <div class="brand-kicker">TripExpense Assistant · QDNPC-TripExpense · v2.4.2</div>
      <div>
        <h1 class="main-title serif">
          出差报销助手
          <svg class="brush-line" viewBox="0 0 420 14" preserveAspectRatio="none">
            <path d="M4 10 C 120 3, 290 2, 416 9" fill="none" stroke="#b83b28" stroke-width="7" stroke-linecap="round"/>
          </svg>
        </h1>
      </div>
      <p class="lead">
        把整个票据文件夹与通知<strong>一把拖进来</strong>，无需提前改文件名，<br />
        <strong>3 分钟</strong>自动核对完毕，一键出齐交财务的 <strong>5 套标准报销单据</strong>。
      </p>
    </div>
    <div class="stamp-wrap">
      <div class="vertical-note serif">一页看懂</div>
      <div class="seal serif"><b>三分钟</b><span>出齐五套单</span></div>
    </div>
  </div>

  <div class="diagram">
    <div class="ticket-stack">
      <div class="tcard">
        <div class="tcard-k">铁路电子客票 · PDF / OFD</div>
        <div class="tcard-v">凯里南 → 贵阳北</div>
        <div class="tcard-s">G2986 · 二等座 · ¥63.00</div>
      </div>
      <div class="tcard hotel">
        <div class="tcard-k">数电住宿发票 · PDF</div>
        <div class="tcard-v">观山湖示例酒店</div>
        <div class="tcard-s">2 晚 · 价税合计 ¥680.00</div>
      </div>
      <div class="tcard">
        <div class="tcard-k">航空电子行程单 · PDF / 图</div>
        <div class="tcard-v">贵阳 → 北京</div>
        <div class="tcard-s">经济舱 · 自动隔离填开日</div>
      </div>
      <div class="tcard">
        <div class="tcard-k">出差通知 · Word / Excel</div>
        <div class="tcard-v">培训通知.doc / .docx</div>
        <div class="tcard-s">自动提取事由与起止日期</div>
      </div>
      <div class="tcard folder">
        <span class="tcard-k">📁 支持整个多级文件夹直拖 · 12306 压缩包 (.zip) 自动解压</span>
        <span style="font-size:15px;color:#147864;font-weight:700;">无需改文件名</span>
      </div>
    </div>

    <div class="flow-arrow">
      <span>拖入后</span>
      <svg width="108" height="30" viewBox="0 0 108 30"><path d="M4 15 H94 M82 5 L98 15 L82 25" fill="none" stroke="#b83b28" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/></svg>
      <b>自动核验出单</b>
    </div>

    <div class="screen-box">
      <img src="${ssUrl}" alt="出差报销助手实机工作台" />
      <span class="screen-pill">✓ 校验通过 · 5 套单据直接打印</span>
    </div>
  </div>

  <div class="formats-bar">
    <span><strong>支持格式：</strong>整个文件夹 / PDF / OFD / 12306 ZIP / 手机照片 / Word(.doc/.docx) / Excel(.xlsx)</span>
    <span>100% 纯本机离线识别 · 断网可用</span>
  </div>

  <div class="sec-head">
    <span class="sec-pill">三步上手</span>
    <span class="sec-note">平均用时 3 分钟 · 退单 10 秒改完重打 · 导出自动归档历史</span>
  </div>
  <div class="steps3">
    <div class="step-card">
      <div class="step-num">01</div>
      <h3>填基本信息</h3>
      <p>左栏仅需填出差人、部门、职级（点「记住常用信息」下次自动带出）；日期、目的地、事由可留空由票据自动推断。</p>
    </div>
    <div class="step-card">
      <div class="step-num">02</div>
      <h3>整夹一把拖入</h3>
      <p>把文件夹、车票、机票、住宿票、12306 压缩包与通知全部拖进中间区；黄色「请核对」项点「原票」并排对照。</p>
    </div>
    <div class="step-card">
      <div class="step-num">03</div>
      <h3>校验通过直接打印</h3>
      <p>顶部绿标「校验通过」后完成 5 秒自检清单，可合并打印（最多 2 次打印框）或批量导出 PDF + 规范原票归档包。</p>
    </div>
  </div>

  <div class="sec-head">
    <span class="sec-pill">五套标准单据</span>
    <span class="sec-note">1:1 复刻学院标准纸质表 · 纵向合并打印零串扰 · 跨页自动续表</span>
  </div>
  <div class="docs-grid">
    <div class="doc-card must">
      <span class="doc-tag">交财务必交</span>
      <h4>① 出差审批单</h4>
      <p>支持出差前仅拖入通知速打事前审批单，自动排好往返行程与交通方式。</p>
    </div>
    <div class="doc-card must">
      <span class="doc-tag">交财务必交</span>
      <h4>② 旅差费报销明细表</h4>
      <p>1:1 复刻学院 18 列标准表，整数分严密平账，长差旅跨页自动续表。</p>
    </div>
    <div class="doc-card must">
      <span class="doc-tag">交财务必交</span>
      <h4>③ 原始单据粘贴单</h4>
      <p>全票种合一归档，超容量自动顺延分页，默认黑白激光高对比打印。</p>
    </div>
    <div class="doc-card opt">
      <span class="doc-tag">选交备查</span>
      <h4>④ 差旅费报销清单</h4>
      <p>逐笔列明金额、46 号文政策依据与票据来源，便于财务快速复核。</p>
    </div>
    <div class="doc-card aux">
      <span class="doc-tag">省纸辅助</span>
      <h4>⑤ 电子发票拼版</h4>
      <p>2200px 高清可扫码 2 合 1 排版，沿虚线裁切贴票（OFD 自动出占位提示）。</p>
    </div>
  </div>
  <div class="archive-strip">
    🗂️ 附带福利：批量导出 PDF 时可同步生成按明细顺序规范命名的「原票归档/」电子备份文件夹（原始字节无损拷贝，完整保留税务数字签章）。
  </div>

  <div class="sec-head">
    <span class="sec-pill">46 号文核心口径速查</span>
    <span class="sec-note">依据《黔东南财行〔2024〕46 号》 · 软件已内置自动核算与页码溯源</span>
  </div>
  <div class="rules-box">
    <div class="rule-row">
      <div class="rule-k"><i></i>伙食补助费</div>
      <div class="rule-v">州内 <b>80</b> 元/人·天 ／ 州外 <b>100</b> 元/人·天 ／ 西藏、青海、新疆 <b>120</b> 元/人·天</div>
    </div>
    <div class="rule-row">
      <div class="rule-k"><i></i>市内交通费</div>
      <div class="rule-v">州内 <b>30</b> 元/人·天 ／ 州外 <b>80</b> 元/人·天（公务派车自动剔除交通与市内交通补助）</div>
    </div>
    <div class="rule-row">
      <div class="rule-k"><i></i>住宿费限额</div>
      <div class="rule-v">内置全国 <b>96 个地区</b>淡旺季标准表，按<b>实际职级 × 实际入住逐晚日期</b>精准核定，限额内据实报销</div>
    </div>
    <div class="rule-row">
      <div class="rule-k"><i></i>高校特色防错</div>
      <div class="rule-v"><b>师生同行学生仅报交通与住宿（自动不发包干补助）</b> · <b>跨历史单全局发票防重报</b> · 酒店水单自动互补日期不重复计费</div>
    </div>
    <div class="rule-row">
      <div class="rule-k"><i></i>红线与签批</div>
      <div class="rule-v"><span class="red">凯里市区不报销差旅费</span> · <span class="red">单笔 ≥ 0.5 万元提示分管院领导签批</span> · 市内打车/餐饮/退改签/保险费自动拦截</div>
    </div>
  </div>
  <div class="rule-footnote">
    * 会议培训支持「食宿自理 / 仅包伙食·住宿自理 / 免费包食宿（按往返 2 天补助）」三态切换；经批准顺路省亲按 46 号文第 31 条扣除天数；最终口径以学院财务处审核为准。
  </div>

  <div class="trust-bar">
    <span>纯本机离线 · 数据不出电脑</span>
    <span>46 号文内置 · 超标自动拦截</span>
    <span>强阻断防废单 · 退单 10 秒重出</span>
  </div>

  <div class="footer-bar">
    <span>■ <b>${domainNote}</b>（支持 Win10/11 64位 &amp; macOS 11+）</span>
    <span>100% 纯本机离线运行 · MIT 开源</span>
  </div>
</body>
</html>`;
}

function buildCoverHtml(ssUrl) {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<style>
  ${SHARED_FONT_CSS}
  body { width: 1920px; height: 1080px; padding: 48px 68px; overflow: hidden; display: flex; flex-direction: column; }
  .top {
    display: flex; justify-content: space-between; align-items: center;
    padding-bottom: 16px; border-bottom: 2.5px solid #2b2620;
    font-size: 25px; font-weight: 700; color: #474038;
  }
  .top-l { display: flex; align-items: center; gap: 12px; }
  .dot { width: 16px; height: 16px; background: #b83b28; border-radius: 2px; display: inline-block; }
  .grid {
    flex: 1; display: grid; grid-template-columns: 0.92fr 1.08fr; gap: 48px;
    align-items: center; padding-top: 20px;
  }
  .kicker {
    display: inline-flex; align-items: center; gap: 10px;
    background: rgba(184, 59, 40, 0.1); color: #b83b28; border: 1.5px solid rgba(184, 59, 40, 0.25);
    padding: 8px 20px; border-radius: 999px; font-size: 22px; font-weight: 800; margin-bottom: 24px;
  }
  h1 {
    font-size: 64px; font-weight: 900; line-height: 1.2; color: #191714; letter-spacing: 0.02em;
  }
  h1 em { font-style: normal; color: #b83b28; }
  .sub {
    margin-top: 20px; font-size: 23px; line-height: 1.5; color: #4f483f; font-weight: 600; white-space: nowrap;
  }
  .steps {
    margin-top: 34px; display: flex; flex-direction: column; gap: 16px;
  }
  .st {
    display: flex; align-items: center; gap: 16px;
    background: #fffdf9; border: 1.5px solid #e0d6c6; border-radius: 16px; padding: 16px 22px;
    box-shadow: 0 8px 20px rgba(34, 28, 20, 0.05);
  }
  .st b {
    width: 44px; height: 44px; border-radius: 12px; background: #14457a; color: #fff;
    display: inline-flex; align-items: center; justify-content: center; font-size: 22px; flex-shrink: 0;
  }
  .st:nth-child(2) b { background: #b83b28; }
  .st:nth-child(3) b { background: #147864; }
  .st div strong { display: block; font-size: 24px; color: #1c1a17; }
  .st div span { font-size: 19px; color: #665e54; }
  .right-frame {
    background: #fffdf9; border: 2px solid #d9cfc0; border-radius: 26px; padding: 18px;
    box-shadow: 0 24px 56px rgba(20, 42, 74, 0.14);
    position: relative;
  }
  .win-dots { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; padding-left: 4px; }
  .win-dots i { width: 12px; height: 12px; border-radius: 50%; display: inline-block; }
  .win-dots span { margin-left: 10px; font-size: 17px; color: #6b6359; font-weight: 700; }
  .right-frame img { width: 100%; border-radius: 14px; display: block; border: 1px solid #d5dde7; }
  .badge-float {
    position: absolute; left: 32px; bottom: 32px;
    background: rgba(20, 69, 122, 0.94); color: #fff;
    padding: 12px 22px; border-radius: 14px; font-size: 21px; font-weight: 800;
    box-shadow: 0 12px 28px rgba(12, 43, 79, 0.35);
  }
</style>
</head>
<body class="paper-bg">
  <div class="top">
    <div class="top-l"><span class="dot"></span><span>黔东南理工职业学院 · 教育技术与信息中心</span></div>
    <span>出差报销助手 · 快速上手（v2.4.2）</span>
  </div>
  <div class="grid">
    <div>
      <div class="kicker">🎬 23 秒看懂全流程 · 1080P 高清演示</div>
      <h1 class="serif">杂乱票据<em>一把拖</em>，<br /><em>3 分钟</em>出齐 5 套报销单</h1>
      <p class="sub">内置 46 号文 96 城淡旺季标准 · 纯本机离线免费 · 校内高速下载</p>
      <div class="steps">
        <div class="st"><b>01</b><div><strong>填基本信息</strong><span>主出差人、部门、职级一次记住，后续自动带出</span></div></div>
        <div class="st"><b>02</b><div><strong>整夹拖入核对</strong><span>文件夹 / PDF / OFD / 12306 ZIP / Word 通知通吃</span></div></div>
        <div class="st"><b>03</b><div><strong>校验通过直接打印</strong><span>5 套标准单据合并送印，同步生成规范原票归档包</span></div></div>
      </div>
    </div>
    <div class="right-frame">
      <div class="win-dots">
        <i style="background:#ef4444"></i><i style="background:#f59e0b"></i><i style="background:#10b981"></i>
        <span>TripExpense Assistant · 出差报销助手 v2.4.2 实机工作台</span>
      </div>
      <img src="${ssUrl}" alt="实机工作台截图" />
      <div class="badge-float">✓ 5 套单据自动平账 · 交财务一次审过</div>
    </div>
  </div>
</body>
</html>`;
}

function buildVideoSlidesHtml(ssUrl) {
  const topBar = (right) => `
    <div class="vtop">
      <div class="vtop-l"><span class="vdot"></span><span>黔东南理工职业学院 · 教育技术与信息中心</span></div>
      <span>${right}</span>
    </div>`;

  const common = `
    ${SHARED_FONT_CSS}
    body { width: 1920px; height: 1080px; padding: 44px 68px 72px; overflow: hidden; display: flex; flex-direction: column; }
    .vtop {
      display: flex; justify-content: space-between; align-items: center;
      padding-bottom: 14px; border-bottom: 2.5px solid #2b2620;
      font-size: 25px; font-weight: 700; color: #474038; flex-shrink: 0;
    }
    .vtop-l { display: flex; align-items: center; gap: 12px; }
    .vdot { width: 16px; height: 16px; background: #b83b28; border-radius: 2px; display: inline-block; }
    .vmain { flex: 1; display: flex; flex-direction: column; justify-content: center; align-items: center; }
    .step-badge {
      display: inline-flex; align-items: center; gap: 14px; margin-bottom: 22px;
      font-size: 46px; font-weight: 900; color: #191714;
    }
    .step-badge i {
      font-style: normal; background: #b83b28; color: #fff; padding: 4px 20px; border-radius: 12px; font-size: 38px;
    }
    .vsub {
      margin-top: 22px; font-size: 30px; font-weight: 700; color: #fffdf9;
      background: rgba(25, 24, 21, 0.84); padding: 12px 32px; border-radius: 999px;
      letter-spacing: 0.03em;
    }
  `;

  // Slide 1: Intro (0-4s)
  const s1 = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><style>${common}
    .hero-pill { background: rgba(20,69,122,0.1); color:#14457a; border:2px solid rgba(20,69,122,0.22); padding:10px 26px; border-radius:999px; font-size:26px; font-weight:800; margin-bottom:28px; }
    .hero-h1 { font-size: 118px; font-weight: 900; letter-spacing: 0.08em; color: #191714; position: relative; padding-bottom: 18px; }
    .hero-tag { margin-top: 32px; display: flex; gap: 20px; }
    .hero-tag span { background: #fffdf9; border: 2px solid #dcd1c0; padding: 14px 28px; border-radius: 16px; font-size: 27px; font-weight: 800; color: #2b2620; }
    .hero-tag span b { color: #b83b28; }
  </style></head><body class="paper-bg">
    ${topBar('出差报销助手 · 使用指南')}
    <div class="vmain">
      <div class="hero-pill">TripExpense Assistant · QDNPC-TripExpense · v2.4.2</div>
      <div class="hero-h1 serif">出差报销助手
        <svg style="position:absolute;left:0;bottom:0;width:100%;height:16px" viewBox="0 0 500 16" preserveAspectRatio="none"><path d="M6 12 C160 3, 340 2, 494 10" fill="none" stroke="#b83b28" stroke-width="8" stroke-linecap="round"/></svg>
      </div>
      <div class="hero-tag">
        <span><b>3 分钟</b> 出齐 5 套标准单据</span>
        <span><b>46 号文</b> 96 城标准内置</span>
        <span><b>100%</b> 纯本机离线免费</span>
      </div>
      <div class="vsub">出差报销助手，只需简单三步即可完成全套报销单</div>
    </div>
  </body></html>`;

  // Slide 2: Step 01 (4-9s)
  const s2 = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><style>${common}
    .form-card {
      width: 1180px; background: #fffdf9; border: 2px solid #dfd5c5; border-radius: 26px;
      padding: 40px 54px; box-shadow: 0 20px 48px rgba(34,28,20,0.08);
      display: grid; grid-template-columns: 1fr 1fr; gap: 26px 40px;
    }
    .frow { display: flex; flex-direction: column; gap: 10px; }
    .frow label { font-size: 22px; font-weight: 700; color: #6a6257; }
    .fval {
      background: #f8fafd; border: 2px solid #c6d4e3; border-radius: 14px;
      padding: 18px 22px; font-size: 32px; font-weight: 800; color: #191714;
    }
    .fval.auto { background: #f2f8f5; border-color: #a9d3c0; color: #147864; }
    .tip-pill {
      grid-column: span 2; background: rgba(20,69,122,0.08); color: #14457a;
      border-radius: 14px; padding: 16px 24px; font-size: 24px; font-weight: 700; text-align: center;
    }
  </style></head><body class="paper-bg">
    ${topBar('出差报销助手 · 使用指南')}
    <div class="vmain">
      <div class="step-badge"><i>01</i><span class="serif">填写基本信息（一次记住，下次自动带出）</span></div>
      <div class="form-card">
        <div class="frow"><label>主出差人 *</label><div class="fval">张明</div></div>
        <div class="frow"><label>部门 / 院系</label><div class="fval">教务处</div></div>
        <div class="frow"><label>职级 / 职称 *</label><div class="fval">讲师及以下（自动对齐 46 号文）</div></div>
        <div class="frow"><label>目的地 / 日期 / 事由</label><div class="fval auto">✓ 留空即可 · 拖入票据自动推断</div></div>
        <div class="tip-pill">💡 支持随行人员、随行学生（自动仅报交通住宿）及会议食宿三态切换</div>
      </div>
      <div class="vsub">第一步：填写姓名、部门与职级，点击「记住常用信息」省去重复输入</div>
    </div>
  </body></html>`;

  // Slide 3: Step 02 (9-14.5s)
  const s3 = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><style>${common}
    .drop-zone {
      width: 1440px; background: #fffdf9; border: 3.5px dashed #14457a; border-radius: 28px;
      padding: 38px 44px; box-shadow: 0 20px 50px rgba(20,69,122,0.08);
    }
    .dz-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 22px; }
    .dz-card {
      background: #f8fafd; border: 2px solid #cad6e5; border-radius: 18px; padding: 24px 22px;
      display: flex; flex-direction: column; gap: 10px;
    }
    .dz-card.red { background: #fff9f6; border-color: #e6c6bb; }
    .dz-card.green { background: #f3faf6; border-color: #b7d9c9; }
    .dz-tag { font-size: 18px; font-weight: 800; color: #14457a; }
    .dz-card.red .dz-tag { color: #b83b28; }
    .dz-card.green .dz-tag { color: #147864; }
    .dz-title { font-size: 28px; font-weight: 900; color: #1a1815; }
    .dz-meta { font-size: 20px; color: #5b544c; line-height: 1.45; }
    .dz-foot {
      margin-top: 26px; display: flex; justify-content: space-between; align-items: center;
      padding-top: 20px; border-top: 1.5px solid #e5dccd; font-size: 24px; font-weight: 700; color: #147864;
    }
  </style></head><body class="paper-bg">
    ${topBar('出差报销助手 · 使用指南')}
    <div class="vmain">
      <div class="step-badge"><i>02</i><span class="serif">把整个文件夹与杂乱票据一把拖进来</span></div>
      <div class="drop-zone">
        <div class="dz-grid">
          <div class="dz-card">
            <span class="dz-tag">🚆 铁路电子客票</span>
            <span class="dz-title">凯里南 → 贵阳北</span>
            <span class="dz-meta">G2986 · 二等座 · ¥63.00<br/>支持 PDF / OFD / 12306 ZIP</span>
          </div>
          <div class="dz-card">
            <span class="dz-tag">✈️ 航空行程单</span>
            <span class="dz-title">贵阳 → 北京</span>
            <span class="dz-meta">经济舱 · 自动含税与基建<br/>智能隔离填开日期与航司错字</span>
          </div>
          <div class="dz-card red">
            <span class="dz-tag">🏨 住宿发票 &amp; 水单</span>
            <span class="dz-title">观山湖示例酒店</span>
            <span class="dz-meta">2 晚 · ¥680.00<br/>按 46 号文淡旺季逐晚核限额</span>
          </div>
          <div class="dz-card green">
            <span class="dz-tag">📄 通知与整夹导入</span>
            <span class="dz-title">整个票据文件夹</span>
            <span class="dz-meta">支持 .doc / .docx / .xlsx<br/>多层子目录递归识别无需改名</span>
          </div>
        </div>
        <div class="dz-foot">
          <span>✓ 自动拦截重复报销、市内打车、餐饮、退改签与保险费</span>
          <span>点击任意条目可右侧高清对照原票</span>
        </div>
      </div>
      <div class="vsub">第二步：整个文件夹或杂乱发票直接拖进窗口，系统离线秒级分类核对</div>
    </div>
  </body></html>`;

  // Slide 4: Step 03 Live UI (14.5-19.5s)
  const s4 = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><style>${common}
    .ui-wrap {
      width: 1460px; background: #fffdf9; border: 2px solid #d7cdbd; border-radius: 24px;
      padding: 18px 22px; box-shadow: 0 24px 56px rgba(20,42,74,0.14);
      display: grid; grid-template-columns: 1.38fr 0.62fr; gap: 24px; align-items: center;
    }
    .ui-wrap img { width: 100%; border-radius: 14px; border: 1px solid #d5dde7; display: block; }
    .doc-list { display: flex; flex-direction: column; gap: 12px; }
    .drow {
      background: #f8fafd; border: 1.5px solid #cfdbe9; border-radius: 14px; padding: 14px 18px;
      font-size: 22px; font-weight: 800; color: #1a1815; display: flex; justify-content: space-between; align-items: center;
    }
    .drow span { font-size: 16px; font-weight: 800; padding: 4px 12px; border-radius: 999px; }
    .drow.must span { background: rgba(184,59,40,0.12); color: #b83b28; }
    .drow.opt span { background: rgba(20,69,122,0.12); color: #14457a; }
    .drow.aux span { background: rgba(20,120,100,0.12); color: #147864; }
  </style></head><body class="paper-bg">
    ${topBar('出差报销助手 · 使用指南')}
    <div class="vmain">
      <div class="step-badge"><i>03</i><span class="serif">校验通过 · 一键合并打印或导出全套 PDF</span></div>
      <div class="ui-wrap">
        <img src="${ssUrl}" alt="实机界面" />
        <div class="doc-list">
          <div class="drow must">① 出差审批单<span>必交</span></div>
          <div class="drow must">② 旅差费报销明细表<span>必交</span></div>
          <div class="drow must">③ 原始单据粘贴单<span>必交</span></div>
          <div class="drow opt">④ 差旅费报销清单<span>选交</span></div>
          <div class="drow aux">⑤ 2200px 发票拼版<span>省纸</span></div>
          <div class="drow aux">🗂️ 规范原票归档包<span>留档</span></div>
        </div>
      </div>
      <div class="vsub">第三步：绿标校验通过后一键打印或导出，同步留存历史记录，退单 10 秒改完重出</div>
    </div>
  </body></html>`;

  // Slide 5: Outro (19.5-23s)
  const s5 = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><style>${common}
    .outro-box {
      width: 1320px; background: #fffdf9; border: 2.5px solid #d6cbb9; border-radius: 30px;
      padding: 56px 64px; text-align: center; box-shadow: 0 24px 56px rgba(34,28,20,0.08);
    }
    .outro-h { font-size: 76px; font-weight: 900; color: #191714; letter-spacing: 0.05em; }
    .outro-sub { margin-top: 18px; font-size: 32px; color: #14457a; font-weight: 800; }
    .outro-pills { margin-top: 36px; display: flex; justify-content: center; gap: 22px; flex-wrap: wrap; }
    .outro-pills span {
      background: #f5f0e6; border: 2px solid #d9cebe; border-radius: 16px;
      padding: 14px 26px; font-size: 24px; font-weight: 800; color: #2d2822;
    }
    .outro-foot { margin-top: 34px; font-size: 24px; color: #6e665c; font-weight: 700; }
  </style></head><body class="paper-bg">
    ${topBar('出差报销助手 · 使用指南')}
    <div class="vmain">
      <div class="outro-box">
        <div class="outro-h serif">出差报销助手 v2.4.2</div>
        <div class="outro-sub">TripExpense Assistant · QDNPC-TripExpense</div>
        <div class="outro-pills">
          <span>🪟 Windows 10/11 64位</span>
          <span>🍎 macOS 11+ (M1~M5 / Intel)</span>
          <span>🔒 纯本机离线 · MIT 开源免费</span>
        </div>
        <div class="outro-foot">校内高速镜像站直接下载 · 教育技术与信息中心出品</div>
      </div>
      <div class="vsub">点击页面上方「校内高速下载」，3 分钟体验丝滑差旅报销</div>
    </div>
  </body></html>`;

  return [s1, s2, s3, s4, s5];
}

function renderHtmlWithChrome(chromeBin, htmlPath, outPngPath, width, height, scale = 1) {
  execFileSync(
    chromeBin,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-sandbox',
      '--hide-scrollbars',
      `--force-device-scale-factor=${scale}`,
      `--window-size=${width},${height}`,
      `--screenshot=${outPngPath}`,
      `file://${htmlPath}`,
    ],
    { stdio: 'pipe', timeout: 30000 }
  );
}

function buildMp4WithSwift(slidePngPaths, outMp4Path) {
  const swiftCode = `
import Foundation
import AVFoundation
import CoreGraphics
import CoreImage
import AppKit

let args = CommandLine.arguments
let outPath = args[1]
let slidePaths = Array(args[2...])

let width = 1920
let height = 1080
let fps: Int32 = 24
let durations: [Double] = [4.0, 5.0, 5.5, 5.0, 3.5] // total = 23.0s
let fadeSec = 0.45
let totalSec = durations.reduce(0, +)
let totalFrames = Int(round(totalSec * Double(fps)))

var slideImages: [CGImage] = []
for p in slidePaths {
  guard let img = NSImage(contentsOfFile: p),
        let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    fputs("Failed to load slide: \\(p)\\n", stderr)
    exit(1)
  }
  slideImages.append(cg)
}

var starts: [Double] = []
var acc = 0.0
for d in durations {
  starts.append(acc)
  acc += d
}

let outUrl = URL(fileURLWithPath: outPath)
try? FileManager.default.removeItem(at: outUrl)

let writer = try AVAssetWriter(outputURL: outUrl, fileType: .mp4)
writer.shouldOptimizeForNetworkUse = true // faststart (moov atom at front)

let videoSettings: [String: Any] = [
  AVVideoCodecKey: AVVideoCodecType.h264,
  AVVideoWidthKey: width,
  AVVideoHeightKey: height,
  AVVideoCompressionPropertiesKey: [
    AVVideoAverageBitRateKey: 1_500_000,
    AVVideoProfileLevelKey: AVVideoProfileLevelH264MainAutoLevel,
    AVVideoMaxKeyFrameIntervalKey: 48,
    AVVideoAllowFrameReorderingKey: true,
  ]
]
let input = AVAssetWriterInput(mediaType: .video, outputSettings: videoSettings)
input.expectsMediaDataInRealTime = false

let pixelAttrs: [String: Any] = [
  kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
  kCVPixelBufferWidthKey as String: width,
  kCVPixelBufferHeightKey as String: height,
  kCVPixelBufferCGBitmapContextCompatibilityKey as String: true,
]
let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: pixelAttrs)
writer.add(input)
writer.startWriting()
writer.startSession(atSourceTime: .zero)

let colorSpace = CGColorSpaceCreateDeviceRGB()
let bitmapInfo = CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue

func drawScaled(_ ctx: CGContext, img: CGImage, scale: CGFloat, alpha: CGFloat) {
  ctx.saveGState()
  ctx.setAlpha(alpha)
  let dw = CGFloat(width) * scale
  let dh = CGFloat(height) * scale
  let dx = (CGFloat(width) - dw) * 0.5
  let dy = (CGFloat(height) - dh) * 0.5
  ctx.interpolationQuality = .high
  ctx.draw(img, in: CGRect(x: dx, y: dy, width: dw, height: dh))
  ctx.restoreGState()
}

for f in 0..<totalFrames {
  while !input.isReadyForMoreMediaData {
    Thread.sleep(forTimeInterval: 0.005)
  }
  let t = Double(f) / Double(fps)
  var idx = slideImages.count - 1
  for i in 0..<durations.count {
    if t < starts[i] + durations[i] { idx = i; break }
  }
  let localT = max(0.0, t - starts[idx])
  let dur = durations[idx]
  let progressInSlide = min(1.0, localT / max(0.1, dur))

  var pbOut: CVPixelBuffer?
  guard let pool = adaptor.pixelBufferPool else { exit(1) }
  CVPixelBufferPoolCreatePixelBuffer(nil, pool, &pbOut)
  guard let pb = pbOut else { exit(1) }

  CVPixelBufferLockBaseAddress(pb, [])
  if let base = CVPixelBufferGetBaseAddress(pb),
     let ctx = CGContext(data: base, width: width, height: height, bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(pb), space: colorSpace, bitmapInfo: bitmapInfo) {
    ctx.setFillColor(red: 245.0/255.0, green: 240.0/255.0, blue: 230.0/255.0, alpha: 1.0)
    ctx.fill(CGRect(x: 0, y: 0, width: width, height: height))

    let zoomScale = CGFloat(1.0 + 0.022 * progressInSlide)
    if idx > 0 && localT < fadeSec {
      let alpha = CGFloat(localT / fadeSec)
      let prevScale = CGFloat(1.022)
      drawScaled(ctx, img: slideImages[idx - 1], scale: prevScale, alpha: 1.0)
      drawScaled(ctx, img: slideImages[idx], scale: zoomScale, alpha: alpha)
    } else {
      drawScaled(ctx, img: slideImages[idx], scale: zoomScale, alpha: 1.0)
    }

    // 底部极细播放进度条（宣纸赤朱红，清晰显示 23 秒进度）
    let barH: CGFloat = 8
    ctx.setFillColor(red: 220.0/255.0, green: 212.0/255.0, blue: 198.0/255.0, alpha: 0.85)
    ctx.fill(CGRect(x: 0, y: 0, width: CGFloat(width), height: barH))
    ctx.setFillColor(red: 184.0/255.0, green: 59.0/255.0, blue: 40.0/255.0, alpha: 1.0)
    ctx.fill(CGRect(x: 0, y: 0, width: CGFloat(width) * CGFloat(t / totalSec), height: barH))
  }
  CVPixelBufferUnlockBaseAddress(pb, [])

  let pts = CMTime(value: CMTimeValue(f), timescale: fps)
  adaptor.append(pb, withPresentationTime: pts)
}

input.markAsFinished()
let sem = DispatchSemaphore(value: 0)
writer.finishWriting { sem.signal() }
sem.wait()

if writer.status != .completed {
  fputs("AVAssetWriter failed: \\(String(describing: writer.error))\\n", stderr)
  exit(1)
}
print("MP4_OK")
`;
  const tmpSwift = path.join(os.tmpdir(), `tea-build-mp4-${Date.now()}.swift`);
  fs.writeFileSync(tmpSwift, swiftCode, 'utf8');
  try {
    execFileSync('/usr/bin/swift', [tmpSwift, outMp4Path, ...slidePngPaths], {
      stdio: 'inherit',
      timeout: 180000,
    });
  } finally {
    fs.rmSync(tmpSwift, { force: true });
  }
}

async function main() {
  const chromeBin = findChrome();
  await fsp.mkdir(MEDIA_DIR, { recursive: true });
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'tea-media-build-'));

  try {
    // 1. 同步最新实机截图
    const dstScreenshot = path.join(MEDIA_DIR, 'screenshot.png');
    await fsp.copyFile(SRC_SCREENSHOT, dstScreenshot);
    console.log('✓ 已同步最新实机截图 -> public/media/screenshot.png');

    const ssUrl = screenshotDataUrl();
    const domainNote = getCampusDomainNote();

    // 2. 渲染新版一页纸海报 (1600x2320 @2x = 3200x4640 手机放大极度锐利，再优化到 1800px 宽保证加载轻快且 >=1500px)
    const posterHtmlPath = path.join(tmpDir, 'poster.html');
    const posterRawPng = path.join(tmpDir, 'poster_raw.png');
    const dstPoster = path.join(MEDIA_DIR, 'poster.png');
    await fsp.writeFile(posterHtmlPath, buildPosterHtml(ssUrl, domainNote), 'utf8');
    renderHtmlWithChrome(chromeBin, posterHtmlPath, posterRawPng, 1600, 2400, 1.25);
    await fsp.copyFile(posterRawPng, dstPoster);
    console.log('✓ 已生成新版 v2.4.2 一页纸海报 -> public/media/poster.png');

    // 3. 渲染高清 1920x1080 视频封面
    const coverHtmlPath = path.join(tmpDir, 'cover.html');
    const coverRawPng = path.join(tmpDir, 'cover_raw.png');
    const dstCover = path.join(MEDIA_DIR, 'video-cover.jpg');
    await fsp.writeFile(coverHtmlPath, buildCoverHtml(ssUrl), 'utf8');
    renderHtmlWithChrome(chromeBin, coverHtmlPath, coverRawPng, 1920, 1080, 1);
    execFileSync('/usr/bin/sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '86', coverRawPng, '--out', dstCover], {
      stdio: 'pipe',
    });
    console.log('✓ 已生成高清视频封面 -> public/media/video-cover.jpg');

    // 4. 渲染 5 张 1080P 动画分镜并编码标准 H.264 Main Profile faststart MP4（23 秒）
    const slideHtmls = buildVideoSlidesHtml(ssUrl);
    const slidePngs = [];
    for (let i = 0; i < slideHtmls.length; i += 1) {
      const hPath = path.join(tmpDir, `slide_${i + 1}.html`);
      const pPath = path.join(tmpDir, `slide_${i + 1}.png`);
      await fsp.writeFile(hPath, slideHtmls[i], 'utf8');
      renderHtmlWithChrome(chromeBin, hPath, pPath, 1920, 1080, 1);
      slidePngs.push(pPath);
    }
    const dstMp4 = path.join(MEDIA_DIR, 'guide.mp4');
    buildMp4WithSwift(slidePngs, dstMp4);
    for (const f of await fsp.readdir(MEDIA_DIR)) {
      if (f.startsWith('guide.mp4.sb-')) await fsp.rm(path.join(MEDIA_DIR, f), { force: true });
    }
    console.log('✓ 已生成 23 秒 1080P H.264 演示视频 -> public/media/guide.mp4');
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('❌ 媒体构建失败:', err);
  process.exit(1);
});
