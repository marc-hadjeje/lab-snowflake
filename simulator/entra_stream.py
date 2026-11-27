import base64
import datetime as dt
import json
import os
from pathlib import Path
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from eventstream_transport import EventstreamSender, EventstreamError

manifest = json.loads((Path(__file__).parent / "deployment.public.json").read_text(encoding="utf-8"))
TENANT = manifest["tenantId"]
USER = os.environ.get("RETAIL_USER_UPN", "").strip().lower()
WORKSPACE = manifest["workspaceId"]
CAPACITY = os.environ.get("RETAIL_CAPACITY_ID", "")
RESOURCE = "https://kusto.kusto.windows.net"
FABRIC = "https://api.fabric.microsoft.com"
TABLES = {"RetailEvents", "RetailCatalog", "RetailStock"}
tokens = {}


class PublicError(Exception):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise PublicError("Unexpected HTTP redirect refused; no Entra token was forwarded.")


opener = urllib.request.build_opener(NoRedirect())


def token(resource):
    cached = tokens.get(resource)
    if cached and time.monotonic() < cached[1]:
        return cached[0]
    result = subprocess.run(
        ["az.cmd" if os.name == "nt" else "az", "account", "get-access-token", "--tenant", TENANT, "--resource", resource, "-o", "json"],
        capture_output=True, text=True, timeout=40,
    )
    if result.returncode:
        raise PublicError(f"Microsoft Entra token acquisition failed (exit {result.returncode}); reconnect the approved target user.")
    value = json.loads(result.stdout)["accessToken"]
    claims = json.loads(base64.urlsafe_b64decode(value.split(".")[1] + "==="))
    name = claims.get("upn") or claims.get("preferred_username") or claims.get("unique_name")
    if claims.get("tid") != TENANT or not isinstance(name, str) or name.lower() != USER:
        raise PublicError("Refusing authentication outside the explicitly approved target tenant/user.")
    seconds = min(2400, claims["exp"] - time.time() - 120)
    if seconds <= 0:
        raise PublicError("Microsoft Entra returned a token too close to expiration.")
    tokens[resource] = (value, time.monotonic() + seconds)
    return value


def request(method, url, resource, body=None):
    headers = {"Authorization": "Bearer " + token(resource), "Content-Type": "application/json",
               "x-ms-app": "RetailLive-Entra-Streaming",
               "x-ms-client-request-id": "RetailLive;" + str(uuid.uuid4())}
    if resource == FABRIC:
        headers["x-ms-fabric-skill"] = "eventstream-cli" if "/eventstreams/" in url else "eventhouse-cli"
    data = body if isinstance(body, bytes) else json.dumps(body).encode() if body is not None else None
    try:
        with opener.open(urllib.request.Request(url, data=data, headers=headers, method=method), timeout=25) as response:
            payload = response.read()
            return json.loads(payload) if payload else {}
    except urllib.error.HTTPError as error:
        if error.code == 401:
            tokens.pop(resource, None)
        raise PublicError(f"Retail {'Fabric metadata' if resource == FABRIC else 'Eventhouse'} request failed (HTTP {error.code}); unsent rows remain in the local outbox.") from error


def query(command):
    result = request("POST", manifest["queryServiceUri"] + "/v1/rest/query", RESOURCE,
                     {"db": manifest["databaseName"], "csl": command})
    if result.get("Exceptions"):
        raise PublicError("Retail Eventhouse query returned partial failures.")
    for table in result.get("Tables", []):
        columns = [c["ColumnName"] for c in table["Columns"]]
        for values in table["Rows"]:
            if not isinstance(values, list):
                raise PublicError("Retail Eventhouse returned an invalid result row.")
            row = dict(zip(columns, values))
            if row.get("Severity", 9) <= 2:
                raise PublicError("Retail Eventhouse query failed.")
    table = result["Tables"][0]
    return [dict(zip([c["ColumnName"] for c in table["Columns"]], row)) for row in table["Rows"]]


def output(value):
    print(json.dumps(value), flush=True)


