import base64
import ctypes
import hashlib
import hmac
import json
import os
from pathlib import Path
import time
import urllib.error
import urllib.parse
import urllib.request


class EventstreamError(Exception):
    pass


class DataBlob(ctypes.Structure):
    _fields_ = [("size", ctypes.c_uint32), ("data", ctypes.POINTER(ctypes.c_ubyte))]


def _protect(data, decrypt=False):
    if os.name != "nt":
        raise EventstreamError("The Eventstream credential requires Windows user-scoped DPAPI.")
    buffer = ctypes.create_string_buffer(data)
    source = DataBlob(len(data), ctypes.cast(buffer, ctypes.POINTER(ctypes.c_ubyte)))
    target = DataBlob()
    crypt = ctypes.WinDLL("crypt32", use_last_error=True)
    function = crypt.CryptUnprotectData if decrypt else crypt.CryptProtectData
    function.argtypes = [ctypes.POINTER(DataBlob), ctypes.c_void_p, ctypes.c_void_p,
                         ctypes.c_void_p, ctypes.c_void_p, ctypes.c_uint32, ctypes.POINTER(DataBlob)]
    function.restype = ctypes.c_int
    if not function(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(target)):
        raise EventstreamError("Windows could not access the user-protected Eventstream credential.")
    try:
        return ctypes.string_at(target.data, target.size)
    finally:
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.LocalFree.argtypes = [ctypes.c_void_p]
        kernel.LocalFree.restype = ctypes.c_void_p
        kernel.LocalFree(ctypes.cast(target.data, ctypes.c_void_p))


def protect_connection(path, connection):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(_protect(json.dumps(connection).encode()))


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise EventstreamError("Eventstream redirect refused; credential was not forwarded.")


class EventstreamSender:
    def __init__(self, path, expected_namespace, expected_hub):
        connection = json.loads(_protect(Path(path).read_bytes(), decrypt=True))
        self.namespace = connection["fullyQualifiedNamespace"]
        self.hub = connection["eventHubName"]
        if self.namespace != expected_namespace or self.hub != expected_hub:
            raise EventstreamError("The Eventstream credential does not match the approved Retail endpoint.")
        if not self.namespace.endswith(".servicebus.windows.net") or "/" in self.hub:
            raise EventstreamError("Unexpected Eventstream sender endpoint.")
        fields = dict(part.split("=", 1) for part in connection["connectionString"].split(";") if part)
        if fields.get("Endpoint", "").rstrip("/") != "sb://" + self.namespace:
            raise EventstreamError("Eventstream namespace does not match its sender credential.")
        if fields.get("EntityPath", self.hub) != self.hub:
            raise EventstreamError("Eventstream hub does not match its sender credential.")
        self.key = fields["SharedAccessKey"].encode()
        self.key_name = fields["SharedAccessKeyName"]
        self.uri = "https://" + self.namespace + "/" + urllib.parse.quote(self.hub, safe="")
        self.opener = urllib.request.build_opener(NoRedirect())

    def send(self, table, rows):
        if table not in ("RetailEvents", "RetailCatalog", "RetailStock") or not 1 <= len(rows) <= 100:
            raise EventstreamError("Invalid Retail Eventstream batch.")
        payload = json.dumps([{"Body": json.dumps({"kind": table, "payload": row})} for row in rows]).encode()
        if len(payload) > 900_000:
            raise EventstreamError("Retail Eventstream batch exceeds the safe message size.")
        resource = urllib.parse.quote(self.uri.lower(), safe="")
        expiry = str(int(time.time()) + 900)
        signature = base64.b64encode(hmac.new(self.key, (resource + "\n" + expiry).encode(), hashlib.sha256).digest()).decode()
        sas = "SharedAccessSignature " + urllib.parse.urlencode({
            "sr": self.uri.lower(), "sig": signature, "se": expiry, "skn": self.key_name,
        }, quote_via=urllib.parse.quote)
        request = urllib.request.Request(self.uri + "/messages", data=payload, method="POST",
                                        headers={"Authorization": sas, "Content-Type": "application/vnd.microsoft.servicebus.json"})
        try:
            with self.opener.open(request, timeout=25) as response:
                if response.status != 201:
                    raise EventstreamError("Eventstream did not acknowledge the batch; outbox retained.")
        except urllib.error.HTTPError as error:
            raise EventstreamError(f"Retail Eventstream rejected publication (HTTP {error.code}); outbox retained.") from None
        except urllib.error.URLError:
            raise EventstreamError("Retail Eventstream is unreachable; outbox retained.") from None
