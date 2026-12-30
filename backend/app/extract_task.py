"""One document per bounded child process. No database or object-store credentials."""

import base64
import json
import sys


def main():
    if sys.platform == "linux":
        import resource

        resource.setrlimit(resource.RLIMIT_AS, (1536 * 1024**2,) * 2)
        resource.setrlimit(resource.RLIMIT_CPU, (120, 120))
    from app.services.ai import ExtractionError, extract

    mapping = json.loads(sys.stdin.buffer.readline())
    try:
        previews = []
        rows = extract(sys.stdin.buffer.read(), mapping, previews=previews)
        result = {
            "rows": [r.model_dump(mode="json") for r in rows],
            "pages": [base64.b64encode(page).decode("ascii") for page in previews],
        }
    except ExtractionError as exc:
        result = {
            "error": exc.code,
            "headers": exc.headers,
            "sheet": exc.sheet,
            "page": exc.page,
            "chunk": exc.chunk,
        }
    sys.stdout.buffer.write(json.dumps(result, ensure_ascii=False).encode())


if __name__ == "__main__":
    main()
