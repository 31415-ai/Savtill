import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { gunzipSync } from 'node:zlib';
import { unzipSync } from 'fflate';
import { extract } from 'tar-stream';
import unbzip2 from 'unbzip2-stream';
import { readKey, readSignature, createMessage, verify } from 'openpgp';
import publisher from '../src/engine/media/publisher.json' with { type: 'json' };
import type { Asset, Package } from '../src/engine/media/catalog.ts';

const versions = {
  'yt-dlp': '2026.12.06',
  deno: '2.9.9',
  ffmpeg: 'b6.1.1',
  sherpa: '2.0.4',
  model: 'base-int8-20241002',
};
const platforms = {
  'linux-x64': ['x86_64-unknown-linux-gnu', 'linux-x64-shared', 'yt-dlp_linux'],
  'darwin-x64': ['x86_64-apple-darwin', 'osx-x64-shared', 'yt-dlp_macos'],
  'darwin-arm64': ['aarch64-apple-darwin', 'osx-arm64-shared', 'yt-dlp_macos'],
  'win32-x64': [
    'x86_64-pc-windows-msvc',
    'win-x64-shared-MT-Release',
    'yt-dlp.exe',
  ],
};
const dir = new URL('../src/engine/media/manifests/', import.meta.url);
const select = process.argv.slice(2);
for (const name of select)
  if (!Object.hasOwn(versions, name)) throw Error('Unknown tool ' + name);
