#!/usr/bin/env node
/**
 * 校内发布页 Docker Compose 一键部署包打包脚本（纯 Node 零外部依赖）
 * - 生成 release/tripexpense-campus-portal-docker-v${VERSION}.tar.gz
 * - 解压即符合 /opt/tripexpense-campus-portal 目录结构，deploy.sh 具备 0755 可执行权限
 * - 严格排除 .env、data/、public/downloads/、public/releases.json、node_modules/、.git/、.DS_Store
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PORTAL_ROOT, REPO_ROOT, syncCampusPortal } from './sync-campus-portal.mjs';

const __filename = fileURLToPath(import.meta.url);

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

export function shouldExcludeFromPortalTarball(portalRoot, srcPath) {
  const rel = path.relative(portalRoot, srcPath).replace(/\\/g, '/');
  const base = path.basename(srcPath);
  if (
    base === '.DS_Store' ||
    base === 'Thumbs.db' ||
    base === '.git' ||
    base.endsWith('.log') ||
    base.endsWith('.tmp')
  ) {
    return true;
  }
  if (rel === 'node_modules' || rel.startsWith('node_modules/')) return true;
  if (rel === '.git' || rel.startsWith('.git/')) return true;
  if (rel === 'data' || rel.startsWith('data/')) return true;
  if (rel === 'public/downloads' || rel.startsWith('public/downloads/')) return true;
  if (rel === 'public/releases.json') return true;
  if (rel === '.env' || (rel.startsWith('.env.') && rel !== '.env.example')) return true;
  return false;
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

export async function packCampusPortal({
  repoRoot = REPO_ROOT,
  portalRoot = PORTAL_ROOT,
  outDir = path.join(REPO_ROOT, 'release'),
  checkOnlySync = false,
  logger = console,
} = {}) {
  const syncRes = syncCampusPortal({ repoRoot, portalRoot, checkOnly: checkOnlySync, logger });
  if (!syncRes.ok) {
    throw new Error(`校内发布页校验未通过：\n- ${syncRes.errors.join('\n- ')}`);
  }

  const version = syncRes.appVersion;
  const folderName = 'tripexpense-campus-portal';
  const archiveName = `tripexpense-campus-portal-docker-v${version}.tar.gz`;
  const tarPath = path.join(outDir, archiveName);

  await fsp.mkdir(outDir, { recursive: true });
  const stageRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'tripexpense-portal-pack-'));
  const stageDir = path.join(stageRoot, folderName);

  try {
    await fsp.mkdir(stageDir, { recursive: true });

    for (const item of INCLUDE_ITEMS) {
      const src = path.join(portalRoot, item);
      if (!fs.existsSync(src)) continue;
      const dst = path.join(stageDir, item);
      await fsp.cp(src, dst, {
        recursive: true,
        filter: (p) => !shouldExcludeFromPortalTarball(portalRoot, p),
      });
    }

    // 预建空持久化目录（占位，严禁含宿主机真实反馈或安装包）
    await fsp.mkdir(path.join(stageDir, 'data'), { recursive: true });
    await fsp.mkdir(path.join(stageDir, 'public', 'downloads'), { recursive: true });
    await fsp.writeFile(path.join(stageDir, 'data', '.keep'), '', 'utf8');
    await fsp.writeFile(path.join(stageDir, 'public', 'downloads', '.keep'), '', 'utf8');

    const deploySh = path.join(stageDir, 'deploy.sh');
    if (fs.existsSync(deploySh)) {
      await fsp.chmod(deploySh, 0o755);
    }

    await fsp.rm(tarPath, { force: true });
    // 在 stageRoot 内使用相对文件名执行 tar，避免 Windows 下 GNU/MSYS2 tar 将 C:\ 盘符误判为远程主机
    const stagedTarPath = path.join(stageRoot, archiveName);
    execFileSync('tar', ['-czf', archiveName, folderName], {
      cwd: stageRoot,
      env: { ...process.env, COPYFILE_DISABLE: '1' },
      stdio: 'pipe',
    });
    await fsp.copyFile(stagedTarPath, tarPath);

    const entries = execFileSync('tar', ['-tzf', archiveName], {
      cwd: outDir,
      encoding: 'utf8',
    })
      .split(/\r?\n/)
      .map((s) => s.trim().replace(/\\/g, '/').replace(/^\.\//, ''))
      .filter(Boolean);

    // 强校验 tarball 内绝不含任何敏感/排除文件
    const leaked = entries.filter((e) => {
      const norm = e.replace(/^\.\//, '');
      return (
        /(^|\/)\.env(\.|$)/.test(norm) && !norm.endsWith('.env.example') ||
        /(^|\/)node_modules(\/|$)/.test(norm) ||
        /(^|\/)\.git(\/|$)/.test(norm) ||
        /(^|\/)\.DS_Store$/.test(norm) ||
        /\/data\/(?!\.keep$|$).+/.test(norm) ||
        /\/public\/downloads\/(?!\.keep$|$).+/.test(norm) ||
        norm.endsWith('/public/releases.json')
      );
    });
    if (leaked.length > 0) {
      await fsp.rm(tarPath, { force: true });
      throw new Error(`打包安全拦截：压缩包内检测到禁止包含的路径: ${leaked.join(', ')}`);
    }

    const stat = await fsp.stat(tarPath);
    const sha256 = sha256File(tarPath);

    logger.info(
      `[pack-campus-portal] ✅ 已生成 ${archiveName} (${(stat.size / 1024 / 1024).toFixed(2)} MB, ${entries.length} 个条目)`
    );
    logger.info(`[pack-campus-portal]    SHA-256: ${sha256}`);

    return {
      ok: true,
      version,
      archiveName,
      tarPath,
      size: stat.size,
      sha256,
      entries,
      mediaVersion: syncRes.mediaVersion,
      warnings: syncRes.warnings,
    };
  } finally {
    await fsp.rm(stageRoot, { recursive: true, force: true });
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const args = new Set(process.argv.slice(2));
  const checkOnlySync = args.has('--check');
  packCampusPortal({ checkOnlySync }).catch((err) => {
    console.error('[pack-campus-portal] ❌ 打包失败:', err.message);
    process.exit(1);
  });
}
