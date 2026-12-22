#!/usr/bin/env bash

docker build -t wcag-scanner:latest .

### Exclude logout, admin, and binary file downloads during a crawl
```bash
docker run --rm wcag-scanner:latest \
  --wcag 2.2aa \
  --crawl \
  --max-pages 30 \
  --exclude '/(logout|admin|auth)' \
  --exclude '\.(pdf|zip|docx?)$' \
  https://example.com
```

### Audit only specific sections from a sitemap
```bash
docker run --rm wcag-scanner:latest \
  --wcag 2.2aa \
  --sitemap \
  --include '/docs/' \
  --include '/guides/' \
  --exclude '/docs/archive/' \
  https://example.com
```
