import { join } from 'node:path';

export function mediaEnvironment(home: string) {
  if (process.platform === 'win32') {
    const root = process.env.SystemRoot || process.env.WINDIR;
    if (!root) throw new Error('Missing Windows system root');
    return {
      SystemRoot: root,
      WINDIR: root,
      PATH: [join(root, 'System32'), root].join(';'),
      TEMP: home,
      TMP: home,
      USERPROFILE: home,
      APPDATA: home,
      LOCALAPPDATA: home,
      HOME: home,
      PYTHONUTF8: '1',
    };
  }
  return { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: home, LANG: 'C.UTF-8' };
}
