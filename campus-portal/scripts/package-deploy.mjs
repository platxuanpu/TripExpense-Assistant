#!/usr/bin/env node
/**
 * 打包生成可直接交付部门技术员的 Docker Compose 一键部署包（.tar.gz + .zip + SHA256SUMS.txt）
 * 安全保障：
 *   - 绝不包含本机 .env、data/ 反馈测试记录、public/downloads/ 缓存安装包与 .DS_Store
 *   - 自动将打包产物中的 public/releases.json 复位为干净初始种子态（campusReady=false），
 *     确保新服务器启动首分钟不产生死链，并在启动 1.5 秒后自动拉取并校验 GitHub 最新版
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORTAL_ROOT = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(PORTAL_ROOT, '..');
const RELEASE_DIR = path.join(REPO_ROOT, 'release');

const INCLUDE_ITEMS = [
  'DEPLOY.md',
  'README.md',
  'Dockerfile',
  'docker-compose.yml',
  '.dockerignore',
  '.env.example',
  '.gitignore',
  'deploy.sh',
  'package.json',
  'deploy',
  'server',
  'public',
  'test',
];

function readAppVersion() {
  const rootPkgPath = path.join(REPO_ROOT, 'package.json');
  if (fs.existsSync(rootPkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(rootPkgPath, 'utf8'));
      if (pkg.version) return String(pkg.version).trim();
    } catch {
      // ignore
    }
  }
  return 'latest';
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function shouldSkipPath(srcPath) {
  const rel = path.relative(PORTAL_ROOT, srcPath).replace(/\\/g, '/');
  const base = path.basename(srcPath);
  if (base === '.DS_Store' || base === 'Thumbs.db' || base.endsWith('.log') || base.endsWith('.tmp')) {
    return true;
  }
  if (rel === 'public/downloads' || rel.startsWith('public/downloads/')) {
    return true;
  }
  if (rel === 'data' || rel.startsWith('data/')) {
    return true;
  }
  if (rel === '.env' || (rel.startsWith('.env.') && rel !== '.env.example')) {
    return true;
  }
  return false;
}

async function sanitizeSeedReleasesJson(releasesPath) {
  if (!fs.existsSync(releasesPath)) return;
  const raw = JSON.parse(await fsp.readFile(releasesPath, 'utf8'));
  raw.source = 'seed-snapshot';
  if (Array.isArray(raw.releases)) {
    for (const rel of raw.releases) {
      rel.campusAllReady = false;
      if (Array.isArray(rel.assets)) {
        for (const asset of rel.assets) {
          asset.campusReady = false;
          // 确保使用可移植相对路径，新服务器启动后可按自身 .env 覆盖
          if (asset.campusMirrored !== false && asset.name) {
            asset.campusUrl = `/downloads/${encodeURIComponent(rel.tag)}/${encodeURIComponent(asset.name)}`;
          }
        }
      }
    }
  }
  await fsp.writeFile(releasesPath, JSON.stringify(raw, null, 2) + '\n', 'utf8');
}

async function main() {
  const version = readAppVersion();
  const folderName = 'tripexpense-campus-portal';
  const baseArchiveName = `tripexpense-campus-portal-docker-v${version}`;
  const tarPath = path.join(RELEASE_DIR, `${baseArchiveName}.tar.gz`);
  const zipPath = path.join(RELEASE_DIR, `${baseArchiveName}.zip`);
  const sumsPath = path.join(RELEASE_DIR, `${baseArchiveName}-SHA256SUMS.txt`);

  await fsp.mkdir(RELEASE_DIR, { recursive: true });
  const stageRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'tripexpense-docker-pkg-'));
  const stageDir = path.join(stageRoot, folderName);

  try {
    await fsp.mkdir(stageDir, { recursive: true });

    for (const item of INCLUDE_ITEMS) {
      const src = path.join(PORTAL_ROOT, item);
      if (!fs.existsSync(src)) continue;
      const dst = path.join(stageDir, item);
      await fsp.cp(src, dst, {
        recursive: true,
        filter: (p) => !shouldSkipPath(p),
      });
    }

    // 预创建空持久化挂载目录（含 .gitkeep 方便 zip 保留空目录）
    await fsp.mkdir(path.join(stageDir, 'data'), { recursive: true });
    await fsp.mkdir(path.join(stageDir, 'public', 'downloads'), { recursive: true });
    await fsp.writeFile(path.join(stageDir, 'data', '.keep'), '', 'utf8');
    await fsp.writeFile(path.join(stageDir, 'public', 'downloads', '.keep'), '', 'utf8');

    // 确保 deploy.sh 具备可执行权限
    const deploySh = path.join(stageDir, 'deploy.sh');
    if (fs.existsSync(deploySh)) {
      await fsp.chmod(deploySh, 0o755);
    }

    // 清洗初始 releases.json，避免新服务器首启动未下载完前误报本地就绪
    await sanitizeSeedReleasesJson(path.join(stageDir, 'public', 'releases.json'));

    // 清理旧同名产物
    await fsp.rm(tarPath, { force: true });
    await fsp.rm(zipPath, { force: true });

    // 生成 Linux 服务器标准 .tar.gz（禁用 macOS AppleDouble ._ 扩展文件）
    execFileSync('tar', ['-czf', tarPath, '-C', stageRoot, folderName], {
      env: { ...process.env, COPYFILE_DISABLE: '1' },
      stdio: 'inherit',
    });

    // 生成跨平台 .zip（方便微信/钉钉发送或桌面查看）
    execFileSync('zip', ['-rq', zipPath, folderName], {
      cwd: stageRoot,
      stdio: 'inherit',
    });

    const tarStat = await fsp.stat(tarPath);
    const zipStat = await fsp.stat(zipPath);
    const tarSha = sha256File(tarPath);
    const zipSha = sha256File(zipPath);

    const sumsContent = [
      `${tarSha}  ${path.basename(tarPath)}`,
      `${zipSha}  ${path.basename(zipPath)}`,
      '',
    ].join('\n');
    await fsp.writeFile(sumsPath, sumsContent, 'utf8');

    console.log('\n✅ Docker Compose 一键部署包构建完成：');
    console.log(`  1. ${tarPath} (${(tarStat.size / 1024 / 1024).toFixed(2)} MB)`);
    console.log(`     SHA-256: ${tarSha}`);
    console.log(`  2. ${zipPath} (${(zipStat.size / 1024 / 1024).toFixed(2)} MB)`);
    console.log(`     SHA-256: ${zipSha}`);
    console.log(`  3. ${sumsPath}`);
  } finally {
    await fsp.rm(stageRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('❌ 打包失败:', err);
  process.exit(1);
});
