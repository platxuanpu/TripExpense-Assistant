#!/usr/bin/env node
/**
 * 打包 apps.qdnpc.edu.cn（黔东南理工职业学院 · 应用软件共创平台）
 * 为 Docker Compose 一键部署包（.tar.gz + .zip + -SHA256SUMS.txt）
 *
 * 版本号解析优先级：
 *   1. CLI 参数：--version <ver> 或 --version=<ver>
 *   2. 环境变量：HUB_RELEASE_VERSION 或 RELEASE_VERSION
 *   3. CLI 参数：--follow-root（读取主仓库根目录 package.json 的 version）
 *   4. 默认回退：qdnpc-apps-hub/package.json 的 version
 *
 * 额外参数：
 *   --out-dir <dir>   自定义输出目录（默认 ../release）
 *   --check           打包完成后严格校验压缩包条目纯净度与权限
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const HUB_ROOT = path.resolve(__dirname, '..');
export const REPO_ROOT = path.resolve(HUB_ROOT, '..');
export const DEFAULT_RELEASE_DIR = path.resolve(REPO_ROOT, 'release');
export const ARCHIVE_FOLDER = 'qdnpc-apps-hub';

export const INCLUDE_ITEMS = [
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
  'seed',
  'server',
  'public',
  'test',
];

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function shouldSkip(p) {
  const base = path.basename(p);
  if (
    base === '.DS_Store' ||
    base === 'Thumbs.db' ||
    base === '.env' ||
    base === 'node_modules' ||
    base === '.git' ||
    base.endsWith('.log') ||
    base.endsWith('.tmp')
  ) {
    return true;
  }
  if (base.startsWith('.env.') && base !== '.env.example') {
    return true;
  }
  return false;
}

export function normalizeVersion(raw) {
  const cleaned = String(raw || '').trim().replace(/^v/i, '');
  if (!cleaned) return '';
  if (!/^[0-9A-Za-z][0-9A-Za-z._-]{0,48}$/.test(cleaned)) {
    throw new Error(`非法版本号格式: "${raw}"`);
  }
  return cleaned;
}

export function resolvePackageVersion({ version, followRoot = false } = {}) {
  if (version) return normalizeVersion(version);
  if (process.env.HUB_RELEASE_VERSION) return normalizeVersion(process.env.HUB_RELEASE_VERSION);
  if (process.env.RELEASE_VERSION) return normalizeVersion(process.env.RELEASE_VERSION);
  if (followRoot) {
    const rootPkgPath = path.join(REPO_ROOT, 'package.json');
    if (fs.existsSync(rootPkgPath)) {
      const rootPkg = JSON.parse(fs.readFileSync(rootPkgPath, 'utf8'));
      if (rootPkg.version) return normalizeVersion(rootPkg.version);
    }
  }
  const hubPkg = JSON.parse(fs.readFileSync(path.join(HUB_ROOT, 'package.json'), 'utf8'));
  return normalizeVersion(hubPkg.version || '1.0.0');
}

function collectFilesForZip(dir, prefix, outMap) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const ent of entries) {
    const abs = path.join(dir, ent.name);
    const rel = `${prefix}/${ent.name}`;
    if (ent.isDirectory()) {
      collectFilesForZip(abs, rel, outMap);
    } else if (ent.isFile()) {
      outMap[rel] = new Uint8Array(fs.readFileSync(abs));
    }
  }
}

function createZipArchive(stageRoot, folderName, zipFileName) {
  try {
    execFileSync('zip', ['-rq', zipFileName, folderName], {
      cwd: stageRoot,
      stdio: 'pipe',
    });
    return;
  } catch (err) {
    // Windows 或极简环境可能未安装系统 zip 命令，回退使用主仓库内置 fflate 生成标准 ZIP
    const req = createRequire(import.meta.url);
    const fflateCandidates = [
      path.join(REPO_ROOT, 'src', 'vendor', 'fflate.js'),
      'fflate',
    ];
    let fflate = null;
    for (const candidate of fflateCandidates) {
      try {
        fflate = req(candidate);
        if (fflate?.zipSync) break;
      } catch {
        // try next
      }
    }
    if (!fflate?.zipSync) {
      throw new Error(`系统缺少 zip 命令且无法加载 fflate 回退: ${err.message}`);
    }
    const files = {};
    collectFilesForZip(path.join(stageRoot, folderName), folderName, files);
    const zipped = fflate.zipSync(files, { level: 6 });
    fs.writeFileSync(path.join(stageRoot, zipFileName), Buffer.from(zipped));
  }
}

export function verifyTarArchive(tarPath) {
  const tarDir = path.dirname(tarPath);
  const tarFile = path.basename(tarPath);
  const entries = execFileSync('tar', ['-tzf', tarFile], {
    cwd: tarDir,
    encoding: 'utf8',
  })
    .split(/\r?\n/)
    .map((s) => s.trim().replace(/^\.\//, ''))
    .filter(Boolean);

  const forbidden = [];
  for (const entry of entries) {
    const norm = entry.replace(/\\/g, '/');
    const rel = norm.startsWith(`${ARCHIVE_FOLDER}/`) ? norm.slice(ARCHIVE_FOLDER.length + 1) : norm;
    if (!rel) continue;
    if (
      rel === '.env' ||
      (rel.startsWith('.env.') && rel !== '.env.example') ||
      rel.startsWith('node_modules/') ||
      rel.startsWith('.git/') ||
      rel.endsWith('/.DS_Store') ||
      rel === '.DS_Store' ||
      rel.endsWith('/Thumbs.db') ||
      rel === 'Thumbs.db' ||
      (rel.startsWith('data/') && rel !== 'data/' && rel !== 'data/.keep') ||
      (rel.startsWith('downloads/') && rel !== 'downloads/' && rel !== 'downloads/.keep') ||
      /\.(dmg|exe|log|tmp)$/i.test(rel)
    ) {
      forbidden.push(entry);
    }
  }
  if (forbidden.length > 0) {
    throw new Error(`部署包中混入了禁止打包的运行态/敏感文件: ${forbidden.join(', ')}`);
  }

  const required = [
    `${ARCHIVE_FOLDER}/DEPLOY.md`,
    `${ARCHIVE_FOLDER}/Dockerfile`,
    `${ARCHIVE_FOLDER}/docker-compose.yml`,
    `${ARCHIVE_FOLDER}/.env.example`,
    `${ARCHIVE_FOLDER}/deploy.sh`,
    `${ARCHIVE_FOLDER}/package.json`,
    `${ARCHIVE_FOLDER}/seed/apps.json`,
    `${ARCHIVE_FOLDER}/seed/site.json`,
    `${ARCHIVE_FOLDER}/server/server.mjs`,
    `${ARCHIVE_FOLDER}/server/sync-engine.mjs`,
    `${ARCHIVE_FOLDER}/public/custom/trip-expense/index.html`,
    `${ARCHIVE_FOLDER}/data/.keep`,
    `${ARCHIVE_FOLDER}/downloads/.keep`,
  ];
  const entrySet = new Set(entries);
  const missing = required.filter((r) => !entrySet.has(r));
  if (missing.length > 0) {
    throw new Error(`部署包缺少关键文件: ${missing.join(', ')}`);
  }

  if (process.platform !== 'win32') {
    const detail = execFileSync('tar', ['-tvzf', tarFile], {
      cwd: tarDir,
      encoding: 'utf8',
    });
    const deployLine = detail
      .split(/\r?\n/)
      .find((line) => line.endsWith(` ${ARCHIVE_FOLDER}/deploy.sh`) || line.endsWith(`/${ARCHIVE_FOLDER}/deploy.sh`));
    if (!deployLine || !/^-[r-][w-]x/.test(deployLine.trim())) {
      throw new Error(`部署包中 deploy.sh 缺少可执行权限: ${deployLine || '未找到条目'}`);
    }
  }

  return { entryCount: entries.length, entries };
}

export async function packAppsHub({
  version = '',
  followRoot = false,
  outDir = DEFAULT_RELEASE_DIR,
  verify = false,
  silent = false,
} = {}) {
  const ver = resolvePackageVersion({ version, followRoot });
  const baseName = `qdnpc-apps-hub-docker-v${ver}`;
  const tarName = `${baseName}.tar.gz`;
  const zipName = `${baseName}.zip`;
  const sumsName = `${baseName}-SHA256SUMS.txt`;
  const tarPath = path.join(outDir, tarName);
  const zipPath = path.join(outDir, zipName);
  const sumsPath = path.join(outDir, sumsName);

  await fsp.mkdir(outDir, { recursive: true });
  const stageRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'qdnpc-hub-pkg-'));
  const stageDir = path.join(stageRoot, ARCHIVE_FOLDER);

  try {
    await fsp.mkdir(stageDir, { recursive: true });
    for (const item of INCLUDE_ITEMS) {
      const src = path.join(HUB_ROOT, item);
      if (!fs.existsSync(src)) continue;
      await fsp.cp(src, path.join(stageDir, item), {
        recursive: true,
        filter: (p) => !shouldSkip(p),
      });
    }
    await fsp.mkdir(path.join(stageDir, 'data'), { recursive: true });
    await fsp.mkdir(path.join(stageDir, 'downloads'), { recursive: true });
    await fsp.writeFile(path.join(stageDir, 'data', '.keep'), '', 'utf8');
    await fsp.writeFile(path.join(stageDir, 'downloads', '.keep'), '', 'utf8');
    await fsp.chmod(path.join(stageDir, 'deploy.sh'), 0o755);

    await fsp.rm(tarPath, { force: true });
    await fsp.rm(zipPath, { force: true });
    await fsp.rm(sumsPath, { force: true });

    // 在 stageRoot 内用相对文件名打包，避免 Windows GNU/MSYS2 tar 将 C:\ 误判为远程主机
    execFileSync('tar', ['-czf', tarName, ARCHIVE_FOLDER], {
      cwd: stageRoot,
      env: { ...process.env, COPYFILE_DISABLE: '1' },
      stdio: silent ? 'pipe' : 'inherit',
    });
    createZipArchive(stageRoot, ARCHIVE_FOLDER, zipName);

    await fsp.copyFile(path.join(stageRoot, tarName), tarPath);
    await fsp.copyFile(path.join(stageRoot, zipName), zipPath);

    let verifyResult = null;
    if (verify) {
      verifyResult = verifyTarArchive(tarPath);
    }

    const tarSha = sha256File(tarPath);
    const zipSha = sha256File(zipPath);
    await fsp.writeFile(
      sumsPath,
      `${tarSha}  ${tarName}\n${zipSha}  ${zipName}\n`,
      'utf8'
    );

    const tarSize = fs.statSync(tarPath).size;
    const zipSize = fs.statSync(zipPath).size;

    if (!silent) {
      console.log('\n✅ apps.qdnpc.edu.cn Docker 一键部署包构建完成：');
      console.log(`  版本 : v${ver}`);
      console.log(`  1. ${tarPath} (${(tarSize / 1024 / 1024).toFixed(2)} MB | sha256=${tarSha.slice(0, 12)}...)`);
      console.log(`  2. ${zipPath} (${(zipSize / 1024 / 1024).toFixed(2)} MB | sha256=${zipSha.slice(0, 12)}...)`);
      console.log(`  3. ${sumsPath}`);
      if (verifyResult) {
        console.log(`  校验 : 通过（共 ${verifyResult.entryCount} 个受控条目，零运行态/敏感文件泄露）`);
      }
    }

    return {
      version: ver,
      baseName,
      tarPath,
      zipPath,
      sumsPath,
      tarSha,
      zipSha,
      tarSize,
      zipSize,
      verifyResult,
    };
  } finally {
    await fsp.rm(stageRoot, { recursive: true, force: true });
  }
}

function parseCliArgs(argv) {
  const opts = { version: '', followRoot: false, outDir: DEFAULT_RELEASE_DIR, verify: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--check' || a === '--verify') {
      opts.verify = true;
    } else if (a === '--follow-root') {
      opts.followRoot = true;
    } else if (a === '--version' && argv[i + 1]) {
      opts.version = argv[++i];
    } else if (a.startsWith('--version=')) {
      opts.version = a.slice('--version='.length);
    } else if (a === '--out-dir' && argv[i + 1]) {
      opts.outDir = path.resolve(argv[++i]);
    } else if (a.startsWith('--out-dir=')) {
      opts.outDir = path.resolve(a.slice('--out-dir='.length));
    }
  }
  return opts;
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const opts = parseCliArgs(process.argv.slice(2));
  packAppsHub(opts).catch((err) => {
    console.error('❌ 打包失败:', err);
    process.exit(1);
  });
}
