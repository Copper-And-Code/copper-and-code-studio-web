// The page the IDE shows a web version in (src/web/host-page.ts): made of two scripts as text.
import { describe, expect, it } from 'vitest';
import { ENTRY, PREVIEW_CACHE, hostPage } from '../../src/web/host-page.ts';

describe('hostPage', () => {
  const page = hostPage('Fifteen <b> & "more"');
  const script = /<script type="module">([\s\S]*)<\/script>\s*<\/body>/.exec(page)?.[1] ?? '';

  it('writes into its script what the page is given, as valid JavaScript', () => {
    expect(script).not.toContain('__LMS_GIVEN__');
    const given = /const given = JSON\.parse\(("(?:[^"\\]|\\.)*")\);/.exec(script)?.[1];
    expect(given).toBeDefined();
    const data = JSON.parse(JSON.parse(given ?? '""') as string) as Record<string, string>;
    expect(data.cache).toBe(PREVIEW_CACHE);
    expect(data.entry).toBe(ENTRY);
    // the frame's script: a classic script, with no export left for the type checker
    expect(data.frame).toContain('lms-preview-hello');
    expect(data.frame).not.toMatch(/^export /m);
    expect(() => new Function(data.frame ?? '(')).not.toThrow();
  });

  it('keeps the title as text, and no script ends before its end', () => {
    expect(page).toContain('<title>Fifteen &lt;b&gt; &amp; &quot;more&quot;</title>');
    expect(script).not.toMatch(/<\/script/i);
    expect(page.match(/<\/script>/gi)).toHaveLength(1);
  });
});
