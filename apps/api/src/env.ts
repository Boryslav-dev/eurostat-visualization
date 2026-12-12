const bool = (v: string | undefined) => v === 'true' || v === '1';
const int = (v: string | undefined, d = 0) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : d;
};

export interface ProviderEnv {
  enabled: boolean;
  configured: boolean;
  dailyLimit: number;
}

/** Runtime configuration. Secrets are read here and never serialised into responses. */
export function readEnv(src: NodeJS.ProcessEnv = process.env) {
  const external = bool(src.EXTERNAL_LOOKUP_ENABLED);
  return {
    port: int(src.PORT, 8787),
    publicBaseUrl: src.PUBLIC_BASE_URL ?? null,
    externalLookups: external,
    /** Owner token gating paid provider calls (compared server-side, never serialised). */
    ownerToken: src.ATLAS_OWNER_TOKEN && src.ATLAS_OWNER_TOKEN.length >= 24 ? src.ATLAS_OWNER_TOKEN : null,
    /** OpenStreetMap Overpass counts: free public API, on by default with a global daily cap. */
    osm: { enabled: src.OSM_LOOKUP_ENABLED !== 'false', dailyLimit: int(src.OSM_DAILY_LIMIT, 300) },
    providers: {
      google_trends: { enabled: external && bool(src.GOOGLE_TRENDS_ENABLED), configured: false, dailyLimit: int(src.PROVIDER_DAILY_LIMIT_GOOGLE_TRENDS) },
      google_ads: {
        enabled: external && bool(src.GOOGLE_ADS_ENABLED),
        configured: !!(src.GOOGLE_ADS_DEVELOPER_TOKEN && src.GOOGLE_ADS_CUSTOMER_ID && src.GOOGLE_ADS_OAUTH_REFRESH_TOKEN),
        dailyLimit: int(src.PROVIDER_DAILY_LIMIT_GOOGLE_ADS),
      },
      google_places: { enabled: external && bool(src.GOOGLE_PLACES_ENABLED), configured: !!src.GOOGLE_PLACES_API_KEY, dailyLimit: int(src.PROVIDER_DAILY_LIMIT_GOOGLE_PLACES) },
      similarweb: { enabled: external && bool(src.SIMILARWEB_ENABLED), configured: !!src.SIMILARWEB_API_KEY, dailyLimit: int(src.PROVIDER_DAILY_LIMIT_SIMILARWEB) },
    } satisfies Record<string, ProviderEnv>,
  };
}

export type Env = ReturnType<typeof readEnv>;
