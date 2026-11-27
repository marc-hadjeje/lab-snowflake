import type { IncomingHttpHeaders } from "node:http";
import { resolve } from "node:path";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const publicPresentations = new Set([
  "/labs/Track-1-Retail-Fabric-Snowflake.html",
  "/labs/Track-1-Retail-Fabric-Snowflake-EN.html",
]);

export function isPublicPresentationRequest(method: string | undefined, pathname: string): boolean {
  return (method === "GET" || method === "HEAD") && publicPresentations.has(pathname);
}

export function configuration(env: NodeJS.ProcessEnv = process.env) {
  const cloud = !!env.WEBSITE_SITE_NAME || env.RETAIL_HOSTING === "azure";
  if (cloud && env.RETAIL_HOSTING !== "azure") throw new Error("Azure hosting must explicitly enable protected cloud mode.");
  const port = Number(env.PORT ?? 5190);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid HTTP port.");
  if (cloud) {
    if (!uuid.test(env.RETAIL_TENANT_ID ?? "") || !uuid.test(env.RETAIL_ALLOWED_USER_OID ?? "") ||
        !uuid.test(env.RETAIL_IDENTITY_OID ?? "") || !env.RETAIL_PUBLIC_ORIGIN ||
        new URL(env.RETAIL_PUBLIC_ORIGIN).origin !== env.RETAIL_PUBLIC_ORIGIN ||
        !env.RETAIL_PUBLIC_ORIGIN.startsWith("https://") ||
        !env.RETAIL_DATA_DIR?.startsWith("/home/") || !env.IDENTITY_ENDPOINT || !env.IDENTITY_HEADER ||
        !env.RETAIL_EVENTSTREAM_CONNECTION) throw new Error("Protected Azure simulator configuration is incomplete.");
  }
  return { cloud, port, host: cloud ? "0.0.0.0" : "127.0.0.1",
    dataDir: cloud ? env.RETAIL_DATA_DIR! : resolve(import.meta.dirname, "runtime"),
    origin: env.RETAIL_PUBLIC_ORIGIN, tenant: env.RETAIL_TENANT_ID, user: env.RETAIL_ALLOWED_USER_OID };
}

/** Trust only the principal injected by EasyAuth, which strips external identity headers. */
export function authorized(headers: IncomingHttpHeaders, config: ReturnType<typeof configuration>): boolean {
  if (!config.cloud) return true;
  const encoded = headers["x-ms-client-principal"];
  if (typeof encoded !== "string" || encoded.length > 32_768) return false;
  try {
    const principal = JSON.parse(Buffer.from(encoded, "base64").toString("utf8"));
    if (principal.auth_typ !== "aad" || !Array.isArray(principal.claims)) return false;
    const claim = (...names: string[]) => principal.claims.filter((c: { typ: string }) => names.includes(c.typ))
      .map((c: { val: string }) => c.val);
    return claim("tid", "http://schemas.microsoft.com/identity/claims/tenantid").includes(config.tenant) &&
      claim("oid", "http://schemas.microsoft.com/identity/claims/objectidentifier").includes(config.user);
  } catch { return false; }
}
