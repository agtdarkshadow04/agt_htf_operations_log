import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

// Brand assets and the base stylesheet are copied unmodified from the spec's assets/ (UI-15, UI-16).

/** SHA-256 of each file in the spec's assets/README.md at v7.0.1. */
const SPEC_ASSETS: Record<string, string> = {
  'public/AgtOfficialLogo.webp': '8bed1e5481a7ca2fc47728d67cebaa7a0e86412499b886d5755ed99bc9456674',
  'public/NMSFuturaProBook_Kerned.ttf': '08ad168f7fe58780fcb11c9369c9762ab83f30356fe4192ed60050a216a9798b',
  'public/NMS-Glyphs-Mono-fixed2026.ttf': 'bd996c81bd0c4660adf10087335ab9fd1ce420c2036ed2346676c68e8ce387fc',
  'public/fonts/TwemojiCountryFlags.woff2': '9f04f14429bb6a9f415c7a4dd902a918d7e81a4f7526c415496fdb063954e3b8',
  'public/fonts/NMSFuturaProBook-OFL.txt': 'e77bd97ea16773878878adbf0ac357fe1b355bdf50ca2042580240e0e0eba68c',
  'public/fonts/TwemojiCountryFlags-LICENSE.md': 'f12e4dfd8d656f0134ae2d54ff9683a0fdb15dd9e7814352ff3cad80d1e28c3d',
  'src/agt-base.css': 'eded1c5ac13280c1d752b05291766e5de1fbd8918ef6731a2b8e69d0a19cabf8',
};

describe('pinned spec (SPEC-2)', () => {
  it('is the unmodified copy of the spec at tag v7.0.1', () => {
    assert.equal(createHash('sha256').update(readFileSync('docs/agt-webapp-spec.md')).digest('hex'),
      'b702a2c1229b6c82ca542d3abdfabe187d0e37479be3ccf46ba236bb00e69789');
  });
});

describe('the golden CSV (#8)', () => {
  it('is the sheet\'s published ProcessedLogs CSV, unmodified', () => {
    assert.equal(createHash('sha256').update(readFileSync('tests/fixtures/sheet/ProcessedLogs.csv')).digest('hex'),
      '364888e2e6dbb4b88bcf86526bb8260b8b8453a47cc1f3692c69915cba674873');
  });
});

/** The HTF logo (supplied by its copyright holder) and the two sizes made from it once (#5). */
const HTF_ASSETS: Record<string, string> = {
  'public/HtfLogo.png': '451eaf5f50f84d2fb714177549947d66dbe2cbf294a862c0afe2a2d6c6561cb4',
  'public/HtfLogo-256.webp': '622bdb65ea94ad24e9bd99dadf8c8576cabd8996846e3fd4d2f30306497fbe00',
  'public/favicon-64.webp': 'c32f1879407a52d6c91fbefae48bf1f6ebeed7aa4ddc01898a71e3aaa78569c6',
};

/**
 * The HTF theme deviation (AGENTS.md): the only tokens src/htf-theme.css may redefine, and every base selector it
 * overrides. When a new spec version changes src/agt-base.css, review these rules against it; a selector the base no
 * longer has fails here.
 */
const THEME_TOKENS = ['--agt-orange', '--agt-red-orange', '--agt-red', '--line', '--line-strong'];
const THEME_SELECTORS = [
  ':root', 'body', 'body::before', '.button:hover:not(:disabled)', '.field > span', '.field input', '.field select',
  '.field textarea', '.field input:focus', '.field select:focus', '.field textarea:focus', ".field [aria-invalid='true']",
  '.admin-notice.danger',
];

const selectorsOf = (css: string) => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{/g)]
  .flatMap((match) => match[1].split(',').map((selector) => selector.trim()));

