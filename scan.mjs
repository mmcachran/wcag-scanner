#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';

const TAG_MAP = {
  '2.0a':  ['wcag2a'],
  '2.0aa': ['wcag2a', 'wcag2aa'],
  '2.1a':  ['wcag2a', 'wcag21a'],
  '2.1aa': ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
  '2.2a':  ['wcag2a', 'wcag21a', 'wcag22a'],
  '2.2aa': ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
};

const USAGE =
  'Usage: wcag-scan <url> [--wcag 2.0a..2.2aa] [--crawl] [--sitemap] [--max-pages 25] [--include <regex>]... [--exclude <regex>]... [--json] [--wait 2000]';

let values, positionals;
try {
  ({ values, positionals } = parseArgs({
    options: {
      wcag:        { type: 'string',  short: 'w', default: '2.2aa' },
      json:        { type: 'boolean', short: 'j', default: false },
      wait:        { type: 'string',  default: '2000' },
      crawl:       { type: 'boolean', short: 'c', default: false },
      sitemap:     { type: 'boolean', short: 's', default: false },
      'max-pages': { type: 'string',  short: 'm', default: '25' },
      include:     { type: 'string',  short: 'i', multiple: true, default: [] },
      exclude:     { type: 'string',  short: 'e', multiple: true, default: [] },
      help:        { type: 'boolean', short: 'h', default: false },
    },
    allowPositionals: true,
  }));
} catch (err) {
  console.error(err.message);
  console.error(USAGE);
  process.exit(2);
}

const targetUrl = positionals[0];
const standard = values.wcag.toLowerCase();
const tags = TAG_MAP[standard];
const maxPages = Math.max(1, Number(values['max-pages']) || 25);
const waitMs = Math.max(0, Number(values.wait) || 0);

if (values.help || !targetUrl || !tags) {
  console.error(USAGE);
  process.exit(2);
}

let includeRegexes = [];
let excludeRegexes = [];
try {
  includeRegexes = values.include.map((p) => new RegExp(p));
  excludeRegexes = values.exclude.map((p) => new RegExp(p));
} catch (err) {
  console.error(`Invalid regex pattern: ${err.message}`);
  process.exit(2);
}

function shouldScanUrl(urlStr) {
  if (urlStr.startsWith('data:')) return true;
  if (excludeRegexes.some((rx) => rx.test(urlStr))) return false;
  if (includeRegexes.length > 0 && !includeRegexes.some((rx) => rx.test(urlStr))) {
    return false;
  }
  return true;
}

function normalizeUrl(raw, base) {
  try {
    const u = new URL(raw, base);
    if (!['http:', 'https:'].includes(u.protocol)) return null;
    u.hash = '';
    if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
      u.pathname = u.pathname.slice(0, -1);
    }
    return u.toString();
  } catch {
    return null;
  }
}

async function fetchSitemapUrls(startUrl, limit, depth = 0) {
  if (depth > 2) return [];
  let sitemapUrl = startUrl;
  if (depth === 0 && !startUrl.toLowerCase().endsWith('.xml')) {
    const base = new URL(startUrl);
    sitemapUrl = `${base.origin}/sitemap.xml`;
  }

  const res = await fetch(sitemapUrl);
  if (!res.ok) {
    throw new Error(`Failed to fetch sitemap at ${sitemapUrl} (HTTP ${res.status})`);
  }
  const xml = await res.text();
  const locs = [...xml.matchAll(/<loc>\s*<!\[CDATA\[(.*?)\]\]>\s*<\/loc>|<loc>\s*(.*?)\s*<\/loc>/gi)]
    .map((m) => (m[1] || m[2] || '').trim())
    .filter(Boolean);

  if (/<sitemapindex/i.test(xml)) {
    const collected = [];
    for (const childSitemap of locs) {
      if (collected.length >= limit) break;
      const childUrls = await fetchSitemapUrls(childSitemap, limit - collected.length, depth + 1);
      collected.push(...childUrls);
    }
    return collected.slice(0, limit);
  }

  return [...new Set(locs)].filter(shouldScanUrl).slice(0, limit);
}

