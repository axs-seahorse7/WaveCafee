import os from 'node:os';
import net from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { rankLocalIPv4 } from '../../server-state';

const execFileAsync = promisify(execFile);
export const LOCAL_ORDERING_HOSTNAME = 'order.wavecafee.local';

export interface LocalOrderingInterface {
  name: string;
  address: string;
  netmask: string;
  cidr: string | null;
  score: number;
  isDefaultRoute: boolean;
}

export interface LocalOrderingNetwork {
  hostname: string;
  interfaces: LocalOrderingInterface[];
  primaryIp: string | null;
  gatewayIp: string | null;
  subnet: string | null;
  detectedAt: string;
  warnings: string[];
}

function ipv4ToNumber(value: string): number | null {
  if (net.isIP(value) !== 4) return null;
  return value.split('.').reduce((result, part) => ((result * 256) + Number(part)) >>> 0, 0);
}

function ipv4FromNumber(value: number): string {
  return [24, 16, 8, 0].map((shift) => (value >>> shift) & 255).join('.');
}

export function isPrivateOrderingIPv4(address: string): boolean {
  const value = ipv4ToNumber(address);
  if (value === null) return false;
  const first = value >>> 24;
  const second = (value >>> 16) & 255;
  return first === 10 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168);
}

export function getIPv4Subnet(address: string, netmask: string): string | null {
  const ip = ipv4ToNumber(address);
  const mask = ipv4ToNumber(netmask);
  if (ip === null || mask === null) return null;
  return `${ipv4FromNumber((ip & mask) >>> 0)}/${mask.toString(2).replace(/0/g, '').length}`;
}

export function parseDefaultGateway(output: string, platform: NodeJS.Platform): string | null {
  let match: RegExpMatchArray | null = null;
  if (platform === 'win32') {
    match = output.match(/^\s*0\.0\.0\.0\s+0\.0\.0\.0\s+(\d{1,3}(?:\.\d{1,3}){3})(?:\s|$)/m);
  } else if (platform === 'darwin') {
    match = output.match(/^\s*gateway:\s*(\d{1,3}(?:\.\d{1,3}){3})\s*$/m);
  } else {
    match = output.match(/^default\s+via\s+(\d{1,3}(?:\.\d{1,3}){3})(?:\s|$)/m);
  }
  const gateway = match?.[1] ?? null;
  return gateway && isPrivateOrderingIPv4(gateway) ? gateway : null;
}

async function readDefaultGateway(platform: NodeJS.Platform): Promise<string | null> {
  const command =
    platform === 'win32'
      ? { file: 'route.exe', args: ['PRINT', '-4'] }
      : platform === 'darwin'
        ? { file: '/sbin/route', args: ['-n', 'get', 'default'] }
        : { file: 'ip', args: ['-4', 'route', 'show', 'default'] };
  try {
    const { stdout } = await execFileAsync(command.file, command.args, {
      timeout: 2500,
      maxBuffer: 128 * 1024,
      windowsHide: true,
    });
    return parseDefaultGateway(stdout, platform);
  } catch {
    return null;
  }
}

/** Discovers private IPv4 interfaces and the default router without changing network settings. */
export async function discoverLocalOrderingNetwork(
  options: {
    platform?: NodeJS.Platform;
    interfaces?: NodeJS.Dict<os.NetworkInterfaceInfo[]>;
    getGateway?: (platform: NodeJS.Platform) => Promise<string | null>;
    now?: () => Date;
  } = {},
): Promise<LocalOrderingNetwork> {
  const platform = options.platform ?? process.platform;
  const interfaces = options.interfaces ?? os.networkInterfaces();
  const gatewayIp = await (options.getGateway ?? readDefaultGateway)(platform);
  const discovered: LocalOrderingInterface[] = [];

  for (const [name, entries] of Object.entries(interfaces)) {
    for (const entry of entries ?? []) {
      const family = entry.family === 'IPv4' || (entry.family as unknown as number) === 4;
      if (!family || entry.internal || !isPrivateOrderingIPv4(entry.address)) continue;
      const score = rankLocalIPv4(name, entry.address);
      discovered.push({
        name,
        address: entry.address,
        netmask: entry.netmask,
        cidr: getIPv4Subnet(entry.address, entry.netmask),
        score,
        isDefaultRoute: false,
      });
    }
  }

  discovered.sort((a, b) => b.score - a.score);
  const routeMatch = gatewayIp
    ? discovered.find((entry) => {
        const ip = ipv4ToNumber(entry.address);
        const mask = ipv4ToNumber(entry.netmask);
        const gateway = ipv4ToNumber(gatewayIp);
        return ip !== null && mask !== null && gateway !== null &&
          ((ip & mask) >>> 0) === ((gateway & mask) >>> 0);
      })
    : undefined;
  if (routeMatch) routeMatch.isDefaultRoute = true;
  if (routeMatch) {
    discovered.sort((a, b) => Number(b.isDefaultRoute) - Number(a.isDefaultRoute) || b.score - a.score);
  }

  const primary = routeMatch ?? discovered[0] ?? null;
  const warnings: string[] = [];
  if (!gatewayIp) warnings.push('default_gateway_unavailable');
  if (!primary) warnings.push('private_ipv4_unavailable');
  if (discovered.length > 1) warnings.push('multiple_private_interfaces');

  return {
    hostname: LOCAL_ORDERING_HOSTNAME,
    interfaces: discovered,
    primaryIp: primary?.address ?? null,
    gatewayIp,
    subnet: primary?.cidr ?? null,
    detectedAt: (options.now ?? (() => new Date()))().toISOString(),
    warnings,
  };
}
