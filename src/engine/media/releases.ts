import { existsSync, readFileSync, statSync } from 'node:fs';
import { createMessage, readKey, readSignature, verify } from 'openpgp';
import { z } from 'zod';
import { safePath, writeAtomic } from '../artifacts/files';
import { streamURL } from '../providers/network';
import {
  extractorName,
  hosts,
  youtubeRelease,
  type Package,
  type Platform,
} from './catalog';
import { InstallationError } from './download';
import publisher from './publisher.json';

const releaseAPI = 'https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest';
const metadataHosts = new Set([...hosts, 'api.github.com']);
const version = z
  .string()
  .regex(
    /^20\d\d\.(?:0[1-9]|1[0-2])\.(?:0[1-9]|[12]\d|3[01])(?:\.[1-9]\d{0,3})?$/,
  );
const size = z
  .int()
  .positive()
  .max(180 * 1024 * 1024);
const metadata = z.object({
  tag_name: version,
  draft: z.literal(false),
  prerelease: z.literal(false),
  assets: z.array(
    z.object({
      name: z.string(),
      size: z.number(),
      digest: z.string().nullable(),
    }),
  ),
});
const signed = z.object({
  tag: version,
  bytes: size,
  certificate: z.string().max(8192).optional(),
  sums: z.string().max(65536),
  signature: z.base64().max(8192),
});
export type SignedRelease = z.infer<typeof signed>;
const compare = (a: string, b: string) =>
  a.localeCompare(b, 'en', { numeric: true });

async function fetchMetadata(url: string, signal: AbortSignal, limit = 65536) {
  const { response } = await streamURL(url, signal, {
    allowedHosts: metadataHosts,
  });
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of response) {
    length += chunk.length;
    if (length > limit) throw new InstallationError('INTEGRITY');
    chunks.push(chunk);
  }
  if (!length || !response.complete) throw new InstallationError('NETWORK');
  return Buffer.concat(chunks);
}
export async function authenticate(platform: Platform, release: SignedRelease) {
  try {
    const { certificate, tag, bytes, sums, signature } = signed.parse(release);
    if (certificate !== undefined && certificate !== publisher.key)
      throw new InstallationError('INTEGRITY');
    const result = await verify({
      message: await createMessage({ binary: Buffer.from(sums) }),
      signature: await readSignature({
        binarySignature: Buffer.from(signature, 'base64'),
      }),
      verificationKeys: await readKey({ armoredKey: publisher.key }),
    });
    if (
      result.signatures.length !== 1 ||
      !(await result.signatures[0].verified)
    )
      throw new InstallationError('INTEGRITY');
    const rows = sums
      .split(/\r?\n/)
      .map((line) => line.match(/^([a-f0-9]{64})  ([\w.-]+)$/))
      .filter((match) => match?.[2] === extractorName(platform));
    if (rows.length !== 1 || !rows[0]) throw new InstallationError('INTEGRITY');
    return youtubeRelease(platform, tag, bytes, rows[0][1]);
  } catch {
    throw new InstallationError('INTEGRITY');
  }
}
export async function latestRelease(platform: Platform, signal: AbortSignal) {
  const data = await fetchMetadata(releaseAPI, signal, 512 * 1024);
  let release: z.infer<typeof metadata>;
  try {
    release = metadata.parse(JSON.parse(data.toString('utf8')));
  } catch {
    throw new InstallationError('INTEGRITY');
  }
  const asset = release.assets.find(
    (row) => row.name === extractorName(platform),
  );
  if (!asset || !size.safeParse(asset.size).success)
    throw new InstallationError('INTEGRITY');
  const prefix =
    'https://github.com/yt-dlp/yt-dlp/releases/download/' +
    release.tag_name +
    '/SHA2-256SUMS';
  const [sums, signature] = await Promise.all([
    fetchMetadata(prefix, signal),
    fetchMetadata(prefix + '.sig', signal, 6144),
  ]);
  const record = {
    tag: release.tag_name,
    bytes: asset.size,
    sums: sums.toString(),
    signature: signature.toString('base64'),
  };
  const pkg = await authenticate(platform, record);
  if (asset.digest !== 'sha256:' + pkg.assets[0].sha256)
    throw new InstallationError('INTEGRITY');
  return { record, pkg };
}

export class ExtractorReleases {
  private readonly available = new Map<
    string,
    { pkg: Package; record?: SignedRelease }
  >();
  private readonly platform: Platform;
  private readonly root: string;
  private readonly baseline: Package;
  private readonly controller = new AbortController();
  private checking?: Promise<void>;
  private checkedAt = 0;
  constructor(platform: Platform, root: string, baseline: Package) {
    this.platform = platform;
    this.root = root;
    this.baseline = baseline;
    this.available.set(baseline.version, { pkg: baseline });
  }
  get all() {
    return Array.from(this.available.values())
      .map((row) => row.pkg)
      .sort((a, b) => compare(b.version, a.version));
  }
  async restore() {
    try {
      const path = safePath(this.root, 'releases.json');
      if (!existsSync(path) || statSync(path).size > 512 * 1024) return;
      const items = z
        .array(z.unknown())
        .max(4)
        .parse(JSON.parse(readFileSync(path, 'utf8')));
      for (const item of items) {
        try {
          const record = signed.parse(item);
          if (record.tag === this.baseline.version) continue;
          const pkg = await authenticate(this.platform, record);
          this.available.set(pkg.version, { pkg, record });
        } catch {}
      }
    } catch {}
  }
  async refresh(keep: Array<string | null | undefined>, manual = true) {
    if (!manual && Date.now() - this.checkedAt < 86400000) return;
    if (this.checking) return this.checking;
    const signal = AbortSignal.any([
      this.controller.signal,
      AbortSignal.timeout(25_000),
    ]);
    this.checking = latestRelease(this.platform, signal)
      .then(({ record, pkg }) => {
        signal.throwIfAborted();
        const newest = this.all[0];
        if (compare(pkg.version, newest.version) < 0)
          throw new InstallationError('INTEGRITY');
        if (pkg.version === newest.version) {
          if (
            newest.assets[0].sha256 !== pkg.assets[0].sha256 ||
            newest.assets[0].bytes !== pkg.assets[0].bytes
          )
            throw new InstallationError('INTEGRITY');
          return;
        }
        const previous = [...new Set([...keep, newest.version])]
          .flatMap((version) =>
            version ? (this.available.get(version)?.record ?? []) : [],
          )
          .slice(0, 3);
        writeAtomic(
          this.root,
          'releases.json',
          JSON.stringify([record, ...previous]),
        );
        this.available.set(pkg.version, { pkg, record });
      })
      .then(() => {
        this.checkedAt = Date.now();
      })
      .finally(() => {
        this.checking = undefined;
      });
    return this.checking;
  }
  close() {
    this.controller.abort();
  }
}
