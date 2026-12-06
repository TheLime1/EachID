"""Reader for the local EashID demo API."""
import json
from urllib.request import urlopen

def list_identities(base_url="http://127.0.0.1:3100"):
    with urlopen(base_url.rstrip("/") + "/v1/identities", timeout=5) as response:
        return json.load(response)