const browser = await chromium.launch({
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});

try {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
  });
  const page = await context.newPage();

  const queue = [];
  const visited = new Set();
  const pageReports = [];
  const rootOrigin = targetUrl.startsWith('data:') ? null : new URL(targetUrl).origin;

  if (values.sitemap) {
    const urls = await fetchSitemapUrls(targetUrl, maxPages);
    queue.push(...urls);
  } else {
    queue.push(targetUrl);
  }

  while (queue.length > 0 && visited.size < maxPages) {
    const currentUrl = queue.shift();
    if (!currentUrl || visited.has(currentUrl)) continue;
    visited.add(currentUrl);

    if (!values.json) {
      process.stderr.write(`[${visited.size}/${maxPages}] Scanning ${currentUrl}...\n`);
    }

    try {
      await page.goto(currentUrl, { waitUntil: 'networkidle', timeout: 45000 });
      if (waitMs > 0) await page.waitForTimeout(waitMs);

      const results = await new AxeBuilder({ page }).withTags(tags).analyze();

      pageReports.push({
        url: currentUrl,
        violationCount: results.violations.length,
        violations: results.violations,
      });

      if (values.crawl && rootOrigin && visited.size + queue.length < maxPages * 3) {
        const hrefs = await page.$$eval('a[href]', (anchors) =>
          anchors.map((a) => a.getAttribute('href')).filter(Boolean)
        );
        for (const href of hrefs) {
          const nextUrl = normalizeUrl(href, currentUrl);
          if (
            nextUrl &&
            new URL(nextUrl).origin === rootOrigin &&
            !visited.has(nextUrl) &&
            shouldScanUrl(nextUrl)
          ) {
            queue.push(nextUrl);
          }
        }
      }
    } catch (err) {
      pageReports.push({
        url: currentUrl,
        error: err.message,
        violationCount: 0,
        violations: [],
      });
    }
  }

  const totalViolations = pageReports.reduce((sum, p) => sum + p.violationCount, 0);
  const failedPages = pageReports.filter((p) => p.violationCount > 0 || p.error).length;

  if (values.json) {
    console.log(JSON.stringify({
      standard: `WCAG ${standard.toUpperCase()}`,
      tags,
      filters: {
        include: values.include,
        exclude: values.exclude,
      },
      pagesScanned: pageReports.length,
      failedPages,
      totalViolations,
      pages: pageReports,
    }, null, 2));
  } else {
    console.log(`\nStandard:      WCAG ${standard.toUpperCase()} (${tags.join(', ')})`);
    console.log(`Pages Scanned: ${pageReports.length}`);
    console.log(`Failed Pages:  ${failedPages}`);
    console.log(`Status:        ${failedPages === 0 ? 'PASS' : `FAIL (${totalViolations} rule violations across ${failedPages} page(s))`}\n`);

    for (const report of pageReports) {
      if (report.error) {
        console.log(`[ERROR] ${report.url}: ${report.error}\n`);
        continue;
      }
      if (report.violationCount === 0) continue;

      console.log(`=== ${report.url} (${report.violationCount} violations) ===`);
      for (const v of report.violations) {
        console.log(`  [${v.impact?.toUpperCase() || 'UNKNOWN'}] ${v.id}: ${v.help}`);
        console.log(`    Criteria: ${v.tags.filter((t) => t.startsWith('wcag')).join(', ')}`);
        console.log(`    Affected nodes: ${v.nodes.length}`);
        for (const node of v.nodes.slice(0, 3)) {
          console.log(`      - ${node.target.join(' ')}`);
        }
      }
      console.log('');
    }
  }

  process.exit(failedPages > 0 ? 1 : 0);
} finally {
  await browser.close();
}
