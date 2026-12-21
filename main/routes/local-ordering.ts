import { Router } from 'express';
import { asyncHandler } from '../middleware/async-handler';
import { requirePermission } from '../services/authorization';
import { discoverLocalOrderingNetwork } from '../services/local-ordering/network-discovery';

const router = Router();

/** Owner-only network discovery. This endpoint never changes router or firewall settings. */
router.get(
  '/network',
  requirePermission('settings.manage'),
  asyncHandler(async (_req, res) => {
    const network = await discoverLocalOrderingNetwork();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      hostname: network.hostname,
      primary_ip: network.primaryIp,
      gateway_ip: network.gatewayIp,
      subnet: network.subnet,
      interfaces: network.interfaces.map((entry) => ({
        name: entry.name,
        address: entry.address,
        netmask: entry.netmask,
        cidr: entry.cidr,
        is_default_route: entry.isDefaultRoute,
      })),
      warnings: network.warnings,
      detected_at: network.detectedAt,
      configuration_changed: false,
    });
  }),
);

export const localOrderingRoutes = router;
