'use strict';
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const parseMount = (out) => out.split('\n').map((l) => /^(.+?) on (\/.*) \(([^)]+)\)$/.exec(l)).filter(Boolean)
  .map(([, device, mount, flags]) => { const f = flags.split(',').map((s) => s.trim()); return { device, mount, fs: f[0], flags: f }; });

const NETWORK = new Set(['smbfs', 'nfs', 'afpfs', 'webdav', 'cifs']);
const FORMATS = { apfs: 'APFS', hfs: 'Mac OS étendu', exfat: 'ExFAT', msdos: 'FAT32', ntfs: 'NTFS', smbfs: 'Partage SMB', nfs: 'Partage NFS', afpfs: 'Partage AFP', webdav: 'WebDAV' };

const readMounts = () => new Promise((ok) => {
  const mac = process.platform === 'darwin';
  if (!mac) return ok([{ mount: '/', fs: 'ext4', flags: [] }]);
  execFile('/sbin/mount', { timeout: 5000 }, (e, out) => ok(parseMount(out || '')));
});

const winDrives = () => new Promise((ok) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
  '[Console]::OutputEncoding=[Text.Encoding]::UTF8; ConvertTo-Json -Compress @(Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID,VolumeName,FileSystem,DriveType,Size,FreeSpace)'],
{ timeout: 15000, windowsHide: true }, (_e, out) => { try { ok(parseDrives(out)); } catch { ok(fallbackDrives()); } }));
function parseDrives(json, boot = process.env.SystemDrive || 'C:') {
  return [JSON.parse(json)].flat().filter((d) => d.Size > 0).map((d) => ({ path: d.DeviceID + '\\', name: `${d.VolumeName || (d.DriveType === 4 ? 'Lecteur réseau' : d.DriveType === 2 ? 'Disque amovible' : 'Disque local')} (${d.DeviceID})`,
    total: d.Size, free: d.FreeSpace, used: d.Size - d.FreeSpace, boot: d.DeviceID.toUpperCase() === boot.toUpperCase(), network: d.DriveType === 4, readOnly: d.DriveType === 5, format: d.FileSystem || '' }));
}
/** Si PowerShell est bloqué : les lecteurs sans leur nom. */
function fallbackDrives() {
  return [...'CDEFGHIJKLMNOPQRSTUVWXYZ'].flatMap((l) => { try { const s = fs.statfsSync(l + ':\\'); return [{ DeviceID: l + ':', Size: s.blocks * s.bsize, FreeSpace: s.bavail * s.bsize, DriveType: 3 }]; } catch { return []; } }).flatMap((d) => parseDrives(JSON.stringify(d)));
}

function bootName() {
  try {
    for (const n of fs.readdirSync('/Volumes')) { try { if (fs.readlinkSync('/Volumes/' + n) === '/') return n; } catch { /* pas un lien */ } }
  } catch { /* pas de /Volumes */ }
  return 'Disque de démarrage';
}

async function listVolumes() {
  if (process.platform === 'win32') { const volumes = await winDrives(); return { volumes, mounts: volumes.map((v) => v.path) }; }
  const all = await readMounts();
  const shown = all.filter((m) => m.mount === '/' || (path.dirname(m.mount) === '/Volumes' && !m.flags.includes('nobrowse')));
  const vols = await Promise.all(shown.map(async (m) => {
    try {
      const s = await Promise.race([fs.promises.statfs(m.mount), new Promise((_, no) => setTimeout(() => no(new Error('délai')), 4000))]);
      const boot = m.mount === '/';
      const total = s.blocks * s.bsize;
      const free = s.bavail * s.bsize;
      return { path: m.mount, name: boot ? bootName() : path.basename(m.mount), total, free, used: total - free, boot,
        network: NETWORK.has(m.fs), readOnly: !boot && m.flags.includes('read-only'), format: FORMATS[m.fs] || m.fs.toUpperCase() };
    } catch { return null; }
  }));
  return { volumes: vols.filter((v) => v && v.total > 0), mounts: all.map((m) => m.mount) };
}

module.exports = { listVolumes, parseMount, parseDrives };
