import { test, expect } from '@playwright/test';
import { E2E_BASE_URL as BASE } from './helpers/urls';

test('WaveCafee settings do not show legacy Flo cloud attention indicators', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('token', 'wavecafee-settings-attention-token');
  });

  const apiPaths: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/api/')) apiPaths.push(path);
  });

  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/me') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: {
            id: 'e2e-owner',
            name: 'E2E Owner',
            email: 'owner@wavecafee.local',
            role: 'owner',
            category_ids: [],
          },
          tenants: [
            {
              id: 1,
              business_name: 'E2E Cafe',
              role: 'owner',
              plan: 'free',
              status: 'active',
              business_type: 'restaurant',
              language: 'en',
            },
          ],
        }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({}),
    });
  });

  await page.goto(`${BASE}/auth/login`);
  await page.waitForURL((url) => url.pathname === '/pos' || url.pathname.startsWith('/pos/'), { timeout: 20_000 });
  await expect(page.getByTestId('sidebar-settings-attention')).toHaveCount(0);

  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === '/settings' || url.pathname.startsWith('/settings/'));
  await expect(page.getByRole('heading', { name: 'Store Details', exact: true })).toBeVisible();
  await expect(page.getByTestId('settings-nav-attention-account')).toHaveCount(0);
  await expect(page.getByTestId('settings-nav-attention-privacy')).toHaveCount(0);
  await page.waitForTimeout(300);

  expect(apiPaths).not.toContain('/api/settings/cloud');
  expect(apiPaths).not.toContain('/api/settings/cloud/account');
  expect(apiPaths).not.toContain('/api/settings/cloud/delete-data/status');
  expect(apiPaths).not.toContain('/api/settings/cloud/account/verification');
});