const wanted = (name: string) => !select.length || select.includes(name);
const hash = (bytes: Buffer) => ({
  bytes: bytes.length,
  sha256: createHash('sha256').update(bytes).digest('hex'),
});
async function get(url: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(300000) });
  if (!res.ok) throw Error(url + ' ' + res.status);
  return Buffer.from(await res.arrayBuffer());
}
type Remote = { name: string; size: number; digest: string | null };
const releases = new Map<string, Promise<Remote[]>>();
async function asset(
  repo: string,
  tag: string,
  name: string,
  type: Asset['type'],
  members: string[],
  folder = '',
  pinned?: string,
): Promise<Asset> {
  const release = repo + '/releases/tags/' + tag;
  if (!releases.has(release))
    releases.set(
      release,
      get('https://api.github.com/repos/' + release).then(
        (bytes) => JSON.parse(bytes.toString()).assets,
      ),
    );
  const meta = (await releases.get(release)!).find((a) => a.name === name);
  const url =
    'https://github.com/' + repo + '/releases/download/' + tag + '/' + name;
  console.log('Checking', name);
  const data = await get(url);
  const info = hash(data);
  if (
    !meta ||
    info.bytes !== meta.size ||
    (meta.digest !== null && meta.digest !== 'sha256:' + info.sha256) ||
    (!meta.digest && !pinned) ||
    (pinned && pinned !== info.sha256)
  )
    throw Error('Unverified ' + name);
  const files: Asset['files'] = [];
  function add(path: string, value: Buffer) {
    const executable = !/\.(?:so|dylib|dll|onnx|txt)$/.test(path);
    files.push({
      name: path,
      ...(folder || type === 'zip' ? { member: folder + path } : {}),
      ...hash(value),
      ...(executable ? { executable: true } : {}),
    });
  }
  if (type === 'tar.bz2') {
    const tar = extract();
    tar.on('entry', (header, stream, next) => {
      const path = members.find((m) => folder + m === header.name);
      if (!path) {
        stream.on('end', next);
        stream.resume();
        return;
      }
      if (header.type !== 'file' || files.some((f) => f.name === path))
        return tar.destroy(Error('Invalid archive member'));
      const chunks: Buffer[] = [];
      stream.on('data', (chunk) => {
        if (!Buffer.isBuffer(chunk)) throw Error('Invalid archive chunk');
        chunks.push(chunk);
      });
      stream.on('end', () => {
        add(path, Buffer.concat(chunks));
        next();
      });
    });
    await pipeline(Readable.from([data]), unbzip2(), tar);
    files.sort((a, b) => members.indexOf(a.name) - members.indexOf(b.name));
  } else if (type === 'zip') {
    const entries = unzipSync(data);
    for (const path of members) add(path, Buffer.from(entries[path]));
  } else add(members[0], type === 'gz' ? gunzipSync(data) : data);
  if (files.length !== members.length) throw Error('Missing files in ' + name);
  return { url, type, ...info, files };
}
async function checksums() {
  const url =
    'https://github.com/yt-dlp/yt-dlp/releases/download/' +
    versions['yt-dlp'] +
    '/SHA2-256SUMS';
  const sums = await get(url);
  const result = await verify({
    message: await createMessage({ binary: sums }),
    signature: await readSignature({
      binarySignature: await get(url + '.sig'),
    }),
    verificationKeys: await readKey({ armoredKey: publisher.key }),
  });
  if (result.signatures.length !== 1 || !(await result.signatures[0].verified))
    throw Error('Invalid signature');
  return (name: string) => {
    const rows = sums
      .toString()
      .split(/\r?\n/)
      .filter((line) => line.endsWith('  ' + name));
    if (rows.length !== 1) throw Error('Missing checksum for ' + name);
    return rows[0].split(' ')[0];
  };
}
const signed = wanted('yt-dlp') ? await checksums() : undefined;
const outputs = new Map<string, unknown>();
for (const [platform, [deno, sherpa, yt]] of Object.entries(platforms)) {
  const file = platform + '.json';
  const pkg: Record<string, Package> = select.length
    ? JSON.parse(await readFile(new URL(file, dir), 'utf8'))
    : {};
  const win = platform === 'win32-x64';
  const ext = win ? '.exe' : '';
  if (signed)
    pkg['yt-dlp'] = {
      toolId: 'yt-dlp',
      name: 'yt-dlp',
      version: versions['yt-dlp'],
      assets: [
        await asset(
          'yt-dlp/yt-dlp',
          versions['yt-dlp'],
          yt,
          'plain',
          ['yt-dlp' + ext],
          '',
          signed(yt),
        ),
      ],
    };
  if (wanted('deno'))
    pkg['js-runtime'] = {
      toolId: 'js-runtime',
      name: 'Deno',
      version: versions.deno,
      assets: [
        await asset(
          'denoland/deno',
          'v' + versions.deno,
          'deno-' + deno + '.zip',
          'zip',
          ['deno' + ext],
        ),
      ],
    };
  if (wanted('ffmpeg'))
    pkg.ffmpeg = {
      toolId: 'ffmpeg',
      name: 'FFmpeg + ffprobe',
      version: versions.ffmpeg,
      assets: await Promise.all(
        ['ffmpeg', 'ffprobe'].map((name) =>
          asset(
            'eugeneware/ffmpeg-static',
            versions.ffmpeg,
            name + '-' + platform + '.gz',
            'gz',
            [name + ext],
          ),
        ),
      ),
    };
  if (wanted('sherpa')) {
    const folder = 'sherpa-onnx-v' + versions.sherpa + '-' + sherpa + '-no-tts';
    const libs = win
      ? ['bin/onnxruntime.dll', 'bin/onnxruntime_providers_shared.dll']
      : [
          'lib/libonnxruntime.' +
            (platform.startsWith('linux') ? 'so' : 'dylib'),
        ];
    pkg['stt-runtime'] = {
      toolId: 'stt-runtime',
      name: 'sherpa-onnx',
      version: versions.sherpa,
      assets: [
        await asset(
          'k2-fsa/sherpa-onnx',
          'v' + versions.sherpa,
          folder + '.tar.bz2',
          'tar.bz2',
          ['bin/sherpa-onnx-offline' + ext, ...libs],
          folder + '/',
        ),
      ],
    };
  }
  outputs.set(file, pkg);
}
if (wanted('model')) {
  const folder = 'sherpa-onnx-whisper-base';
  outputs.set('models.json', {
    toolId: 'stt-model',
    name: 'Whisper Base (multilingual)',
    version: versions.model,
    assets: [
      await asset(
        'k2-fsa/sherpa-onnx',
        'asr-models',
        folder + '.tar.bz2',
        'tar.bz2',
        ['base-decoder.int8.onnx', 'base-encoder.int8.onnx', 'base-tokens.txt'],
        folder + '/',
        '911b2083efd7c0dca2ac3b358b75222660dc09fb716d64fbfc417ba6c99ff3de',
      ),
    ],
  });
}

const previousURL = new URL('previous.json', dir);
const previous: Record<string, Record<string, Package>> = existsSync(
  previousURL,
)
  ? JSON.parse(await readFile(previousURL, 'utf8'))
  : {};
for (const [file, obj] of outputs) {
  const path = new URL(file, dir);
  if (!existsSync(path)) continue;
  const old = JSON.parse(await readFile(path, 'utf8'));
  const before: Package[] = file === 'models.json' ? [old] : Object.values(old);
  for (const pkg of before) {
    const next =
      file === 'models.json'
        ? (obj as Package)
        : (obj as Record<string, Package>)[pkg.toolId];
    if (next.version !== pkg.version) {
      (previous[file] ??= {})[pkg.toolId] = pkg;
    } else if (
      next.assets.map((a) => a.sha256).join() !==
      pkg.assets.map((a) => a.sha256).join()
    ) {
      throw Error(
        'Changed archive for pinned release ' + pkg.name + ' ' + pkg.version,
      );
    }
  }
}
outputs.set('previous.json', previous);
for (const [file, obj] of outputs)
  await writeFile(new URL(file, dir), JSON.stringify(obj, null, 2) + '\n');
