import assert from 'node:assert/strict';
import os from 'node:os';
import {
  discoverLocalOrderingNetwork,
  getIPv4Subnet,
  isPrivateOrderingIPv4,
  LOCAL_ORDERING_HOSTNAME,
  parseDefaultGateway,
} from '../main/services/local-ordering/network-discovery';

assert.equal(isPrivateOrderingIPv4('192.168.1.20'), true);
assert.equal(isPrivateOrderingIPv4('10.0.0.5'), true);
assert.equal(isPrivateOrderingIPv4('172.31.4.8'), true);
assert.equal(isPrivateOrderingIPv4('172.32.4.8'), false);
assert.equal(isPrivateOrderingIPv4('8.8.8.8'), false);
assert.equal(getIPv4Subnet('192.168.1.20', '255.255.255.0'), '192.168.1.0/24');

assert.equal(
  parseDefaultGateway('  0.0.0.0  0.0.0.0  192.168.1.1  192.168.1.20  25', 'win32'),
  '192.168.1.1',
);
assert.equal(parseDefaultGateway(' gateway: 192.168.0.1\n', 'darwin'), '192.168.0.1');
assert.equal(
  parseDefaultGateway('default via 10.0.0.1 dev eth0 proto dhcp', 'linux'),
  '10.0.0.1',
);
assert.equal(parseDefaultGateway('default via 8.8.8.8 dev eth0', 'linux'), null);

const v4 = (address: string, netmask = '255.255.255.0') =>
  ({
    address,
    netmask,
    family: 'IPv4',
    internal: false,
    mac: '00:00:00:00:00:00',
    cidr: `${address}/24`,
  }) as os.NetworkInterfaceInfo;

async function run(): Promise<void> {
  const result = await discoverLocalOrderingNetwork({
    platform: 'win32',
    interfaces: {
      'vEthernet (WSL)': [v4('172.28.16.1')],
      'Wi-Fi': [v4('192.168.1.42')],
      Ethernet: [v4('10.0.0.4')],
      loopback: [{ ...v4('127.0.0.1'), internal: true }],
      public: [v4('8.8.8.8')],
    },
    getGateway: async () => '192.168.1.1',
    now: () => new Date('2026-12-21T12:00:00.000Z'),
  });

  assert.equal(result.hostname, LOCAL_ORDERING_HOSTNAME);
  assert.equal(result.primaryIp, '192.168.1.42');
  assert.equal(result.gatewayIp, '192.168.1.1');
  assert.equal(result.subnet, '192.168.1.0/24');
  assert.equal(result.interfaces.length, 3);
  assert.equal(result.interfaces[0].isDefaultRoute, true);
  assert.equal(result.detectedAt, '2026-12-21T12:00:00.000Z');
  assert.deepEqual(result.warnings, ['multiple_private_interfaces']);

  const unavailable = await discoverLocalOrderingNetwork({
    platform: 'linux',
    interfaces: {},
    getGateway: async () => null,
  });
  assert.equal(unavailable.primaryIp, null);
  assert.deepEqual(unavailable.warnings, [
    'default_gateway_unavailable',
    'private_ipv4_unavailable',
  ]);
}

void run().then(() => console.log('local-ordering network discovery tests passed'));
