# WCAG Scanner

```bash
cd wcag-scanner
docker build -t wcag-scanner:latest .

# Verify all 3 tests
docker run --rm wcag-scanner:latest --help; echo "Test A exit: $?"
docker run --rm wcag-scanner:latest --wcag 2.2aa --wait 0 'data:text/html,<!DOCTYPE html><html lang="en"><head><title>OK</title></head><body><main><h1>Hi</h1></main></body></html>'; echo "Test B exit: $?"
docker run --rm wcag-scanner:latest --wcag 2.2aa --json --wait 0 'data:text/html,<html><body><img src="x.png"><button></button></body></html>'; echo "Test C exit: $?"
```

```bash
# 1. Verify CLI help & exit code 2
docker run --rm wcag-scanner:latest --help; echo "Exit: $?"

# 2. Verify invalid regex handling & exit code 2
docker run --rm wcag-scanner:latest --include '[' https://example.com; echo "Exit: $?"

# 3. Verify WCAG 2.2 AA pass (exit 0)
docker run --rm wcag-scanner:latest --wcag 2.2aa --wait 0 'data:text/html,<!DOCTYPE html><html lang="en"><head><title>OK</title></head><body><main><h1>Pass</h1></main></body></html>'; echo "Exit: $?"
```
