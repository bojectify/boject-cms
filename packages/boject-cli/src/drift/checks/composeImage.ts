import type { DriftContext } from '../types.js';

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** The compose `services.cms.image` ref, or null when absent. */
export function composeImage(ctx: DriftContext): string | null {
  const services = ctx.compose?.services;
  if (!isRecord(services)) return null;
  const cms = services.cms;
  if (!isRecord(cms)) return null;
  return typeof cms.image === 'string' && cms.image !== '' ? cms.image : null;
}
