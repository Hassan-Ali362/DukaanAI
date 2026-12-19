import { timingSafeEqual } from 'node:crypto';

export type DashboardRole = 'owner' | 'viewer';

export function dashboardCanWrite(role: DashboardRole | undefined): boolean {
  return role === 'owner';
}

function matches(provided: string | undefined, expected: string | undefined): boolean {
  if (!provided || !expected) return false;
  const left = Buffer.from(provided, 'utf8');
  const right = Buffer.from(expected, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

export function dashboardRoleFromToken(provided: string | undefined, ownerToken: string, viewerToken?: string): DashboardRole | undefined {
  if (matches(provided, ownerToken)) return 'owner';
  if (viewerToken && matches(provided, viewerToken)) return 'viewer';
  return undefined;
}