describe('the HTF theme (UI-1, UI-5, UI-16 deviation)', () => {
  it('ships the HTF logo files unmodified', () => {
    for (const [file, sha256] of Object.entries(HTF_ASSETS)) {
      assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'), sha256, `${file} changed`);
    }
  });

  it('is imported right after the base stylesheet', () => {
    assert.match(readFileSync('src/styles.css', 'utf8'), /^@import '\.\/agt-base\.css';\n@import '\.\/htf-theme\.css';\n/);
  });

  it('redefines only the accent tokens, and overrides only the listed base selectors', () => {
    const theme = readFileSync('src/htf-theme.css', 'utf8');
    const redefined = [...theme.matchAll(/^\s*(--(?:agt-[\w-]+|bg|surface[\w-]*|text|muted|line[\w-]*|radius[\w-]*|shadow))\s*:/gm)]
      .map((match) => match[1]);
    assert.deepEqual(redefined.sort(), [...THEME_TOKENS].sort());
    assert.deepEqual([...new Set(selectorsOf(theme))].sort(), [...THEME_SELECTORS].sort());
    const base = new Set(selectorsOf(readFileSync('src/agt-base.css', 'utf8')));
    for (const selector of THEME_SELECTORS) assert.ok(base.has(selector), `the base stylesheet no longer has ${selector}`);
  });

  it('keeps red for danger and errors', () => {
    const theme = readFileSync('src/htf-theme.css', 'utf8');
    assert.match(theme, /--htf-danger: #ff0500;/);
    const admin = readFileSync('src/admin/admin.css', 'utf8');
    const app = readFileSync('src/styles.css', 'utf8');
    // The destructive button is shared by both entries (#9), so it lives in the app's stylesheet.
    for (const [css, selector] of [[admin, '.admin-badge.danger'], [admin, '.status-pill.log-danger'], [app, '.button.danger'], [admin, '.admin-log-alert.danger']] as const) {
      assert.ok(css.includes(selector), `${selector} exists`);
      const rule = css.slice(css.indexOf(selector)).split('}')[0];
      assert.match(rule, /var\(--htf-danger\)/, `${selector} stays red`);
    }
  });
});

describe('brand assets (UI-15, UI-16)', () => {
  it('ships every spec asset and licence file unmodified', () => {
    for (const [file, sha256] of Object.entries(SPEC_ASSETS)) {
      assert.equal(createHash('sha256').update(readFileSync(file)).digest('hex'), sha256, `${file} differs from the spec's copy`);
    }
  });

  it('imports the base stylesheet first and never redefines its tokens or fonts', () => {
    const styles = readFileSync('src/styles.css', 'utf8');
    assert.match(styles, /^@import '\.\/agt-base\.css';\n/);
    for (const file of ['src/styles.css', 'src/admin/admin.css']) {
      const css = readFileSync(file, 'utf8');
      assert.doesNotMatch(css, /@font-face/, `${file} declares a font`);
      assert.doesNotMatch(css, /^\s*--(agt-[\w-]+|bg|surface[\w-]*|text|muted|line[\w-]*|radius[\w-]*|shadow)\s*:/m, `${file} redefines a token`);
    }
  });

  it('does not bundle NMS Alphabet, whose licence forbids web-font hosting (UI-3)', () => {
    assert.equal(existsSync('public/nms-alphabet.ttf'), false);
  });

  it('credits every bundled font in the README (DOC-1)', () => {
    const readme = readFileSync('README.md', 'utf8');
    const credits = readme.slice(readme.indexOf('\n## Credits'));
    assert.ok(readme.indexOf('\n## Credits') > readme.indexOf('\n## Troubleshooting'), 'Credits follows Troubleshooting');
    for (const text of ['NMS Futura', 'NMSCD', 'Blend3rman', 'NMS Glyphs Mono', 'Stephan van der Feest', 'Hello Games',
      'Twemoji Country Flags', 'SIL Open Font License 1.1', 'CC BY-NC-SA 4.0', 'CC BY 4.0', 'non-commercially']) {
      assert.ok(credits.includes(text), `Credits mentions ${text}`);
    }
  });
});