def main():
    if not USER or not CAPACITY:
        raise PublicError("Set RETAIL_USER_UPN and RETAIL_CAPACITY_ID for your approved lab environment.")
    if manifest["tenantId"] != TENANT or manifest["workspaceId"] != WORKSPACE or not manifest["syntheticDataOnly"]:
        raise PublicError("Retail deployment identity guard failed.")
    workspace = request("GET", f"{FABRIC}/v1/workspaces/{WORKSPACE}", FABRIC)
    if workspace["displayName"] != "wks_retail_live" or workspace["capacityId"] != CAPACITY:
        raise PublicError("Retail workspace/capacity guard failed.")
    database = request("GET", f"{FABRIC}/v1/workspaces/{WORKSPACE}/kqlDatabases/{manifest['databaseId']}", FABRIC)
    properties = database["properties"]
    if (properties["queryServiceUri"].rstrip("/") != manifest["queryServiceUri"] or
            properties["parentEventhouseItemId"] != manifest["eventhouseId"] or
            properties.get("databaseName", database["id"]) != manifest["databaseName"]):
        raise PublicError("Retail database/endpoint ownership guard failed.")
    eventstream = None
    if manifest["ingestionPath"] == "EventstreamToEventhouse":
        endpoint = manifest["eventstream"]
        metadata = request("GET", f"{FABRIC}/v1/workspaces/{WORKSPACE}/eventstreams/{manifest['eventstreamId']}", FABRIC)
        if metadata["displayName"] != "RetailLiveEvents":
            raise PublicError("Retail Eventstream identity guard failed.")
        eventstream = EventstreamSender(
            Path(__file__).parent / "runtime" / "eventstream-credential.dpapi",
            endpoint["fullyQualifiedNamespace"], endpoint["eventHubName"],
        )
    elif manifest["ingestionPath"] != "DirectStreamingToEventhouse":
        raise PublicError("Unknown Retail ingestion path; no automatic fallback is allowed.")
    offset_ms = None
    calibrated_at = 0
    last_verified_at = 0
    clock_round_trip_ms = None
    for line in sys.stdin:
        message = json.loads(line)
        try:
            if message["table"] not in TABLES or not isinstance(message["rows"], list) or not 1 <= len(message["rows"]) <= 100:
                raise PublicError("Invalid Retail publication batch.")
            if offset_ms is None or time.monotonic() - calibrated_at > 60:
                token(RESOURCE)
                before = dt.datetime.now(dt.timezone.utc)
                cloud = query("print CloudUtc=now()")[0]["CloudUtc"]
                after = dt.datetime.now(dt.timezone.utc)
                offset_ms = (dt.datetime.fromisoformat(cloud.replace("Z", "+00:00")) - (before + (after-before)/2)).total_seconds() * 1000
                clock_round_trip_ms = (after-before).total_seconds() * 1000
                calibrated_at = time.monotonic()
            rows = []
            for source in message["rows"]:
                row = dict(source)
                if message["table"] in ("RetailEvents", "RetailStock"):
                    raw = row["timestamp"]
                    row["timestamp"] = (dt.datetime.fromisoformat(raw.replace("Z", "+00:00")) +
                                        dt.timedelta(milliseconds=offset_ms)).isoformat()
                    if message["table"] == "RetailEvents":
                        row.update(sourceTimestamp=raw, clockOffsetMs=offset_ms)
                rows.append(row)
            body = ("\n".join(json.dumps(row) for row in rows) + "\n").encode()
            if len(body) > 3_900_000:
                raise PublicError("Retail batch exceeds the streaming request safety limit.")
            table = message["table"]
            endpoint = f"{manifest['queryServiceUri']}/v1/rest/ingest/{urllib.parse.quote(manifest['databaseName'], safe='')}/{table}?streamFormat=MultiJSON&mappingName={table}Json"
            if eventstream:
                eventstream.send(table, rows)
            else:
                request("POST", endpoint, RESOURCE, body)
            verification = None
            if table == "RetailEvents" and time.monotonic() - last_verified_at > 10:
                event_id = rows[-1]["eventId"]
                if not isinstance(event_id, str) or str(uuid.UUID(event_id)) != event_id:
                    raise PublicError("Invalid source event UUID.")
                run_id = rows[-1]["runId"]
                if not isinstance(run_id, str) or str(uuid.UUID(run_id)) != run_id:
                    raise PublicError("Invalid source run UUID.")
                predicate = f"RunId == '{run_id}'" if eventstream else f"EventId == '{event_id}'"
                proof = query(f"""set query_results_cache_max_age=time(0s);
RetailEvents | where Timestamp > ago(1d) and {predicate}
| summarize Rows=count(), LastEventUtc=max(Timestamp), LastSourceUtc=max(SourceTimestamp), LastIngestionUtc=max(ingestion_time())
| extend CloudUtc=now()""")[0]
                if proof["Rows"] < 1 and not eventstream:
                    raise PublicError("Streaming accepted the batch, but its final source event is not query-visible yet; outbox retained for retry.")
                verification = proof if proof["Rows"] >= 1 else None
                last_verified_at = time.monotonic()
            output({"id": message["id"], "ok": True, "clockOffsetMs": offset_ms,
                    "clockRoundTripMs": clock_round_trip_ms, "verification": verification})
        except Exception as error:
            message_text = str(error) if isinstance(error, (PublicError, EventstreamError)) else f"Retail publisher failed ({type(error).__name__}); pending rows retained."
            output({"id": message["id"], "ok": False, "error": message_text})


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        message = str(error) if isinstance(error, PublicError) else f"Retail Entra worker startup failed ({type(error).__name__})."
        print(message, file=sys.stderr, flush=True)
        sys.exit(1)
