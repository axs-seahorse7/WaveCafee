import { test, expect, type Page } from '@playwright/test';
import { E2E_BASE_URL as BASE } from './helpers/urls';

async function startOwnerSession(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem('token', 'wavecafee-cloud-isolation-token');
  });

  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/auth/me') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: {
            id: 'wavecafee-owner',
            name: 'WaveCafee Owner',
            email: 'owner@example.test',
            role: 'owner',
            category_ids: [],
          },
          tenants: [
            {
              id: 1,
              business_name: 'WaveCafee Test Store',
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

    if (
      path === '/api/settings/cloud/account' ||
      path.startsWith('/api/settings/cloud/register') ||
      path.startsWith('/api/settings/cloud/delete-data') ||
      path.startsWith('/api/settings/cloud/account/')
    ) {
      await route.fulfill({
        status: 410,
        contentType: 'application/json',
        body: JSON.stringify({
          code: 'legacy_cloud_disabled',
          error: 'FloAdmin cloud services are disabled in WaveCafee.',
        }),
      });
      return;
    }

    if (path === '/api/settings/diagnostics-prompt') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          enabled: false,
          dismissed: true,
          prompt_count: 0,
          last_asked_at: null,
          problems_since: 0,
        }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: '{}',
    });
  });

  await page.goto(`${BASE}/auth/login`);
  await page.waitForURL(/\/pos(?:\/|$)/, { timeout: 20_000 });
}

test('Account settings link to WaveCafee license management without calling FloAdmin', async ({
  page,
}) => {
  await startOwnerSession(page);
  const legacyRequests: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (
      path === '/api/settings/cloud/account' ||
      path.startsWith('/api/settings/cloud/register') ||
      path.startsWith('/api/settings/cloud/delete-data') ||
      path.startsWith('/api/settings/cloud/account/')
    ) {
      legacyRequests.push(path);
    }
  });

  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/?$/);
  await expect(page.getByRole('heading', { name: 'Store Details', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Account', exact: true }).click();
  await expect(page).toHaveURL(/tab=account/);
  await expect(page.getByRole('heading', { name: 'WaveCafee license', exact: true })).toBeVisible();

  const licenseLink = page.getByRole('link', { name: 'Open license settings' });
  await expect(licenseLink).toBeVisible();
  await expect(licenseLink).toHaveAttribute('href', '/license');
  await expect(page.getByTestId('settings-nav-attention-account')).toHaveCount(0);
  await expect(page.getByTestId('sidebar-settings-attention')).toHaveCount(0);

  expect(legacyRequests).toEqual([]);
});

test('Mobile Access shows WaveCafee services instead of FloAdmin registration and reporting', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await startOwnerSession(page);

  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/?$/);
  await page.getByRole('button', { name: 'Mobile Access', exact: true }).click();

  await expect(page.getByText('WaveCafee Cloud', { exact: true })).toBeVisible();
  await expect(page.getByText(/Subscription activation, license verification and application updates/)).toBeVisible();
  await expect(page.getByText('FloAdmin', { exact: false })).toHaveCount(0);
  await expect(page.getByText('blue.flopos.com', { exact: false })).toHaveCount(0);
  await expect(page.getByTestId('sidebar-settings-attention')).toHaveCount(0);
});

test('Privacy and analytics settings remain separate from WaveCafee license verification', async ({
  page,
}) => {
  await startOwnerSession(page);
  const legacyRequests: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (
      path === '/api/settings/cloud/account' ||
      path.startsWith('/api/settings/cloud/register') ||
      path.startsWith('/api/settings/cloud/delete-data') ||
      path.startsWith('/api/settings/cloud/account/')
    ) {
      legacyRequests.push(path);
    }
  });

  await page.getByRole('link', { name: 'Settings', exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/?$/);
  await page.getByRole('button', { name: 'Privacy', exact: true }).click();
  await expect(page.getByTestId('product-analytics-level')).toBeVisible();
  await expect(page.getByTestId('sidebar-settings-attention')).toHaveCount(0);
  expect(legacyRequests).toEqual([]);
});
