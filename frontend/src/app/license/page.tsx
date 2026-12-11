'use client';

import { useCallback, useEffect, useState } from 'react';
import { BadgeCheck, Cloud, CloudOff, KeyRound, LoaderCircle, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { ElectronLicenseStatus } from '@/types/electron';

function formatDate(value?: string | null): string {
  if (!value) return 'Not available';
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? 'Not available' : parsed.toLocaleString();
}

export default function LicensePage() {
  const [status, setStatus] = useState<ElectronLicenseStatus | null>(null);
  const [token, setToken] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const loadStatus = useCallback(async (refreshCloud = false) => {
    const api = window.electronAPI;
    if (!api) {
      setError('Open this screen in the WaveCafee desktop application.');
      setLoading(false);
      return;
    }

    setLoading(true);
    setError('');
    try {
      const result = refreshCloud ? await api.refreshLicense() : await api.getLicenseStatus();
      if (!('required' in result)) {
        setError(result.error ?? 'License operation failed.');
        setStatus(null);
      } else {
        setStatus(result);
      }
    } catch {
      setError('Unable to read the local license state. Restart WaveCafee and try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    void Promise.resolve().then(() => {
      if (mounted) void loadStatus();
    });
    return () => {
      mounted = false;
    };
  }, [loadStatus]);

  const activate = async () => {
    if (!token.trim() || !window.electronAPI) {
      setError('Paste the license token issued from WaveCafee Control.');
      return;
    }

    setSubmitting(true);
    setError('');
    try {
      const result = await window.electronAPI.activateLicense(token.trim());
      if (!('required' in result)) {
        setError(result.error ?? 'License operation failed.');
        return;
      }
      setStatus(result);
      setToken('');
      window.dispatchEvent(new Event('flo:license-updated'));
      if (!result.active) {
        setError(
          result.onlineStatus === 'unavailable'
            ? 'The token passed local signature verification, but the license is not currently active.'
            : 'Cloud verification did not confirm an active subscription. Check the license status below.',
        );
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'License activation failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const active = status?.required === false || status?.active === true;

  return (
    <main className="min-h-screen flex items-center justify-center bg-muted px-4 py-10">
      <div className="w-full max-w-2xl space-y-5">
        <div className="text-center space-y-2">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary text-primary-foreground">
            <KeyRound className="h-7 w-7" />
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">WaveCafee License</h1>
          <p className="text-sm text-muted-foreground">
            Activate this café installation to start accepting new orders.
          </p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              {active ? (
                <BadgeCheck className="h-5 w-5 text-emerald-600" />
              ) : (
                <ShieldAlert className="h-5 w-5 text-amber-600" />
              )}
              {status?.required === false
                ? 'Licensing is not enforced in this build'
                : active
                  ? 'Subscription active'
                  : 'Activation required'}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {loading ? (
              <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground">
                <LoaderCircle className="h-4 w-4 animate-spin" />
                Checking local license…
              </div>
            ) : (
              <>
                {status?.active && (
                  <div className="grid gap-3 rounded-xl border p-4 sm:grid-cols-2">
                    <div>
                      <p className="text-xs text-muted-foreground">Café code</p>
                      <p className="font-medium">{status.cafeCode || 'Development build'}</p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">Plan</p>
                      <p className="font-medium">{status.planName || 'Not applicable'}</p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">Valid until</p>
                      <p className="font-medium">{formatDate(status.expiresAt)}</p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">Last cloud verification</p>
                      <p className="font-medium">{formatDate(status.lastVerifiedAt)}</p>
                    </div>
                  </div>
                )}

                <div className="flex items-start gap-3 rounded-xl bg-muted/70 p-3 text-sm">
                  {status?.onlineStatus === 'unavailable' ? (
                    <CloudOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  ) : (
                    <Cloud className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                  )}
                  <p className="text-muted-foreground">
                    {status?.onlineStatus === 'unavailable'
                      ? 'Cloud is unreachable. The signed license is being checked locally; online status will refresh when connectivity returns.'
                      : status?.onlineStatus === 'verified'
                        ? 'Cloud verification succeeded. Core POS data remains stored on this computer.'
                        : 'The license is verified locally. Cloud verification will run when available.'}
                  </p>
                </div>
              </>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
              >
                {error}
              </div>
            )}

            {status?.required !== false && (
              <div className="space-y-3">
                <div className="space-y-1">
                  <label htmlFor="license-token" className="text-sm font-medium">
                    Signed license token
                  </label>
                  <textarea
                    id="license-token"
                    value={token}
                    onChange={(event) => setToken(event.target.value)}
                    placeholder="Paste the license token copied from WaveCafee Control"
                    rows={4}
                    className="border-input bg-transparent placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 w-full rounded-md border px-3 py-2 font-mono text-xs shadow-xs outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50"
                    disabled={submitting}
                  />
                  <p className="text-xs text-muted-foreground">
                    The token is verified locally with the bundled public key. No café orders or
                    sales data are sent to Cloud.
                  </p>
                </div>
                <Button
                  className="w-full"
                  onClick={activate}
                  disabled={submitting || !token.trim()}
                >
                  {submitting ? (
                    <>
                      <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
                      Verifying license…
                    </>
                  ) : (
                    'Activate license'
                  )}
                </Button>
              </div>
            )}

            <div className="flex flex-col gap-2 sm:flex-row">
              <Button
                variant="outline"
                className="flex-1"
                onClick={() => void loadStatus(true)}
                disabled={loading || submitting}
              >
                Refresh cloud verification
              </Button>
              {active ? (
                <Button className="flex-1" onClick={() => window.location.assign('/')}>
                  Continue to WaveCafee
                </Button>
              ) : (
                <Button
                  variant="outline"
                  className="flex-1"
                  onClick={() => window.location.assign('/')}
                >
                  Continue to existing data
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        <p className="text-center text-xs text-muted-foreground">
          Orders, billing, and café data stay on the local host. Cloud is used for subscription
          verification only.
        </p>
      </div>
    </main>
  );
}
