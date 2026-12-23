import { useEffect, useState } from "react";
import { api, type PublicStatus } from "@/lib/api";

export interface AuthPublicConfig {
  googleOAuthEnabled: boolean;
  githubOAuthEnabled: boolean;
  turnstileSiteKey: string;
  loading: boolean;
}

let cachedStatus: PublicStatus | null = null;
let inFlightStatus: Promise<PublicStatus> | null = null;

function fetchPublicStatusCached(): Promise<PublicStatus> {
  if (cachedStatus) {
    return Promise.resolve(cachedStatus);
  }
  if (!inFlightStatus) {
    inFlightStatus = api
      .publicStatus()
      .then((status) => {
        cachedStatus = status;
        return status;
      })
      .finally(() => {
        inFlightStatus = null;
      });
  }
  return inFlightStatus;
}

export function useAuthPublicConfig(): AuthPublicConfig {
  const [config, setConfig] = useState<AuthPublicConfig>(() => ({
    googleOAuthEnabled: cachedStatus?.google_oauth_enabled ?? false,
    githubOAuthEnabled: cachedStatus?.github_oauth_enabled ?? false,
    turnstileSiteKey: cachedStatus?.turnstile_site_key ?? "",
    loading: cachedStatus === null,
  }));

  useEffect(() => {
    if (cachedStatus) {
      return;
    }
    let active = true;
    void fetchPublicStatusCached()
      .then((status) => {
        if (!active) {
          return;
        }
        setConfig({
          googleOAuthEnabled: Boolean(status.google_oauth_enabled),
          githubOAuthEnabled: Boolean(status.github_oauth_enabled),
          turnstileSiteKey: status.turnstile_site_key?.trim() ?? "",
          loading: false,
        });
      })
      .catch(() => {
        if (!active) {
          return;
        }
        setConfig({
          googleOAuthEnabled: false,
          githubOAuthEnabled: false,
          turnstileSiteKey: "",
          loading: false,
        });
      });

    return () => {
      active = false;
    };
  }, []);

  return config;
}
