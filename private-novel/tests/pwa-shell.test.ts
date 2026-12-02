import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

describe('PWA manifest and app shell build', () => {
  const root = join(process.cwd());

  it('provides a valid standalone web app manifest with separate any and maskable PNG icons', () => {
    const manifestPath = join(root, 'public', 'manifest.webmanifest');
    expect(existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('/');
    expect(manifest.scope).toBe('/');
    expect(Array.isArray(manifest.icons)).toBe(true);
    const sizes = manifest.icons.map((icon: { sizes: string }) => icon.sizes);
    expect(sizes).toContain('192x192');
    expect(sizes).toContain('512x512');
    for (const icon of manifest.icons) {
      expect(icon.purpose).not.toContain('any maskable');
      const iconFile = join(root, 'public', icon.src.replace(/^\//, ''));
      expect(existsSync(iconFile)).toBe(true);
    }
  });

  it('links manifest and icons from index.html', () => {
    const html = readFileSync(join(root, 'index.html'), 'utf8');
    expect(html).toContain('rel="manifest" href="/manifest.webmanifest"');
    expect(html).toContain('href="/icon-192.png"');
    expect(html).toContain('rel="apple-touch-icon" href="/icon-192.png"');
  });

  it('emits sw.js excluding APIs, auth routes, redirects, and optional heavy PDF/DOCX chunks', () => {
    const swPath = join(root, 'dist', 'sw.js');
    if (!existsSync(swPath)) return;
    const sw = readFileSync(swPath, 'utf8');
    expect(sw).toMatch(/const CACHE_NAME = "thu-phong-shell-[a-f0-9]{12}";/);
    expect(sw).toContain("url.pathname.startsWith('/api/')");
    expect(sw).toContain("url.pathname.startsWith('/auth/')");
    expect(sw).toContain("url.pathname === '/login'");
    expect(sw).toContain("redirect: 'error'");
    expect(sw).toContain('response.redirected');
    const urlsMatch = sw.match(/const SHELL_URLS = (\[.*?\]);/);
    expect(urlsMatch).toBeTruthy();
    const urls: string[] = JSON.parse(urlsMatch![1]);
    expect(urls).toContain('/');
    expect(urls).toContain('/manifest.webmanifest');
    expect(urls).toContain('/epub-bridge-v2.js');
    expect(urls.filter(u => /^\/assets\/.*\.js$/.test(u)).length).toBeGreaterThan(5);
    expect(urls.some(u => /pdf-convert|docx-convert|pdf\.worker\.min/.test(u))).toBe(false);
  });
});
