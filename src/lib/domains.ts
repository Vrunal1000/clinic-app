import "server-only";

export interface DomainProvider {
  attach(hostname: string): Promise<void>;
  detach(hostname: string): Promise<void>;
}

const vercel = (token: string, project: string, team?: string): DomainProvider => {
  const call = async (method: string, path: string, body?: object) => {
    const response = await fetch(`https://api.vercel.com${path}${team ? `?teamId=${encodeURIComponent(team)}` : ""}`, {
      method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body && JSON.stringify(body), signal: AbortSignal.timeout(10_000),
    });
    // 409: already attached. 404: already detached.
    if (!response.ok && !(method === "POST" && response.status === 409) && !(method === "DELETE" && response.status === 404)) {
      throw new Error(`Domain provider returned ${response.status}`);
    }
  };
  const base = `projects/${encodeURIComponent(project)}/domains`;
  return {
    attach: (name) => call("POST", `/v10/${base}`, { name }),
    detach: (name) => call("DELETE", `/v9/${base}/${encodeURIComponent(name)}`),
  };
};

/** Null when hosting is not configured; the operator then attaches domains by hand. */
export function domainProvider(): DomainProvider | null {
  const { VERCEL_API_TOKEN, VERCEL_PROJECT_ID, VERCEL_TEAM_ID } = process.env;
  return VERCEL_API_TOKEN && VERCEL_PROJECT_ID ? vercel(VERCEL_API_TOKEN, VERCEL_PROJECT_ID, VERCEL_TEAM_ID) : null;
}
