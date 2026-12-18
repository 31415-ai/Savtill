import previous from './manifests/previous.json';
import linux from './manifests/linux-x64.json';
import intel from './manifests/darwin-x64.json';
import silicon from './manifests/darwin-arm64.json';
import windows from './manifests/win32-x64.json';
import model from './manifests/models.json';
import type { Platform } from '../media';
export type { Platform } from '../media';
import type { ToolId, PlanRequest, ToolsView } from '../media';

export type InstalledFile = {
  name: string;
  member?: string;
  sha256: string;
  bytes: number;
  executable?: boolean;
};
export type Asset = {
  url: string;
  sha256: string;
  bytes: number;
  type: 'plain' | 'gz' | 'zip' | 'tar.bz2';
  files: InstalledFile[];
};
export type Package = {
  toolId: ToolId;
  name: string;
  version: string;
  assets: Asset[];
};
export type Catalogue = Record<ToolId, Package>;

export const hosts = new Set([
  'github.com',
  'release-assets.githubusercontent.com',
  'objects.githubusercontent.com',
  'github-releases.githubusercontent.com',
]);
export const ids: ToolId[] = [
  'yt-dlp',
  'js-runtime',
  'ffmpeg',
  'stt-runtime',
  'stt-model',
];
export const requirements = {
  youtube: ['yt-dlp', 'js-runtime', 'ffmpeg'],
  decode: ['ffmpeg'],
  transcribe: ['ffmpeg', 'stt-runtime', 'stt-model'],
} satisfies Record<keyof ToolsView['capabilities'], ToolId[]>;
export function targetIds(target: PlanRequest['target']): ToolId[] {
  return target === 'media'
    ? ids
    : target === 'stt'
      ? requirements.transcribe
      : requirements.youtube;
}

const manifests = {
  'linux-x64': linux,
  'darwin-x64': intel,
  'darwin-arm64': silicon,
  'win32-x64': windows,
} satisfies Record<Platform, unknown>;

export function detectPlatform(
  os: string = process.platform,
  arch: string = process.arch,
): ToolsView['platform'] {
  const name = os + '-' + arch;
  return Object.hasOwn(manifests, name) ? (name as Platform) : 'unsupported';
}

export function catalogue(platform: Platform): Catalogue {
  const manifest = manifests[platform];
  if (!manifest) throw new Error('UNSUPPORTED_PLATFORM');

  return structuredClone({ ...manifest, 'stt-model': model }) as Catalogue;
}

export function extractorName(platform: Platform) {
  return manifests[platform]['yt-dlp'].assets[0].url.split('/').at(-1)!;
}
export function youtubeRelease(
  platform: Platform,
  version: string,
  bytes: number,
  sha256: string,
): Package {
  return {
    toolId: 'yt-dlp',
    name: 'yt-dlp',
    version,
    assets: [
      {
        url:
          'https://github.com/yt-dlp/yt-dlp/releases/download/' +
          version +
          '/' +
          extractorName(platform),
        type: 'plain',
        bytes,
        sha256,
        files: [
          {
            name: platform === 'win32-x64' ? 'yt-dlp.exe' : 'yt-dlp',
            bytes,
            sha256,
            executable: true,
          },
        ],
      },
    ],
  };
}

export function previousRelease(
  platform: Platform,
  id: ToolId,
): Package | undefined {
  const file = id === 'stt-model' ? 'models.json' : platform + '.json';
  const history = previous as Record<string, Partial<Catalogue>>;
  return history[file]?.[id];
}
